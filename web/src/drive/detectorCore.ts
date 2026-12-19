// Pure brake-detection state machine (SPEC §8b). No DOM — fed by detector.ts (sensors) and unit tests.

export interface Fix { t: number; speedKmh: number; accM: number; heading: number | null; lat: number; lon: number }
export interface MotionSample { t: number; accelMs2: number; rotDegS: number }
export type DetectorState = 'IDLE' | 'BRAKED' | 'BEACON';
export interface BrakeInfo { speedBeforeKmh: number; speedAfterKmh: number; decelMs2: number; durationMs: number; fix: Fix }
export type DetectorEvent =
  | { type: 'BRAKE'; info: BrakeInfo }
  | { type: 'STOPPED_BEACON'; fix: Fix }
  | { type: 'RESUMED'; fix: Fix };

export const RULE = {
  windowMs: 3000,
  minSpeedKmh: 40,
  minDropKmh: 30,
  sustainMs: 1500,
  maxAccM: 50,
  motionDecelMs2: 2.5,
  handlingDegS: 200,
  suppressMs: 2000,
  checkAfterMs: 5000,
  stoppedKmh: 10,
  resumedKmh: 30,
  beaconEveryMs: 10000,
  bufferMs: 10000,
};

export class DetectorCore {
  fixes: Fix[] = [];
  motion: MotionSample[] = [];
  state: DetectorState = 'IDLE';
  suppressedUntil = 0;
  private brakedAt = 0;
  private lastBeacon = 0;

  constructor(private emit: (e: DetectorEvent) => void) {}

  pushMotion(m: MotionSample) {
    this.motion.push(m);
    this.motion = this.motion.filter((x) => x.t >= m.t - RULE.bufferMs);
    if (m.rotDegS > RULE.handlingDegS) this.suppressedUntil = m.t + RULE.suppressMs;
  }

  /** smoothed (500 ms mean) linear acceleration magnitude at time t */
  smoothedAccel(t: number): number {
    const w = this.motion.filter((x) => x.t > t - 500 && x.t <= t);
    return w.length ? w.reduce((s, x) => s + x.accelMs2, 0) / w.length : 0;
  }

  private motionSustainedMs(t: number): number {
    // how long (ending now) the smoothed accel magnitude has stayed above the decel threshold
    const samples = this.motion.filter((x) => x.t > t - RULE.windowMs).sort((a, b) => b.t - a.t);
    let start = t;
    for (const s of samples) {
      if (this.smoothedAccel(s.t) >= RULE.motionDecelMs2) start = s.t; else break;
    }
    return t - start;
  }

  pushFix(f: Fix) {
    this.fixes.push(f);
    this.fixes = this.fixes.filter((x) => x.t >= f.t - RULE.bufferMs);
    const t = f.t;
    if (this.state === 'IDLE') {
      const win = this.fixes.filter((x) => x.t >= t - RULE.windowMs);
      if (win.length < 2) return;
      let maxFix = win[0];
      for (const x of win) if (x.speedKmh > maxFix.speedKmh) maxFix = x;
      const drop = maxFix.speedKmh - f.speedKmh;
      // GPS-sustained: speeds non-increasing from the max fix to now, over ≥ 1.5 s
      const after = win.filter((x) => x.t >= maxFix.t);
      let monotone = true;
      for (let i = 1; i < after.length; i++) if (after[i].speedKmh > after[i - 1].speedKmh + 1) monotone = false;
      const gpsSustainMs = monotone ? t - maxFix.t : 0;
      const sustained = gpsSustainMs >= RULE.sustainMs || this.motionSustainedMs(t) >= RULE.sustainMs;
      if (maxFix.speedKmh >= RULE.minSpeedKmh && drop >= RULE.minDropKmh && sustained && f.accM <= RULE.maxAccM && t >= this.suppressedUntil) {
        const durationMs = Math.max(t - maxFix.t, 1);
        this.state = 'BRAKED';
        this.brakedAt = t;
        this.emit({
          type: 'BRAKE',
          info: { speedBeforeKmh: maxFix.speedKmh, speedAfterKmh: f.speedKmh, decelMs2: +(drop / 3.6 / (durationMs / 1000)).toFixed(2), durationMs, fix: f },
        });
      }
      return;
    }
    if (this.state === 'BRAKED' && t - this.brakedAt >= RULE.checkAfterMs) {
      if (f.speedKmh < RULE.stoppedKmh) {
        this.state = 'BEACON';
        this.lastBeacon = t;
        this.emit({ type: 'STOPPED_BEACON', fix: f });
      } else if (f.speedKmh > RULE.resumedKmh) {
        this.state = 'IDLE';
        this.emit({ type: 'RESUMED', fix: f });
      } else {
        this.state = 'IDLE'; // slowed but neither stopped nor resumed: hazard expires on its own
      }
      return;
    }
    if (this.state === 'BEACON') {
      if (f.speedKmh > RULE.resumedKmh) {
        this.state = 'IDLE';
        this.emit({ type: 'RESUMED', fix: f });
      } else if (t - this.lastBeacon >= RULE.beaconEveryMs) {
        this.lastBeacon = t;
        this.emit({ type: 'STOPPED_BEACON', fix: f });
      }
    }
  }

  reset() { this.state = 'IDLE'; }
}
