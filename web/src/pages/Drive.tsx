import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { bus, useBusStatus } from '../iot/bus';
import {
  YEW, PRESETS, REASON_TEXT, directionOf, pointAt, project, segOf, segmentsAhead, type Dir, type PresetId,
} from '../road/road';
import { TOPICS, type EvtMsg, type EvtType, type HzMsg } from '../sentinel/types';
import { WarnEngine, type Announcement, type Evaluation } from '../drive/warn';
import { SensorDetector, requestMotionPermission } from '../drive/detector';
import type { DetectorEvent } from '../drive/detectorCore';
import { chime, playPhrase, unlockAudio, urgentTone } from '../drive/audio';
import type { Lang } from '../drive/phrases';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
const pct = (arr: number[], p: number) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

interface Pos { chainageM: number; dir: Dir | null; speedKmh: number; accM: number; lat: number; lon: number; onRoad: boolean }

export default function Drive() {
  const [sp, setSp] = useSearchParams();
  const presetId = (sp.get('preset') as PresetId | null) ?? null;
  const preset = presetId && PRESETS[presetId] ? PRESETS[presetId] : null;
  const showRaw = sp.get('debug') === '1';
  const { mode } = useBusStatus();

  const [lang, setLang] = useState<Lang>('hi');
  const [started, setStarted] = useState(false);
  const [debug, setDebug] = useState(true);
  const [virtualDrive, setVirtualDrive] = useState(false);
  const [pos, setPos] = useState<Pos>(() => presetPos(preset));
  const [evals, setEvals] = useState<Evaluation[]>([]);
  const [alert, setAlert] = useState<Announcement | null>(null);
  const [alertGap, setAlertGap] = useState<number>(0);
  const [latencies, setLatencies] = useState<number[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [status, setStatus] = useState('Listening for hazards ahead');
  const [beaconOn, setBeaconOn] = useState(false);
  const [latTest, setLatTest] = useState<string | null>(null);
  const [detState, setDetState] = useState('IDLE');
  const [audioMode, setAudioMode] = useState<string>('');

  const posRef = useRef(pos); posRef.current = pos;
  const langRef = useRef(lang); langRef.current = lang;
  const startedRef = useRef(started); startedRef.current = started;
  const hazards = useRef(new Map<string, { hz: HzMsg; topic: string }>());
  const sentIds = useRef(new Set<string>());
  const session = useRef(uuid());
  const engine = useRef(new WarnEngine());
  const beaconTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioQueue = useRef<Promise<unknown>>(Promise.resolve());
  const sensor = useRef<SensorDetector | null>(null);
  const recentCh = useRef<number[]>([]);
  const latWaiters = useRef(new Map<string, (ms: number) => void>());
  const wakeLock = useRef<any>(null);
  const beaconTimerActive = useRef(false);
  const [dismissed, setDismissed] = useState<string[]>([]);

  function presetPos(p: typeof preset): Pos {
    const ch = p ? p.chainageM : 12000;
    const [lat, lon] = pointAt(YEW, ch);
    return { chainageM: ch, dir: p ? p.dir : null, speedKmh: p ? p.speedKmh : 0, accM: 8, lat, lon, onRoad: !!p };
  }

  // reset when preset changes
  useEffect(() => { setPos(presetPos(preset)); engine.current.reset(); /* eslint-disable-next-line */ }, [presetId]);

  // rotate session every 30 min
  useEffect(() => {
    const t = setInterval(() => { session.current = uuid(); }, 30 * 60_000);
    return () => clearInterval(t);
  }, []);

  const addLog = useCallback((s: string) => setLog((l) => [`${new Date().toLocaleTimeString()} ${s}`, ...l].slice(0, 40)), []);

  // ---- receive hazards ----
  const onHz = useCallback((topic: string, payload: HzMsg | null) => {
    if (showRaw) addLog(`⇐ ${topic} ${payload ? JSON.stringify(payload).slice(0, 160) : '(empty = cleared)'}`);
    if (!payload) {
      for (const [id, v] of hazards.current) if (v.topic === topic) hazards.current.delete(id);
      return;
    }
    if (payload.road !== YEW.id) return;
    hazards.current.set(payload.hazardId, { hz: payload, topic });
    if (sentIds.current.has(payload.srcEventId)) {
      const ms = Date.now() - payload.srcTClient;
      sentIds.current.delete(payload.srcEventId);
      setLatencies((l) => [...l, ms].slice(-20));
      latWaiters.current.get(payload.srcEventId)?.(ms);
    }
  }, [addLog, showRaw]);

  // narrow subscriptions: my seg + 4 ahead in my direction (what decides warnings in production)
  const segKey = pos.dir ? `${pos.dir}:${segmentsAhead(YEW, pos.dir, pos.chainageM).join(',')}` : 'none';
  useEffect(() => {
    if (!pos.dir) return;
    const offs = segmentsAhead(YEW, pos.dir, pos.chainageM).map((s) => bus.subscribe(TOPICS.hz(YEW.id, pos.dir as Dir, s), onHz));
    return () => offs.forEach((o) => o());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segKey, onHz]);
  // proof subscription (debug panel): whole road, so C/D can SHOW "not on your path"
  useEffect(() => {
    if (!debug) return;
    return bus.subscribe(`bw/v1/hz/${YEW.id}/#`, onHz);
  }, [debug, onHz]);

  // ---- publish ----
  const publishEvt = useCallback(async (type: EvtType, extra: Partial<EvtMsg> = {}) => {
    const p = posRef.current;
    if (!p.dir) { addLog('Direction unknown — event not sent'); return null; }
    const e: EvtMsg = {
      v: 1, type, eventId: uuid(), session: session.current, road: YEW.id, dir: p.dir, seg: segOf(p.chainageM), chainageM: Math.round(p.chainageM),
      lat: p.lat, lon: p.lon, accM: Math.round(p.accM), speedBeforeKmh: 0, speedAfterKmh: 0, decelMs2: 0, durationMs: 0,
      fleet: false, demo: !!preset || !!extra.demo, tClient: Date.now(), ...extra,
    };
    sentIds.current.add(e.eventId);
    try {
      await bus.publish(TOPICS.evt(e.road, e.dir, e.seg), e);
      addLog(`⇒ ${type} ${e.eventId.slice(0, 8)} @${e.chainageM} m ${e.dir}`);
    } catch (err) { addLog(`publish failed: ${(err as Error).message}`); }
    return e;
  }, [addLog, preset]);

  const stopBeacon = () => { if (beaconTimer.current) clearInterval(beaconTimer.current); beaconTimer.current = null; setBeaconOn(false); };
  const startBeacon = (firstDelayMs: number) => {
    stopBeacon();
    setBeaconOn(true);
    const beacon = () => publishEvt('STOPPED_BEACON', { speedBeforeKmh: 0, speedAfterKmh: 0 });
    setTimeout(() => {
      if (!beaconTimerActive.current) return;
      beacon();
      beaconTimer.current = setInterval(beacon, 10_000);
    }, firstDelayMs);
  };
  const simulateBrake = async () => {
    beaconTimerActive.current = true;
    setPos((p) => ({ ...p, speedKmh: 0 }));
    setStatus('DEMO: hard brake sent — beaconing “stopped”');
    await publishEvt('BRAKE', { speedBeforeKmh: 78, speedAfterKmh: 6, decelMs2: 6.8, durationMs: 2600, demo: true });
    // DEMO compresses the detector's 5 s "still stopped?" check to 2 s; the real detector waits 5 s.
    startBeacon(2000);
  };
  const resume = async () => {
    beaconTimerActive.current = false;
    stopBeacon();
    await publishEvt('RESUMED', { speedBeforeKmh: 5, speedAfterKmh: 35 });
    setPos((p) => ({ ...p, speedKmh: preset ? preset.speedKmh : p.speedKmh }));
    setStatus('Moving again — hazard cleared');
  };

  // ---- 20-run latency test (A subscribes to its own hazard topic; one clock) ----
  const runLatencyTest = async () => {
    const results: number[] = [];
    for (let i = 1; i <= 20; i++) {
      setLatTest(`Run ${i}/20…`);
      session.current = uuid(); // fresh session so the per-session rate limit does not apply
      await publishEvt('BRAKE', { speedBeforeKmh: 78, speedAfterKmh: 6, decelMs2: 6.8, durationMs: 2600, demo: true });
      await new Promise((r) => setTimeout(r, 2000));
      const b = await publishEvt('STOPPED_BEACON', { demo: true });
      if (b) {
        const ms = await new Promise<number | null>((resolve) => {
          const to = setTimeout(() => { latWaiters.current.delete(b.eventId); resolve(null); }, 8000);
          latWaiters.current.set(b.eventId, (v) => { clearTimeout(to); latWaiters.current.delete(b.eventId); resolve(v); });
        });
        if (ms !== null) results.push(ms);
      }
      await publishEvt('RESUMED', { speedBeforeKmh: 5, speedAfterKmh: 35, demo: true });
      await new Promise((r) => setTimeout(r, 1200));
    }
    session.current = uuid();
    const line = `20 runs (${mode === 'aws' ? 'Live AWS' : 'Local demo mode'}): received ${results.length}/20 · p50 ${pct(results, 50)} ms · p95 ${pct(results, 95)} ms · raw [${results.join(', ')}]`;
    setLatTest(line);
    console.info('[latency]', line);
  };

  // ---- real sensors ----
  const onDetector = useCallback((e: DetectorEvent) => {
    setDetState(sensor.current?.core.state ?? 'IDLE');
    if (e.type === 'BRAKE') {
      publishEvt('BRAKE', { speedBeforeKmh: Math.round(e.info.speedBeforeKmh), speedAfterKmh: Math.round(e.info.speedAfterKmh), decelMs2: Math.min(12, e.info.decelMs2), durationMs: e.info.durationMs, demo: false });
      setStatus('Hard brake detected — event sent');
    } else if (e.type === 'STOPPED_BEACON') publishEvt('STOPPED_BEACON', { demo: false });
    else publishEvt('RESUMED', { speedAfterKmh: 35, demo: false });
  }, [publishEvt]);

  const start = async () => {
    unlockAudio();
    try { wakeLock.current = await (navigator as any).wakeLock?.request('screen'); } catch { /* not supported */ }
    if (!preset) {
      const motion = await requestMotionPermission(); // iOS: must be in this tap
      const s = new SensorDetector(onDetector, (f) => {
        const pr = project(YEW, f.lat, f.lon);
        recentCh.current = [...recentCh.current, pr.chainageM].slice(-3);
        const dir = pr.onRoad ? directionOf(YEW, pr.chainageM, f.heading, recentCh.current) : null;
        setPos({ chainageM: pr.chainageM, dir, speedKmh: f.speedKmh, accM: f.accM, lat: f.lat, lon: f.lon, onRoad: pr.onRoad });
        setDetState(s.core.state);
      });
      s.start(motion);
      sensor.current = s;
      setStatus(motion ? 'Sensors on — listening' : 'GPS on (motion sensors not available/denied)');
    } else setStatus(`DEMO POSITION ${preset.id} — listening`);
    setStarted(true);
  };
  useEffect(() => () => { sensor.current?.stop(); stopBeacon(); wakeLock.current?.release?.(); }, []);

  // ---- tick: evaluate hazards, announce, ack, virtual movement ----
  useEffect(() => {
    const t = setInterval(() => {
      const now = Date.now();
      if (virtualDrive && preset) {
        setPos((p) => {
          if (!p.dir || p.speedKmh <= 0) return p;
          const d = (p.speedKmh / 3.6) * 0.5 * (p.dir === 'AGRA' ? 1 : -1);
          const ch = Math.max(0, Math.min(YEW.lengthM, p.chainageM + d));
          const [lat, lon] = pointAt(YEW, ch);
          return { ...p, chainageM: ch, lat, lon };
        });
      }
      const p = posRef.current;
      const me = { road: YEW.id, dir: p.dir, chainageM: p.chainageM, speedKmh: p.speedKmh };
      const list: Evaluation[] = [];
      for (const [id, v] of hazards.current) {
        if (v.hz.expiresAt <= now) { hazards.current.delete(id); continue; }
        const ev = engine.current.evaluate(v.hz, me, now);
        list.push(ev);
        if (ev.ackWarn) {
          const speedAtWarn = p.speedKmh;
          bus.publish(TOPICS.ack(v.hz.hazardId), { v: 1, hazardId: v.hz.hazardId, session: session.current, phase: 'WARN', gapM: Math.round(ev.q.gapM), speedKmh: Math.round(speedAtWarn), tClient: now }).catch(() => {});
          setTimeout(() => {
            const sp8 = posRef.current.speedKmh;
            bus.publish(TOPICS.ack(v.hz.hazardId), { v: 1, hazardId: v.hz.hazardId, session: session.current, phase: 'AFTER8S', gapM: Math.round(ev.q.gapM), speedKmh: Math.round(sp8), speedAtWarnKmh: Math.round(speedAtWarn), tClient: Date.now() }).catch(() => {});
          }, 8000);
        }
        if (ev.announce) {
          const a = ev.announce;
          audioQueue.current = audioQueue.current.then(async () => {
            if (!startedRef.current) return;
            if (a.level === 'banner') { await chime(); return; }
            const times = a.repeat ? 2 : 1;
            for (let i = 0; i < times; i++) {
              if (a.level === 'red') await urgentTone(); else await chime();
              const m = await playPhrase(a.phrase, a.bucket, langRef.current);
              setAudioMode(m === 'clip' ? 'Polly clip' : 'browser speech (Polly clips not generated yet)');
            }
          });
          // DEMO driver reacts to a voice warning: slows to 45 km/h after 3 s (so the "slowed" ack has something to measure)
          if (preset && a.level !== 'banner') setTimeout(() => setPos((q) => (q.speedKmh > 45 ? { ...q, speedKmh: 45 } : q)), 3000);
        }
      }
      setEvals(list);
      const order = { CRITICAL: 3, CAUTION: 2, ADVISORY: 1, MONITOR: 0 } as const;
      const top = list.filter((e) => e.q.ok).sort((a, b) => order[b.hz.state] - order[a.hz.state] || a.q.gapM - b.q.gapM)[0];
      if (top) {
        setAlert({ hazardId: top.hz.hazardId, bucket: 0, state: top.hz.state, phrase: top.hz.kind === 'COLLISION' ? 'collision' : top.hz.state === 'CRITICAL' ? 'critical' : top.hz.state === 'CAUTION' ? 'caution' : 'advisory', level: top.hz.kind === 'COLLISION' || top.hz.state === 'CRITICAL' ? 'red' : top.hz.state === 'CAUTION' ? 'amber' : 'banner', repeat: false });
        setAlertGap(top.q.gapM);
      } else setAlert(null);
    }, 500);
    return () => clearInterval(t);
  }, [virtualDrive, preset]);

  const setPreset = (id: string) => {
    const next = new URLSearchParams(sp);
    if (id) next.set('preset', id); else next.delete('preset');
    setSp(next);
  };

  const p50 = pct(latencies, 50), p95 = pct(latencies, 95);
  const big = alert && alert.level !== 'banner' && !dismissed.includes(alert.hazardId + alert.state + alert.phrase);
  const word = alert ? (alert.level === 'red' ? (lang === 'hi' ? 'रुको' : 'STOP') : lang === 'hi' ? 'सावधान' : 'CAUTION') : '';

  return (
    <div className="relative mx-auto max-w-xl space-y-3 px-3 py-3">
      {big && (
        <div data-testid="alert-full" data-level={alert!.level}
          className={`fixed inset-0 z-40 flex flex-col items-center justify-center gap-4 p-6 text-center ${alert!.level === 'red' ? 'bg-red-700' : 'bg-amber-500 text-neutral-950'}`}>
          <div className="text-7xl font-black sm:text-8xl">{word}</div>
          <div className="text-3xl font-bold">{Math.round(alertGap)} m {lang === 'hi' ? 'आगे' : 'ahead'}</div>
          <div className="text-lg font-semibold">
            {alert!.phrase === 'collision' ? (lang === 'hi' ? 'आगे टक्कर — लेन में न रुकें' : 'Collision ahead — do not stop in lane') : alert!.level === 'red' ? (lang === 'hi' ? 'अचानक ब्रेक — तुरंत धीमे करें' : 'Emergency braking — slow down now') : (lang === 'hi' ? 'वाहन धीमे हैं — गति कम करें' : 'Vehicles slowing — reduce speed')}
          </div>
          <div className="text-sm opacity-80">{preset ? `DEMO POSITION ${preset.id}` : ''} · {alert!.state}</div>
          <button className="mt-2 rounded-lg bg-black/30 px-3 py-1 text-sm" data-testid="alert-minimise" onClick={() => setDismissed((d) => [...d, alert!.hazardId + alert!.state + alert!.phrase])}>minimise (demo)</button>
          <div className="fixed bottom-2 left-0 right-0 text-center text-xs opacity-80">Research prototype. Does not replace safe driving, speed limits, road signs or emergency services.</div>
        </div>
      )}
      {alert && alert.level === 'banner' && (
        <div data-testid="alert-banner" className="rounded-xl border border-amber-500 bg-amber-950 p-3 text-amber-200">
          {lang === 'hi' ? 'आगे ट्रैफ़िक धीमा हो सकता है' : 'Traffic may be slowing ahead'} — {Math.round(alertGap)} m (ADVISORY)
        </div>
      )}

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <select data-testid="preset-select" className="rounded-lg bg-neutral-800 px-3 py-2" value={presetId ?? ''} onChange={(e) => setPreset(e.target.value)}>
            <option value="">Real GPS (drive / walk)</option>
            {(Object.keys(PRESETS) as PresetId[]).map((id) => <option key={id} value={id}>DEMO {PRESETS[id].label}</option>)}
          </select>
          <div className="ml-auto flex overflow-hidden rounded-lg border border-neutral-700 text-sm">
            <button className={`px-3 py-2 ${lang === 'hi' ? 'bg-neutral-700' : ''}`} onClick={() => setLang('hi')}>हिंदी</button>
            <button className={`px-3 py-2 ${lang === 'en' ? 'bg-neutral-700' : ''}`} onClick={() => setLang('en')}>English</button>
          </div>
        </div>
        {preset && <div className="rounded-lg bg-indigo-950 px-3 py-1 text-center text-sm font-bold tracking-wide text-indigo-200" data-testid="demo-position">DEMO POSITION {preset.id} · km {(preset.chainageM / 1000).toFixed(1)} · to {preset.dir === 'AGRA' ? 'Agra' : 'Noida'} · {pos.speedKmh} km/h</div>}
        <div className="text-center">
          <div className="text-2xl font-black" data-testid="drive-status">{status}</div>
          {!started && <p className="text-sm text-neutral-400">Tap Start to enable sound{preset ? '' : ', GPS and motion sensors'}. Warnings show on screen even before Start.</p>}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-primary col-span-2 text-lg" data-testid="start" onClick={start} disabled={started}>{started ? 'Started ✓' : 'Start'}</button>
          <button className="btn-danger" data-testid="sim-brake" onClick={simulateBrake}>Simulate hard brake (DEMO)</button>
          <button className="btn-ghost" data-testid="resume" onClick={resume} disabled={!beaconOn}>I’m moving again</button>
        </div>
        {preset && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={virtualDrive} onChange={(e) => setVirtualDrive(e.target.checked)} /> Drive virtually at {preset.speedKmh} km/h (DEMO — countdown 800 → 200 m)</label>
        )}
        {audioMode && <p className="text-xs text-neutral-500">Audio: {audioMode}</p>}
      </div>

      <div className="card space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-bold">Debug / proof panel</h3>
          <button className="text-sm underline" onClick={() => setDebug((d) => !d)}>{debug ? 'hide' : 'show'}</button>
        </div>
        {debug && (
          <>
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div><div className="label">Speed</div>{pos.speedKmh.toFixed(0)} km/h</div>
              <div><div className="label">Accel</div>{sensor.current ? sensor.current.live.accelMs2.toFixed(1) + ' m/s²' : '—'}</div>
              <div><div className="label">GPS acc.</div>{pos.accM.toFixed(0)} m</div>
              <div><div className="label">Heading</div>{sensor.current?.live.heading?.toFixed(0) ?? '—'}</div>
              <div><div className="label">Chainage</div>{Math.round(pos.chainageM)} m {pos.onRoad ? '' : '(off road)'}</div>
              <div><div className="label">Dir / seg</div>{pos.dir ?? 'unknown'} / {segOf(pos.chainageM)}</div>
              <div><div className="label">Detector</div>{preset ? 'demo' : detState}</div>
              <div><div className="label">Latency p50/p95</div><span data-testid="latency">{p50 ?? '—'} / {p95 ?? '—'} ms</span></div>
              <div><div className="label">Samples</div>{latencies.length}/20</div>
            </div>
            {sensor.current?.live.gpsError && <p className="text-sm text-red-400">GPS: {sensor.current.live.gpsError}</p>}
            <div className="space-y-1" data-testid="hazard-evals">
              {evals.length === 0 && <p className="text-sm text-neutral-500">No hazards on the road.</p>}
              {evals.map((e) => (
                <div key={e.hz.hazardId} data-testid="hazard-eval" data-ok={e.q.ok ? '1' : '0'}
                  className={`rounded-lg px-2 py-1 text-sm ${e.q.ok ? 'bg-red-950 text-red-200' : 'bg-neutral-800 text-neutral-400'}`}>
                  {e.q.ok ? '⚠️' : '○'} {e.hz.kind} {e.hz.state} {e.hz.confidence} · km {(e.hz.chainageM / 1000).toFixed(1)} {e.hz.dir} ·{' '}
                  {e.q.ok ? `${Math.round(e.q.gapM)} m ahead — ${REASON_TEXT.ok}` : `Hazard on road — ${REASON_TEXT[e.q.reason]}`}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button className="btn-ghost text-sm" data-testid="latency-test" onClick={runLatencyTest} disabled={!!latTest && latTest.startsWith('Run')}>Run 20× latency test</button>
              {latTest && <span className="text-xs text-neutral-300" data-testid="latency-result">{latTest}</span>}
            </div>
          </>
        )}
      </div>
      {showRaw && (
        <div className="card">
          <h3 className="font-bold">Raw message log (?debug=1)</h3>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs text-neutral-400">{log.join('\n')}</pre>
        </div>
      )}
    </div>
  );
}
