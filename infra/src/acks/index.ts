// Lambda: ack aggregator. IoT Rule: SELECT *, topic(4) AS hazardIdFromTopic FROM 'bw/v1/ack/+'
import { processAck } from '../../../web/src/sentinel/verifier';
import { makeDeps } from '../lib/deps';

const deps = makeDeps('acks');

export const handler = async (event: Record<string, any>) => {
  const r = await processAck(event, deps, event.hazardIdFromTopic);
  console.log(JSON.stringify({ msg: 'ack', hazardId: event.hazardIdFromTopic, result: r }));
  return r;
};
