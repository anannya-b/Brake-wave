// Fog pile-up simulator — pure TypeScript, no DOM, no AWS (SPEC §8e).
// Intelligent Driver Model + fog perception + Brake Wave equipped cars.
// Simulation with stated assumptions; not field data.

export interface SimParams {
  seed: number;
  visibilityM: number; // 30..300
  equippedPct: number; // 0..100
  latencyMs: number; // 0..3000
  brakeWave: boolean; // On/Off
  nCars?: number;
  radiusM?: number;
}

export const IDM = { v0: 22.2, T: 1.2, a: 1.0, b: 2.0, s0: 2, bEmerg: 7.5, len: 5 } as const;
export const DT = 0.05;
export const ROAD_M = 4000;
export const BRAKE_AT_S = 10;
export const DETECT_S = 1.5; // detector needs ≥1.5 s of sustained deceleration before it sends an event
export const WARN_REACTION_S = 1.0;
export const WARN_DECEL = 3.0;
export const SAFE_REACTION_S = 1.8; // worst-case perception reaction used in the fog-safe speed

export interface Car {
  id: number;
  x: number; // front bumper position (m)
  v: number; // m/s
  acc: number;
  reaction: number; // perception reaction time (s)
  equipped: boolean;
  crashed: boolean;
  perceived: boolean; // currently perceives the leader
  pendingPerceive: { value: boolean; at: number } | null;
  warnedAt: number | null;
  slowing: boolean; // Hazard Echo reporter (warned + slowed)
  sawHazardAt: number | null;
  flashUntil: number;
}

export interface Hazard { x: number; eventT: number }

export interface SimMetrics {
  t: number;
  collisions: number;
  minGapM: number;
  warned: number;
  slowed: number;
  avgLeadTimeS: number | null;
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fog-safe speed: can stop within visibility after a worst-case reaction time. */
export function fogSafeSpeed(visibilityM: number): number {
  const b = IDM.bEmerg, tr = SAFE_REACTION_S, d = Math.max(0, visibilityM - IDM.s0);
  return Math.min(IDM.v0, b * (-tr + Math.sqrt(tr * tr + (2 * d) / b)));
}

export class SimEngine {
  readonly p: Required<SimParams>;
  cars: Car[] = [];
  hazards: Hazard[] = [];
  t = 0;
  collisions = 0;
  minGapM = Infinity;
  private leadBraking = false;

  constructor(params: SimParams) {
    this.p = { nCars: 30, radiusM: 1000, ...params };
    const rngPos = mulberry32(this.p.seed);
    const rngEq = mulberry32(this.p.seed * 7919 + 1);
    let x = 3500;
    for (let i = 0; i < this.p.nCars; i++) {
      if (i > 0) x -= IDM.len + 30 + rngPos() * 45; // gaps 30..75 m
      const reaction = 1.5 + (rngPos() * 2 - 1) * 0.3;
      const eq = i > 0 && rngEq() * 100 < this.p.equippedPct;
      this.cars.push({
        id: i, x, v: 20, acc: 0, reaction, equipped: eq, crashed: false, perceived: false, pendingPerceive: null,
        warnedAt: null, slowing: false, sawHazardAt: null, flashUntil: 0,
      });
    }
  }

  private idmAcc(c: Car, leader: Car | null, gap: number, v0: number): number {
    const free = IDM.a * (1 - Math.pow(c.v / v0, 4));
    if (!leader || !c.perceived) return free;
    const dv = c.v - leader.v;
    const sStar = IDM.s0 + Math.max(0, c.v * IDM.T + (c.v * dv) / (2 * Math.sqrt(IDM.a * IDM.b)));
    return IDM.a * (1 - Math.pow(c.v / v0, 4) - Math.pow(sStar / Math.max(gap, 0.1), 2));
  }

  step(): void {
    const { visibilityM } = this.p;
    const t = this.t;
    const cars = this.cars;
    // lead car: stalled-truck scenario
    if (t >= BRAKE_AT_S && !this.leadBraking) {
      this.leadBraking = true;
      this.hazards.push({ x: cars[0].x, eventT: BRAKE_AT_S + DETECT_S });
    }
    const vSafe = fogSafeSpeed(visibilityM);
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.crashed) { c.acc = 0; continue; }
      if (i === 0) { c.acc = this.leadBraking ? -IDM.bEmerg : this.idmAcc(c, null, Infinity, IDM.v0); continue; }
      const leader = cars[i - 1];
      const gap = leader.x - IDM.len - c.x;
      // fog perception with reaction delay
      const canSee = gap <= visibilityM;
      if (c.pendingPerceive === null && canSee !== c.perceived) c.pendingPerceive = { value: canSee, at: t + c.reaction };
      if (c.pendingPerceive && c.pendingPerceive.value === canSee && t >= c.pendingPerceive.at) { c.perceived = canSee; c.pendingPerceive = null; }
      if (c.pendingPerceive && c.pendingPerceive.value !== canSee) c.pendingPerceive = null;
      if (c.perceived && leader.v < 2 && c.sawHazardAt === null) c.sawHazardAt = t;

      // Brake Wave warning
      let v0: number = IDM.v0;
      if (this.p.brakeWave && c.equipped) {
        if (c.warnedAt === null) {
          const lat = this.p.latencyMs / 1000;
          const hit = this.hazards.some((h) => t >= h.eventT + lat && h.x > c.x && h.x - c.x <= this.p.radiusM);
          if (hit) c.warnedAt = t;
        }
        if (c.warnedAt !== null && t >= c.warnedAt + WARN_REACTION_S) {
          v0 = Math.max(vSafe, 0.5);
          if (c.v > vSafe + 0.3) c.slowing = true;
        }
      }
      let a = this.idmAcc(c, leader, gap, v0);
      if (v0 < IDM.v0 && c.v > v0) a = Math.min(a, -WARN_DECEL);
      c.acc = Math.max(-IDM.bEmerg, a);
    }
    // integrate
    for (const c of cars) {
      if (c.crashed) continue;
      const nv = Math.max(0, c.v + c.acc * DT);
      c.x += (c.v + nv) / 2 * DT;
      c.v = nv;
    }
    // collisions
    for (let i = 1; i < cars.length; i++) {
      const c = cars[i], leader = cars[i - 1];
      const gap = leader.x - IDM.len - c.x;
      if (!(c.crashed && leader.crashed)) this.minGapM = Math.min(this.minGapM, gap);
      if (gap < 0 && !c.crashed) {
        this.collisions++;
        c.x = leader.x - IDM.len - 0.01;
        c.v = 0; c.crashed = true; c.flashUntil = t + 1.5;
        if (!leader.crashed) { leader.v = 0; leader.crashed = true; leader.flashUntil = t + 1.5; }
        this.hazards.push({ x: leader.x, eventT: t + DETECT_S });
      }
    }
    this.t = +(t + DT).toFixed(4);
  }

  run(seconds: number): SimMetrics {
    const steps = Math.round(seconds / DT);
    for (let i = 0; i < steps; i++) this.step();
    return this.metrics();
  }

  metrics(): SimMetrics {
    const warned = this.cars.filter((c) => c.warnedAt !== null);
    const leads = warned.filter((c) => c.sawHazardAt !== null).map((c) => (c.sawHazardAt as number) - (c.warnedAt as number));
    return {
      t: this.t,
      collisions: this.collisions,
      minGapM: this.minGapM,
      warned: warned.length,
      slowed: this.cars.filter((c) => c.slowing).length,
      avgLeadTimeS: leads.length ? leads.reduce((s, x) => s + x, 0) / leads.length : null,
    };
  }
}
