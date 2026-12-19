// In-memory / localStorage implementation of SentinelStore — used by tests and by Local demo mode.
import type { HazardRecord, SentinelStore, StoredEvent } from './verifier';

export interface StoreState {
  events: StoredEvent[];
  hazards: Record<string, HazardRecord>;
  rates: Record<string, number>;
  context: Record<string, { fog: boolean; updatedAt: number }>;
}

export interface Backend { read(): StoreState; write(s: StoreState): void }

export const emptyState = (): StoreState => ({ events: [], hazards: {}, rates: {}, context: {} });

export function memoryBackend(): Backend {
  let s = emptyState();
  return { read: () => s, write: (n) => { s = n; } };
}

export function localStorageBackend(key = 'bw-local-store'): Backend {
  return {
    read() {
      try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as StoreState) : emptyState();
      } catch { return emptyState(); }
    },
    write(s) { localStorage.setItem(key, JSON.stringify(s)); },
  };
}

export class KVSentinelStore implements SentinelStore {
  constructor(private b: Backend, private nowFn: () => number = Date.now) {}
  private tx<T>(fn: (s: StoreState) => T): T {
    const s = this.b.read();
    const out = fn(s);
    const cutoff = Math.floor(this.nowFn() / 1000);
    s.events = s.events.filter((e) => e.ttl > cutoff);
    for (const [k, h] of Object.entries(s.hazards)) if (h.ttl <= cutoff) delete s.hazards[k];
    this.b.write(s);
    return out;
  }
  async incrRate(h: string, bucket: number) { return this.tx((s) => (s.rates[`${h}#${bucket}`] = (s.rates[`${h}#${bucket}`] ?? 0) + 1)); }
  async getRate(h: string, bucket: number) { return this.b.read().rates[`${h}#${bucket}`] ?? 0; }
  async putEvent(e: StoredEvent) { this.tx((s) => { s.events.push(e); }); }
  async eventsSince(roadDir: string, sinceT: number) { return this.b.read().events.filter((e) => e.pk === roadDir && e.t >= sinceT); }
  async hazardsByRoadDir(roadDir: string) {
    return Object.values(this.b.read().hazards).filter((h) => h.roadDir === roadDir).sort((a, b) => a.chainageM - b.chainageM);
  }
  async getHazard(id: string) { return this.b.read().hazards[id] ?? null; }
  async putHazard(h: HazardRecord) { this.tx((s) => { s.hazards[h.hazardId] = JSON.parse(JSON.stringify(h)); }); }
  async addAckCounts(id: string, warned: number, slowed: number) {
    return this.tx((s) => {
      const h = s.hazards[id];
      if (!h) return null;
      h.warned += warned; h.slowed += slowed;
      return { warned: h.warned, slowed: h.slowed };
    });
  }
  async getContext(road: string) { return { fog: !!this.b.read().context[road]?.fog }; }
  async setContext(road: string, fog: boolean, now: number) { this.tx((s) => { s.context[road] = { fog, updatedAt: now }; }); }
}
