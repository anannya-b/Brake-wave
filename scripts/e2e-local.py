"""Headless smoke test of the production build in LOCAL DEMO MODE (no AWS).

Usage:
  cd web && npm run build && npx vite preview --port 4173 --strictPort   # terminal 1
  pip install playwright && python -m playwright install chromium        # once
  python scripts/e2e-local.py http://localhost:4173                       # terminal 2

Checks: /sim Off vs On collisions at 50 m visibility; A brakes -> B warned, C and D not;
/ops shows confidence + reasons. Saves screenshots to docs/.
"""
import sys, time, json, pathlib
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:4173"
DOCS = pathlib.Path(__file__).resolve().parent.parent / "docs"
DOCS.mkdir(exist_ok=True)
results = {}
failures = []

def check(name, ok, detail=""):
    results[name] = {"ok": bool(ok), "detail": detail}
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""))
    if not ok:
        failures.append(name)

with sync_playwright() as p:
    browser = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})

    # ---------- Simulator ----------
    sim = ctx.new_page()
    sim.goto(f"{BASE}/sim?judge=1")
    sim.get_by_test_id("sim-canvas-a").wait_for()
    if sim.get_by_test_id("sim-play").inner_text().strip() == "Play":
        sim.get_by_test_id("sim-play").click()
    off = on = 0
    for _ in range(45):
        time.sleep(1)
        off = int(sim.get_by_test_id("collisions-off").inner_text())
        on = int(sim.get_by_test_id("collisions-on").inner_text())
        if off >= 3 and _ > 25:
            break
    sim.screenshot(path=str(DOCS / "sim-off-vs-on.png"), full_page=True)
    check("sim: collisions with Brake Wave OFF > 0", off > 0, f"off={off}")
    check("sim: fewer collisions with Brake Wave ON", on < off, f"off={off} on={on}")

    # ---------- Local demo: phones A/B/C/D + ops ----------
    ops = ctx.new_page()
    ops.goto(f"{BASE}/ops")
    phones = {}
    for pid in "ABCD":
        pg = ctx.new_page()
        pg.set_viewport_size({"width": 430, "height": 900})
        pg.goto(f"{BASE}/drive?preset={pid}")
        pg.get_by_test_id("start").click()
        phones[pid] = pg
    # Fog ON from ops (the hero demo: fog lifts 55 Advisory -> 65 Caution = full-screen alert)
    ops.bring_to_front()
    pin_txt = ops.locator("text=PIN is").inner_text()
    pin = "".join(ch for ch in pin_txt if ch.isdigit())
    ops.get_by_test_id("ops-pin").fill(pin)
    ops.get_by_test_id("fog-on").click()
    ops.wait_for_function("document.querySelector('[data-testid=fog-state]').innerText === 'ON'", timeout=5000)
    check("ops: fog ON accepted with local PIN", True, f"pin={pin}")
    badge = phones["A"].get_by_test_id("mode-badge").inner_text()
    check("drive: local demo mode badge", "local" in badge.lower(), badge)

    phones["A"].get_by_test_id("sim-brake").click()
    deadline = time.time() + 12
    b_alert = False
    while time.time() < deadline:
        if phones["B"].get_by_test_id("alert-full").count() > 0:
            b_alert = True
            break
        time.sleep(0.25)
    time.sleep(1.0)
    check("drive: B gets full-screen alert", b_alert)
    for pid in "CD":
        n = phones[pid].get_by_test_id("alert-full").count()
        check(f"drive: {pid} gets no full-screen alert", n == 0, f"alert-full count={n}")
    evals = {}
    for pid in "BCD":
        oks = [e.get_attribute("data-ok") for e in phones[pid].get_by_test_id("hazard-eval").all()]
        evals[pid] = oks
    check("drive: B qualifies (debug panel)", "1" in evals["B"], str(evals["B"]))
    check("drive: C and D do not qualify", "1" not in evals["C"] and "1" not in evals["D"], f"C={evals['C']} D={evals['D']}")
    if b_alert:
        level = phones["B"].get_by_test_id("alert-full").get_attribute("data-level")
        results["B alert level"] = level
        print("B alert level:", level)
    phones["B"].screenshot(path=str(DOCS / "drive-alert-B.png"), full_page=True)
    phones["C"].screenshot(path=str(DOCS / "drive-no-alert-C.png"), full_page=True)

    ops.bring_to_front()
    ops.get_by_test_id("hazard-card").first.wait_for(timeout=8000)
    conf = ops.get_by_test_id("confidence").first.inner_text()
    state = ops.get_by_test_id("hazard-state").first.inner_text()
    reasons = ops.get_by_test_id("reasons").first.inner_text().replace("\n", " | ")
    check("ops: hazard card with confidence", conf.strip().isdigit(), f"confidence={conf} state={state}")
    check("ops: reasons listed (incl. fog)", "deceleration" in reasons.lower() and "visibility" in reasons.lower(), reasons)
    ops.screenshot(path=str(DOCS / "ops-dashboard.png"), full_page=True)

    # Corroboration: a second vehicle (new tab = new session) 900 m behind brakes too -> +20
    follower = ctx.new_page()
    follower.goto(f"{BASE}/drive?preset=B")
    follower.get_by_test_id("start").click()
    follower.get_by_test_id("sim-brake").click()
    time.sleep(3.5)
    ops.bring_to_front()
    confs = [c.inner_text() for c in ops.get_by_test_id("confidence").all()]
    states = [c.inner_text() for c in ops.get_by_test_id("hazard-state").all()]
    check("ops: follower corroboration lifts to CRITICAL", "CRITICAL" in states, f"confidences={confs} states={states}")
    ops.screenshot(path=str(DOCS / "ops-critical.png"), full_page=True)

    landing = ctx.new_page()
    landing.goto(BASE)
    landing.screenshot(path=str(DOCS / "landing.png"), full_page=True)
    browser.close()

(DOCS / "e2e-local-results.json").write_text(json.dumps(results, indent=2))
print(f"\n{len(results) - len(failures) - (1 if 'B alert level' in results else 0)} passed, {len(failures)} failed")
sys.exit(1 if failures else 0)
