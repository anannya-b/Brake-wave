import { describe, expect, test } from 'vitest';
import { YEW, FEATURES } from '../road/road';
import { score, band, type ClusterEvent, type ScoreInput } from './score';

const T = 1_000_000;
const ev = (session: string, type: ClusterEvent['type'], chainageM: number, dt = 0): ClusterEvent => ({ sessionHash: session, type, chainageM, t: T + dt, accM: 10, fleet: false });
const base = (events: ClusterEvent[], extra: Partial<ScoreInput> = {}): ScoreInput => ({
  road: YEW, dir: 'AGRA', anchorChainageM: 12000, originatorHash: 'A', events, originatorAccM: 10, originatorRate: 1, originatorFleet: false, ...extra,
});
const stop = [ev('A', 'BRAKE', 12000), ev('A', 'STOPPED_BEACON', 12000, 2000)];
const total = (r: { reasons: { p: number }[] }) => r.reasons.reduce((s, x) => s + x.p, 0);

describe('score() — worked examples from the guide', () => {
  test('hard brake alone (no stop yet) = 35 Monitor', () => {
    const r = score(base([ev('A', 'BRAKE', 12000)]), { fog: false }, FEATURES);
    expect(r.confidence).toBe(35);
    expect(r.state).toBe('MONITOR');
  });
  test('one car hard-stops, clear night: 35 + 20 = 55 Advisory', () => {
    const r = score(base(stop), { fog: false }, FEATURES);
    expect(r.confidence).toBe(55);
    expect(r.state).toBe('ADVISORY');
    expect(r.reasons.map((x) => x.k)).toEqual(['hard_decel', 'stationary']);
    expect(total(r)).toBe(55);
  });
  test('same, in fog: 65 Caution', () => {
    const r = score(base(stop), { fog: true }, FEATURES);
    expect(r.confidence).toBe(65);
    expect(r.state).toBe('CAUTION');
  });
  test('+ one follower slows (≤1 km behind): 85 Critical', () => {
    const r = score(base([...stop, ev('B', 'BRAKE', 11100, 5000)]), { fog: true }, FEATURES);
    expect(r.confidence).toBe(85);
    expect(r.state).toBe('CRITICAL');
    expect(r.corroborations).toBe(1);
  });
  test('hard stop at Jewar toll plaza: 35 + 20 − 30 = 25 Monitor', () => {
    const r = score(base([ev('A', 'BRAKE', 16900), ev('A', 'STOPPED_BEACON', 16900, 2000)], { anchorChainageM: 16900 }), { fog: false }, FEATURES);
    expect(r.confidence).toBe(25);
    expect(r.state).toBe('MONITOR');
    expect(r.reasons.find((x) => x.k === 'known_feature')?.p).toBe(-30);
  });
  test('fleet device in fog: 35 + 20 + 10 + 10 = 75 Caution', () => {
    const r = score(base(stop, { originatorFleet: true }), { fog: true }, FEATURES);
    expect(r.confidence).toBe(75);
    expect(r.state).toBe('CAUTION');
  });
  test('pothole never reaches the scorer (detector rejects <1.5 s spikes — see detector.test.ts); no events = 0 Monitor', () => {
    const r = score(base([]), { fog: false }, FEATURES);
    expect(r.confidence).toBe(0);
    expect(r.state).toBe('MONITOR');
  });
});

describe('score() — other signals', () => {
  test('corroboration caps at 2 vehicles and ignores vehicles > 1 km behind or ahead', () => {
    const r = score(base([...stop, ev('B', 'BRAKE', 11800), ev('C', 'BRAKE', 11500), ev('D', 'BRAKE', 11300), ev('E', 'BRAKE', 10500), ev('F', 'BRAKE', 12600)]), { fog: false }, FEATURES);
    expect(r.corroborations).toBe(2);
  });
  test('Hazard Echo: 3 slowdowns in backward sequence → WAVE, radius 2000', () => {
    const r = score(base([...stop, ev('B', 'BRAKE', 11500, 5000), ev('C', 'BRAKE', 11000, 9000)]), { fog: false }, FEATURES);
    expect(r.echo).toBe(true);
    expect(r.kind).toBe('WAVE');
    expect(r.radiusM).toBe(2000);
    expect(r.reasons.find((x) => x.k === 'echo')?.p).toBe(15);
    expect(r.confidence).toBe(100); // 35+20+40+15 = 110 clamped
  });
  test('no echo when the sequence runs forward', () => {
    const r = score(base([ev('C', 'BRAKE', 11000), ev('B', 'BRAKE', 11500, 3000), ev('A', 'BRAKE', 12000, 6000)]), { fog: false }, FEATURES);
    expect(r.echo).toBe(false);
  });
  test('poor GPS −15 and rate limit −25', () => {
    expect(score(base(stop, { originatorAccM: 80 }), { fog: false }, FEATURES).confidence).toBe(40);
    expect(score(base(stop, { originatorRate: 4 }), { fog: false }, FEATURES).confidence).toBe(30);
  });
  test('operator-confirmed collision forces CRITICAL', () => {
    const r = score(base(stop, { forceCollision: true }), { fog: false }, FEATURES);
    expect(r.state).toBe('CRITICAL');
    expect(r.kind).toBe('COLLISION');
  });
  test('bands', () => {
    expect([0, 39, 40, 64, 65, 79, 80, 100].map(band)).toEqual(['MONITOR', 'MONITOR', 'ADVISORY', 'ADVISORY', 'CAUTION', 'CAUTION', 'CRITICAL', 'CRITICAL']);
  });
});
