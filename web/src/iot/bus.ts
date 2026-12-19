// App-wide bus: tries Live AWS, falls back to Local demo mode. Subscriptions survive the switch.
import { useEffect, useState } from 'react';
import { awsConfigured, type Handler, type Mode, type Status, type Transport } from './transport';
import { LocalTransport } from './local';

class Bus {
  private t: Transport | null = null;
  private subs = new Set<{ filter: string; h: Handler; off: () => void }>();
  private cbs = new Set<() => void>();
  private started = false;

  get mode(): Mode { return this.t?.mode ?? 'local'; }
  get status(): Status { return this.t?.status ?? 'connecting'; }
  get detail(): string { return this.t?.detail ?? 'Starting…'; }

  private use(t: Transport) {
    const old = this.t;
    this.t = t;
    for (const s of this.subs) { s.off(); s.off = t.subscribe(s.filter, s.h); }
    old?.close();
    t.onStatus(() => this.emit());
    this.emit();
  }
  private emit() { for (const cb of this.cbs) cb(); }

  start() {
    if (this.started) return;
    this.started = true;
    const params = new URLSearchParams(location.search);
    const forceLocal = params.get('transport') === 'local' || sessionStorage.getItem('bw-transport') === 'local';
    if (params.get('transport') === 'local') sessionStorage.setItem('bw-transport', 'local');
    if (forceLocal || !awsConfigured()) {
      this.use(new LocalTransport(forceLocal ? 'Local demo mode (forced by ?transport=local)' : 'Local demo mode — AWS not configured (VITE_IOT_ENDPOINT / VITE_IDENTITY_POOL_ID empty)'));
      return;
    }
    // placeholder until AWS answers, so pages can subscribe immediately
    const pending: Transport = {
      mode: 'aws', status: 'connecting', detail: 'Connecting to AWS IoT Core…',
      publish: async () => { throw new Error('still connecting'); },
      subscribe: () => () => {}, onStatus: () => () => {}, close: () => {},
    };
    this.use(pending);
    import('./client')
      .then(async ({ AwsTransport }) => {
        const aws = new AwsTransport();
        try {
          await aws.connect(10000);
          this.use(aws);
        } catch (e) {
          console.warn('AWS IoT connection failed, falling back to Local demo mode', e);
          aws.close();
          this.use(new LocalTransport(`Local demo mode — AWS connection failed (${(e as Error)?.message ?? e}). Only tabs in this browser are linked.`));
        }
      })
      .catch((e) => this.use(new LocalTransport(`Local demo mode — AWS client failed to load (${e})`)));
  }

  async publish(topic: string, payload: object | null, opts?: { retain?: boolean }) {
    if (!this.t) throw new Error('bus not started');
    return this.t.publish(topic, payload, opts);
  }

  subscribe(filter: string, h: Handler): () => void {
    const s = { filter, h, off: this.t ? this.t.subscribe(filter, h) : () => {} };
    this.subs.add(s);
    return () => { s.off(); this.subs.delete(s); };
  }

  onChange(cb: () => void) { this.cbs.add(cb); return () => { this.cbs.delete(cb); }; }
}

export const bus = new Bus();

export function useBusStatus() {
  const [, force] = useState(0);
  useEffect(() => bus.onChange(() => force((n) => n + 1)), []);
  return { mode: bus.mode, status: bus.status, detail: bus.detail };
}
