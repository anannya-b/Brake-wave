// Lambda: ops commands (FOG_ON/FOG_OFF/MARK_COLLISION/ESCALATE), PIN-checked.
// IoT Rule: SELECT *, clientid() AS clientId FROM 'bw/v1/opscmd'
import { processOpsCmd } from '../../../web/src/sentinel/verifier';
import { makeDeps } from '../lib/deps';

const deps = makeDeps('ops');

export const handler = async (event: Record<string, any>) => {
  const r = await processOpsCmd(event, deps);
  console.log(JSON.stringify({ msg: 'opscmd', cmd: event.cmd, ok: r.ok, clientId: event.clientId }));
  return r;
};
