# Brake Wave

**Fog hides the road. It shouldn't hide the brake lights.**

Brake Wave is a fog collision early-warning network built on AWS. When one phone in a car detects hard braking, the cars **behind it, on the same side of the highway**, get a Hindi/English voice warning and a full-screen alert, designed to give drivers more reaction time before they can see the stopped vehicle.

- **Live app:** `<!-- TODO: paste your Amplify link, e.g. https://main.xxxxxxxx.amplifyapp.com -->`
- **Demo video (≤ 3 min):** `<!-- TODO: paste your YouTube link -->`
- **Engine:** Sentinel (Detect → Verify → Warn)

> ⚠️ **Research prototype.** It does not replace safe driving, speed limits, road signs or emergency services.

| Simulator (Off vs On, same seed) | Phone B warned | Ops dashboard |
|---|---|---|
| ![Simulator](docs/sim-off-vs-on.png) | ![Drive alert](docs/drive-alert-B.png) | ![Ops](docs/ops-dashboard.png) |

---

## 1. The problem

Every winter, dense fog on North Indian expressways causes multi-vehicle pile-ups. Usually nobody is driving badly. They just can't see the car that stopped ahead.

**Stopping-distance maths (estimate).** Assumptions: 80 km/h (22.2 m/s), 1.5 s reaction time, ~7 m/s² braking on a dry road.
Reaction distance ≈ 22.2 × 1.5 ≈ 33 m. Braking distance ≈ 22.2² / (2 × 7) ≈ 35 m. **Total ≈ 69 m.**
In dense fog, visibility is often **under 50 m**. By the time you see brake lights, you can't stop.

## 2. Who it's for

- Highway drivers in North India's fog season (Yamuna Expressway is the demo road).
- First customers: **sleeper-bus and truck fleets**. One fleet install puts many equipped vehicles on the same corridor at once, and fleets drive at night in fog.

## 3. How it works: Detect → Verify → Warn

1. **Detect (on the phone).** GPS speed + accelerometer. A brake event fires only when speed was ≥ 40 km/h and drops ≥ 30 km/h within ≤ 3 s, with deceleration sustained ≥ 1.5 s and GPS accuracy ≤ 50 m. Potholes, bumps and a dropped phone are too short to fire. If the car then stays under 10 km/h for 5 s, the phone sends a stopped beacon every 10 s. Going back above 30 km/h sends `RESUMED`, which clears the hazard.
2. **Verify (AWS Lambda).** The event goes through AWS IoT Core and an IoT Rule to the Sentinel verifier Lambda. It applies hard gates (GPS accuracy, on-road match, timestamp freshness, impossible values), then an **explainable 0–100 confidence score** (below). Hazards are published as **retained MQTT messages** on road-segment topics.
3. **Warn (on the phone).** Phones subscribe to the segments ahead of them. The **final "am I behind it?" check runs on the phone**: same road, same direction, hazard ahead, gap 100 m to radius, reach time ≤ 90 s. The server never tracks where listeners are.
4. **Silent confirmation.** Warned phones send an anonymous ack, then their speed 8 s later. The dashboard shows *"N warned · M slowed within 8 s"*: it measures whether warned vehicles slowed before reaching the hazard.
5. **Emergency Scene Mode.** The operator presses **Mark collision**, and the hazard becomes a Critical `COLLISION` with the collision phrase. **Escalate to responders** only logs the action. No real calls are made.

## 4. Try it in 60 seconds (judges)

No phone sensors or AWS account needed.

1. Open the live link and click **"Try it in 60 seconds"**.
2. Press **Play**. Left side: Brake Wave **off**, and cars pile into the stalled truck in 50 m fog. Right side: Brake Wave **on**. The warning wave runs backwards and collisions drop.
3. Drag **% equipped** down to 20 % and press **Reset**, then **Play**. Partial adoption still helps in this simulation.
4. Click **Open Ops**, then **Open phone A / B / C / D**. Each opens in its own tab or window. Press **Start** on each phone.
5. In Ops, enter the PIN and press **Fog ON**. In local demo mode the PIN is shown on the page.
6. On **phone A**, press **Simulate hard brake (DEMO)**.
   - **B** (900 m behind A, same direction) turns amber: *सावधान / CAUTION*, with a voice warning.
   - **C** (opposite carriageway) stays silent. **D** (500 m ahead of A) stays silent.
   - **Ops** shows confidence **65 · CAUTION** and *why*: hard deceleration +35, stayed stopped +20, low visibility +10.

The badge in the top-right says **Live AWS** when connected to the deployed backend, or **Local demo mode** when it runs the same verifier code in your browser across tabs. The demo never goes dead.

## 5. Architecture

```mermaid
flowchart LR
  subgraph Phone["Phone — web app (Amplify Hosting)"]
    S[GPS + motion sensors] --> D[On-device detector]
    D -->|"publish bw/v1/evt/YEW/{dir}/{seg}"| IOT
    IOT -->|"subscribe hz topics for segments ahead"| F[Direction + distance filter]
    F --> A[Pre-generated Polly audio + full-screen alert]
    F -->|anonymous ack| IOT
  end
  COG[Cognito Identity Pool - guest] -. temp creds .-> Phone
  IOT[AWS IoT Core - MQTT over WSS] -->|IoT Rule| L[Lambda: Sentinel verifier]
  L <--> DB[(DynamoDB: events, hazards, context)]
  L -->|"retained publish bw/v1/hz/..."| IOT
  L --> CW[CloudWatch metrics]
  OPS[Ops dashboard] <--> IOT
  POL[Amazon Polly] -. build-time clips .-> A
```

| AWS service | What it does in Brake Wave |
|---|---|
| **AWS IoT Core** | MQTT over secure WebSockets. Phones publish brake events and acks, and subscribe to hazard topics. Hazards are **retained** messages, so a phone that joins late still gets them. |
| **IoT Rules** | Route `bw/v1/evt/+/+/+`, `bw/v1/ack/+` and `bw/v1/opscmd` to the Lambdas. |
| **AWS Lambda** (Node.js 22) | `verifier` (gates + confidence score + hazard publish), `acks` (warned/slowed counters), `ops` (fog toggle, mark collision, escalate log; PIN-checked). |
| **Amazon DynamoDB** | `bw-events` (1 h TTL), `bw-hazards` (GSI by road+direction), `bw-context` (fog flag). On-demand billing. |
| **Amazon Cognito** | Guest (unauthenticated) identities give each phone short-lived credentials. No sign-up. |
| **IAM** | The guest role can only publish to event/ack/opscmd topics and subscribe to hazard/ops topics. The MQTT client ID must equal the caller's Cognito identity. |
| **Amazon Polly** | Pre-generates every phrase × distance clip in Hindi + English (voice Kajal). No runtime text-to-speech. |
| **AWS Amplify Hosting** | Builds and hosts the React app over HTTPS from GitHub. |
| **Amazon CloudWatch** | Lambda logs + Embedded Metric Format metrics (namespace `BrakeWave`: processing time, rejections). |
| **AWS SAM** | Infrastructure as code: `infra/template.yaml`. |

The scoring and road-model code lives once in `web/src/sentinel` and `web/src/road`. The Lambdas bundle the **same files** with esbuild, so the browser's local demo mode and the cloud verifier cannot drift apart.

## 6. The confidence engine

**Hard gates (rejected outright):** GPS accuracy > 100 m · not within 40 m of the demo road · timestamp > 10 s old or in the future · impossible values (> 180 km/h, decel > 12 m/s²).

| Signal | Points |
|---|---|
| Hard deceleration (detector rule) | +35 |
| Stayed < 10 km/h ≥ 5 s (beacon) | +20 |
| Each independent vehicle slowing: same road + direction, ≤ 1 km behind, ≤ 60 s (max 2) | +20 each |
| Hazard Echo: ≥ 3 slowdowns in backward sequence | +15 |
| Low-visibility context on that road | +10 |
| Trusted fleet device | +10 |
| GPS accuracy 50–100 m | −15 |
| ≤ 300 m from toll plaza / speed bump / sharp curve | −30 |
| Device sent > 3 brake events in 10 min | −25 |
| Reporter resumed > 30 km/h | cancels the hazard |

Clamped to 0–100. **0–39 Monitor** (silent) · **40–64 Advisory** (chime + banner) · **65–79 Caution** (voice) · **80–100 Critical** (urgent tone + voice, repeated once).

**Worked examples (all covered by unit tests):**

| Scenario | Score | State |
|---|---|---|
| Pothole | never an event (spike < 1.5 s) | — |
| One car hard-stops, clear night | 35 + 20 = **55** | Advisory |
| Same, in fog | 35 + 20 + 10 = **65** | Caution (voice) |
| + one follower slows | 65 + 20 = **85** | Critical |
| Hard stop at Jewar toll plaza | 35 + 20 − 30 = **25** | Monitor (silent) |

**Hazard Echo:** ≥ 3 events on the same road and direction within 60 s, each further *behind* the previous one and later in time. This becomes kind `WAVE`, gets +15, and the warning radius grows from 1 km to 2 km.

Every hazard carries `reasons[]`, so the ops dashboard shows **why** it scored what it did.

## 7. Weak points & how we handle them

| Weak point | How Brake Wave handles it |
|---|---|
| A single car stopped in fog must warn (the first car matters most) | Weights tuned so one hard stop in fog = 65 Caution (voice). |
| "Same road / same direction" isn't evidence the hazard is real | These are **hard gates on the receiving phone**, not score points. |
| Toll plazas, speed bumps, curves cause legitimate hard braking | Known-feature list: −30 within 300 m. Jewar toll stop = 25, silent. |
| Server tracking every car's location = privacy disaster + doesn't scale | Phones subscribe to road segments ahead; the "am I behind it?" check runs **on the phone**. |
| One device spamming events | Rate limit: > 3 brake events in 10 min = −25. Session IDs rotate and are hashed. |
| DynamoDB TTL isn't instant | Logic uses `expiresAt`; TTL is only cleanup. Expiry/resume publishes an empty retained message = cleared. |
| Latency numbers are often invented | We **measure** p50/p95 on one clock (below) and label them as prototype measurements. |
| Browser Hindi text-to-speech is unreliable | Every phrase × distance is pre-generated with Polly. Browser speech is only a fallback before the clips exist. |
| Few people have the app | Simulator adoption slider: 20 % / 50 % / 100 % equipped (results below). Fleet-first rollout. |
| Judges can't drive in fog | Judge mode + labelled "Simulate hard brake (DEMO)" button + preset positions. We never hard-brake a real car. |
| False alarms from "Escalate" are dangerous | Escalate logs only; no real calls in the prototype. |

## 8. Measured results (prototype measurements)

**End-to-end warning latency, live AWS (ap-south-1).** Phone A publishes a brake event and times until its own hazard message comes back, on one clock. 20 runs.

| Metric | Value |
|---|---|
| p50 | `<!-- TODO: ___ ms -->` |
| p95 | `<!-- TODO: ___ ms -->` |
| Network / device | `<!-- TODO: e.g. Jio 4G, Pixel 7, Chrome -->` |
| Verifier processing p50 / p95 (ops dashboard) | `<!-- TODO: ___ / ___ ms -->` |

**Simulator** (simulation with stated assumptions, **not field data**). 30 cars, IDM car-following (v0 80 km/h, T 1.2 s, a 1.0, b 2.0, s0 2 m). The lead car brakes at 7.5 m/s² to a stop at t = 10 s. Fog perception reaction 1.5 ± 0.3 s. Network latency 600 ms, plus 1.5 s detector confirmation. Warned cars slow at 3 m/s² to a fog-safe speed. 90 s per run, 5 seeds (1, 7, 42, 2026, 99).

| Visibility | Equipped | Collisions per seed | Mean |
|---|---|---|---|
| 50 m | Off | 10, 12, 9, 10, 13 | 10.8 |
| 50 m | 20 % | 2, 0, 0, 0, 4 | 1.2 |
| 50 m | 50 % | 1, 0, 0, 0, 3 | 0.8 |
| 50 m | 100 % | 0, 0, 0, 0, 1 | 0.2 |
| 30 m | Off | 29, 29, 29, 29, 29 | 29.0 |
| 30 m | 20 % | 10, 13, 14, 17, 25 | 15.8 |
| 30 m | 50 % | 4, 5, 3, 6, 13 | 6.2 |
| 30 m | 100 % | 1, 1, 1, 1, 1 | 1.0 |

The simulator runs entirely in the browser at `/sim`. "Reset" re-runs the same seed.

## 9. Privacy & security

- **Your location never leaves your phone unless you brake hard.** Phones listen; they don't report position.
- Rotating session ID (new per launch and every 30 min), hashed server-side with a salt. Lat/lon are discarded after road matching; only road, direction and position along the road are stored.
- Events are deleted after 1 h (DynamoDB TTL). Hazards go inactive 90 s after their last supporting signal.
- Cognito guest identities. IAM lets phones **publish** only to event/ack topics and **subscribe** only to hazard topics.
- Ops commands are PIN-checked in Lambda. Production would use a Cognito user-pool group instead.
- No secrets in the repo. The Identity Pool ID and IoT endpoint are identifiers, not secrets.

## 10. Limitations (honest)

- Needs mobile data. There is no offline / vehicle-to-vehicle fallback yet.
- A web app has limited sensor access: iOS needs a motion-permission tap, and background operation is restricted.
- Detector thresholds are starting values, **untuned on real vehicles**.
- The simulator is a model with stated assumptions, **not field data**.
- One demo road (a 20 km stretch of the Yamuna Expressway around Jewar). The geometry is from OpenStreetMap.
- Ops PIN auth is prototype-grade.

## 11. Roadmap

Native app + Android Auto · Bluetooth / Wi-Fi Direct fallback for dead zones · fleet console · highway control-room and toll-plaza integration · signed vehicle-to-vehicle trust · regional voice packs · ML on anonymised traces · predictive hazard zones · camera fog detection · Amazon Location Snap-to-Roads.

## 12. Run locally / deploy

```bash
# Run locally (Local demo mode, no AWS needed)
cd web
npm ci
npm run dev          # http://localhost:5173
npm test             # unit tests (road model, scoring, verifier, detector, warning engine, simulator, SigV4 URL)

# Deploy the backend (needs AWS CLI + SAM CLI + `aws configure` in ap-south-1)
cd infra
npm ci
npm run build        # bundles the 3 Lambdas with esbuild into infra/dist/
sam build
sam deploy --guided  # stack brake-wave, region ap-south-1

# Voice clips (Amazon Polly)
cd scripts
npm install
node gen-audio.mjs   # writes web/public/audio/{hi,en}/*.mp3
```

Frontend hosting: AWS Amplify Hosting with `amplify.yml` (monorepo, app root `web`). Set the env vars `VITE_AWS_REGION`, `VITE_IDENTITY_POOL_ID` and `VITE_IOT_ENDPOINT` from the SAM outputs. Full step-by-step: [RUNBOOK.md](RUNBOOK.md).

### Repo layout

```
web/      React + TypeScript + Vite + Tailwind app (/, /sim, /drive, /ops)
  src/road/       Yamuna Expressway model (OSM geometry, chainage, segments, qualify)
  src/sentinel/   score(), verifier, message types (shared with Lambda)
  src/drive/      detector, warning engine, audio player, phrases
  src/iot/        MQTT client (Cognito + SigV4 presigned WSS) + Local demo transport
  src/sim/        IDM fog simulator
infra/    AWS SAM template + Lambda handlers (verifier, acks, ops)
scripts/  gen-audio.mjs (Polly), e2e-local.py (headless smoke test)
docs/     screenshots
```

## License

MIT © 2026 anannya-b
