import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PhoneButtons } from '../components/PhoneButtons';

/* ------------------------------------------------------------------ */
/* Hero road animation                                                 */
/* ------------------------------------------------------------------ */

function HeroRoad() {
  // Cars travel left → right on the top carriageway; the lead car brakes, a warning wave runs backward.
  const cars = [0, 1, 2, 3, 4, 5];
  return (
    <div className="relative mx-auto mt-12 w-full max-w-4xl overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-b from-neutral-900 to-neutral-950 shadow-2xl shadow-red-950/30">
      <svg viewBox="0 0 800 200" className="block h-auto w-full" role="img" aria-label="A car brakes in fog; vehicles behind it are warned">
        <defs>
          <linearGradient id="fog" x1="0" x2="1">
            <stop offset="0" stopColor="#0a0a0a" stopOpacity="0" />
            <stop offset="0.55" stopColor="#d4d4d4" stopOpacity="0.10" />
            <stop offset="1" stopColor="#e5e5e5" stopOpacity="0.28" />
          </linearGradient>
          <radialGradient id="pulse">
            <stop offset="0" stopColor="#ef4444" stopOpacity="0.55" />
            <stop offset="1" stopColor="#ef4444" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* road */}
        <rect x="0" y="50" width="800" height="100" fill="#171717" />
        <line x1="0" y1="100" x2="800" y2="100" stroke="#404040" strokeWidth="2" strokeDasharray="18 14" className="bw-dash" />
        <line x1="0" y1="52" x2="800" y2="52" stroke="#525252" strokeWidth="2" />
        <line x1="0" y1="148" x2="800" y2="148" stroke="#525252" strokeWidth="2" />
        {/* braking car (lead) */}
        <circle cx="640" cy="76" r="60" fill="url(#pulse)" className="bw-pulse" />
        <g transform="translate(620 66)">
          <rect width="40" height="20" rx="5" fill="#ef4444" />
          <rect x="-3" y="3" width="4" height="5" rx="1" fill="#fecaca" />
          <rect x="-3" y="12" width="4" height="5" rx="1" fill="#fecaca" />
        </g>
        {/* following cars, warned in sequence */}
        {cars.map((i) => (
          <g key={i} transform={`translate(${520 - i * 92} 66)`}>
            <rect width="40" height="20" rx="5" className="bw-warned" style={{ animationDelay: `${0.35 * i + 0.6}s` }} />
          </g>
        ))}
        {/* opposite carriageway cars stay calm */}
        {[0, 1, 2].map((i) => (
          <g key={i} transform={`translate(${160 + i * 240} 114)`}>
            <rect width="40" height="20" rx="5" fill="#3f3f46" />
          </g>
        ))}
        {/* fog */}
        <rect x="0" y="0" width="800" height="200" fill="url(#fog)" />
        <text x="640" y="40" textAnchor="middle" fill="#fca5a5" fontSize="13" fontWeight="700">Hard brake</text>
        <text x="300" y="40" textAnchor="middle" fill="#fcd34d" fontSize="13" fontWeight="700">← warning travels back</text>
        <text x="400" y="182" textAnchor="middle" fill="#737373" fontSize="12">opposite side · not warned</text>
      </svg>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Interactive How it works                                            */
/* ------------------------------------------------------------------ */

type Step = 'detect' | 'verify' | 'warn';
const STEPS: { id: Step; n: string; title: string; where: string; blurb: string }[] = [
  { id: 'detect', n: '01', title: 'Detect', where: 'On the phone', blurb: 'Speed and motion sensors spot a sustained hard stop. Short spikes from potholes and bumps are ignored.' },
  { id: 'verify', n: '02', title: 'Verify', where: 'In the cloud', blurb: 'An explainable confidence score checks whether the hazard is real before anyone is warned.' },
  { id: 'warn', n: '03', title: 'Warn', where: 'On the phones behind', blurb: 'Only vehicles approaching on the same side hear a short voice alert in Hindi or English.' },
];

function DetectPanel() {
  const [speed, setSpeed] = useState(78);
  const [phase, setPhase] = useState<'cruise' | 'braking' | 'event'>('cruise');
  useEffect(() => {
    if (phase !== 'braking') return;
    const id = setInterval(() => {
      setSpeed((s) => {
        const n = Math.max(6, s - 6);
        if (n === 6) setPhase('event');
        return n;
      });
    }, 160);
    return () => clearInterval(id);
  }, [phase]);
  const reset = () => { setSpeed(78); setPhase('cruise'); };
  return (
    <div className="grid items-center gap-6 sm:grid-cols-2">
      <div className="flex flex-col items-center">
        <div className="relative flex h-44 w-44 items-center justify-center rounded-full border-8 border-neutral-800">
          <svg className="absolute inset-0 -rotate-90" viewBox="0 0 100 100">
            <circle cx="50" cy="50" r="44" fill="none" stroke={phase === 'cruise' ? '#22d3ee' : '#ef4444'} strokeWidth="6"
              strokeDasharray={`${(speed / 100) * 276} 276`} strokeLinecap="round" style={{ transition: 'stroke-dasharray .15s linear' }} />
          </svg>
          <div className="text-center">
            <div className="text-5xl font-black tabular-nums">{speed}</div>
            <div className="text-xs uppercase tracking-widest text-neutral-400">km/h</div>
          </div>
        </div>
      </div>
      <div className="space-y-4">
        <div className={`rounded-xl border px-4 py-3 text-sm font-semibold transition ${phase === 'event' ? 'border-red-500/60 bg-red-500/10 text-red-300' : 'border-white/10 bg-white/5 text-neutral-300'}`}>
          {phase === 'cruise' && 'Cruising. Nothing is sent. Your location stays on your phone.'}
          {phase === 'braking' && 'Speed dropping fast… checking it is sustained.'}
          {phase === 'event' && 'Brake event detected. One small, anonymous message is sent.'}
        </div>
        {phase === 'event'
          ? <button className="btn-ghost" onClick={reset}>Reset</button>
          : <button className="btn-danger" disabled={phase === 'braking'} onClick={() => setPhase('braking')} data-testid="hiw-brake">Brake hard</button>}
      </div>
    </div>
  );
}

const SIGNALS = [
  { k: 'brake', label: 'Hard deceleration', p: 35, on: true },
  { k: 'stopped', label: 'Stayed stopped 5 s+', p: 20, on: true },
  { k: 'follower', label: 'Another car slowing behind', p: 20, on: false },
  { k: 'fog', label: 'Low visibility on this road', p: 10, on: false },
  { k: 'toll', label: 'Near a toll plaza or speed bump', p: -30, on: false },
] as const;

function band(score: number) {
  if (score >= 80) return { name: 'Critical', cls: 'text-red-400', bar: 'bg-red-500', desc: 'Urgent tone + voice, repeated once.' };
  if (score >= 65) return { name: 'Caution', cls: 'text-amber-300', bar: 'bg-amber-400', desc: 'Full-screen alert + voice.' };
  if (score >= 40) return { name: 'Advisory', cls: 'text-sky-300', bar: 'bg-sky-400', desc: 'Soft chime + small banner.' };
  return { name: 'Monitor', cls: 'text-neutral-400', bar: 'bg-neutral-500', desc: 'Silent. Nobody is disturbed.' };
}

function VerifyPanel() {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(SIGNALS.map((s) => [s.k, s.on])));
  const score = useMemo(() => Math.max(0, Math.min(100, SIGNALS.reduce((a, s) => a + (on[s.k] ? s.p : 0), 0))), [on]);
  const b = band(score);
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      <div className="space-y-2">
        <p className="text-sm text-neutral-400">Toggle the signals and watch the score respond.</p>
        {SIGNALS.map((s) => (
          <button key={s.k} onClick={() => setOn((o) => ({ ...o, [s.k]: !o[s.k] }))} data-testid={`sig-${s.k}`}
            className={`flex w-full items-center justify-between rounded-xl border px-4 py-2.5 text-left text-sm transition ${on[s.k] ? 'border-white/20 bg-white/10 text-white' : 'border-white/5 bg-transparent text-neutral-500 hover:border-white/15'}`}>
            <span className="flex items-center gap-3">
              <span className={`h-4 w-4 rounded-full border-2 ${on[s.k] ? (s.p < 0 ? 'border-sky-400 bg-sky-400' : 'border-amber-400 bg-amber-400') : 'border-neutral-600'}`} />
              {s.label}
            </span>
            <span className={`font-mono ${s.p < 0 ? 'text-sky-300' : 'text-amber-300'}`}>{s.p > 0 ? '+' : ''}{s.p}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-col justify-center rounded-2xl border border-white/10 bg-black/30 p-6">
        <div className="label">Hazard confidence</div>
        <div className="mt-1 flex items-baseline gap-3">
          <span className="text-6xl font-black tabular-nums" data-testid="hiw-score">{score}</span>
          <span className={`text-2xl font-bold ${b.cls}`}>{b.name}</span>
        </div>
        <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-neutral-800">
          <div className={`h-full ${b.bar} transition-all duration-500`} style={{ width: `${score}%` }} />
        </div>
        <div className="mt-2 flex justify-between text-[10px] uppercase tracking-wider text-neutral-500">
          <span>Monitor</span><span>Advisory 40</span><span>Caution 65</span><span>Critical 80</span>
        </div>
        <p className="mt-4 text-sm text-neutral-300">{b.desc}</p>
        <p className="mt-1 text-xs text-neutral-500">Every warning carries its reasons, so you can always see why it fired.</p>
      </div>
    </div>
  );
}

const WARN_CARS = [
  { id: 'B', label: 'Behind, same side', x: 18, lane: 0, warned: true },
  { id: 'E', label: 'Further behind', x: 4, lane: 0, warned: true },
  { id: 'D', label: 'Ahead of hazard', x: 86, lane: 0, warned: false },
  { id: 'C', label: 'Opposite side', x: 60, lane: 1, warned: false },
];

function WarnPanel() {
  const [sel, setSel] = useState('B');
  const [lang, setLang] = useState<'hi' | 'en'>('hi');
  const car = WARN_CARS.find((c) => c.id === sel)!;
  const msg = car.warned
    ? (lang === 'hi' ? 'सावधान। आगे 900 मीटर पर वाहन धीमे हैं। गति कम करें।' : 'Caution. Vehicles slowing 900 metres ahead. Reduce speed.')
    : (lang === 'hi' ? '— कोई चेतावनी नहीं —' : '— No alert. This hazard is not on your path. —');
  return (
    <div className="space-y-5">
      <p className="text-sm text-neutral-400">Tap a vehicle to see what its driver hears.</p>
      <div className="relative h-36 rounded-2xl border border-white/10 bg-neutral-900">
        <div className="absolute inset-x-0 top-1/2 border-t-2 border-dashed border-neutral-700" />
        <span className="absolute left-3 top-2 text-[10px] uppercase tracking-wider text-neutral-500">To Agra →</span>
        <span className="absolute bottom-2 right-3 text-[10px] uppercase tracking-wider text-neutral-500">← To Noida</span>
        <div className="absolute top-[22%] h-7 w-12 -translate-x-1/2 rounded-md bg-red-500 shadow-lg shadow-red-500/40" style={{ left: '72%' }}>
          <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-bold text-red-300">HAZARD</span>
        </div>
        {WARN_CARS.map((c) => (
          <button key={c.id} onClick={() => setSel(c.id)} data-testid={`warn-car-${c.id}`}
            className={`absolute h-7 w-12 -translate-x-1/2 rounded-md text-xs font-bold transition ${c.lane === 0 ? 'top-[22%]' : 'top-[60%]'} ${c.warned ? 'bg-amber-400 text-neutral-950' : 'bg-neutral-600 text-white'} ${sel === c.id ? 'ring-4 ring-white/70 scale-110' : 'hover:scale-105'}`}
            style={{ left: `${c.x}%` }}>{c.id}</button>
        ))}
      </div>
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 sm:flex-row sm:items-center sm:justify-between ${car.warned ? 'border-amber-400/40 bg-amber-400/10' : 'border-white/10 bg-white/5'}`}>
        <div>
          <div className="label">{car.label}</div>
          <div className={`mt-1 text-lg font-semibold ${car.warned ? 'text-amber-200' : 'text-neutral-400'}`}>{msg}</div>
        </div>
        <div className="flex shrink-0 rounded-lg bg-black/40 p-1 text-sm">
          {(['hi', 'en'] as const).map((l) => (
            <button key={l} onClick={() => setLang(l)} className={`rounded-md px-3 py-1 ${lang === l ? 'bg-white text-neutral-950' : 'text-neutral-400'}`}>{l === 'hi' ? 'हिन्दी' : 'English'}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

function HowItWorks() {
  const [step, setStep] = useState<Step>('detect');
  return (
    <section id="how" className="mx-auto max-w-5xl scroll-mt-20 px-4 py-20">
      <p className="label text-center">How it works</p>
      <h2 className="mt-2 text-center text-3xl font-black sm:text-4xl">Detect. Verify. Warn.</h2>
      <div className="mt-10 grid gap-3 sm:grid-cols-3">
        {STEPS.map((s) => (
          <button key={s.id} onClick={() => setStep(s.id)} data-testid={`step-${s.id}`}
            className={`rounded-2xl border p-5 text-left transition ${step === s.id ? 'border-amber-400/60 bg-amber-400/10' : 'border-white/10 bg-white/[.03] hover:border-white/25'}`}>
            <div className="flex items-center justify-between">
              <span className={`font-mono text-sm ${step === s.id ? 'text-amber-300' : 'text-neutral-500'}`}>{s.n}</span>
              <span className="text-[10px] uppercase tracking-wider text-neutral-500">{s.where}</span>
            </div>
            <div className="mt-2 text-xl font-bold">{s.title}</div>
            <p className="mt-1 text-sm text-neutral-400">{s.blurb}</p>
          </button>
        ))}
      </div>
      <div className="mt-6 rounded-3xl border border-white/10 bg-white/[.03] p-6 sm:p-8">
        {step === 'detect' && <DetectPanel />}
        {step === 'verify' && <VerifyPanel />}
        {step === 'warn' && <WarnPanel />}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

const PILLARS = [
  { t: 'Privacy first', d: 'Phones listen, they don’t report. Location only leaves the device when it brakes hard, and identities rotate.' },
  { t: 'Direction-aware', d: 'Warnings reach only the vehicles behind the hazard on the same carriageway. Opposite traffic stays undisturbed.' },
  { t: 'Eyes on the road', d: 'Audio-first alerts in Hindi and English. No taps, no maps, nothing to read while moving.' },
];

const AWS = ['IoT Core', 'Lambda', 'DynamoDB', 'Cognito', 'Polly', 'Amplify', 'CloudWatch'];

export default function Landing() {
  const navigate = useNavigate();
  const tryIt = () => navigate('/sim?tour=1');
  const scrollToHow = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = document.getElementById('how');
    if (!el) return;
    const header = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
    const y = el.getBoundingClientRect().top + window.scrollY - header - 8;
    window.scrollTo({ top: y, behavior: 'smooth' });
    // Fallback for containers where window does not scroll
    if (Math.abs(window.scrollY - y) > 4 && document.scrollingElement?.scrollTop === 0) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return (
    <div className="overflow-hidden">
      {/* Hero */}
      <section className="relative px-4 pb-16 pt-16 sm:pt-24">
        <div className="pointer-events-none absolute left-1/2 top-0 h-[520px] w-[900px] -translate-x-1/2 rounded-full bg-red-600/20 blur-[120px]" />
        <div className="relative mx-auto max-w-4xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-neutral-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" /> Cooperative fog-collision early warning
          </span>
          <h1 className="mt-6 text-4xl font-black leading-[1.05] tracking-tight sm:text-6xl lg:text-7xl">
            Fog hides the road.<br />
            <span className="bg-gradient-to-r from-red-500 via-orange-400 to-amber-300 bg-clip-text text-transparent">It shouldn’t hide the brake lights.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-neutral-400">
            When a vehicle brakes hard in fog, Brake Wave warns the drivers behind it on the same side, before they can see it.
            No new hardware. Just the phones already on the road.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button className="btn-primary px-8 text-lg" data-testid="try-it" onClick={tryIt}>Try it</button>
            <a href="#how" className="btn-ghost px-8 text-lg" data-testid="how-link" onClick={scrollToHow}>How it works</a>
          </div>
        </div>
        <HeroRoad />
      </section>

      {/* Pillars */}
      <section className="mx-auto grid max-w-5xl gap-4 px-4 sm:grid-cols-3">
        {PILLARS.map((p) => (
          <div key={p.t} className="rounded-2xl border border-white/10 bg-white/[.03] p-6">
            <div className="text-lg font-bold">{p.t}</div>
            <p className="mt-2 text-sm text-neutral-400">{p.d}</p>
          </div>
        ))}
      </section>

      <HowItWorks />

      {/* Live demo */}
      <section className="mx-auto max-w-5xl px-4 pb-20">
        <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-neutral-900 to-neutral-950 p-8 sm:p-10">
          <p className="label">Live demo</p>
          <h2 className="mt-2 text-3xl font-black">Four phones. One highway.</h2>
          <p className="mt-3 max-w-2xl text-neutral-400">
            Open each phone in its own tab or on a real device. On phone A, tap <b className="text-neutral-200">Simulate hard brake</b>.
            B, 900 m behind, is warned. C on the opposite side and D ahead stay silent. Ops shows the score and why.
          </p>
          <div className="mt-6"><PhoneButtons /></div>
        </div>
      </section>

      {/* AWS strip */}
      <section className="border-y border-white/5 bg-white/[.02] px-4 py-10">
        <p className="label text-center">Built on AWS</p>
        <div className="mx-auto mt-4 flex max-w-4xl flex-wrap justify-center gap-2">
          {AWS.map((a) => <span key={a} className="rounded-full border border-white/10 px-4 py-1.5 text-sm text-neutral-300">{a}</span>)}
        </div>
      </section>

      {/* Final CTA */}
      <section className="px-4 py-20 text-center">
        <h2 className="text-3xl font-black sm:text-4xl">See the warning travel back.</h2>
        <p className="mt-3 text-neutral-400">Runs in your browser. No sign-up, no app install.</p>
        <button className="btn-primary mt-8 px-10 text-lg" onClick={tryIt}>Try it</button>
      </section>
    </div>
  );
}
