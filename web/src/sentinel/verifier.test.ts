import { beforeEach, describe, expect, test } from 'vitest';
import { YEW, FEATURES, pointAt, segOf, qualify, PRESETS, type Dir } from '../road/road';
import { processEvent, processAck, processOpsCmd, sweepExpired, type Deps } from './verifier';
import { KVSentinelStore, memoryBackend } from './memoryStore';
import { topicMatches, type EvtMsg, type HzMsg, type OpsStreamMsg } from './types';

let now = 1_766_150_000_000;
let pubs: { topic: string; payload: any; retain: boolean }[] = [];
let n = 0;
let deps: Deps;
const retained = () => {
  const m = new Map<string, HzMsg | null>();
  for (const p of pubs) if (p.retain) m.set(p.topic, p.payload);
  return [...m.values()].filter(Boolean) as HzMsg[];
};
const opsMsgs = () => pubs.filter((p) => p.topic === 'bw/v1/ops/stream').map((p) => p.payload as OpsStreamMsg);

beforeEach(() => {
  now = 1_766_150_000_000; pubs = []; n = 0;
  deps = {
    store: new KVSentinelStore(memoryBackend(), () => now),
    publish: async (topic, payload, retain) => { pubs.push({ topic, payload, retain }); },
    hash: async (s) => 'h_' + s,
    now: () => now,
    uuid: () => `${String(++n).padStart(8, "0")}-0000-4000-8000-000000000000`,
    salt: 'salt', road: YEW, features: FEATURES, opsPin: 'test-pin',
  };
});

function evt(session: string, type: EvtMsg['type'], chainageM: number, dir: Dir = 'AGRA', extra: Partial<EvtMsg> = {}): EvtMsg {
  const [lat, lon] = pointAt(YEW, chainageM);
  return {
    v: 1, type, eventId: `e${++n}`, session, road: 'YEW', dir, seg: segOf(chainageM), chainageM, lat, lon, accM: 10,
    speedBeforeKmh: 78, speedAfterKmh: 6, decelMs2: 6.8, durationMs: 2600, fleet: false, demo: true, tClient: now, ...extra,
  };
}
const demoBrake = async (session: string, ch: number, dir: Dir = 'AGRA') => {
  await processEvent(evt(session, 'BRAKE', ch, dir), deps);
  now += 2000;
  return processEvent(evt(session, 'STOPPED_BEACON', ch, dir, { speedBeforeKmh: 0, speedAfterKmh: 0, decelMs2: 0 }), deps);
};

describe('verifier end-to-end (memory store)', () => {
  test('A brakes → hazard 55 ADVISORY published retained on A segment; B qualifies, C and D do not', async () => {
    const r = await demoBrake('A', 12000);
    expect(r).toMatchObject({ status: 'scored', state: 'ADVISORY', confidence: 55 });
    const hz = retained();
    expect(hz).toHaveLength(1);
    expect(pubs.some((p) => p.retain && p.topic === 'bw/v1/hz/YEW/AGRA/24')).toBe(true);
    const h = hz[0];
    expect(JSON.stringify(h)).not.toContain('h_A'); // no session hash in hz payload
    expect(JSON.stringify(h)).not.toContain('"session');
    const me = (id: 'A' | 'B' | 'C' | 'D') => ({ road: 'YEW', dir: PRESETS[id].dir, chainageM: PRESETS[id].chainageM, speedKmh: 70 });
    expect(qualify(YEW, h, me('B'), now).ok).toBe(true);
    expect(qualify(YEW, h, me('C'), now).ok).toBe(false);
    expect(qualify(YEW, h, me('D'), now).ok).toBe(false);
    // B subscribes segs 22..26 → receives seg 24
    expect(['bw/v1/hz/YEW/AGRA/22', 'bw/v1/hz/YEW/AGRA/24'].some((f) => topicMatches(f, 'bw/v1/hz/YEW/AGRA/24'))).toBe(true);
  });

  test('first BRAKE alone is MONITOR and not broadcast', async () => {
    await processEvent(evt('A', 'BRAKE', 12000), deps);
    expect(retained()).toHaveLength(0);
    expect(opsMsgs().some((m) => m.type === 'monitor')).toBe(true);
  });

  test('fog ON → 65 CAUTION; second session behind → 85 CRITICAL; reasons visible on ops stream', async () => {
    await demoBrake('A', 12000);
    await processOpsCmd({ pin: 'test-pin', cmd: 'FOG_ON', road: 'YEW' }, deps);
    let h = retained().find((x) => x.chainageM === 12000)!;
    expect(h.confidence).toBe(65);
    expect(h.state).toBe('CAUTION');
    now += 3000;
    await demoBrake('B', 11100);
    h = retained().find((x) => x.chainageM === 12000)!;
    expect(h.confidence).toBe(85);
    expect(h.state).toBe('CRITICAL');
    expect(h.reasons.map((r) => r.k)).toEqual(['hard_decel', 'stationary', 'corroboration', 'fog']);
    const last = opsMsgs().filter((m) => m.type === 'hazard').pop()!;
    expect(last.type === 'hazard' && last.hazard.reasons.length).toBeGreaterThan(0);
  });

  test('wrong PIN is refused', async () => {
    await processOpsCmd({ pin: '000000', cmd: 'FOG_ON', road: 'YEW' }, deps);
    expect(opsMsgs().pop()).toMatchObject({ type: 'opsResult', ok: false });
  });

  test('brake within 300 m of toll → 25 MONITOR, no broadcast, shown in monitor feed', async () => {
    const r = await demoBrake('A', 16850);
    expect(r).toMatchObject({ state: 'MONITOR', confidence: 25 });
    expect(retained()).toHaveLength(0);
    expect(opsMsgs().filter((m) => m.type === 'monitor').length).toBeGreaterThan(0);
  });

  test('3 backward slowdowns → WAVE, radius 2000', async () => {
    await demoBrake('A', 12000);
    now += 2000; await processEvent(evt('B', 'BRAKE', 11500), deps);
    now += 2000; await processEvent(evt('C', 'BRAKE', 11000), deps);
    const h = retained().find((x) => x.chainageM === 12000)!;
    expect(h.kind).toBe('WAVE');
    expect(h.radiusM).toBe(2000);
  });

  test('RESUMED clears the hazard (empty retained publish)', async () => {
    await demoBrake('A', 12000);
    now += 1000;
    const r = await processEvent(evt('A', 'RESUMED', 12000, 'AGRA', { speedBeforeKmh: 5, speedAfterKmh: 35, decelMs2: 0 }), deps);
    expect(r.status).toBe('cleared');
    expect(retained()).toHaveLength(0);
    expect(pubs[pubs.length - 2]).toMatchObject({ topic: 'bw/v1/hz/YEW/AGRA/24', payload: null, retain: true });
  });

  test('90 s expiry clears the hazard', async () => {
    await demoBrake('A', 12000);
    now += 91_000;
    expect(await sweepExpired('YEW', 'AGRA', deps)).toBe(1);
    expect(retained()).toHaveLength(0);
  });

  test('Mark collision → COLLISION CRITICAL', async () => {
    await demoBrake('A', 12000);
    const id = retained()[0].hazardId;
    await processOpsCmd({ pin: 'test-pin', cmd: 'MARK_COLLISION', road: 'YEW', hazardId: id }, deps);
    expect(retained()[0]).toMatchObject({ kind: 'COLLISION', state: 'CRITICAL' });
  });

  test('ESCALATE logs only', async () => {
    await processOpsCmd({ pin: 'test-pin', cmd: 'ESCALATE', road: 'YEW', hazardId: 'x' }, deps);
    expect(opsMsgs().pop()).toMatchObject({ type: 'opsResult', ok: true, message: 'Logged — not sent in prototype' });
  });

  test('bad GPS (accM 150) and other gates → rejected with reason', async () => {
    const cases: [Partial<EvtMsg>, string][] = [
      [{ accM: 150 }, 'gps_accuracy_over_100m'],
      [{ tClient: now - 20_000 }, 'timestamp_too_old'],
      [{ tClient: now + 5_000 }, 'timestamp_in_future'],
      [{ speedBeforeKmh: 250 }, 'impossible_speed'],
      [{ decelMs2: 20 }, 'impossible_decel'],
      [{ lat: 28.5, lon: 77.0 }, 'not_on_road_40m'],
      [{ dir: 'NORTH' as Dir }, 'bad_direction'],
    ];
    for (const [patch, reason] of cases) {
      const r = await processEvent(evt('A', 'BRAKE', 12000, 'AGRA', patch), deps);
      expect(r).toMatchObject({ status: 'rejected', reason });
    }
    expect(opsMsgs().filter((m) => m.type === 'rejected')).toHaveLength(cases.length);
  });

  test('acks count warned and slowed', async () => {
    await demoBrake('A', 12000);
    const id = retained()[0].hazardId;
    await processAck({ v: 1, hazardId: id, session: 's', phase: 'WARN', gapM: 900, speedKmh: 70, tClient: now }, deps);
    const r = await processAck({ v: 1, hazardId: id, session: 's', phase: 'AFTER8S', gapM: 700, speedKmh: 45, speedAtWarnKmh: 70, tClient: now }, deps);
    expect(r).toEqual({ warned: 1, slowed: 1 });
  });

  test('rate limit: 4th BRAKE from one session in 10 min gets −25', async () => {
    for (let i = 0; i < 4; i++) { await processEvent(evt('A', 'BRAKE', 8000), deps); now += 1000; }
    await processEvent(evt('A', 'STOPPED_BEACON', 8000), deps);
    const m = opsMsgs().filter((x) => x.type === 'monitor').pop() as any;
    expect(m.reasons.find((r: any) => r.k === 'rate_limited')?.p).toBe(-25);
  });
});
