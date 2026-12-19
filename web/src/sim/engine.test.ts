import { describe, expect, test } from 'vitest';
import { SimEngine, fogSafeSpeed, mulberry32 } from './engine';

const run = (p: Partial<ConstructorParameters<typeof SimEngine>[0]>) =>
  new SimEngine({ seed: 42, visibilityM: 50, equippedPct: 100, latencyMs: 600, brakeWave: false, ...p }).run(90);

describe('simulator (IDM + fog perception)', () => {
  test('seeded RNG is deterministic', () => {
    const a = mulberry32(5), b = mulberry32(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
  test('same seed → identical result (re-run same seed)', () => {
    expect(run({})).toEqual(run({}));
  });
  test('no collisions at 300 m visibility with Brake Wave Off', () => {
    expect(run({ visibilityM: 300 }).collisions).toBe(0);
  });
  test('collisions at 50 m visibility with Brake Wave Off', () => {
    for (const seed of [1, 7, 42, 2026]) expect(run({ seed }).collisions).toBeGreaterThan(0);
  });
  test('fewer collisions with Brake Wave On at 100 % equipped (50 m visibility)', () => {
    for (const seed of [1, 7, 42, 2026]) {
      const off = run({ seed });
      const on = run({ seed, brakeWave: true });
      expect(on.collisions).toBeLessThan(off.collisions);
      expect(on.warned).toBeGreaterThan(0);
      expect(on.avgLeadTimeS).not.toBeNull();
    }
  });
  test('partial adoption (50 %) still helps vs Off at 30 m visibility', () => {
    for (const seed of [1, 42]) {
      expect(run({ seed, visibilityM: 30, brakeWave: true, equippedPct: 50 }).collisions).toBeLessThan(run({ seed, visibilityM: 30 }).collisions);
    }
  });
  test('fog-safe speed is below free speed in dense fog and capped in clear air', () => {
    expect(fogSafeSpeed(50)).toBeLessThan(20);
    expect(fogSafeSpeed(300)).toBeCloseTo(22.2);
  });
});
