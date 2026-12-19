// Sentinel verifier — storage-agnostic. The SAME code runs in the AWS Lambda (DynamoDB store,
// IoT data-plane publish) and in the browser "Local demo mode" (localStorage store, BroadcastChannel publish).
import { project, segOf, type Dir, type Feature, type Road } from '../road/road';
import { score, behindM, ECHO_BEHIND_M, type ClusterEvent } from './score';
import { TOPICS, type AckMsg, type EvtMsg, type HzMsg, type OpsCmdMsg, type OpsStreamMsg } from './types';

export const HAZARD_TTL_MS = 90_000;
export const COLLISION_TTL_MS = 300_000;
export const CLUSTER_WINDOW_MS = 60_000;
export const MATCH_RADIUS_M = 300;

export interface StoredEvent extends ClusterEvent {
  pk: string; // `${road}#${dir}`
  sk: string; // `${tIot}#${eventId}`
  eventId: string;
  speedBeforeKmh: number;
  speedAfterKmh: number;
  ttl: number; // epoch seconds
}

export interface HazardRecord extends HzMsg {
  roadDir: string;
  /** sha256(session+salt) of the originator. Stored, NEVER published. */
  srcSession: string;
  originatorAccM: number;
  originatorFleet: boolean;
  forceCollision: boolean;
  warned: number;
  slowed: number;
  published: boolean;
  cleared: boolean;
  ttl: number;
}

export interface SentinelStore {
  incrRate(sessionHash: string, bucket: number, ttl: number): Promise<number>;
  getRate(sessionHash: string, bucket: number): Promise<number>;
  putEvent(e: StoredEvent): Promise<void>;
  eventsSince(roadDir: string, sinceT: number): Promise<StoredEvent[]>;
  hazardsByRoadDir(roadDir: string): Promise<HazardRecord[]>;
  getHazard(id: string): Promise<HazardRecord | null>;
  putHazard(h: HazardRecord): Promise<void>;
  addAckCounts(id: string, warned: number, slowed: number): Promise<{ warned: number; slowed: number } | null>;
  getContext(road: string): Promise<{ fog: boolean }>;
  setContext(road: string, fog: boolean, now: number): Promise<void>;
}

export interface Deps {
  store: SentinelStore;
  /** payload null = empty payload (clears a retained message) */
  publish(topic: string, payload: object | null, retain: boolean): Promise<void>;
  hash(s: string): Promise<string>;
  now(): number;
  uuid(): string;
  salt: string;
  road: Road;
  features: Feature[];
  opsPin: string;
  metric?(name: string, value: number, unit: 'Milliseconds' | 'Count' | 'None', dims?: Record<string, string>): void;
  log?(...a: unknown[]): void;
}

const DIRS: Dir[] = ['AGRA', 'NOIDA'];
const TYPES = ['BRAKE', 'STOPPED_BEACON', 'RESUMED'];
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export type ValidationResult = { ok: true; evt: EvtMsg; chainageM: number } | { ok: false; reason: string };

/** Gates (SPEC §8a). Returns the road-matched chainage computed server-side from lat/lon. */
export function validateEvt(raw: any, road: Road, now: number): ValidationResult {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'bad_payload' };
  if (raw.v !== 1) return { ok: false, reason: 'bad_version' };
  if (!TYPES.includes(raw.type)) return { ok: false, reason: 'bad_type' };
  if (typeof raw.eventId !== 'string' || typeof raw.session !== 'string' || !raw.session) return { ok: false, reason: 'bad_ids' };
  if (raw.road !== road.id) return { ok: false, reason: 'unknown_road' };
  if (!DIRS.includes(raw.dir)) return { ok: false, reason: 'bad_direction' };
  if (!isNum(raw.accM) || raw.accM < 0) return { ok: false, reason: 'bad_accuracy' };
  if (raw.accM > 100) return { ok: false, reason: 'gps_accuracy_over_100m' };
  if (!isNum(raw.lat) || !isNum(raw.lon)) return { ok: false, reason: 'bad_position' };
  const p = project(road, raw.lat, raw.lon);
  if (!p.onRoad) return { ok: false, reason: 'not_on_road_40m' };
  if (!isNum(raw.tClient)) return { ok: false, reason: 'bad_timestamp' };
  if (raw.tClient < now - 10_000) return { ok: false, reason: 'timestamp_too_old' };
  if (raw.tClient > now + 2_000) return { ok: false, reason: 'timestamp_in_future' };
  for (const k of ['speedBeforeKmh', 'speedAfterKmh']) {
    if (!isNum(raw[k]) || raw[k] < 0 || raw[k] > 180) return { ok: false, reason: 'impossible_speed' };
  }
  if (!isNum(raw.decelMs2) || raw.decelMs2 < 0 || raw.decelMs2 > 12) return { ok: false, reason: 'impossible_decel' };
  return { ok: true, evt: raw as EvtMsg, chainageM: p.chainageM };
}

export function toHzMsg(h: HazardRecord): HzMsg {
  return {
    v: 1, hazardId: h.hazardId, road: h.road, dir: h.dir, seg: h.seg, chainageM: Math.round(h.chainageM), kind: h.kind,
    state: h.state, confidence: h.confidence, reasons: h.reasons, corroborations: h.corroborations, radiusM: h.radiusM,
    createdAt: h.createdAt, updatedAt: h.updatedAt, expiresAt: h.expiresAt, srcEventId: h.srcEventId,
    srcTClient: h.srcTClient, tLambdaIn: h.tLambdaIn, tLambdaOut: h.tLambdaOut,
  };
}

const ops = (deps: Deps, m: OpsStreamMsg) => deps.publish(TOPICS.opsStream, m, false);

async function clearHazard(h: HazardRecord, why: 'RESUMED' | 'EXPIRED' | 'MONITOR', deps: Deps) {
  const now = deps.now();
  await deps.publish(TOPICS.hz(h.road, h.dir, h.seg), null, true);
  h.cleared = why !== 'MONITOR';
  h.published = false;
  h.updatedAt = now;
  await deps.store.putHazard(h);
  await ops(deps, { type: 'cleared', hazardId: h.hazardId, why, t: now });
}

/** Clear (retained empty publish) every hazard on road/dir whose expiresAt has passed. */
export async function sweepExpired(road: string, dir: Dir, deps: Deps): Promise<number> {
  const now = deps.now();
  const hs = await deps.store.hazardsByRoadDir(`${road}#${dir}`);
  let n = 0;
  for (const h of hs) {
    if (!h.cleared && h.expiresAt <= now) {
      await clearHazard(h, 'EXPIRED', deps);
      n++;
    }
  }
  return n;
}

const active = (h: HazardRecord, now: number) => !h.cleared && h.expiresAt > now;

/** Re-score a hazard from stored events + context, save it and (re)publish or clear. */
export async function rescore(h: HazardRecord, deps: Deps, src: { eventId: string; tClient: number } | null, tIn: number, extendTtl: boolean) {
  const now = deps.now();
  const since = Math.min(now - CLUSTER_WINDOW_MS, h.createdAt - CLUSTER_WINDOW_MS);
  const events = await deps.store.eventsSince(h.roadDir, since);
  const ctx = await deps.store.getContext(h.road);
  const rate = await deps.store.getRate(h.srcSession, Math.floor(now / 600_000));
  const r = score(
    {
      road: deps.road, dir: h.dir, anchorChainageM: h.chainageM, originatorHash: h.srcSession, events,
      originatorAccM: h.originatorAccM, originatorRate: rate, originatorFleet: h.originatorFleet, forceCollision: h.forceCollision,
    },
    ctx,
    deps.features,
  );
  h.confidence = r.confidence;
  h.state = r.state;
  h.reasons = r.reasons;
  h.kind = r.kind;
  h.radiusM = r.radiusM;
  h.corroborations = r.corroborations;
  h.updatedAt = now;
  if (extendTtl) h.expiresAt = now + (h.forceCollision ? COLLISION_TTL_MS : HAZARD_TTL_MS);
  if (src) { h.srcEventId = src.eventId; h.srcTClient = src.tClient; }
  h.tLambdaIn = tIn;
  h.tLambdaOut = deps.now();
  h.ttl = Math.floor(now / 1000) + 3600;

  if (h.state !== 'MONITOR') {
    h.published = true;
    await deps.store.putHazard(h);
    await deps.publish(TOPICS.hz(h.road, h.dir, h.seg), toHzMsg(h), true);
    await ops(deps, { type: 'hazard', hazard: toHzMsg(h), warned: h.warned, slowed: h.slowed, processingMs: h.tLambdaOut - tIn, t: now });
  } else {
    const wasPublished = h.published;
    await deps.store.putHazard(h);
    if (wasPublished) await clearHazard(h, 'MONITOR', deps);
    await ops(deps, { type: 'monitor', hazardId: h.hazardId, confidence: h.confidence, reasons: h.reasons, chainageM: Math.round(h.chainageM), dir: h.dir, t: now });
  }
  deps.metric?.('Confidence', r.confidence, 'None');
  deps.metric?.('State_' + r.state, 1, 'Count');
  return r;
}

export interface ProcessResult { status: 'rejected' | 'cleared' | 'scored' | 'ignored'; reason?: string; hazardId?: string; state?: string; confidence?: number }

export async function processEvent(raw: unknown, deps: Deps): Promise<ProcessResult> {
  const t0 = deps.now();
  const v = validateEvt(raw, deps.road, t0);
  if (!v.ok) {
    const r: any = raw ?? {};
    await ops(deps, { type: 'rejected', reason: v.reason, eventId: typeof r.eventId === 'string' ? r.eventId : undefined, evtType: r.type, t: t0 });
    deps.metric?.('Rejected', 1, 'Count');
    return { status: 'rejected', reason: v.reason };
  }
  const e = v.evt;
  const chainageM = v.chainageM;
  const roadDir = `${e.road}#${e.dir}`;
  const sessionHash = await deps.hash(e.session + deps.salt);
  const bucket = Math.floor(t0 / 600_000);
  const ttl = Math.floor(t0 / 1000) + 3600;
  // Rate counter counts BRAKE events only (beacons are periodic by design).
  if (e.type === 'BRAKE') await deps.store.incrRate(sessionHash, bucket, ttl);

  // Store the event; lat/lon are NOT stored (discarded after road matching).
  await deps.store.putEvent({
    pk: roadDir, sk: `${t0}#${e.eventId}`, eventId: e.eventId, sessionHash, type: e.type, chainageM, t: t0,
    accM: e.accM, fleet: !!e.fleet, speedBeforeKmh: e.speedBeforeKmh, speedAfterKmh: e.speedAfterKmh, ttl,
  });

  await sweepExpired(e.road, e.dir, deps);
  const all = await deps.store.hazardsByRoadDir(roadDir);
  const live = all.filter((h) => active(h, t0));

  if (e.type === 'RESUMED') {
    const mine = live.filter((h) => h.srcSession === sessionHash);
    for (const h of mine) await clearHazard(h, 'RESUMED', deps);
    deps.metric?.('ProcessingMs', deps.now() - t0, 'Milliseconds');
    return { status: mine.length ? 'cleared' : 'ignored', hazardId: mine[0]?.hazardId };
  }

  // Attach to nearest active hazard within 300 m, else create a new one anchored at this event.
  let h: HazardRecord | null = null;
  let bestD = Infinity;
  for (const x of live) {
    const d = Math.abs(x.chainageM - chainageM);
    if (d <= MATCH_RADIUS_M && d < bestD) { h = x; bestD = d; }
  }
  if (!h) {
    h = {
      v: 1, hazardId: 'hz_' + deps.uuid().replace(/-/g, '').slice(0, 16), road: e.road, dir: e.dir, seg: segOf(chainageM),
      chainageM, kind: 'BRAKE', state: 'MONITOR', confidence: 0, reasons: [], corroborations: 0, radiusM: 1000,
      createdAt: t0, updatedAt: t0, expiresAt: t0 + HAZARD_TTL_MS, srcEventId: e.eventId, srcTClient: e.tClient,
      tLambdaIn: t0, tLambdaOut: t0, roadDir, srcSession: sessionHash, originatorAccM: e.accM, originatorFleet: !!e.fleet,
      forceCollision: false, warned: 0, slowed: 0, published: false, cleared: false, ttl,
    };
  } else if (h.srcSession === sessionHash) {
    h.originatorAccM = e.accM;
  }
  const r = await rescore(h, deps, { eventId: e.eventId, tClient: e.tClient }, t0, true);

  // This event may also corroborate (≤1 km) or echo (≤2 km) other active hazards AHEAD of it.
  for (const other of live) {
    if (other.hazardId === h.hazardId) continue;
    const b = behindM(deps.road, e.dir, other.chainageM, chainageM);
    if (b >= 0 && b <= ECHO_BEHIND_M) await rescore(other, deps, { eventId: e.eventId, tClient: e.tClient }, t0, true);
  }
  deps.metric?.('ProcessingMs', deps.now() - t0, 'Milliseconds');
  return { status: 'scored', hazardId: h.hazardId, state: r.state, confidence: r.confidence };
}

export async function processAck(raw: any, deps: Deps, hazardIdFromTopic?: string) {
  const hazardId = typeof raw?.hazardId === 'string' ? raw.hazardId : hazardIdFromTopic;
  if (!hazardId || (raw?.phase !== 'WARN' && raw?.phase !== 'AFTER8S')) return null;
  const a = raw as AckMsg;
  let warned = 0, slowed = 0;
  if (a.phase === 'WARN') warned = 1;
  else if (isNum(a.speedAtWarnKmh) && isNum(a.speedKmh) && a.speedAtWarnKmh - a.speedKmh >= 10) slowed = 1;
  const res = await deps.store.addAckCounts(hazardId, warned, slowed);
  if (res) await ops(deps, { type: 'ack', hazardId, warned: res.warned, slowed: res.slowed, t: deps.now() });
  return res;
}

export async function processOpsCmd(raw: any, deps: Deps) {
  const now = deps.now();
  const reply = (cmd: string, ok: boolean, message: string) => ops(deps, { type: 'opsResult', cmd, ok, message, t: now });
  const c = raw as OpsCmdMsg;
  if (!c || typeof c.pin !== 'string' || c.pin !== deps.opsPin) {
    await reply(String(c?.cmd ?? '?'), false, 'Wrong PIN');
    return { ok: false };
  }
  const road = c.road || deps.road.id;
  switch (c.cmd) {
    case 'FOG_ON':
    case 'FOG_OFF': {
      const fog = c.cmd === 'FOG_ON';
      await deps.store.setContext(road, fog, now);
      await ops(deps, { type: 'context', road, fog, t: now });
      for (const dir of DIRS) {
        const hs = (await deps.store.hazardsByRoadDir(`${road}#${dir}`)).filter((h) => active(h, now));
        for (const h of hs) await rescore(h, deps, null, now, false);
      }
      await reply(c.cmd, true, fog ? 'Low visibility ON for ' + road : 'Low visibility OFF for ' + road);
      return { ok: true };
    }
    case 'MARK_COLLISION': {
      const h = c.hazardId ? await deps.store.getHazard(c.hazardId) : null;
      if (!h || !active(h, now)) { await reply(c.cmd, false, 'Hazard not found or expired'); return { ok: false }; }
      h.forceCollision = true;
      await rescore(h, deps, null, now, true);
      await reply(c.cmd, true, `Collision confirmed on ${h.hazardId} — CRITICAL`);
      return { ok: true };
    }
    case 'ESCALATE':
      deps.log?.('ESCALATE (logged only, not sent)', c.hazardId);
      await reply(c.cmd, true, 'Logged — not sent in prototype');
      return { ok: true };
    default:
      await reply(String(c.cmd), false, 'Unknown command');
      return { ok: false };
  }
}
