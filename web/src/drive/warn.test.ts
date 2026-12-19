import { describe, expect, test } from 'vitest';
import { WarnEngine } from './warn';
import type { HzMsg } from '../sentinel/types';

const now = 1_000_000;
const hz = (p: Partial<HzMsg> = {}): HzMsg => ({
  v: 1, hazardId: 'hz_1', road: 'YEW', dir: 'AGRA', seg: 24, chainageM: 12000, kind: 'BRAKE', state: 'CAUTION', confidence: 65,
  reasons: [], corroborations: 0, radiusM: 1000, createdAt: now, updatedAt: now, expiresAt: now + 90_000, srcEventId: 'e', srcTClient: now,
  tLambdaIn: now, tLambdaOut: now, ...p,
});
const B = { road: 'YEW', dir: 'AGRA' as const, chainageM: 11100, speedKmh: 70 };

describe('warning engine', () => {
  test('announces once per bucket, acks once, re-announces on escalation', () => {
    const w = new WarnEngine();
    const e1 = w.evaluate(hz(), B, now);
    expect(e1.announce).toMatchObject({ bucket: 800, phrase: 'caution', level: 'amber' });
    expect(e1.ackWarn).toBe(true);
    const e2 = w.evaluate(hz(), B, now);
    expect(e2.announce).toBeNull();
    expect(e2.ackWarn).toBe(false);
    const e3 = w.evaluate(hz({ state: 'CRITICAL', confidence: 85 }), B, now);
    expect(e3.announce).toMatchObject({ bucket: 800, phrase: 'critical', level: 'red', repeat: true });
    const e4 = w.evaluate(hz({ state: 'CRITICAL' }), { ...B, chainageM: 11500 }, now);
    expect(e4.announce).toMatchObject({ bucket: 400 });
  });
  test('collision phrase; advisory is chime + banner only', () => {
    const w = new WarnEngine();
    expect(w.evaluate(hz({ kind: 'COLLISION', state: 'CRITICAL' }), B, now).announce?.phrase).toBe('collision');
    expect(new WarnEngine().evaluate(hz({ state: 'ADVISORY' }), B, now).announce?.level).toBe('banner');
  });
  test('C and D get no announcement', () => {
    const w = new WarnEngine();
    expect(w.evaluate(hz(), { ...B, dir: 'NOIDA', chainageM: 12000 }, now).announce).toBeNull();
    expect(w.evaluate(hz(), { ...B, chainageM: 12500 }, now).q.reason).toBe('behind_or_too_close');
  });
});
