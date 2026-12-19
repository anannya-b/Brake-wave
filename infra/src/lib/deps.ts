// AWS implementations of the Sentinel store + publisher, shared by all three Lambdas.
import { createHash, randomUUID } from 'node:crypto';
import { DynamoDBClient, ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { IoTDataPlaneClient, PublishCommand } from '@aws-sdk/client-iot-data-plane';
import { YEW, FEATURES } from '../../../web/src/road/road';
import type { Deps, HazardRecord, SentinelStore, StoredEvent } from '../../../web/src/sentinel/verifier';

const EVENTS = process.env.EVENTS_TABLE!;
const HAZARDS = process.env.HAZARDS_TABLE!;
const CONTEXT = process.env.CONTEXT_TABLE!;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const iot = new IoTDataPlaneClient({ endpoint: `https://${process.env.IOT_ENDPOINT}` });

export class DynamoStore implements SentinelStore {
  async incrRate(h: string, bucket: number, ttl: number) {
    const r = await ddb.send(new UpdateCommand({
      TableName: EVENTS, Key: { pk: `RATE#${h}`, sk: String(bucket) },
      UpdateExpression: 'ADD n :one SET #ttl = :ttl', ExpressionAttributeNames: { '#ttl': 'ttl' },
      ExpressionAttributeValues: { ':one': 1, ':ttl': ttl }, ReturnValues: 'UPDATED_NEW',
    }));
    return Number(r.Attributes?.n ?? 1);
  }
  async getRate(h: string, bucket: number) {
    const r = await ddb.send(new GetCommand({ TableName: EVENTS, Key: { pk: `RATE#${h}`, sk: String(bucket) } }));
    return Number(r.Item?.n ?? 0);
  }
  async putEvent(e: StoredEvent) { await ddb.send(new PutCommand({ TableName: EVENTS, Item: e })); }
  async eventsSince(roadDir: string, sinceT: number) {
    const r = await ddb.send(new QueryCommand({
      TableName: EVENTS, KeyConditionExpression: 'pk = :pk AND sk >= :s',
      ExpressionAttributeValues: { ':pk': roadDir, ':s': String(sinceT) }, ConsistentRead: true,
    }));
    return (r.Items ?? []) as StoredEvent[];
  }
  async hazardsByRoadDir(roadDir: string) {
    const r = await ddb.send(new QueryCommand({
      TableName: HAZARDS, IndexName: 'byRoadDir', KeyConditionExpression: 'roadDir = :rd', ExpressionAttributeValues: { ':rd': roadDir },
    }));
    return (r.Items ?? []) as HazardRecord[];
  }
  async getHazard(id: string) {
    const r = await ddb.send(new GetCommand({ TableName: HAZARDS, Key: { hazardId: id }, ConsistentRead: true }));
    return (r.Item as HazardRecord) ?? null;
  }
  async putHazard(h: HazardRecord) { await ddb.send(new PutCommand({ TableName: HAZARDS, Item: h })); }
  async addAckCounts(id: string, warned: number, slowed: number) {
    try {
      const r = await ddb.send(new UpdateCommand({
        TableName: HAZARDS, Key: { hazardId: id }, UpdateExpression: 'ADD warned :w, slowed :s',
        ConditionExpression: 'attribute_exists(hazardId)', ExpressionAttributeValues: { ':w': warned, ':s': slowed }, ReturnValues: 'ALL_NEW',
      }));
      return { warned: Number(r.Attributes?.warned ?? 0), slowed: Number(r.Attributes?.slowed ?? 0) };
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return null;
      throw e;
    }
  }
  async getContext(road: string) {
    const r = await ddb.send(new GetCommand({ TableName: CONTEXT, Key: { road } }));
    return { fog: !!r.Item?.fog };
  }
  async setContext(road: string, fog: boolean, now: number) {
    await ddb.send(new PutCommand({ TableName: CONTEXT, Item: { road, fog, updatedAt: now } }));
  }
}

/** CloudWatch Embedded Metric Format: one JSON log line per metric, namespace BrakeWave. */
function emf(fn: string) {
  return (name: string, value: number, unit: 'Milliseconds' | 'Count' | 'None') => {
    console.log(JSON.stringify({
      _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{ Namespace: 'BrakeWave', Dimensions: [['Function']], Metrics: [{ Name: name, Unit: unit }] }] },
      Function: fn, [name]: value,
    }));
  };
}

export function makeDeps(fn: string): Deps {
  return {
    store: new DynamoStore(),
    publish: async (topic, payload, retain) => {
      await iot.send(new PublishCommand({
        topic, qos: 1, retain,
        payload: payload === null ? new Uint8Array(0) : new TextEncoder().encode(JSON.stringify(payload)),
      }));
    },
    hash: async (s) => createHash('sha256').update(s).digest('hex'),
    now: () => Date.now(),
    uuid: () => randomUUID(),
    salt: process.env.HASH_SALT ?? '',
    road: YEW,
    features: FEATURES,
    opsPin: process.env.OPS_PIN ?? '',
    metric: emf(fn),
    log: (...a) => console.log(...a),
  };
}
