import { Link, useNavigate } from 'react-router-dom';
import { PhoneButtons } from '../components/PhoneButtons';

export default function Landing() {
  const navigate = useNavigate();
  // Stopping-distance estimate: 80 km/h, 1.5 s reaction, ~7 m/s² braking
  const v = 80 / 3.6;
  const reaction = v * 1.5;
  const braking = (v * v) / (2 * 7);
  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-8">
      <section className="space-y-4">
        <p className="label">Fog collision early-warning network · built on AWS</p>
        <h1 className="text-4xl font-black leading-tight sm:text-5xl">
          Fog hides the road.<br /><span className="text-red-500">It shouldn’t hide the brake lights.</span>
        </h1>
        <p className="text-lg text-neutral-300">
          When a car brakes hard in fog, Brake Wave warns the vehicles <b>behind it, on the same side</b> — in Hindi or English —
          before they can see it. Phones never stream their location; they only speak up when they brake.
        </p>
        <button className="btn-primary w-full text-lg sm:w-auto" data-testid="judge-mode" onClick={() => navigate('/sim?judge=1')}>
          ▶ Try it in 60 seconds
        </button>
      </section>

      <section className="card space-y-2">
        <h2 className="text-xl font-bold">The problem, in numbers</h2>
        <p className="text-neutral-300">
          At 80 km/h you need about <b>{Math.round(reaction + braking)} m</b> to stop ({Math.round(reaction)} m reaction at 1.5 s + {Math.round(braking)} m braking at ~7 m/s²).
          In dense fog you can see <b>under 50 m</b>. Every driver in a fog pile-up is driving “normally” — they just can’t see the stopped car in time.
        </p>
        <p className="text-xs text-neutral-500">Estimate with stated assumptions, not a measurement.</p>
      </section>

      <section className="card space-y-3">
        <h2 className="text-xl font-bold">How it works — Detect → Verify → Warn</h2>
        <ol className="list-decimal space-y-1 pl-5 text-neutral-300">
          <li><b>Detect</b> (on the phone): GPS speed drop ≥ 30 km/h in ≤ 3 s, sustained ≥ 1.5 s → a brake event.</li>
          <li><b>Verify</b> (AWS Lambda “Sentinel”): explainable 0–100 confidence score — hard brake, stopped, other cars slowing behind, fog, known toll plazas.</li>
          <li><b>Warn</b> (on the phone): only phones <b>behind</b> the hazard, on the <b>same carriageway</b>, within 1–2 km, get a voice + full-screen warning.</li>
        </ol>
      </section>

      <section className="card space-y-3">
        <h2 className="text-xl font-bold">Judge mode — 4 virtual phones</h2>
        <p className="text-neutral-300">
          Open each phone in its own tab (or on 4 real phones). They sit at demo positions on the Yamuna Expressway. On phone A press
          <b> “Simulate hard brake (DEMO)”</b>: B (900 m behind) is warned; C (opposite side) and D (ahead) stay silent. Watch the score and reasons on Ops.
        </p>
        <PhoneButtons />
      </section>

      <p className="text-sm text-neutral-500">
        Source, architecture and measured results: see the README in the GitHub repo. <Link to="/sim" className="underline">Simulator</Link> works offline with no AWS connection.
      </p>
    </div>
  );
}
