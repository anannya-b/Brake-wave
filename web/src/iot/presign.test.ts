import { describe, expect, test } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { presignIotUrl } from './presign';

const endpoint = 'a1b2c3d4e5f6g7-ats.iot.ap-south-1.amazonaws.com';
const creds = { accessKeyId: 'ASIAEXAMPLEEXAMPLE00', secretAccessKey: 'exampleSecretKeyExampleSecretKey0000000', sessionToken: 'FwoGZXIvYXdzE//token+with/slashes==' };
const date = new Date('2026-12-20T05:30:00Z');

// Independent reference implementation of the AWS IoT WebSocket SigV4 recipe (AWS IoT developer guide).
function reference(qsWithoutSig: string, amzDate: string) {
  const dateStamp = amzDate.slice(0, 8);
  const canonicalRequest = ['GET', '/mqtt', qsWithoutSig, `host:${endpoint}\n`, 'host', createHash('sha256').update('').digest('hex')].join('\n');
  const scope = `${dateStamp}/ap-south-1/iotdevicegateway/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n');
  const h = (k: string | Buffer, m: string) => createHmac('sha256', k).update(m).digest();
  const kSigning = h(h(h(h('AWS4' + creds.secretAccessKey, dateStamp), 'ap-south-1'), 'iotdevicegateway'), 'aws4_request');
  return createHmac('sha256', kSigning).update(sts).digest('hex');
}

describe('SigV4 presigned IoT WebSocket URL', () => {
  test('shape: wss host /mqtt, iotdevicegateway scope, host-only signed headers, token appended last', async () => {
    const url = await presignIotUrl({ endpoint, region: 'ap-south-1', credentials: creds, signingDate: date, expiresIn: 300 });
    expect(url.startsWith(`wss://${endpoint}/mqtt?`)).toBe(true);
    const u = new URL(url.replace('wss://', 'https://'));
    expect(u.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(u.searchParams.get('X-Amz-Credential')).toBe(`${creds.accessKeyId}/20261220/ap-south-1/iotdevicegateway/aws4_request`);
    expect(u.searchParams.get('X-Amz-Date')).toBe('20261220T053000Z');
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(u.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(u.searchParams.get('X-Amz-Security-Token')).toBe(creds.sessionToken);
    const keys = [...u.searchParams.keys()];
    expect(keys[keys.length - 1]).toBe('X-Amz-Security-Token');
    expect(keys.indexOf('X-Amz-Signature')).toBeLessThan(keys.indexOf('X-Amz-Security-Token'));
  });

  test('signature matches an independent implementation that EXCLUDES the session token', async () => {
    const url = await presignIotUrl({ endpoint, region: 'ap-south-1', credentials: creds, signingDate: date, expiresIn: 300 });
    const query = url.split('?')[1];
    const parts = query.split('&').filter((p) => !p.startsWith('X-Amz-Signature=') && !p.startsWith('X-Amz-Security-Token='));
    const canonicalQs = parts.sort().join('&');
    const sig = new URL(url.replace('wss://', 'https://')).searchParams.get('X-Amz-Signature');
    expect(sig).toBe(reference(canonicalQs, '20261220T053000Z'));
  });

  test('no token → no X-Amz-Security-Token param', async () => {
    const url = await presignIotUrl({ endpoint, region: 'ap-south-1', credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'x' }, signingDate: date });
    expect(url).not.toContain('X-Amz-Security-Token');
  });
});
