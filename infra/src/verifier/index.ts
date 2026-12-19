// Lambda: Sentinel verifier. Triggered by IoT Rule:
//   SELECT *, clientid() AS clientId, timestamp() AS tIot FROM 'bw/v1/evt/+/+/+'
import { processEvent } from '../../../web/src/sentinel/verifier';
import { makeDeps } from '../lib/deps';

const deps = makeDeps('verifier');

export const handler = async (event: Record<string, unknown>) => {
  const { clientId: _c, tIot: _t, ...evt } = event; // never stored
  const r = await processEvent(evt, deps);
  console.log(JSON.stringify({ msg: 'verifier', ...r }));
  return r;
};
