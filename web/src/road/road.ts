// Road model — pure TypeScript, shared by the web app and the Lambdas (bundled by esbuild).
import yew from './yew.json';
import featuresJson from './features.json';

export type Dir = 'AGRA' | 'NOIDA';
export type FeatureType = 'TOLL' | 'BUMP' | 'CURVE';
export interface Feature { type: FeatureType; chainageM: number; name: string }
export interface RoadJson { id: string; lengthM: number; points: [number, number][]; source?: string }

export interface Road {
  id: string;
  lengthM: number;
  points: [number, number][];
  /** local metric coordinates (x east, y north) of each point */
  xy: [number, number][];
  /** cumulative chainage at each point */
  cum: number[];
  lat0: number;
  lon0: number;
}

export const SEGMENT_M = 500;
export const MAX_OFFSET_M = 40;
const R = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function buildRoad(j: RoadJson): Road {
  const lat0 = j.points.reduce((s, p) => s + p[0], 0) / j.points.length;
  const lon0 = j.points.reduce((s, p) => s + p[1], 0) / j.points.length;
  const kx = R * Math.cos(toRad(lat0));
  const xy = j.points.map(([la, lo]) => [toRad(lo - lon0) * kx, toRad(la - lat0) * R] as [number, number]);
  const cum = [0];
  for (let i = 1; i < xy.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  }
  return { id: j.id, lengthM: cum[cum.length - 1], points: j.points, xy, cum, lat0, lon0 };
}

export const YEW: Road = buildRoad(yew as RoadJson);
export const FEATURES: Feature[] = featuresJson as Feature[];

function toXY(road: Road, lat: number, lon: number): [number, number] {
  const kx = R * Math.cos(toRad(road.lat0));
  return [toRad(lon - road.lon0) * kx, toRad(lat - road.lat0) * R];
}

export interface Projection { chainageM: number; offsetM: number; index: number; onRoad: boolean }

/** Project a lat/lon onto the polyline. onRoad=false if perpendicular distance > 40 m. */
export function project(road: Road, lat: number, lon: number): Projection {
  const [px, py] = toXY(road, lat, lon);
  let best = { d: Infinity, ch: 0, i: 0 };
  for (let i = 0; i < road.xy.length - 1; i++) {
    const [ax, ay] = road.xy[i];
    const [bx, by] = road.xy[i + 1];
    const dx = bx - ax, dy = by - ay;
    const L2 = dx * dx + dy * dy || 1e-9;
    let t = ((px - ax) * dx + (py - ay) * dy) / L2;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + t * dx, qy = ay + t * dy;
    const d = Math.hypot(px - qx, py - qy);
    if (d < best.d) best = { d, ch: road.cum[i] + t * Math.sqrt(L2), i };
  }
  return { chainageM: best.ch, offsetM: best.d, index: best.i, onRoad: best.d <= MAX_OFFSET_M };
}

function indexAt(road: Road, chainageM: number): number {
  const c = Math.max(0, Math.min(road.lengthM, chainageM));
  let lo = 0, hi = road.cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (road.cum[mid] <= c) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** lat/lon of a chainage on the polyline */
export function pointAt(road: Road, chainageM: number): [number, number] {
  const c = Math.max(0, Math.min(road.lengthM, chainageM));
  const i = indexAt(road, c);
  const segLen = road.cum[i + 1] - road.cum[i] || 1e-9;
  const t = (c - road.cum[i]) / segLen;
  const [a, b] = [road.points[i], road.points[i + 1]];
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

/** Compass bearing (deg, 0 = north, clockwise) of the polyline at a chainage, in AGRA direction. */
export function bearingAt(road: Road, chainageM: number): number {
  const i = indexAt(road, chainageM);
  const [ax, ay] = road.xy[i];
  const [bx, by] = road.xy[i + 1];
  return (toDeg(Math.atan2(bx - ax, by - ay)) + 360) % 360;
}

export function angleDiff(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360 + 540) % 360 - 180);
  return d;
}

/**
 * Direction of travel: heading within ±30° of the local bearing → AGRA, of bearing+180 → NOIDA;
 * otherwise the sign of chainage change over the last fixes; otherwise null (unknown → no events, no warnings).
 */
export function directionOf(road: Road, chainageM: number, headingDeg: number | null | undefined, recentChainages: number[] = []): Dir | null {
  if (headingDeg != null && !Number.isNaN(headingDeg)) {
    const b = bearingAt(road, chainageM);
    if (angleDiff(headingDeg, b) <= 30) return 'AGRA';
    if (angleDiff(headingDeg, (b + 180) % 360) <= 30) return 'NOIDA';
  }
  const last = recentChainages.slice(-3);
  if (last.length >= 2) {
    const delta = last[last.length - 1] - last[0];
    if (delta > 5) return 'AGRA';
    if (delta < -5) return 'NOIDA';
  }
  return null;
}

/** Progress along the direction of travel. */
export function progress(road: Road, dir: Dir, chainageM: number): number {
  return dir === 'AGRA' ? chainageM : road.lengthM - chainageM;
}

export function segOf(chainageM: number): number {
  return Math.floor(Math.max(0, chainageM) / SEGMENT_M);
}

/** Segments a phone subscribes to: own seg + 4 ahead in its direction. */
export function segmentsAhead(road: Road, dir: Dir, chainageM: number): number[] {
  const s = segOf(chainageM);
  const maxSeg = segOf(road.lengthM);
  const out: number[] = [];
  for (let k = 0; k <= 4; k++) {
    const v = dir === 'AGRA' ? s + k : s - k;
    if (v >= 0 && v <= maxSeg) out.push(v);
  }
  return out;
}

export function featureNear(features: Feature[], chainageM: number, withinM = 300): Feature | null {
  let best: Feature | null = null;
  for (const f of features) {
    const d = Math.abs(f.chainageM - chainageM);
    if (d <= withinM && (!best || d < Math.abs(best.chainageM - chainageM))) best = f;
  }
  return best;
}

// ---- Demo presets (virtual positions used by the live demo) ----
export type PresetId = 'A' | 'B' | 'C' | 'D';
export interface Preset { id: PresetId; chainageM: number; dir: Dir; speedKmh: number; label: string }
export const PRESETS: Record<PresetId, Preset> = {
  A: { id: 'A', chainageM: 12000, dir: 'AGRA', speedKmh: 70, label: 'A — brakes (km 12.0, to Agra)' },
  B: { id: 'B', chainageM: 11100, dir: 'AGRA', speedKmh: 70, label: 'B — 900 m behind A (must warn)' },
  C: { id: 'C', chainageM: 12000, dir: 'NOIDA', speedKmh: 70, label: 'C — opposite side (must stay silent)' },
  D: { id: 'D', chainageM: 12500, dir: 'AGRA', speedKmh: 70, label: 'D — 500 m ahead of A (must stay silent)' },
};

// ---- Receiver qualify function (§8c) ----
export type HazardState = 'MONITOR' | 'ADVISORY' | 'CAUTION' | 'CRITICAL';
export interface QualifyHazard { road: string; dir: Dir; chainageM: number; radiusM: number; state: HazardState; expiresAt: number }
export interface Me { road: string; dir: Dir | null; chainageM: number; speedKmh: number }
export type QualifyReason = 'ok' | 'expired' | 'other_road' | 'unknown_dir' | 'opposite_direction' | 'behind_or_too_close' | 'beyond_radius' | 'too_slow' | 'too_far_in_time';
export interface QualifyResult { ok: boolean; gapM: number; reason: QualifyReason }

export const REASON_TEXT: Record<QualifyReason, string> = {
  ok: 'On your path — warning',
  expired: 'Expired',
  other_road: 'Different road',
  unknown_dir: 'Your direction is unknown',
  opposite_direction: 'Not on your path — opposite carriageway',
  behind_or_too_close: 'Not on your path — hazard is behind you',
  beyond_radius: 'Too far ahead (outside warning radius)',
  too_slow: 'You are below 20 km/h — staying quiet',
  too_far_in_time: 'More than 90 s away at your speed',
};

export function qualify(road: Road, h: QualifyHazard, me: Me, now: number): QualifyResult {
  if (!(h.expiresAt > now)) return { ok: false, gapM: NaN, reason: 'expired' };
  if (h.road !== me.road) return { ok: false, gapM: NaN, reason: 'other_road' };
  if (!me.dir) return { ok: false, gapM: NaN, reason: 'unknown_dir' };
  if (h.dir !== me.dir) return { ok: false, gapM: NaN, reason: 'opposite_direction' };
  const gap = progress(road, me.dir, h.chainageM) - progress(road, me.dir, me.chainageM);
  if (gap < 100) return { ok: false, gapM: gap, reason: 'behind_or_too_close' };
  if (gap > h.radiusM) return { ok: false, gapM: gap, reason: 'beyond_radius' };
  if (me.speedKmh < 20) return { ok: false, gapM: gap, reason: 'too_slow' };
  const ms = Math.max(me.speedKmh / 3.6, 1);
  if (h.state !== 'CRITICAL' && gap / ms > 90) return { ok: false, gapM: gap, reason: 'too_far_in_time' };
  return { ok: true, gapM: gap, reason: 'ok' };
}

export const BUCKETS = [2000, 1500, 1000, 800, 600, 400, 200] as const;
/** Largest announcement bucket ≤ gap (null if gap < 200). */
export function bucketFor(gapM: number): number | null {
  for (const b of BUCKETS) if (b <= gapM) return b;
  return gapM >= 100 ? 200 : null;
}
