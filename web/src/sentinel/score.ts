// Sentinel confidence engine — pure function, explainable, no ML (SPEC §8a, guide §2).
import { featureNear, progress, type Dir, type Feature, type HazardState, type Road } from '../road/road';
import type { EvtType, HazardKind, Reason } from './types';

export const W = {
  hard_decel: 35,
  stationary: 20,
  corroboration: 20, // per distinct other vehicle, max 2
  echo: 15,
  fog: 10,
  fleet: 10,
  gps_poor: -15,
  known_feature: -30,
  rate_limited: -25,
} as const;

export const CLUSTER_AHEAD_M = 300; // events up to 300 m ahead of the anchor belong to it
export const CORROBORATION_BEHIND_M = 1000;
export const ECHO_BEHIND_M = 2000;
export const FEATURE_RADIUS_M = 300;

export interface ClusterEvent {
  sessionHash: string;
  type: EvtType;
  chainageM: number;
  t: number;
  accM: number;
  fleet: boolean;
}

export interface ScoreInput {
  road: Road;
  dir: Dir;
  anchorChainageM: number;
  originatorHash: string;
  /** recent events on the same road + direction (any position; filtered here) */
  events: ClusterEvent[];
  originatorAccM: number;
  originatorRate: number;
  originatorFleet: boolean;
  forceCollision?: boolean;
}

export interface ScoreContext { fog: boolean }

export interface ScoreResult {
  confidence: number;
  state: HazardState;
  reasons: Reason[];
  kind: HazardKind;
  radiusM: number;
  corroborations: number;
  echo: boolean;
}

export function band(confidence: number): HazardState {
  if (confidence < 40) return 'MONITOR';
  if (confidence < 65) return 'ADVISORY';
  if (confidence < 80) return 'CAUTION';
  return 'CRITICAL';
}

/** metres the event is BEHIND the anchor along the direction of travel (negative = ahead) */
export function behindM(road: Road, dir: Dir, anchorChainageM: number, chainageM: number): number {
  return progress(road, dir, anchorChainageM) - progress(road, dir, chainageM);
}

/** Hazard Echo: ≥3 distinct vehicles, each later in time AND further behind than the previous. */
export function detectEcho(points: { behind: number; t: number; session: string }[]): boolean {
  const firstBySession = new Map<string, { behind: number; t: number }>();
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    if (!firstBySession.has(p.session)) firstBySession.set(p.session, { behind: p.behind, t: p.t });
  }
  const seq = [...firstBySession.values()].sort((a, b) => a.t - b.t);
  // longest chain with strictly increasing time and behind (+50 m minimum step)
  const best = seq.map(() => 1);
  for (let i = 0; i < seq.length; i++) {
    for (let j = 0; j < i; j++) {
      if (seq[i].t > seq[j].t && seq[i].behind >= seq[j].behind + 50) best[i] = Math.max(best[i], best[j] + 1);
    }
  }
  return best.some((b) => b >= 3);
}

export function score(input: ScoreInput, ctx: ScoreContext, features: Feature[]): ScoreResult {
  const { road, dir, anchorChainageM, originatorHash } = input;
  const cluster = input.events
    .filter((e) => e.type !== 'RESUMED')
    .map((e) => ({ ...e, behind: behindM(road, dir, anchorChainageM, e.chainageM) }))
    .filter((e) => e.behind >= -CLUSTER_AHEAD_M && e.behind <= ECHO_BEHIND_M);

  const reasons: Reason[] = [];
  const add = (k: keyof typeof W | string, p: number) => reasons.push({ k, p });

  if (cluster.some((e) => e.type === 'BRAKE')) add('hard_decel', W.hard_decel);
  if (cluster.some((e) => e.type === 'STOPPED_BEACON' && e.sessionHash === originatorHash)) add('stationary', W.stationary);

  const others = new Set(
    cluster.filter((e) => e.sessionHash !== originatorHash && e.behind <= CORROBORATION_BEHIND_M).map((e) => e.sessionHash),
  );
  const corroborations = Math.min(others.size, 2);
  if (corroborations > 0) add('corroboration', W.corroboration * corroborations);

  const echo = detectEcho(cluster.map((e) => ({ behind: e.behind, t: e.t, session: e.sessionHash })));
  if (echo) add('echo', W.echo);
  if (ctx.fog) add('fog', W.fog);
  if (input.originatorFleet) add('fleet', W.fleet);
  if (input.originatorAccM > 50 && input.originatorAccM <= 100) add('gps_poor', W.gps_poor);
  if (featureNear(features, anchorChainageM, FEATURE_RADIUS_M)) add('known_feature', W.known_feature);
  if (input.originatorRate > 3) add('rate_limited', W.rate_limited);

  let raw = reasons.reduce((s, r) => s + r.p, 0);
  let confidence = Math.max(0, Math.min(100, raw));
  let kind: HazardKind = echo ? 'WAVE' : 'BRAKE';
  let state = band(confidence);
  if (input.forceCollision) {
    const p = 100 - confidence;
    if (p > 0) add('operator_collision', p);
    confidence = 100;
    kind = 'COLLISION';
    state = 'CRITICAL';
  }
  const radiusM = echo || input.forceCollision ? 2000 : 1000;
  return { confidence, state, reasons, kind, radiusM, corroborations, echo };
}
