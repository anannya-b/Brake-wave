---
type: markdown
title: Brake Wave — Step-by-step to Submit
---

# Brake Wave — Step-by-step to Submit

**Deadline:** Sunday 20 Dec 2026, midnight IST. **Aim to submit by 22:30** (90 min buffer).
**Your repo:** https://github.com/anannya-b/Brake-wave (the code is already there).
**What's already done for you:** the full app (simulator, drive page, ops dashboard, judge mode), the scoring engine, the AWS backend template, the Lambdas, the tests, the Polly script, Amplify config, README and LICENSE.
**What you do:** install tools → run it locally → deploy to AWS → host on Amplify → test with phones → record the video → fill in the README → submit.

How to read this: every step has **Do** (copy-paste) and **Expect** (what you should see). If you don't see the expected result, jump to **[Troubleshooting](#troubleshooting)**. If anything blocks you for more than 30 minutes, skip it. The app still works in **Local demo mode** without AWS, so you can always submit.

> Commands marked **Mac** go in Terminal. Commands marked **Windows** go in **PowerShell** (Start → type "PowerShell"). Commands with no label work on both.
> On Windows PowerShell 5, `&&` doesn't work, so this guide puts each command on its own line. Run them one by one.

## Timeline

| When (IST) | Part | Done when |
|---|---|---|
| Sat 22:00–22:45 | A. Install tools + AWS account setup | `aws sts get-caller-identity` works |
| Sat 22:45–23:15 | B. Clone, run locally, first commit | Simulator works at localhost |
| Sat 23:15–00:15 | C. Deploy backend with SAM | Stack outputs show IdentityPoolId |
| Sun 00:15–01:00 | D. Amplify Hosting | HTTPS link opens on your phone, badge says **Live AWS** |
| Sun 01:00–01:30 | E. MQTT smoke test + Polly clips | Messages visible in the IoT console |
| Sun 01:30–08:30 | **Sleep** | — |
| Sun 09:00–11:00 | F. 4-device test + 20 latency runs | A brakes → B warns, C/D silent; p50/p95 written down |
| Sun 11:00 | **FEATURE FREEZE**: no new code, only fixes | — |
| Sun 11:00–15:00 | G. Record + edit the video | ≤ 2:55, uploaded unlisted, plays signed-out |
| Sun 15:00–18:00 | H. Fill in the README, blog draft | No `TODO` left in README |
| Sun 18:00–22:30 | I. Submission checklist + submit | Confirmation screenshot saved |
| Sun 22:30–24:00 | Buffer | — |

---

## Part A — Install tools and set up AWS (≈ 45 min)

### A1. Install Node.js (22 LTS recommended; anything 20+ works)

**Mac** (install Homebrew first if you don't have it, from https://brew.sh):
```bash
brew install node@22
brew link --overwrite node@22
```
**Windows:**
```powershell
winget install OpenJS.NodeJS.LTS
```
Close and reopen the terminal, then:
```bash
node -v
npm -v
```
**Expect:** `v22.x` (or `v20`/`v24`) and an npm version number.
**Windows:** if `npm` says *"running scripts is disabled on this system"*, run this once, answer `Y`, and try again:
```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

> The AWS Lambdas run on **Node.js 22** (`nodejs22.x`). Node 20 is past its AWS end-of-life date, so the template uses 22. Your laptop's Node version doesn't have to match.

### A2. Install Git

**Mac:** `brew install git` · **Windows:** `winget install Git.Git`
```bash
git --version
git config --global user.name "Your Name"
git config --global user.email "the-email-on-your-github-account@example.com"
```
**Expect:** `git version 2.x`.

### A3. Install GitHub CLI (easiest way to log in to GitHub for pushing)

**Mac:** `brew install gh` · **Windows:** `winget install GitHub.cli`
```bash
gh auth login
```
Choose: **GitHub.com → HTTPS → Yes (authenticate Git) → Login with a web browser**. Then paste the code in the browser.
**Expect:** `✓ Logged in as anannya-b`.

### A4. Install AWS CLI v2

**Mac:** `brew install awscli` · **Windows:** `winget install Amazon.AWSCLI`
(If winget/brew fails, use the official installer: https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
```bash
aws --version
```
**Expect:** `aws-cli/2.x ...`

### A5. Install AWS SAM CLI

**Mac:** `brew install aws-sam-cli` · **Windows:** `winget install Amazon.SAM-CLI`
(Official installer if needed: https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)
```bash
sam --version
```
**Expect:** `SAM CLI, version 1.1xx.x`. Close and reopen the terminal if the command isn't found.

### A6. AWS budget alert (do this before anything costs money)

1. Sign in to the AWS console as the root user. Turn on **MFA for root**: top-right account menu → *Security credentials* → *Assign MFA device*.
2. Go to **Billing and Cost Management → Budgets → Create budget**. Choose the *Monthly cost budget* template, set **$10**, enter your email, and click **Create**.
3. Under **Billing → Credits**, confirm your hackathon credits are listed.

**Expect:** the budget shows in the list. Expected spend for this project is a few dollars at most. That's an estimate; the alert is your safety net.

### A7. Create an IAM user + access keys

1. Console → **IAM → Users → Create user**. Name: `brake-wave-admin`. Click Next.
2. **Attach policies directly** → tick `AdministratorAccess` → Next → **Create user**.
3. Open the user → **Security credentials → Create access key** → choose **Command Line Interface (CLI)** → tick the confirmation → Create.
4. Copy the **Access key ID** and **Secret access key**, or download the .csv. **Never paste these into code, chat or GitHub.**

### A8. Configure the CLI for Mumbai (ap-south-1)

```bash
aws configure
```
Answer:
```
AWS Access Key ID [None]: <paste access key id>
AWS Secret Access Key [None]: <paste secret>
Default region name [None]: ap-south-1
Default output format [None]: json
```
Then check it:
```bash
aws sts get-caller-identity
```
**Expect:** JSON with your `Account` number and `arn:aws:iam::...:user/brake-wave-admin`.

### A9. Get your IoT endpoint

```bash
aws iot describe-endpoint --endpoint-type iot:Data-ATS --query endpointAddress --output text
```
**Expect:** something like `a1b2c3d4e5f6g7-ats.iot.ap-south-1.amazonaws.com`. **Save it in a notes file.** You'll need it in C3 and D3. It is not a secret.

---

## Part B — Clone and run locally (≈ 30 min)

### B1. Clone your repo

```bash
cd ~
git clone https://github.com/anannya-b/Brake-wave.git
cd Brake-wave
```
**Expect:** folders `web`, `infra`, `scripts`, `docs` and files `README.md`, `RUNBOOK.md`, `amplify.yml`, `LICENSE`.

### B2. Install and run the web app

```bash
cd web
npm ci
npm test
npm run dev
```
**Expect:**
- `npm test`: all test files pass. Our run: **59 tests passed** across 8 files.
- `npm run dev`: prints `Local: http://localhost:5173/`.

Open **http://localhost:5173** in Chrome. The badge in the top-right says **Local demo mode** (correct: no AWS yet).

### B3. Try it locally, exactly like a judge would

1. Click **Try it in 60 seconds** → press **Play**. **Expect:** left (OFF) collisions climb to about 9; right (ON) stays at 0.
2. Click **Open Ops**, then **Open phone A**, **B**, **C**, **D**. Press **Start** on each phone tab.
3. In Ops, type PIN **123456** (the local demo PIN, shown on the page) → **Fog ON**.
4. On phone A, press **Simulate hard brake (DEMO)**.
   **Expect:** B goes amber **सावधान · 900 m आगे** (with a voice if your PC has a Hindi voice). C and D stay calm. Ops shows **65 · CAUTION** with reasons *Hard deceleration +35, Stayed stopped +20, Low visibility +10*.

Press `Ctrl+C` in the terminal to stop the dev server when done.

### B4. Commit as you go (honest history)

Make a small, real commit after each part works. For example:
```bash
cd ~/Brake-wave
git add -A
git commit -m "Verify local demo mode on my machine"
git push
```
Good commit points: after deploying the backend (`samconfig.toml` stays out because it's gitignored), after adding audio clips, after filling in README numbers, after adding the architecture image.
**Do not** rewrite dates or fake commit history. Hackathon rules check that work happened during the event, and real commits from Sat–Sun are fine.

---

## Part C — Deploy the backend with SAM (≈ 45 min)

### C1. Build the Lambda bundles

```bash
cd ~/Brake-wave/infra
npm ci
npm run build
```
**Expect:**
```
built dist/verifier/index.mjs
built dist/acks/index.mjs
built dist/ops/index.mjs
```

### C2. SAM build

```bash
sam build
```
**Expect:** `Build Succeeded`.
(Optional check: `sam validate --lint` → `... is a valid SAM Template`.)

### C3. SAM deploy (guided, first time only)

```bash
sam deploy --guided
```
Give **exactly** these answers:

| Prompt | Your answer |
|---|---|
| `Stack Name [sam-app]` | `brake-wave` |
| `AWS Region [...]` | `ap-south-1` |
| `Parameter IotEndpoint []` | your endpoint from A9, e.g. `a1b2c3d4e5f6g7-ats.iot.ap-south-1.amazonaws.com` (no `https://`) |
| `Parameter OpsPin` | pick a 6-digit PIN, e.g. `482916`. Write it down; it is your ops dashboard PIN |
| `Parameter HashSalt` | any random string of 16+ characters, e.g. mash the keyboard: `k3Jx9qPz7vLm2RtY` |
| `Confirm changes before deploy [y/N]` | `y` |
| `Allow SAM CLI IAM role creation [Y/n]` | `Y` |
| `Disable rollback [y/N]` | `N` |
| `Save arguments to configuration file [Y/n]` | `Y` |
| `SAM configuration file [samconfig.toml]` | press Enter |
| `SAM configuration environment [default]` | press Enter |
| `Deploy this changeset? [y/N]` (after the change list) | `y` |

**Expect:** after 2–5 minutes, `Successfully created/updated stack - brake-wave in ap-south-1`, followed by an **Outputs** table.

### C4. Read the outputs

Copy these into your notes:

| Output key | Goes into Amplify env var |
|---|---|
| `IdentityPoolId` (looks like `ap-south-1:1234abcd-...`) | `VITE_IDENTITY_POOL_ID` |
| `IotEndpointOut` | `VITE_IOT_ENDPOINT` |
| `Region` (`ap-south-1`) | `VITE_AWS_REGION` |

Lost them? Run:
```bash
aws cloudformation describe-stacks --stack-name brake-wave --query "Stacks[0].Outputs" --output table
```
Later redeploys (after code changes) are just: `npm run build`, then `sam build`, then `sam deploy` (no `--guided`).

### C5. (Optional) Test Live AWS from your laptop before Amplify

```bash
cd ~/Brake-wave/web
```
Create a file `web/.env.local` (it's gitignored) with:
```
VITE_AWS_REGION=ap-south-1
VITE_IDENTITY_POOL_ID=ap-south-1:your-pool-id
VITE_IOT_ENDPOINT=your-endpoint-ats.iot.ap-south-1.amazonaws.com
```
Then `npm run dev` and open http://localhost:5173/drive?preset=A. **Expect:** badge **Live AWS**.

---

## Part D — Amplify Hosting (≈ 45 min)

### D1. Connect the repo

1. Console → **AWS Amplify** (region **Mumbai / ap-south-1**, top-right) → **Create new app** → **GitHub** → authorize → pick repo **anannya-b/Brake-wave**, branch **main**.
2. Tick **"My app is a monorepo"** and set the root directory to **`web`**.
3. Amplify detects `amplify.yml` in the repo root. Check that the build settings show `npm ci` / `npm run build` with output `dist`. Don't change them.
4. If it asks for a service role, let it create the default one.

### D2. Environment variables (before the first deploy, or right after)

App → **Hosting → Environment variables → Manage variables**:

| Variable | Value |
|---|---|
| `VITE_AWS_REGION` | `ap-south-1` |
| `VITE_IDENTITY_POOL_ID` | from C4 |
| `VITE_IOT_ENDPOINT` | from C4 (hostname only, no `https://`, no `/mqtt`) |
| `AMPLIFY_MONOREPO_APP_ROOT` | `web` (usually added automatically; it must say `web`) |

Click **Save and deploy**.

### D3. SPA rewrite rule (so `/sim`, `/drive`, `/ops` work on refresh)

App → **Hosting → Rewrites and redirects → Manage redirects → Add rewrite**:

- **Source address:**
  ```
  </^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|mp3)$)([^.]+$)/>
  ```
- **Target address:** `/index.html`
- **Type:** `200 (Rewrite)`

Save.

### D4. Redeploy and open it

App → **Deployments** → open the latest one → **Redeploy this version**. Or push any commit to `main`; Amplify rebuilds automatically.
**Expect:** build goes green in about 3 minutes. Open the `https://main.xxxx.amplifyapp.com` link:
- on your laptop: the badge says **Live AWS**
- on your phone: `/sim` plays, and refreshing on `/ops` doesn't 404
- in an incognito window: still works

Save the link. It goes in the README and the form.

> Env vars are baked in **at build time** (Vite). If you change them, redeploy, or the site keeps the old values.

---

## Part E — MQTT smoke test + Polly clips (≈ 30 min)

### E1. Watch the pipeline in the IoT console

1. Console → **AWS IoT** (ap-south-1) → **MQTT test client** → **Subscribe to a topic** → topic filter `bw/v1/#` → **Subscribe**.
2. On your phone or laptop open `https://<your-amplify-link>/drive?preset=A` → **Start** → **Simulate hard brake (DEMO)**.

**Expect, in order, within about a second:**
- `bw/v1/evt/YEW/AGRA/24`: the brake event (from the phone)
- `bw/v1/ops/stream`: `{"type":"hazard", ...}` (from Lambda)
- `bw/v1/hz/YEW/AGRA/24`: the hazard with `"confidence":55` (clear) or `65` (fog ON) and its `reasons`

About 2 s later you'll see a `STOPPED_BEACON` event, and the hazard updates.

### E2. Prove the verifier rejects bad data (good for the video)

In the MQTT test client → **Publish to a topic** → topic `bw/v1/evt/YEW/AGRA/24` → message:
```json
{"v":1,"type":"BRAKE","eventId":"console-test-1","session":"console","road":"YEW","dir":"AGRA","seg":24,"chainageM":12000,"lat":28.159062,"lon":77.570328,"accM":10,"speedBeforeKmh":80,"speedAfterKmh":20,"decelMs2":6,"durationMs":2000,"fleet":false,"demo":true,"tClient":0}
```
**Expect:** on `bw/v1/ops/stream`, `{"type":"rejected","reason":"timestamp_too_old",...}`. The ops dashboard feed shows *🚫 Rejected BRAKE: timestamp_too_old*.

### E3. Check logs if nothing comes back

Console → **CloudWatch → Log groups** → `/aws/lambda/brake-wave-VerifierFunction-...` → latest stream. Each event logs a `{"msg":"verifier", "status": ...}` line.

### E4. Generate the voice clips with Amazon Polly

```bash
cd ~/Brake-wave/scripts
npm install
node gen-audio.mjs
```
**Expect:** 32 lines like `ok   hi/caution_800.mp3  9876 B  [Kajal/neural]  "सावधान। आगे 800 मीटर ..."` and then `Done: 32 clip(s) written`. If Kajal isn't available, it uses `Aditi/standard` automatically.
Then commit and push (Amplify redeploys):
```bash
cd ~/Brake-wave
git add web/public/audio
git commit -m "Add Amazon Polly Hindi/English voice clips"
git push
```
**Expect:** after the Amplify build, phone B plays the Polly voice. The debug panel's "Audio:" line says `clip` instead of `tts`.

---

## Part F — 4-device test + 20 latency runs (Sun 09:00–11:00)

**Never hard-brake a real car for this.** Use the presets and the demo button.

### F1. Setup

Use 4 phones, or a mix of phones and laptop browser windows. All of them open your **Amplify link**:

| Device | URL | Role | Must |
|---|---|---|---|
| A | `/drive?preset=A` | km 12.0, to Agra: presses brake | — |
| B | `/drive?preset=B` | 900 m behind A, same direction | **warn** |
| C | `/drive?preset=C` | opposite direction, same spot | **stay silent** |
| D | `/drive?preset=D` | 500 m ahead of A, same direction | **stay silent** |
| Laptop | `/ops` | enter your OpsPin from C3 | shows score + reasons |

Press **Start** on every phone (this unlocks sound). Turn the volume up. On iPhone, tap **Allow** if asked for motion access.

### F2. Run the direction proof

1. Ops → PIN → **Fog ON**.
2. A → **Simulate hard brake (DEMO)**.
   **Expect:** B goes amber with a Hindi voice countdown. C and D are silent; in their debug panels the hazard shows as not qualifying. Ops shows **65 CAUTION** with reasons.
3. Corroboration (65 → 85 Critical): on a **5th device or new tab** (a new tab = a new anonymous session = a second vehicle), open `/drive?preset=B` → **Start** → **Simulate hard brake (DEMO)**. **Expect:** Ops shows a hazard at **85 CRITICAL** (+20 for an independent vehicle slowing behind). Phones behind it get the red urgent warning.
4. Ops → **Mark collision**. **Expect:** B shows the red collision warning.
5. A → **I'm moving again**. **Expect:** the hazard clears everywhere.

### F3. Measure latency (20 runs, one clock)

On phone A (Live AWS badge showing) → open the **Debug / proof panel** → **Run 20× latency test**.
**Expect:** a line with p50 / p95 in ms. Do it on mobile data (not just Wi-Fi) and write down:
- p50 = ___ ms, p95 = ___ ms, network/device = ___
- Ops dashboard → *Verifier processing p50 / p95* = ___ / ___ ms

These go into README §8. Take a screenshot of the result for your records and the video.

---

## Part G — Record the video (≤ 2:55)

Follow this script (guide §8):

| Time | Show | Say |
|---|---|---|
| 0:00–0:15 | Fog pile-up headlines; on-screen maths | "At 80 km/h you need about 69 m to stop. In dense fog you see under 50." |
| 0:15–0:40 | Simulator, Brake Wave **off**: shockwave, crash count climbs | "Nobody here is driving badly. They just can't see." |
| 0:40–1:05 | Same scene **on**: warning wave runs backward, crashes drop; move the % equipped slider | "Even partial adoption changes the outcome in this simulation." |
| 1:05–1:45 | 4 devices: A brakes → B turns red/amber, Hindi voice; C and D silent | "Only vehicles behind, on the same side, get warned." |
| 1:45–2:10 | Ops dashboard: 55/65 → 85 Critical, reasons list, warned/slowed, latency p50/p95 | "Every warning is explainable." |
| 2:10–2:35 | Architecture diagram (README mermaid), name each AWS service: IoT Core, Lambda, DynamoDB, Cognito, Polly, Amplify Hosting, CloudWatch, IAM, SAM | "Phones never stream location. They only speak up when they brake." |
| 2:35–2:55 | Fleet-first rollout, roadmap, disclaimer | "Fog hides the road. It shouldn't hide the brake lights." |

Tips:
- Record the screen at 1080p: **Mac** QuickTime (File → New Screen Recording) · **Windows** `Win + G` (Xbox Game Bar) or OBS.
- Mirror a phone: Android → **scrcpy** · iPhone → QuickTime on Mac (cable). On Windows with an iPhone, film the phone with another camera, or show phones A–D as browser windows (preset URLs) and say they're virtual phones.
- Record the voice-over separately, turn captions on, and keep it under 3:00.
- Upload to YouTube as **Unlisted**, then open the link in an incognito window to confirm it plays when signed out.

---

## Part H — Fill in the README (Sun 15:00–18:00)

Open `README.md` and replace every `<!-- TODO ... -->`:
1. **Live app** link (D4) and **Demo video** link (G).
2. **§8 Measured results:** p50, p95, network/device, verifier processing (F3).
3. Optional: export the mermaid diagram as `docs/architecture.png` (paste it into https://mermaid.live → export PNG) and add it under §5.

Check nothing is left:
```bash
cd ~/Brake-wave
git grep -n "TODO" -- README.md
```
**Expect:** no output. Then:
```bash
git add README.md docs
git commit -m "README: live link, video, measured latency"
git push
```

---

## Part I — Submission checklist and submit (by 22:30)

**Eligibility**
- [ ] Checked in for Winter Hacks on the event page (each teammate has their own signup).
- [ ] Student verification done on AWS Builder Center (can be completed after submitting, but don't leave it).
- [ ] Builder Center profile has a photo + bio; joined the WeMakeDevs space.
- [ ] Graduation year 2027 or 2028 for the Amazon fast-track.

**Repo**
- [ ] Public GitHub repo, MIT license, clean README.
- [ ] No secrets committed. Run:
  ```bash
  git grep -nE "AKIA[0-9A-Z]{16}|aws_secret|SecretAccessKey" -- . ':!RUNBOOK.md'
  git ls-files | grep -iE "(^|/)\.env($|\.)|samconfig"
  ```
  **Expect:** no output from either (`.env.example` is fine). Identity pool ID and IoT endpoint are not secrets.
- [ ] Commits spread across the event (real ones; never fake dates).
- [ ] `infra/template.yaml` (SAM) and the Lambda code are in the repo: your "built on AWS" proof.

**Live app**
- [ ] Amplify link works on mobile + desktop, in incognito.
- [ ] `/sim` works with **no** phone sensors or AWS connection.
- [ ] Judge mode works for someone who has never seen the project (ask a friend to try it cold).
- [ ] Disclaimer visible.

**Video**
- [ ] ≤ 3:00 (aim 2:55), shows who it's for, what it does, where AWS fits.
- [ ] YouTube unlisted/public, plays signed out.

**Form**
- [ ] Open the submission form **from the event page** and fill in what it asks. You'll need the repo link, write-up (you can paste from README §1–§4), video link and live link. Follow the form's own fields; this guide doesn't know them.
- [ ] Submit by **22:30**. **Screenshot the confirmation.**

**After**
- [ ] Publish the build blog on **AWS Builder Center**. Suggested outline: the problem (fog maths), architecture (diagram + service table), the confidence engine (worked examples), what broke (e.g. SigV4 WebSocket signing, retained messages), measured latency, what you'd change (native app, offline fallback, fleet pilot).
- [ ] LinkedIn post with the video.
- [ ] **Leave the AWS stack running** until results are announced (don't run `sam delete`). Keep the budget alert on.

---

## Troubleshooting

**Badge says "Local demo mode" on the Amplify site**
- The env vars are missing or were added after the build. Check D2, then **redeploy** (D4).
- Hover the badge or open the browser console (F12) to see the reason text, e.g. *AWS not configured* or *AWS client failed to load*.

**WebSocket 403 / "signature does not match" / connection keeps closing**
- `VITE_IOT_ENDPOINT` must be the bare **`-ats`** hostname from A9: no `https://`, no `/mqtt`, no trailing slash.
- `VITE_AWS_REGION` must be `ap-south-1`, the same region as the stack.
- The phone's clock must be correct (Settings → Date & time → automatic). SigV4 fails if it's off by more than 5 minutes.
- The Identity Pool must allow guest access: Cognito → Identity pools → BrakeWaveGuests → *User access* → **Guest access: Active**. The template sets this.
- The guest role's IoT permissions come from the template. If you edited it, redeploy (`sam build`, then `sam deploy`).
- The app signs with service `iotdevicegateway` and appends the session token **after** signing. Don't change that code.

**Amplify 404 when refreshing `/sim`, `/drive` or `/ops`**
- Add the rewrite rule in D3 exactly, type **200 (Rewrite)**, not 301.

**Amplify build fails**
- The monorepo root must be `web` (`AMPLIFY_MONOREPO_APP_ROOT=web`). Check the build log line `npm ci` runs inside `web/`.
- "Cannot find module" → you added a package locally without committing `web/package-lock.json`. Commit it.

**iOS: no motion permission prompt / sensors not working**
- iOS only shows the prompt from a tap. Press **Start**. If you denied it: Settings → Safari → *Motion & Orientation Access* ON, then reload.
- Must be HTTPS (Amplify is). `localhost` over your LAN IP isn't HTTPS, so test sensors on the Amplify link.
- The demo presets don't need sensors at all.

**No sound on phones**
- Press **Start** first (browsers block audio until a tap). Turn off silent mode on iPhone (side switch).
- Before E4 the app uses the phone's built-in voice; Hindi may be missing or robotic on some phones. After E4 it plays the Polly clips.

**`sam deploy` errors**
- `Requires capabilities : [CAPABILITY_IAM]` → run `sam deploy --capabilities CAPABILITY_IAM`, or answer `Y` to "Allow SAM CLI IAM role creation".
- `dist/verifier ... does not exist` → you skipped C1. Run `npm ci`, then `npm run build` in `infra/`.
- `Parameter IotEndpoint failed to satisfy constraint` → paste the exact `...-ats.iot.ap-south-1.amazonaws.com` hostname.
- `bw-events already exists` → a leftover table from an earlier failed stack. Delete the `bw-events`, `bw-hazards` and `bw-context` tables in DynamoDB, then deploy again.
- `ROLLBACK_COMPLETE` → delete the stack (`aws cloudformation delete-stack --stack-name brake-wave`), wait a minute, then `sam deploy --guided` again.
- `Runtime nodejs22.x not supported` → update the SAM CLI (A5).
- `Unable to locate credentials` → redo A8.

**Polly: voice not available / gen-audio errors**
- `No AWS credentials found` → redo A8.
- Kajal (neural) not available → the script automatically falls back to Aditi (standard).
- If both fail in ap-south-1, run it in another region (this affects only the script, not the app):
  **Mac:** `AWS_REGION=us-east-1 node gen-audio.mjs` · **Windows:** `$env:AWS_REGION="us-east-1"; node gen-audio.mjs`
- Re-generate all clips: `node gen-audio.mjs --force`.

**CORS errors in the browser console**
- The app only talks to Cognito and IoT Core directly, and both allow browsers. A CORS error almost always means a wrong env var (e.g. `https://` in `VITE_IOT_ENDPOINT`, or a typo in the pool ID), or you opened `dist/index.html` as a file. Use `npm run dev`, `npx vite preview` or the Amplify link.

**The retained hazard doesn't arrive on phone B**
- The hazard expired: hazards live 90 s after the last signal. Brake again.
- B isn't actually behind A: check B's debug panel (the hazard is listed with the reason it doesn't qualify).
- Check E1: if `bw/v1/hz/...` never appears in the MQTT test client, the Lambda failed. Read its CloudWatch log (E3).
- A cleared hazard is an **empty** retained message. That's expected after "I'm moving again".

**Local demo: tabs don't see each other**
- They must be in the **same browser, same profile, same address** (e.g. all `localhost:5173`). Incognito and normal windows don't share. "Reset local demo data" on the Ops page clears stale state.

**Optional: run the headless smoke test yourself** (needs Python 3)
```bash
cd ~/Brake-wave/web
npm run build
npx vite preview --port 4173 --strictPort
```
In a second terminal:
```bash
cd ~/Brake-wave
pip install playwright
python -m playwright install chromium
python scripts/e2e-local.py http://localhost:4173
```
**Expect:** `12 passed, 0 failed`, and fresh screenshots in `docs/`.
