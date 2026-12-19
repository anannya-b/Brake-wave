import { describe, expect, test } from 'vitest';
import { DetectorCore, type DetectorEvent, type Fix } from './detectorCore';

const fix = (t: number, speedKmh: number, accM = 8): Fix => ({ t, speedKmh, accM, heading: 150, lat: 28.2, lon: 77.57 });
function drive(speeds: [number, number][], opts: { accM?: number; motion?: [number, number, number][] } = {}) {
  const out: DetectorEvent[] = [];
  const d = new DetectorCore((e) => out.push(e));
  const all = [
    ...speeds.map(([t, s]) => ({ t, kind: 'fix' as const, s })),
    ...(opts.motion ?? []).map(([t, a, r]) => ({ t, kind: 'm' as const, a, r })),
  ].sort((x, y) => x.t - y.t);
  for (const x of all) x.kind === 'fix' ? d.pushFix(fix(x.t, x.s, opts.accM)) : d.pushMotion({ t: x.t, accelMs2: x.a, rotDegS: x.r });
  return { out, d };
}
const cruise = (from: number, to: number, kmh: number): [number, number][] => {
  const r: [number, number][] = [];
  for (let t = from; t <= to; t += 1000) r.push([t, kmh]);
  return r;
};

describe('on-device brake detector', () => {
  test('hard stop 78 → 6 km/h over ~2.6 s fires BRAKE, then beacon after 5 s, then RESUMED', () => {
    const speeds = [...cruise(0, 5000, 78), [6000, 50], [7000, 25], [8000, 6], ...cruise(9000, 23000, 3), ...cruise(24000, 26000, 40)] as [number, number][];
    const { out } = drive(speeds);
    expect(out.map((e) => e.type)).toEqual(['BRAKE', 'STOPPED_BEACON', 'STOPPED_BEACON', 'RESUMED']);
    const b = out[0];
    expect(b.type === 'BRAKE' && b.info.speedBeforeKmh).toBe(78);
  });
  test('pothole / bump: <1.5 s accel spike with no speed drop never becomes an event', () => {
    const { out } = drive(cruise(0, 10000, 70), { motion: [[4000, 9, 20], [4200, 11, 30], [4400, 8, 20], [4600, 0.2, 5]] });
    expect(out).toHaveLength(0);
  });
  test('gentle slowdown (drop < 30 km/h) is ignored', () => {
    const { out } = drive([...cruise(0, 4000, 70), [5000, 60], [6000, 50], [7000, 45]]);
    expect(out).toHaveLength(0);
  });
  test('slow start speed (< 40 km/h) is ignored', () => {
    const { out } = drive([...cruise(0, 4000, 35), [5000, 20], [6000, 3]]);
    expect(out).toHaveLength(0);
  });
  test('poor GPS (accM 60) suppresses events', () => {
    const { out } = drive([...cruise(0, 4000, 78), [5000, 50], [6000, 25], [7000, 6]], { accM: 60 });
    expect(out).toHaveLength(0);
  });
  test('phone handling (rotation > 200°/s) suppresses for 2 s', () => {
    const { out } = drive([...cruise(0, 4000, 78), [5000, 50], [6000, 25], [7000, 6]], { motion: [[4900, 3, 350], [6800, 3, 350]] });
    expect(out).toHaveLength(0);
  });
});
