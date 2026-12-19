import { PRESETS, type PresetId } from '../road/road';

/** Keeps ?transport=local when the current tab was forced to local mode. */
export function withTransport(path: string) {
  const forced = typeof sessionStorage !== 'undefined' && sessionStorage.getItem('bw-transport') === 'local';
  if (!forced) return path;
  return path + (path.includes('?') ? '&' : '?') + 'transport=local';
}

export function PhoneButtons() {
  const open = (path: string, name: string) => window.open(withTransport(path), name);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {(Object.keys(PRESETS) as PresetId[]).map((id) => (
        <button key={id} className="btn-ghost" data-testid={`open-${id}`} onClick={() => open(`/drive?preset=${id}`, `bw-phone-${id}`)} title={PRESETS[id].label}>
          Open phone {id}
        </button>
      ))}
      <button className="btn-ghost" data-testid="open-ops" onClick={() => open('/ops', 'bw-ops')}>Open Ops</button>
    </div>
  );
}
