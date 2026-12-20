import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SimEngine, DT, BRAKE_AT_S, fogSafeSpeed, type SimMetrics, type SimParams } from '../sim/engine';
import { PhoneButtons } from '../components/PhoneButtons';

const VIEW_FROM = 1500, VIEW_TO = 3950, END_T = 90;

function draw(cv: HTMLCanvasElement, e: SimEngine, title: string) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#0a0a0a'; g.fillRect(0, 0, w, h);
  const X = (m: number) => ((m - VIEW_FROM) / (VIEW_TO - VIEW_FROM)) * (w - 20) + 10;
  const roadY = h / 2 - 14;
  g.fillStyle = '#262626'; g.fillRect(0, roadY, w, 28);
  g.strokeStyle = '#525252'; g.setLineDash([8, 10]); g.beginPath(); g.moveTo(0, roadY + 14); g.lineTo(w, roadY + 14); g.stroke(); g.setLineDash([]);
  // km ticks
  g.fillStyle = '#737373'; g.font = '10px system-ui';
  for (let m = 1500; m <= 4000; m += 500) { g.fillRect(X(m), roadY + 30, 1, 5); g.fillText(`${m} m`, X(m) - 12, roadY + 46); }
  // fog visibility bar
  const vis = e.p.visibilityM;
  g.fillStyle = 'rgba(163,163,163,.25)'; g.fillRect(10, h - 14, X(VIEW_FROM + vis) - 10, 6);
  g.fillStyle = '#a3a3a3'; g.fillText(`visibility ${vis} m`, 12, h - 18);
  for (const c of e.cars) {
    const x = X(c.x);
    if (x < -10 || x > w + 10) continue;
    let col = c.equipped && e.p.brakeWave ? '#22d3ee' : '#e5e5e5';
    if (c.warnedAt !== null) col = '#fbbf24';
    if (c.id === 0 && e.t >= BRAKE_AT_S) col = '#f87171';
    if (c.crashed) col = e.t < c.flashUntil && Math.floor(e.t * 8) % 2 ? '#ffffff' : '#ef4444';
    g.fillStyle = col;
    g.fillRect(x - 3, roadY + 6, 6, 16);
    if (c.slowing) { g.strokeStyle = '#fbbf24'; g.strokeRect(x - 5, roadY + 3, 10, 22); }
  }
  g.fillStyle = '#fafafa'; g.font = 'bold 13px system-ui';
  g.fillText(title, 10, 18);
  g.font = '12px system-ui'; g.fillStyle = '#d4d4d4';
  g.fillText(`t = ${e.t.toFixed(1)} s   collisions: ${e.collisions}`, 10, 36);
}

function Metrics({ m, label }: { m: SimMetrics; label: string }) {
  return (
    <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4" data-testid={`metrics-${label}`}>
      <div><div className="label">Collisions</div><div className="text-2xl font-black" data-testid={`collisions-${label}`}>{m.collisions}</div></div>
      <div><div className="label">Min gap</div><div className="text-lg font-bold">{Number.isFinite(m.minGapM) ? m.minGapM.toFixed(1) + ' m' : '—'}</div></div>
      <div><div className="label">Warned / slowed</div><div className="text-lg font-bold">{m.warned} / {m.slowed}</div></div>
      <div><div className="label">Avg warning lead</div><div className="text-lg font-bold">{m.avgLeadTimeS === null ? '—' : m.avgLeadTimeS.toFixed(1) + ' s'}</div></div>
    </div>
  );
}

export default function Sim() {
  const [sp] = useSearchParams();
  const judge = sp.get('tour') === '1' || sp.get('judge') === '1';
  const [seed, setSeed] = useState(42);
  const [visibilityM, setVis] = useState(50);
  const [equippedPct, setPct] = useState(100);
  const [latencyMs, setLat] = useState(600);
  const [brakeWave, setBW] = useState(true);
  const [sideBySide, setSBS] = useState(true);
  const [speed, setSpeed] = useState(4);
  const [playing, setPlaying] = useState(false);
  const [, setFrame] = useState(0);
  const [runId, setRunId] = useState(0);
  const cvA = useRef<HTMLCanvasElement>(null);
  const cvB = useRef<HTMLCanvasElement>(null);

  const params: SimParams = { seed, visibilityM, equippedPct, latencyMs, brakeWave };
  const engines = useMemo(() => {
    const base = { seed, visibilityM, equippedPct, latencyMs };
    return sideBySide
      ? [new SimEngine({ ...base, brakeWave: false }), new SimEngine({ ...base, brakeWave: true })]
      : [new SimEngine({ ...base, brakeWave })];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, visibilityM, equippedPct, latencyMs, brakeWave, sideBySide, runId]);

  useEffect(() => { setPlaying(false); }, [engines]);

  useEffect(() => {
    let raf = 0, last = performance.now(), acc = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (playing) {
        acc += dt * speed;
        while (acc >= DT) { for (const e of engines) if (e.t < END_T) e.step(); acc -= DT; }
        if (engines.every((e) => e.t >= END_T)) setPlaying(false);
      }
      const titles = sideBySide ? ['Brake Wave OFF', `Brake Wave ON · ${equippedPct}% equipped · ${latencyMs} ms`] : [brakeWave ? `Brake Wave ON · ${equippedPct}% equipped` : 'Brake Wave OFF'];
      if (cvA.current) draw(cvA.current, engines[0], titles[0]);
      if (cvB.current && engines[1]) draw(cvB.current, engines[1], titles[1]);
      setFrame((f) => (f + 1) % 1_000_000);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engines, playing, speed, sideBySide, brakeWave, equippedPct, latencyMs]);


  const slider = (label: string, v: number, set: (n: number) => void, min: number, max: number, step: number, unit: string, testid: string) => (
    <label className="block">
      <div className="flex justify-between text-sm"><span>{label}</span><b>{v}{unit}</b></div>
      <input data-testid={testid} type="range" className="w-full accent-amber-400" min={min} max={max} step={step} value={v} onChange={(e) => set(Number(e.target.value))} />
    </label>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-3 py-4">
      {judge && (
        <div className="card border-amber-600 bg-amber-950/40" data-testid="tour-steps">
          <h2 className="text-lg font-bold text-amber-300">Quick tour</h2>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-neutral-200">
            <li>Press <b>Play</b>. Left: no warnings, cars pile into the stalled truck in 50 m fog. Right: Brake Wave warns equipped cars (cyan → amber) and the pile-up shrinks.</li>
            <li>Drag <b>% equipped</b> down to 20 % and press Play again — partial adoption still helps in this simulation.</li>
            <li>Open the 4 virtual phones below, press <b>Simulate hard brake</b> on phone A, then watch B warn while C and D stay silent. Ops shows the score and reasons.</li>
          </ol>
          <div className="mt-3"><PhoneButtons /></div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-3">
          <div className={sideBySide ? 'grid gap-3 md:grid-cols-2' : ''}>
            <div className="card p-2">
              <canvas ref={cvA} className="h-40 w-full" data-testid="sim-canvas-a" />
              <Metrics m={engines[0].metrics()} label={sideBySide ? 'off' : 'single'} />
            </div>
            {sideBySide && engines[1] && (
              <div className="card p-2">
                <canvas ref={cvB} className="h-40 w-full" data-testid="sim-canvas-b" />
                <Metrics m={engines[1].metrics()} label="on" />
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" data-testid="sim-play" onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>
            <button className="btn-ghost" data-testid="sim-reset" onClick={() => setRunId((r) => r + 1)}>Reset</button>
            <button className="btn-ghost" onClick={() => setSeed(Math.floor(Math.random() * 100000))}>New seed</button>
            <span className="self-center text-sm text-neutral-400">seed <b data-testid="sim-seed">{seed}</b> · “Re-run same seed” = Reset</span>
            <select className="rounded-lg bg-neutral-800 px-2 text-sm" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              {[1, 2, 4, 8, 16].map((s) => <option key={s} value={s}>{s}× speed</option>)}
            </select>
          </div>
          <p className="text-xs text-neutral-500">
            Legend: white = unequipped · cyan = Brake Wave equipped · amber = warned · amber box = slowing (Hazard Echo reporter) · red = stopped/crashed.
            Scenario: at t = 10 s the lead car brakes at 7.5 m/s² to a stop (stalled truck). 30 cars, IDM (v0 80 km/h, T 1.2 s, a 1.0, b 2.0, s0 2 m),
            fog perception with 1.5 ± 0.3 s reaction. Warned cars slow at 3 m/s² to a fog-safe speed of {(fogSafeSpeed(visibilityM) * 3.6).toFixed(0)} km/h.
          </p>
        </div>
        <div className="card space-y-4">
          {slider('Visibility (fog)', visibilityM, setVis, 30, 300, 10, ' m', 'sim-vis')}
          {slider('% equipped', equippedPct, setPct, 0, 100, 10, ' %', 'sim-pct')}
          {slider('Network latency', latencyMs, setLat, 0, 3000, 100, ' ms', 'sim-lat')}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sideBySide} onChange={(e) => setSBS(e.target.checked)} data-testid="sim-sbs" /> Side-by-side (Off left / On right, same seed)</label>
          {!sideBySide && (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={brakeWave} onChange={(e) => setBW(e.target.checked)} /> Brake Wave On</label>
          )}
          <p className="text-xs text-neutral-500">Params: {JSON.stringify(params)}</p>
          <p className="text-xs font-semibold text-neutral-400">Simulation with stated assumptions; not field data.</p>
        </div>
      </div>
    </div>
  );
}
