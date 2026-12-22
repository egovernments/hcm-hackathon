"""Stage 4 (UI), part 2: the real page in a real browser against the real server.

Needs Playwright and a Chrome/Chromium; the whole module is skipped if either is missing (they are test-only tools and are
deliberately not in requirements.txt). The server runs in a subprocess with the replay paused at 15:00, a short regeneration
cooldown, and every flag already investigated."""
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

sync_api = pytest.importorskip("playwright.sync_api")

ROOT = Path(__file__).resolve().parent.parent
PIN = "niramaya"
COOLDOWN = 3


def http(base, path, method="GET", token="", body=None):
    req = urllib.request.Request(base + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json", "X-Token": token})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


@pytest.fixture(scope="module")
def server():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "DB_PATH": ":memory:", "REPLAY_SPEED": "0", "INVESTIGATION_COOLDOWN_SECONDS": str(COOLDOWN),
           "PYTHONDONTWRITEBYTECODE": "1"}
    env.pop("SHOW_LOGIN_USERS", None)
    log = tempfile.NamedTemporaryFile("w+", suffix=".log", delete=False)
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port), "--log-level", "warning"],
                            cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)
    base = f"http://127.0.0.1:{port}"
    try:
        deadline = time.time() + 40
        while True:
            try:
                if http(base, "/api/health")[0] == 200:
                    break
            except Exception:
                pass
            assert proc.poll() is None and time.time() < deadline, "server did not start"
            time.sleep(0.3)
        tokens = {u: http(base, "/api/login", "POST", body={"user_id": u, "pin": PIN})[1]["token"] for u in ("S-1", "S-2", "M-1")}
        assert http(base, "/api/replay", "POST", tokens["M-1"], {"action": "jump", "speed": 15})[0] == 200
        flags = http(base, "/api/state", token=tokens["M-1"])[1]["flags"]
        assert len(flags) >= 8
        deadline = time.time() + 60
        while time.time() < deadline:                                   # wait until the background worker has investigated every flag
            if all(http(base, f"/api/flags/{f['id']}/investigation", token=tokens["M-1"])[1]["state"] == "ready" for f in flags):
                break
            time.sleep(0.5)
        else:
            pytest.fail("investigations were not generated in time")
        pick = lambda rule, worker: next(f["id"] for f in flags if f["rule_id"] == rule and f["worker_id"] == worker)
        yield {"base": base, "tokens": tokens, "flags": flags,
               "sync": pick("DOWN_SYNC", "W-07"), "geo": pick("GEOFENCE", "W-09"), "rate": pick("RATE", "W-08"),
               "cover": pick("COVERAGE_GAP", "W-12"), "dup": pick("DUPLICATE_BENEFICIARY", "W-08"), "odd": pick("ODD_HOURS", "W-03"),
               "north": [f["id"] for f in flags if f["team_id"] == "T-NORTH"], "south": [f["id"] for f in flags if f["team_id"] == "T-SOUTH"]}
    finally:
        proc.terminate()
        try:
            proc.wait(15)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()


@pytest.fixture(scope="module")
def browser():
    with sync_api.sync_playwright() as p:
        try:
            b = p.chromium.launch(channel="chrome")
        except Exception:
            try:
                b = p.chromium.launch()
            except Exception as e:
                pytest.skip(f"no browser available: {e}")
        yield b
        b.close()


@pytest.fixture()
def page(browser, server):
    ctx = browser.new_context(viewport={"width": 1366, "height": 800})
    pg = ctx.new_page()
    pg.dialogs = []
    pg.on("dialog", lambda d: (pg.dialogs.append(d.message), d.accept()))
    pg.base = server["base"]
    yield pg
    ctx.close()


def sign_in(page, user):
    page.goto(page.base)
    page.fill("#loginuser", user)
    page.fill("#loginpin", PIN)
    page.click("#loginform button")
    page.wait_for_selector(".kpi")


def open_flag(page, fid):
    page.evaluate("id => openFlag(id)", fid)
    page.wait_for_selector(f'#inv[data-flag="{fid}"]')


def api_payload(server, fid, who="S-2"):
    return http(server["base"], f"/api/flags/{fid}/investigation", token=server["tokens"][who])[1]


def intercept(page, pattern, handler):
    page.route(re.compile(pattern), handler)


GET_INV = r".*/api/flags/\d+/investigation$"
POST_REGEN = r".*/api/flags/\d+/investigation/regenerate$"


def modify_get(page, mutate, times=None):
    seen = {"n": 0}

    def handler(route):
        if route.request.method != "GET":
            return route.continue_()
        seen["n"] += 1
        resp = route.fetch()
        if times is not None and seen["n"] > times:
            return route.fulfill(response=resp)
        route.fulfill(response=resp, json=mutate(resp.json()))
    intercept(page, GET_INV, handler)
    return seen


# ---------------------------------------------------------------- rendering of a real investigation
def test_supervisor_sees_the_full_investigation_for_a_flag(page, server):
    sign_in(page, "S-2")
    open_flag(page, server["sync"])
    page.wait_for_selector("#inv .hyp")
    api = api_payload(server, server["sync"])
    inv, res = api["investigation"], api["investigation"]["result"]
    text = page.inner_text("#inv")
    assert "Decision support only" in text and "signal to check, not a finding about the worker" in text
    assert f"Version {inv['version']}" in text and "Rule-based" in text and "Complete" in text and "(replay time)" in text
    assert res["summary"]["text"] in text
    assert page.locator("#inv .hyp").count() == len(res["hypotheses"])
    for h in res["hypotheses"]:                                          # every explanation exactly as the API returned it
        card = page.locator(f'#inv .hyp[data-hyp="{h["id"]}"]').inner_text()
        assert h["label"] in card and h["text"] in card and {"HIGH": "High", "MEDIUM": "Medium", "LOW": "Low"}[h["likelihood"]] in card
    assert "Evidence for" in text and "Evidence against" in text
    assert page.locator("#inv .inv-checks li").count() == len(res["next_checks"])
    assert "what we do not know" in text.lower() and all(m["text"] in text for m in res["missing_data"])     # headings are shown in capitals
    assert "please note" in text.lower() and all(c in text for c in res["caveats"])
    assert page.locator("#inv .inv-facts").get_attribute("open") is None          # facts start collapsed
    assert page.locator("#inv .inv-facts li").count() == len(inv["facts"])
    assert page.locator("#inv-regen").is_enabled() or "available in" in page.inner_text("#inv-regen")


def test_clicking_an_evidence_reference_opens_and_highlights_the_fact(page, server):
    sign_in(page, "S-2")
    open_flag(page, server["sync"])
    chip = page.locator("#inv .hyp .chip").first
    fact_id = chip.get_attribute("data-fact")
    chip.click()
    assert page.locator("#inv .inv-facts").get_attribute("open") is not None
    page.wait_for_selector(f"#fact-{fact_id}.hl")
    assert fact_id in page.inner_text(f"#fact-{fact_id}") and "Source:" in page.inner_text(f"#fact-{fact_id}")
    page.wait_for_selector(f"#fact-{fact_id}:not(.hl)", timeout=5000)             # the highlight fades


def test_sections_the_user_opened_stay_open_when_the_panel_repaints(page, server):
    sign_in(page, "S-2")
    open_flag(page, server["sync"])
    page.wait_for_selector("#inv .hyp")
    page.click("#inv .inv-facts summary")
    assert page.locator("#inv .inv-facts").get_attribute("open") is not None
    page.evaluate("() => { inv.message = 'something changed'; inv.kind = 'info'; paintInvestigation(); }")
    page.wait_for_selector("#inv-msg:has-text('something changed')")                # the panel really was repainted ...
    assert page.locator("#inv .inv-facts").get_attribute("open") is not None        # ... and the list is still expanded
    marker = page.evaluate("() => { const e = document.querySelector('#inv .hyp'); e.dataset.mark = 'same'; paintInvestigation(); return document.querySelector('#inv .hyp').dataset.mark; }")
    assert marker == "same"                                                         # an unchanged panel is not rebuilt at all


def test_page_fits_a_laptop_screen_without_sideways_scrolling(page, server):
    page.set_viewport_size({"width": 1280, "height": 720})
    sign_in(page, "S-2")
    open_flag(page, server["sync"])
    page.wait_for_selector("#inv .hyp")
    dims = page.evaluate("() => { const d = document.querySelector('#drawer'); return [d.scrollWidth, d.clientWidth]; }")
    assert dims[0] <= dims[1]


# ---------------------------------------------------------------- the other states, through the real page
def test_no_investigation_state(page, server):
    modify_get(page, lambda b: {**b, "state": "none", "investigation": None, "versions": [], "last_attempt_status": None,
                                "regenerate": {"allowed": True, "reason": None, "retry_after_seconds": 0}})
    sign_in(page, "S-2")
    open_flag(page, server["geo"])
    page.wait_for_selector("#inv .inv-status")
    assert "No investigation yet" in page.inner_text("#inv")
    assert page.locator("#inv-regen").inner_text() == "Generate investigation" and page.locator("#inv-regen").is_enabled()
    assert page.locator("#inv .hyp").count() == 0


def test_failed_state_and_fallback_state(page, server):
    modify_get(page, lambda b: {**b, "state": "failed", "investigation": None, "last_attempt_status": "FAILED"})
    sign_in(page, "S-2")
    open_flag(page, server["geo"])
    page.wait_for_selector("#inv .inv-status.error")
    assert "could not be generated" in page.inner_text("#inv") and "unaffected" in page.inner_text("#inv")
    assert page.locator("#drawer .steps").count() == 1                              # the flag itself is still fully usable
    page.unroute_all()

    def fallback(b):
        r = b["investigation"]["result"]
        r.update(hypotheses=[], fallback_reason="insufficient_evidence")
        b["investigation"].update(status="FALLBACK", fallback_reason="insufficient_evidence")
        return b
    modify_get(page, fallback)
    open_flag(page, server["rate"])
    page.wait_for_selector("#inv .inv-status.fallback")
    text = page.inner_text("#inv")
    assert "Basic checklist only" in text and "too little evidence" in text and "Fallback checklist" in text
    assert page.locator("#inv .hyp").count() == 0 and page.locator("#inv .inv-checks li").count() >= 2


def test_pending_state_polls_and_then_shows_the_result(page, server):
    seen = modify_get(page, lambda b: {**b, "state": "pending", "investigation": None, "versions": [],
                                       "regenerate": {"allowed": False, "reason": "pending", "retry_after_seconds": 0}}, times=2)
    sign_in(page, "S-2")
    open_flag(page, server["dup"])
    page.wait_for_selector("#inv .inv-status.info")
    assert "Generating the investigation" in page.inner_text("#inv") and page.locator("#inv-regen").is_disabled()
    page.wait_for_selector("#inv .hyp", timeout=15000)                              # two pending answers, then the real result
    assert seen["n"] >= 3 and "Investigation updated." in page.inner_text("#inv")


def test_polling_stops_when_the_drawer_is_closed(page, server):
    seen = modify_get(page, lambda b: {**b, "state": "pending", "regenerate": {"allowed": False, "reason": "pending", "retry_after_seconds": 0}})
    sign_in(page, "S-2")
    open_flag(page, server["dup"])
    page.wait_for_timeout(3300)
    assert seen["n"] >= 2                                                           # it is polling while open
    page.click("#dclose")
    n = seen["n"]
    page.wait_for_timeout(3500)
    assert seen["n"] == n                                                           # and silent once closed


def test_unavailable_investigation_shows_an_error_with_retry(page, server):
    state = {"fail": True}

    def handler(route):
        if route.request.method == "GET" and state["fail"]:
            return route.fulfill(status=500, json={"detail": "boom inside the server"})
        route.continue_()
    intercept(page, GET_INV, handler)
    sign_in(page, "S-2")
    open_flag(page, server["geo"])
    page.wait_for_selector("#inv [data-inv-retry]")
    text = page.inner_text("#inv")
    assert "Investigation unavailable" in text and "boom inside the server" in text and "unaffected" in text
    assert page.locator("#drawer .actions, #drawer .steps").count() >= 1             # workflow area still there
    state["fail"] = False
    page.click("#inv [data-inv-retry]")
    page.wait_for_selector("#inv .hyp")
    assert page.locator("#inv [data-inv-retry]").count() == 0


def test_network_failure_while_loading(page, server):
    intercept(page, GET_INV, lambda route: route.abort() if route.request.method == "GET" else route.continue_())
    sign_in(page, "S-2")
    open_flag(page, server["geo"])
    page.wait_for_selector("#inv [data-inv-retry]")
    assert "Could not reach the server" in page.inner_text("#inv")


def test_a_failed_refresh_keeps_showing_the_last_result(page, server):
    state = {"fail": False}

    def handler(route):
        if route.request.method == "GET" and state["fail"]:
            return route.abort()
        route.continue_()
    intercept(page, GET_INV, handler)
    sign_in(page, "S-2")
    open_flag(page, server["geo"])
    page.wait_for_selector("#inv .hyp")
    state["fail"] = True
    page.evaluate("() => loadInvestigation(inv.flagId)")
    page.wait_for_selector("#inv [data-inv-retry]")
    text = page.inner_text("#inv")
    assert "Could not refresh the investigation" in text and page.locator("#inv .hyp").count() >= 2


# ---------------------------------------------------------------- regeneration
def test_regenerate_end_to_end_then_cooldown_counts_down_and_re_enables(page, server):
    fid = server["geo"]
    sign_in(page, "S-2")
    open_flag(page, fid)
    page.wait_for_selector("#inv .hyp")
    page.wait_for_timeout((COOLDOWN + 1) * 1000)                                    # the first run is older than the cooldown
    page.evaluate("() => loadInvestigation(inv.flagId)")
    page.wait_for_selector("#inv-regen:not([disabled])")
    assert page.inner_text("#inv-regen") == "Regenerate investigation"
    page.click("#inv-regen")
    page.wait_for_selector("#inv .pill.ver:has-text('Version 2')", timeout=20000)
    assert "Investigation updated." in page.inner_text("#inv")
    assert api_payload(server, fid)["investigation"]["version"] == 2 and "Version history (2)" in page.inner_text("#inv")
    label = page.inner_text("#inv-regen")
    assert "available in" in label and page.locator("#inv-regen").is_disabled()
    first = int(re.search(r"available in (\d+) s", label).group(1))
    assert 1 <= first <= COOLDOWN
    page.wait_for_selector("#inv-regen:not([disabled])", timeout=(COOLDOWN + 6) * 1000)   # counts down, asks the server, re-enables
    assert page.inner_text("#inv-regen") == "Regenerate investigation"


def test_server_cooldown_refusal_is_explained_and_the_button_follows_the_server(page, server):
    detail = "An investigation was just generated for this flag. Try again in 4 seconds."
    intercept(page, POST_REGEN, lambda route: route.fulfill(status=429, headers={"Retry-After": "4"}, json={"detail": detail}))
    modify_get(page, lambda b: {**b, "regenerate": {"allowed": False, "reason": "cooldown", "retry_after_seconds": 4}}, times=2)
    sign_in(page, "S-2")
    open_flag(page, server["rate"])
    page.wait_for_selector("#inv-regen")
    assert "available in" in page.inner_text("#inv-regen") and page.locator("#inv-regen").is_disabled()
    page.evaluate("() => { const b = document.querySelector('#inv-regen'); b.disabled = false; b.onclick = requestRegeneration; b.click(); }")   # force a click as a stale page would
    page.wait_for_selector("#inv-msg:has-text('Try again in 4 seconds')")
    assert page.locator("#inv-msg.error").count() == 1
    page.wait_for_selector("#inv-regen:not([disabled])", timeout=12000)             # the server later says it is allowed


@pytest.mark.parametrize("status,detail,expected", [
    (403, "Only the responsible supervisor can regenerate an investigation", "Only the responsible supervisor"),
    (503, "Investigation processing is switched off", "switched off"),
    (503, "The investigation queue is full; try again shortly", "queue is full"),
    (404, "Flag not found", "Flag not found"),
    (500, None, "error 500"),
])
def test_refused_or_failed_regeneration_shows_a_useful_message(page, server, status, detail, expected):
    intercept(page, POST_REGEN, lambda route: route.fulfill(status=status, json={"detail": detail} if detail else {}))
    sign_in(page, "S-2")
    open_flag(page, server["cover"])
    page.wait_for_selector("#inv .hyp")
    page.evaluate("() => { const b = document.querySelector('#inv-regen'); b.disabled = false; b.onclick = requestRegeneration; b.click(); }")
    page.wait_for_selector(f"#inv-msg:has-text('{expected}')")
    assert page.locator("#inv-msg.error").count() == 1
    assert page.locator("#inv .hyp").count() >= 2                                   # the existing result stays on screen


def test_regeneration_network_error(page, server):
    intercept(page, POST_REGEN, lambda route: route.abort())
    sign_in(page, "S-2")
    open_flag(page, server["cover"])
    page.wait_for_selector("#inv .hyp")
    page.evaluate("() => { const b = document.querySelector('#inv-regen'); b.disabled = false; b.onclick = requestRegeneration; b.click(); }")
    page.wait_for_selector("#inv-msg:has-text('Could not reach the server')")


def test_already_pending_request_is_reported_as_such(page, server):
    intercept(page, POST_REGEN, lambda route: route.fulfill(status=202, json={"queued": False, "already_pending": True}))
    sign_in(page, "S-2")
    open_flag(page, server["cover"])
    page.wait_for_selector("#inv .hyp")
    # The message is shown only until the next reload of the investigation. The POST is intercepted here, so the server has no
    # pending job and that reload clears the message within milliseconds; polling for the element races it. Record whether it
    # EVER appeared instead (a MutationObserver sees every DOM change).
    page.evaluate("""() => {
        window.__seen_pending_message = false;
        new MutationObserver(() => {
            const m = document.querySelector('#inv-msg');
            if (m && m.textContent.includes('already being generated')) window.__seen_pending_message = true;
        }).observe(document.body, { subtree: true, childList: true, characterData: true });
        const b = document.querySelector('#inv-regen'); b.disabled = false; b.onclick = requestRegeneration; b.click();
    }""")
    deadline = time.time() + 10                       # poll from Python: wait_for_function would need 'unsafe-eval', which the CSP forbids
    while time.time() < deadline and not page.evaluate("() => window.__seen_pending_message === true"):
        time.sleep(0.1)
    assert page.evaluate("() => window.__seen_pending_message === true"), "the 'already being generated' message never appeared"


# ---------------------------------------------------------------- permissions, scoping, workflow
def test_manager_can_read_investigations_but_has_no_regenerate_button(page, server):
    sign_in(page, "M-1")
    open_flag(page, server["sync"])
    page.wait_for_selector("#inv .hyp")
    assert page.locator("#inv-regen").count() == 0
    assert "Only the responsible supervisor can regenerate" in page.inner_text("#inv")


def test_a_supervisor_never_sees_another_teams_flags_or_investigations(page, server):
    sign_in(page, "S-1")
    listed = {int(i) for i in page.eval_on_selector_all(".flag", "els => els.map(e => e.dataset.id)")}
    assert listed and listed == set(server["north"]) & listed and not listed & set(server["south"])
    page.evaluate("id => openFlag(id)", server["sync"])                              # a south flag, e.g. from a pasted link
    page.wait_for_timeout(1200)
    assert any("Flag not found" in m for m in page.dialogs)
    assert page.locator("#inv").count() == 0 and page.locator("#drawer").is_hidden()
    status = page.evaluate("id => fetch(`/api/flags/${id}/investigation`, {headers: {'X-Token': sessionStorage.getItem('nm_token')}}).then(r => r.status)", server["sync"])
    assert status == 404


def test_the_review_workflow_still_works_and_the_investigation_survives_it(page, server):
    fid = server["cover"]
    sign_in(page, "S-2")
    open_flag(page, fid)
    page.wait_for_selector("#inv .hyp")
    before = page.inner_text("#inv .inv-summary")
    page.click('[data-to="IN_REVIEW"]')
    page.wait_for_selector('.steps span.cur:has-text("Review")')
    page.wait_for_selector("#inv .hyp")
    assert page.inner_text("#inv .inv-summary") == before                           # same investigation, shown again after the drawer re-rendered
    assert http(server["base"], f"/api/flags/{fid}", token=server["tokens"]["S-2"])[1]["flag"]["status"] == "IN_REVIEW"
    page.click("#adismiss")                                                          # existing rule: a dismissal needs a reason
    page.wait_for_selector("#aerr:has-text('reason')")
    page.fill("#anote", "checked the register and the visits are recorded")
    page.click('[data-to="VALIDATED"]')
    page.wait_for_selector('.steps span.cur:has-text("Validated")')
    audit = http(server["base"], f"/api/flags/{fid}", token=server["tokens"]["S-2"])[1]["audit"]
    assert [a["action"] for a in audit] == ["CREATED", "IN_REVIEW", "VALIDATED"]     # investigations add nothing to the audit trail


def test_switching_flags_quickly_shows_the_latest_flags_investigation(page, server):
    a, b = server["geo"], server["rate"]
    page.add_init_script(f"""(() => {{ const f = window.fetch.bind(window);
      window.fetch = (u, o) => {{ const p = f(u, o);
        return String(u).endsWith('/api/flags/{a}/investigation') ? new Promise((res, rej) => setTimeout(() => p.then(res, rej), 1800)) : p; }}; }})();""")
    sign_in(page, "S-2")
    page.evaluate("id => openFlag(id)", a)
    page.wait_for_selector(f'#inv[data-flag="{a}"]')
    page.evaluate("id => openFlag(id)", b)
    page.wait_for_selector(f'#inv[data-flag="{b}"] .hyp')
    page.wait_for_timeout(2500)                                                      # the slow answer for the first flag has now arrived
    assert page.get_attribute("#inv", "data-flag") == str(b)
    assert api_payload(server, b)["investigation"]["result"]["summary"]["text"] in page.inner_text("#inv")
    assert api_payload(server, a)["investigation"]["result"]["summary"]["text"] not in page.inner_text("#inv")


def test_hostile_text_from_the_server_is_shown_as_text_not_run(page, server):
    evil = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>'

    def poison(b):
        r = b["investigation"]["result"]
        r["summary"]["text"] = evil
        r["hypotheses"][0].update(label=evil, text=evil)
        r["next_checks"][0].update(check=evil, how=evil)
        b["investigation"]["facts"][0]["statement"] = evil
        return b
    modify_get(page, poison)
    sign_in(page, "S-2")
    open_flag(page, server["geo"])
    page.wait_for_selector("#inv .hyp")
    page.click("#inv .inv-facts summary")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__xss") is None
    assert page.locator("#inv img, #inv script").count() == 0
    assert '<img src=x onerror="window.__xss=1">' in page.inner_text("#inv")
    assert not page.dialogs


# ---------------------------------------------------------------- response headers and third-party files in a real browser
def test_page_works_under_the_content_security_policy_and_leaflet_integrity_check(page, server):
    problems = []
    page.on("console", lambda m: problems.append(m.text) if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: problems.append(str(e)))
    sign_in(page, "S-2")
    open_flag(page, server["south"][0])
    assert page.evaluate("typeof L === 'object' && !!L.map"), "Leaflet did not load (blocked by integrity or CSP?)"
    assert page.query_selector(".leaflet-container") and page.query_selector(".leaflet-pane")
    blocked = [p for p in problems if re.search(r"Content Security Policy|Refused to|integrity|blocked", p, re.I)]
    assert blocked == [], blocked
    # the policy really is delivered and an inline script would be refused
    page.evaluate("() => { const s = document.createElement('script'); s.textContent = 'window.__inline_ran = 1'; document.head.appendChild(s); }")
    assert page.evaluate("() => window.__inline_ran === undefined"), "an injected inline script ran: the CSP is not enforced"
