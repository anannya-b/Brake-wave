// Local demo transport: same topics/payloads as AWS IoT, delivered across tabs with BroadcastChannel.
// The tab that publishes an evt/ack/opscmd runs the SAME Sentinel verifier code the Lambda runs,
// against a localStorage-backed store shared by all tabs. Retained hz messages live in localStorage.
import { YEW, FEATURES } from '../road/road';
import { topicMatches, TOPICS } from '../sentinel/types';
import { processAck, processEvent, processOpsCmd, sweepExpired, type Deps } from '../sentinel/verifier';
import { KVSentinelStore, localStorageBackend } from '../sentinel/memoryStore';
import type { Handler, Status, Transport } from './transport';

// Local demo PIN: generated once per browser, never hard-coded.
function localPin(): string {
  const KEY = 'bw-local-ops-pin';
  try {
    const existing = localStorage.getItem(KEY);
    if (existing) return existing;
    const p = String(Math.floor(100000 + Math.random() * 900000));
    localStorage.setItem(KEY, p);
    return p;
  } catch { return String(Math.floor(100000 + Math.random() * 900000)); }
}
export const LOCAL_OPS_PIN = localPin();
const RETAINED_KEY = 'bw-local-retained';
const CHANNEL = 'bw-local-bus';

function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

async function sha256Hex(s: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // insecure-context fallback (plain http on a LAN IP): FNV-1a, fine for a local demo
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

function readRetained(): Record<string, any> {
  try { return JSON.parse(localStorage.getItem(RETAINED_KEY) || '{}'); } catch { return {}; }
}
function writeRetained(topic: string, payload: object | null) {
  const r = readRetained();
  if (payload === null) delete r[topic]; else r[topic] = payload;
  localStorage.setItem(RETAINED_KEY, JSON.stringify(r));
}

export class LocalTransport implements Transport {
  readonly mode = 'local' as const;
  status: Status = 'connected';
  detail: string;
  private ch: BroadcastChannel | null = null;
  private subs = new Set<{ filter: string; h: Handler }>();
  private statusCbs = new Set<() => void>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private deps: Deps;

  constructor(detail = 'Local demo mode — tabs of this browser talk via BroadcastChannel; verifier runs in the browser') {
    this.detail = detail;
    if (typeof BroadcastChannel !== 'undefined') {
      this.ch = new BroadcastChannel(CHANNEL);
      this.ch.onmessage = (ev) => this.dispatch(ev.data.topic, ev.data.payload);
    }
    this.deps = {
      store: new KVSentinelStore(localStorageBackend()),
      publish: (topic, payload, retain) => this.deliver(topic, payload, retain),
      hash: sha256Hex,
      now: () => Date.now(),
      uuid,
      salt: 'local-demo-salt',
      road: YEW,
      features: FEATURES,
      opsPin: LOCAL_OPS_PIN,
      log: (...a) => console.info('[local verifier]', ...a),
    };
    this.sweepTimer = setInterval(() => this.sweep(), 5000);
  }

  private async sweep() {
    await sweepExpired(YEW.id, 'AGRA', this.deps);
    await sweepExpired(YEW.id, 'NOIDA', this.deps);
    const r = readRetained();
    for (const [topic, p] of Object.entries(r)) {
      if (p && typeof p.expiresAt === 'number' && p.expiresAt < Date.now() - 5000) await this.deliver(topic, null, true);
    }
  }

  private async deliver(topic: string, payload: object | null, retain: boolean) {
    if (retain) writeRetained(topic, payload);
    this.ch?.postMessage({ topic, payload });
    this.dispatch(topic, payload);
  }

  private dispatch(topic: string, payload: any) {
    for (const s of this.subs) if (topicMatches(s.filter, topic)) {
      try { s.h(topic, payload); } catch (e) { console.error(e); }
    }
  }

  async publish(topic: string, payload: object | null, opts?: { retain?: boolean }) {
    // Messages the cloud would route through IoT Rules → Lambda run the verifier here instead.
    if (topicMatches('bw/v1/evt/+/+/+', topic)) { await processEvent(payload, this.deps); return; }
    if (topicMatches('bw/v1/ack/+', topic)) { await processAck(payload, this.deps, topic.split('/')[3]); return; }
    if (topic === TOPICS.opsCmd) { await processOpsCmd(payload, this.deps); return; }
    await this.deliver(topic, payload, !!opts?.retain);
  }

  subscribe(filter: string, h: Handler) {
    const s = { filter, h };
    this.subs.add(s);
    // deliver retained messages, like an MQTT broker does on subscribe
    const r = readRetained();
    setTimeout(() => {
      for (const [topic, p] of Object.entries(r)) if (topicMatches(filter, topic) && this.subs.has(s)) h(topic, p);
    }, 0);
    return () => { this.subs.delete(s); };
  }

  onStatus(cb: () => void) { this.statusCbs.add(cb); return () => { this.statusCbs.delete(cb); }; }

  close() {
    this.ch?.close();
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  /** wipe local demo state (button on ops page) */
  static resetAll() {
    localStorage.removeItem(RETAINED_KEY);
    localStorage.removeItem('bw-local-store');
  }
}
