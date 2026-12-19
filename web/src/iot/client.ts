// Browser MQTT client for AWS IoT Core (SPEC §8d).
// Cognito guest credentials → SigV4-presigned WSS URL (service iotdevicegateway) → mqtt.js.
// Client ID = Cognito identity ID (the IAM policy only allows client/${cognito-identity.amazonaws.com:sub}).
import mqtt, { type MqttClient } from 'mqtt';
import { fromCognitoIdentity, fromCognitoIdentityPool } from '@aws-sdk/credential-provider-cognito-identity';
import { presignIotUrl, type Creds } from './presign';
import { topicMatches } from '../sentinel/types';
import { env, type Handler, type Status, type Transport } from './transport';

export class AwsTransport implements Transport {
  readonly mode = 'aws' as const;
  status: Status = 'connecting';
  detail = 'Connecting to AWS IoT Core…';
  private client: MqttClient | null = null;
  private subs = new Set<{ filter: string; h: Handler }>();
  private filterCount = new Map<string, number>();
  private statusCbs = new Set<() => void>();
  private url = '';
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  // First call: GetId (new guest identity per tab) + credentials. After that we pin the SAME identity
  // (fromCognitoIdentity) so refreshed credentials still match the MQTT client ID.
  private provider: () => Promise<any> = fromCognitoIdentityPool({ identityPoolId: env.identityPoolId, clientConfig: { region: env.region } });
  identityId = '';

  private setStatus(s: Status, detail: string) {
    this.status = s;
    this.detail = detail;
    for (const cb of this.statusCbs) cb();
  }

  private async freshUrl(): Promise<string> {
    const c = (await this.provider()) as Creds & { identityId?: string; expiration?: Date };
    if (c.identityId && !this.identityId) {
      this.identityId = c.identityId;
      this.provider = fromCognitoIdentity({ identityId: c.identityId, clientConfig: { region: env.region } });
    }
    this.url = await presignIotUrl({ endpoint: env.iotEndpoint, region: env.region, credentials: c, expiresIn: 3600 });
    return this.url;
  }

  /** Resolves when connected; rejects on first failure or after timeoutMs. */
  async connect(timeoutMs = 10000): Promise<void> {
    await this.freshUrl();
    if (!this.identityId) throw new Error('Cognito did not return an identityId');
    // Re-presign every 4 minutes (the provider caches creds and refreshes them before expiry);
    // transformWsUrl hands the newest URL to every reconnect.
    this.refreshTimer = setInterval(() => { this.freshUrl().catch((e) => console.warn('presign refresh failed', e)); }, 240_000);
    const client = mqtt.connect(this.url, {
      clientId: this.identityId,
      protocolVersion: 4,
      clean: true,
      keepalive: 30,
      reconnectPeriod: 2000,
      connectTimeout: timeoutMs,
      transformWsUrl: () => this.url,
    });
    this.client = client;
    client.on('message', (topic, buf) => {
      let payload: any = null;
      if (buf && buf.length) {
        try { payload = JSON.parse(new TextDecoder().decode(buf)); } catch { payload = null; }
      }
      for (const s of this.subs) if (topicMatches(s.filter, topic)) {
        try { s.h(topic, payload); } catch (e) { console.error(e); }
      }
    });
    client.on('reconnect', () => this.setStatus('connecting', 'Reconnecting to AWS IoT Core…'));
    client.on('offline', () => this.setStatus('offline', 'Offline — retrying'));
    client.on('close', () => { if (this.status === 'connected') this.setStatus('offline', 'Connection closed — retrying'); });
    client.on('connect', () => this.setStatus('connected', `Live AWS · IoT Core ${env.region}`));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('AWS IoT connect timeout')), timeoutMs);
      client.once('connect', () => { clearTimeout(timer); resolve(); });
      client.once('error', (e) => { clearTimeout(timer); reject(e); });
    });
  }

  async publish(topic: string, payload: object | null, opts?: { retain?: boolean }) {
    if (!this.client) throw new Error('not connected');
    const body = payload === null ? '' : JSON.stringify(payload);
    await this.client.publishAsync(topic, body, { qos: 1, retain: !!opts?.retain });
  }

  subscribe(filter: string, h: Handler) {
    const s = { filter, h };
    this.subs.add(s);
    const n = this.filterCount.get(filter) ?? 0;
    this.filterCount.set(filter, n + 1);
    if (n === 0) this.client?.subscribe(filter, { qos: 1 }, (err) => { if (err) console.warn('subscribe failed', filter, err); });
    return () => {
      this.subs.delete(s);
      const m = (this.filterCount.get(filter) ?? 1) - 1;
      this.filterCount.set(filter, m);
      if (m <= 0) { this.filterCount.delete(filter); this.client?.unsubscribe(filter); }
    };
  }

  onStatus(cb: () => void) { this.statusCbs.add(cb); return () => { this.statusCbs.delete(cb); }; }

  close() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.client?.end(true);
  }
}
