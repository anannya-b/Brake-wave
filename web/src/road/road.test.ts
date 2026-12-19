import { describe, expect, test } from 'vitest';
import {
  YEW, FEATURES, PRESETS, project, pointAt, bearingAt, directionOf, progress, segOf, segmentsAhead,
  featureNear, qualify, bucketFor, type QualifyHazard,
} from './road';

describe('road model', () => {
  test('polyline is ~20 km', () => {
    expect(YEW.lengthM).toBeGreaterThan(19900);
    expect(YEW.lengthM).toBeLessThan(20100);
  });
  test('projection round-trips chainage', () => {
    for (const c of [0, 500, 6123, 12000, 17000, 19999]) {
      const [lat, lon] = pointAt(YEW, c);
      const p = project(YEW, lat, lon);
      expect(Math.abs(p.chainageM - c)).toBeLessThan(1);
      expect(p.onRoad).toBe(true);
    }
  });
  test('points > 40 m off the road are rejected', () => {
    const [lat, lon] = pointAt(YEW, 12000);
    // shift ~100 m east
    const far = project(YEW, lat, lon + 100 / (111320 * Math.cos((lat * Math.PI) / 180)));
    expect(far.onRoad).toBe(false);
    const near = project(YEW, lat, lon + 20 / (111320 * Math.cos((lat * Math.PI) / 180)));
    expect(near.offsetM).toBeLessThan(40);
  });
  test('direction from heading', () => {
    const b = bearingAt(YEW, 12000);
    expect(directionOf(YEW, 12000, b + 10)).toBe('AGRA');
    expect(directionOf(YEW, 12000, (b + 180 - 20 + 360) % 360)).toBe('NOIDA');
    expect(directionOf(YEW, 12000, (b + 90) % 360)).toBe(null);
    expect(directionOf(YEW, 12000, null, [100, 120, 150])).toBe('AGRA');
    expect(directionOf(YEW, 12000, null, [150, 120, 100])).toBe('NOIDA');
    expect(directionOf(YEW, 12000, null, [100])).toBe(null);
  });
  test('progress, segment, subscriptions', () => {
    expect(progress(YEW, 'AGRA', 12000)).toBe(12000);
    expect(progress(YEW, 'NOIDA', 12000)).toBeCloseTo(YEW.lengthM - 12000);
    expect(segOf(12000)).toBe(24);
    expect(segOf(11100)).toBe(22);
    expect(segmentsAhead(YEW, 'AGRA', 11100)).toEqual([22, 23, 24, 25, 26]);
    expect(segmentsAhead(YEW, 'NOIDA', 12000)).toEqual([24, 23, 22, 21, 20]);
  });
  test('features lookup', () => {
    expect(featureNear(FEATURES, 16800)?.type).toBe('TOLL');
    expect(featureNear(FEATURES, 12000)).toBe(null);
  });
  test('demo presets', () => {
    expect(PRESETS.B.chainageM).toBe(PRESETS.A.chainageM - 900);
    expect(PRESETS.D.chainageM).toBe(PRESETS.A.chainageM + 500);
    expect(PRESETS.C.dir).toBe('NOIDA');
  });
});

describe('receiver qualify (§8c)', () => {
  const now = 1_000_000;
  const hz: QualifyHazard = { road: 'YEW', dir: 'AGRA', chainageM: 12000, radiusM: 1000, state: 'ADVISORY', expiresAt: now + 60_000 };
  const me = (id: 'A' | 'B' | 'C' | 'D', speedKmh = 70) => ({ road: 'YEW', dir: PRESETS[id].dir, chainageM: PRESETS[id].chainageM, speedKmh });
  test('B (900 m behind, same dir) qualifies', () => {
    const r = qualify(YEW, hz, me('B'), now);
    expect(r.ok).toBe(true);
    expect(r.gapM).toBe(900);
  });
  test('A (at the hazard), C (opposite) and D (ahead) never qualify', () => {
    expect(qualify(YEW, hz, me('A'), now).reason).toBe('behind_or_too_close');
    expect(qualify(YEW, hz, me('C'), now).reason).toBe('opposite_direction');
    expect(qualify(YEW, hz, me('D'), now).reason).toBe('behind_or_too_close');
  });
  test('speed, radius, time and expiry rules', () => {
    expect(qualify(YEW, hz, me('B', 15), now).reason).toBe('too_slow');
    expect(qualify(YEW, hz, { ...me('B'), chainageM: 10500 }, now).reason).toBe('beyond_radius');
    expect(qualify(YEW, { ...hz, radiusM: 2000 }, { ...me('B', 25), chainageM: 10000 }, now).reason).toBe('too_far_in_time');
    expect(qualify(YEW, { ...hz, radiusM: 2000, state: 'CRITICAL' }, { ...me('B', 25), chainageM: 10000 }, now).ok).toBe(true);
    expect(qualify(YEW, { ...hz, expiresAt: now - 1 }, me('B'), now).reason).toBe('expired');
    expect(qualify(YEW, hz, { ...me('B'), dir: null }, now).reason).toBe('unknown_dir');
  });
  test('NOIDA direction mirrors AGRA', () => {
    const h = { ...hz, dir: 'NOIDA' as const };
    expect(qualify(YEW, h, { road: 'YEW', dir: 'NOIDA', chainageM: 12900, speedKmh: 70 }, now).ok).toBe(true);
    expect(qualify(YEW, h, { road: 'YEW', dir: 'NOIDA', chainageM: 11100, speedKmh: 70 }, now).ok).toBe(false);
  });
  test('announcement buckets', () => {
    expect(bucketFor(900)).toBe(800);
    expect(bucketFor(2500)).toBe(2000);
    expect(bucketFor(150)).toBe(200);
    expect(bucketFor(50)).toBe(null);
  });
});
