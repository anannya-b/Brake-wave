// SigV4-presigned WebSocket URL for AWS IoT Core (SPEC §8d).
// service = iotdevicegateway, GET /mqtt, empty body, query-param signing.
// The session token is appended AFTER signing (AWS IoT expects it excluded from the signature).
import { SignatureV4 } from '@smithy/signature-v4';
import { Sha256 } from '@aws-crypto/sha256-js';

export interface Creds { accessKeyId: string; secretAccessKey: string; sessionToken?: string }

export async function presignIotUrl(opts: { endpoint: string; region: string; credentials: Creds; expiresIn?: number; signingDate?: Date }): Promise<string> {
  const { endpoint, region, credentials } = opts;
  const signer = new SignatureV4({
    service: 'iotdevicegateway',
    region,
    // deliberately WITHOUT sessionToken
    credentials: { accessKeyId: credentials.accessKeyId, secretAccessKey: credentials.secretAccessKey },
    sha256: Sha256,
  });
  const signed = await signer.presign(
    { method: 'GET', protocol: 'wss:', hostname: endpoint, path: '/mqtt', headers: { host: endpoint }, query: {} },
    { expiresIn: opts.expiresIn ?? 300, signingDate: opts.signingDate },
  );
  const q = signed.query ?? {};
  const qs = Object.keys(q)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(q[k]))}`)
    .join('&');
  let url = `wss://${endpoint}/mqtt?${qs}`;
  if (credentials.sessionToken) url += `&X-Amz-Security-Token=${encodeURIComponent(credentials.sessionToken)}`;
  return url;
}
