import { useEffect, useRef, useState } from 'react';
import { bus, useBusStatus } from '../iot/bus';
import { LocalTransport, LOCAL_OPS_PIN } from '../iot/local';
import { TOPICS, type HzMsg, type OpsCmdName, type OpsStreamMsg, type Reason } from '../sentinel/types';

const REASON_LABEL: Record<string, string> = {
  hard_decel: 'Hard deceleration', stationary: 'Stayed stopped (beacon)', corroboration: 'Other vehicles slowing behind',
  echo: 'Hazard Echo (backward wave)', fog: 'Low visibility on road', fleet: 'Trusted fleet device', gps_poor: 'GPS accuracy 50–100 m',
  known_feature: 'Near toll plaza / bump / curve', rate_limited: 'Device sent > 3 brakes in 10 min', operator_collision: 'Operator confirmed collision',
};
const STATE_COL: Record<string, string> = { CRITICAL: 'bg-red-600', CAUTION: 'bg-amber-500 text-neutral-950', ADVISORY: 'bg-sky-700', MONITOR: 'bg-neutral-700' };
const pct = (arr: number[], p: number) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

interface Row { hz: HzMsg; warned: number; slowed: number; topic?: string }

function Gauge({ v }: { v: number }) {
  const col = v >= 80 ? '#dc2626' : v >= 65 ? '#f59e0b' : v >= 40 ? '#0284c7' : '#525252';
  return (
    <div className="relative h-16 w-16 shrink-0 rounded-full" style={{ background: `conic-gradient(${col} ${v * 3.6}deg, #262626 0)` }}>
      <div className="absolute inset-2 flex items-center justify-center rounded-full bg-neutral-900 text-lg font-black" data-testid="confidence">{v}</div>
    </div>
  );
}

function Reasons({ reasons }: { reasons: Reason[] }) {
  return (
    <ul className="space-y-0.5 text-sm" data-testid="reasons">
      {reasons.map((r) => (
        <li key={r.k} className="flex justify-between gap-2">
          <span className="text-neutral-300">{REASON_LABEL[r.k] ?? r.k}</span>
          <b className={r.p >= 0 ? 'text-emerald-400' : 'text-red-400'}>{r.p >= 0 ? '+' : ''}{r.p}</b>
        </li>
      ))}
    </ul>
  );
}

export default function Ops() {
  const { mode } = useBusStatus();
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [feed, setFeed] = useState<OpsStreamMsg[]>([]);
  const [fog, setFog] = useState<boolean | null>(null);
  const [pin, setPin] = useState(() => sessionStorage.getItem('bw-ops-pin') ?? '');
  const [result, setResult] = useState<string>('');
  const [procMs, setProcMs] = useState<number[]>([]);
  const [e2eMs, setE2eMs] = useState<number[]>([]);
  const [, tick] = useState(0);
  const seenSrc = useRef(new Set<string>());

  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { sessionStorage.setItem('bw-ops-pin', pin); }, [pin]);

  useEffect(() => {
    const offHz = bus.subscribe('bw/v1/hz/#', (topic, p: HzMsg | null) => {
      setRows((r) => {
        const n = { ...r };
        if (!p) { for (const [id, row] of Object.entries(n)) if (row.topic === topic) delete n[id]; return n; }
        n[p.hazardId] = { hz: p, warned: r[p.hazardId]?.warned ?? 0, slowed: r[p.hazardId]?.slowed ?? 0, topic };
        return n;
      });
      if (p && !seenSrc.current.has(p.srcEventId)) {
        seenSrc.current.add(p.srcEventId);
        const e2e = Date.now() - p.srcTClient;
        if (e2e >= 0 && e2e < 30000) setE2eMs((a) => [...a, e2e].slice(-20));
      }
    });
    const offOps = bus.subscribe(TOPICS.opsStream, (_t, m: OpsStreamMsg | null) => {
      if (!m) return;
      if (m.type === 'hazard') {
        setRows((r) => ({ ...r, [m.hazard.hazardId]: { hz: m.hazard, warned: m.warned, slowed: m.slowed, topic: r[m.hazard.hazardId]?.topic ?? TOPICS.hz(m.hazard.road, m.hazard.dir, m.hazard.seg) } }));
        setProcMs((a) => [...a, m.processingMs].slice(-20));
      } else if (m.type === 'ack') {
        setRows((r) => (r[m.hazardId] ? { ...r, [m.hazardId]: { ...r[m.hazardId], warned: m.warned, slowed: m.slowed } } : r));
      } else if (m.type === 'cleared') {
        setRows((r) => { const n = { ...r }; delete n[m.hazardId]; return n; });
      } else if (m.type === 'context') setFog(m.fog);
      else if (m.type === 'opsResult') setResult(`${m.ok ? '✓' : '✗'} ${m.cmd}: ${m.message}`);
      if (m.type === 'rejected' || m.type === 'monitor' || m.type === 'cleared' || m.type === 'opsResult' || m.type === 'context') setFeed((f) => [m, ...f].slice(0, 30));
    });
    return () => { offHz(); offOps(); };
  }, []);

  const send = async (cmd: OpsCmdName, hazardId?: string) => {
    setResult(`… ${cmd} sent`);
    try { await bus.publish(TOPICS.opsCmd, { pin, cmd, road: 'YEW', hazardId }); }
    catch (e) { setResult(`✗ ${cmd}: ${(e as Error).message}`); }
  };

  const now = Date.now();
  const list = Object.values(rows).filter((r) => r.hz.expiresAt > now).sort((a, b) => b.hz.confidence - a.hz.confidence);

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-3 py-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-black">Ops — Sentinel dashboard</h1>
          <p className="text-sm text-neutral-400">Yamuna Expressway (YEW) · live hazards, why they scored, and what happened next.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input className="w-32 rounded-lg bg-neutral-800 px-3 py-2" placeholder="Ops PIN" value={pin} onChange={(e) => setPin(e.target.value)} data-testid="ops-pin" inputMode="numeric" />
          <button className="btn-ghost" data-testid="fog-on" onClick={() => send('FOG_ON')} disabled={!pin}>Fog ON</button>
          <button className="btn-ghost" data-testid="fog-off" onClick={() => send('FOG_OFF')} disabled={!pin}>Fog OFF</button>
          <span className="text-sm">Low visibility: <b data-testid="fog-state">{fog === null ? 'unknown' : fog ? 'ON' : 'OFF'}</b></span>
        </div>
      </div>
      {mode === 'local' && (
        <p className="text-xs text-amber-300">Local demo mode: PIN is <b>{LOCAL_OPS_PIN}</b>. <button className="underline" onClick={() => { LocalTransport.resetAll(); location.reload(); }}>Reset local demo data</button></p>
      )}
      {result && <p className="text-sm" data-testid="ops-result">{result}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <section className="space-y-3">
          <h2 className="label">Active hazards ({list.length})</h2>
          {list.length === 0 && <div className="card text-neutral-400">No active hazards. Press “Simulate hard brake (DEMO)” on phone A.</div>}
          {list.map(({ hz, warned, slowed }) => (
            <div key={hz.hazardId} className="card space-y-3" data-testid="hazard-card">
              <div className="flex items-start gap-3">
                <Gauge v={hz.confidence} />
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-bold ${STATE_COL[hz.state]}`} data-testid="hazard-state">{hz.state}</span>
                    <span className="rounded bg-neutral-800 px-2 py-0.5 text-xs font-bold">{hz.kind}</span>
                    <span className="text-sm text-neutral-400">{hz.hazardId}</span>
                  </div>
                  <div className="mt-1 text-sm text-neutral-300">
                    km {(hz.chainageM / 1000).toFixed(2)} · to {hz.dir === 'AGRA' ? 'Agra' : 'Noida'} · seg {hz.seg} · radius {hz.radiusM} m · corroborations {hz.corroborations}
                  </div>
                  <div className="text-sm text-neutral-300">
                    <b data-testid="warned-slowed">{warned} warned · {slowed} slowed within 8 s</b> · expires in {Math.max(0, Math.round((hz.expiresAt - now) / 1000))} s
                  </div>
                </div>
              </div>
              <Reasons reasons={hz.reasons} />
              <div className="flex flex-wrap gap-2">
                <button className="btn-danger text-sm" data-testid="mark-collision" disabled={!pin} onClick={() => send('MARK_COLLISION', hz.hazardId)}>Mark collision</button>
                <button className="btn-ghost text-sm" disabled={!pin} onClick={() => send('ESCALATE', hz.hazardId)}>Escalate to responders</button>
              </div>
            </div>
          ))}
        </section>
        <aside className="space-y-3">
          <div className="card space-y-1">
            <h2 className="label">Latency (last 20)</h2>
            <p className="text-sm">Verifier processing p50 / p95: <b data-testid="proc-latency">{pct(procMs, 50) ?? '—'} / {pct(procMs, 95) ?? '—'} ms</b></p>
            <p className="text-sm">Event → this screen p50 / p95: <b>{pct(e2eMs, 50) ?? '—'} / {pct(e2eMs, 95) ?? '—'} ms</b></p>
            <p className="text-xs text-neutral-500">Cross-device numbers depend on clock sync. The single-clock measurement is phone A’s “Run 20× latency test”.</p>
          </div>
          <div className="card">
            <h2 className="label mb-2">Rejected / monitor / ops feed</h2>
            <ul className="space-y-1 text-sm" data-testid="ops-feed">
              {feed.length === 0 && <li className="text-neutral-500">Nothing yet.</li>}
              {feed.map((m, i) => (
                <li key={i} className="rounded bg-neutral-800 px-2 py-1">
                  {m.type === 'rejected' && <>🚫 Rejected <b>{m.evtType ?? ''}</b>: {m.reason}</>}
                  {m.type === 'monitor' && <>👁 Monitor (silent) {m.confidence} at km {(m.chainageM / 1000).toFixed(2)} — {m.reasons.map((r) => `${r.k} ${r.p > 0 ? '+' : ''}${r.p}`).join(', ')}</>}
                  {m.type === 'cleared' && <>✓ Cleared {m.hazardId} ({m.why})</>}
                  {m.type === 'opsResult' && <>{m.ok ? '✓' : '✗'} {m.cmd}: {m.message}</>}
                  {m.type === 'context' && <>🌫 Low visibility {m.fog ? 'ON' : 'OFF'} on {m.road}</>}
                </li>
              ))}
            </ul>
          </div>
          <p className="text-xs text-neutral-500">Escalate logs only — no calls are made in this prototype. Ops commands are PIN-protected in the Lambda; production would use a Cognito user-pool group.</p>
        </aside>
      </div>
    </div>
  );
}
