// Shared message shapes (SPEC §4). Used by web + Lambdas.
import type { Dir, HazardState } from '../road/road';
export type { Dir, HazardState };

export type EvtType = 'BRAKE' | 'STOPPED_BEACON' | 'RESUMED';
export type HazardKind = 'BRAKE' | 'WAVE' | 'COLLISION';

export interface EvtMsg {
  v: 1;
  type: EvtType;
  eventId: string;
  session: string;
  road: string;
  dir: Dir;
  seg: number;
  chainageM: number;
  lat: number;
  lon: number;
  accM: number;
  speedBeforeKmh: number;
  speedAfterKmh: number;
  decelMs2: number;
  durationMs: number;
  fleet: boolean;
  demo: boolean;
  tClient: number;
}

export interface Reason { k: string; p: number }

export interface HzMsg {
  v: 1;
  hazardId: string;
  road: string;
  dir: Dir;
  seg: number;
  chainageM: number;
  kind: HazardKind;
  state: HazardState;
  confidence: number;
  reasons: Reason[];
  corroborations: number;
  radiusM: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  srcEventId: string;
  srcTClient: number;
  tLambdaIn: number;
  tLambdaOut: number;
}

export interface AckMsg {
  v: 1;
  hazardId: string;
  session: string;
  phase: 'WARN' | 'AFTER8S';
  gapM: number;
  speedKmh: number;
  /** additive field (not in SPEC §4): speed when warned, lets the ack aggregator decide "slowed" */
  speedAtWarnKmh?: number;
  tClient: number;
}

export type OpsCmdName = 'FOG_ON' | 'FOG_OFF' | 'MARK_COLLISION' | 'ESCALATE';
export interface OpsCmdMsg { pin: string; cmd: OpsCmdName; road: string; dir?: Dir; hazardId?: string }

/** Messages on bw/v1/ops/stream */
export type OpsStreamMsg =
  | { type: 'rejected'; reason: string; eventId?: string; evtType?: string; t: number }
  | { type: 'monitor'; hazardId: string; confidence: number; reasons: Reason[]; chainageM: number; dir: Dir; t: number }
  | { type: 'hazard'; hazard: HzMsg; warned: number; slowed: number; processingMs: number; t: number }
  | { type: 'cleared'; hazardId: string; why: 'RESUMED' | 'EXPIRED' | 'MONITOR'; t: number }
  | { type: 'ack'; hazardId: string; warned: number; slowed: number; t: number }
  | { type: 'context'; road: string; fog: boolean; t: number }
  | { type: 'opsResult'; cmd: string; ok: boolean; message: string; t: number };

export const TOPICS = {
  evt: (road: string, dir: Dir, seg: number) => `bw/v1/evt/${road}/${dir}/${seg}`,
  hz: (road: string, dir: Dir, seg: number) => `bw/v1/hz/${road}/${dir}/${seg}`,
  ack: (hazardId: string) => `bw/v1/ack/${hazardId}`,
  opsStream: 'bw/v1/ops/stream',
  opsCmd: 'bw/v1/opscmd',
};

/** MQTT topic filter match with + and # wildcards. */
export function topicMatches(filter: string, topic: string): boolean {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}
