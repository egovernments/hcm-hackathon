import os
import logging
import math
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config as C
from . import auth, metrics, workflow
from .db import Db, jd, jl
from .geo import haversine_m
from .campaign_ai import Busy, CampaignAdvisor
from .campaigns import Campaigns
from .investigation_service import (InvestigationAiUnavailable, InvestigationBusy, InvestigationCooldown, InvestigationDisabled,
                                    InvestigationService)
from .llm_investigator import AiUnavailable
from .records import has_position, valid_timestamp
from .replay import Replay, ResetRefused
from .seed import DEFAULT_RULES, seed
from .visibility import redact_evidence

log = logging.getLogger("niramaya.app")
MAX_NOTE = 2000          # characters; bounds what one request can write into the audit trail
db = Db(C.DB_PATH)
investigations = InvestigationService(db, now_fn=lambda: replay.now())
campaign_totals = Campaigns(db)
campaign_advisor = CampaignAdvisor(campaign_totals, lambda: investigations.llm, lambda: db.provenance()[0])
replay = Replay(db, on_flag_created=investigations.on_flag_created, on_reset=investigations.clear)
DEFAULT_PARAMS = {r["id"]: r["params"] for r in DEFAULT_RULES}

def require_a_pin_on_the_sandbox():
    if C.ON_SANDBOX and (C.DEMO_PIN_IS_DEFAULT or len(C.DEMO_PIN.strip()) < 8):
        raise RuntimeError("DEMO_PIN needs at least 8 characters of your own here: this address is public. See docs/deploy.md")


def warn_insecure_defaults():
    if C.DEMO_PIN_IS_DEFAULT:
        log.warning("DEMO_PIN is not set: every account signs in with the built-in demo PIN. Set DEMO_PIN before exposing this service.")


@asynccontextmanager
async def lifespan(_app):
    require_a_pin_on_the_sandbox()
    warn_insecure_defaults()
    replay.prepare()               # seeds an EMPTY database once; otherwise keeps every record. Never resets.
    replay.start()
    investigations.start()
    replay.engine.notifier.start()      # alert delivery: its own thread, never inside detection or the database lock
    yield
    replay.engine.notifier.stop()
    investigations.stop()
    replay.stop()


app = FastAPI(title="Niramaya - field activity and anomaly flags", version="0.1.0", lifespan=lifespan)

# Leaflet (map) and OpenStreetMap tiles are the only third-party origins the page uses; everything else is same-origin.
# 'unsafe-inline' is for style ATTRIBUTES only (generated markup uses a few); no inline script is allowed.
CSP = ("default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; "
       "img-src 'self' data: https://unpkg.com https://*.tile.openstreetmap.org; connect-src 'self'; object-src 'none'; "
       "base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
SECURITY_HEADERS = {"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
                    "Content-Security-Policy": CSP}


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    for k, v in SECURITY_HEADERS.items():
        resp.headers.setdefault(k, v)
    if request.url.path.startswith("/api/") and request.url.path != "/api/health":
        resp.headers.setdefault("Cache-Control", "no-store")     # responses carry locations and review notes: never cache them
    return resp


# ---------------------------------------------------------------- auth
class Login(BaseModel):
    user_id: str = Field(max_length=64)
    pin: str = Field(max_length=128)


def current_user(x_token: str = Header(default="")):
    uid = auth.sessions.user_id(x_token)          # None if unknown, revoked or expired
    u = db.one("SELECT * FROM users WHERE id=?", (uid,)) if uid else None
    if not u:
        raise HTTPException(401, "Not signed in")
    return u


def client_ip(request: Request):
    if C.TRUST_PROXY:
        fwd = request.headers.get("x-forwarded-for", "")
        if fwd.strip():
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


@app.post("/api/login")
def login(body: Login, request: Request, x_token: str = Header(default="")):
    ip = client_ip(request)
    wait = auth.limiter.retry_after(ip, body.user_id)
    if wait:   # checked before the PIN, so a locked-out caller learns nothing even with the right PIN
        raise HTTPException(429, f"Too many failed sign-in attempts. Try again in {wait} seconds.",
                            headers={"Retry-After": str(wait)})
    u = db.one("SELECT * FROM users WHERE id=?", (body.user_id,))
    pin_ok = secrets.compare_digest(body.pin.encode(), C.DEMO_PIN.encode())   # bytes: non-ASCII input must not raise
    if not (u and pin_ok):
        auth.limiter.fail(ip, body.user_id)
        raise HTTPException(401, "Wrong user or PIN")
    auth.limiter.success(ip, body.user_id)
    if x_token:
        auth.sessions.revoke(x_token)             # signing in as someone else ends the session this browser had
    return {"token": auth.sessions.create(u["id"]), "expires_in": C.SESSION_TTL_SECONDS,
            "user": {k: u[k] for k in ("id", "name", "role")}}


@app.post("/api/logout")
def logout(x_token: str = Header(default="")):
    """Ends this session. Idempotent and always 200, so clients can call it without worrying about state."""
    auth.sessions.revoke(x_token)
    return {"ok": True}


@app.get("/api/login-options")
def login_options():
    """Public, so it only lists accounts when explicitly enabled for a demo (SHOW_LOGIN_USERS=1)."""
    if not C.SHOW_LOGIN_USERS:
        return []
    return [{"id": u["id"], "name": u["name"], "role": u["role"]} for u in db.all("SELECT * FROM users")]


@app.get("/api/users")
def users(u=Depends(current_user)):
    """Signed-in only. A supervisor sees just their own account; the campaign manager sees all."""
    rows = db.all("SELECT * FROM users") if u["role"] == "manager" else [u]
    return [{"id": r["id"], "name": r["name"], "role": r["role"]} for r in rows]


def visible_team_ids(u):
    if u["role"] == "manager":
        return [t["id"] for t in db.all("SELECT id FROM teams")]
    return [t["id"] for t in db.all("SELECT id FROM teams WHERE supervisor_id=?", (u["id"],))]


def log_access(u, what, target):
    db.run("INSERT INTO access_log(ts_wall,actor,what,target) VALUES(?,?,?,?)", (time.time(), u["id"], what, target))


# ---------------------------------------------------------------- campaigns
def _campaign_scope(u):
    return visible_team_ids(u), u["role"] == "manager"


@app.get("/api/campaigns")
def campaigns_list(u=Depends(current_user)):
    return campaign_totals.listing(*_campaign_scope(u))


@app.get("/api/campaigns/{cid}")
def campaign_detail(cid: str, u=Depends(current_user)):
    out = campaign_totals.campaign(cid, *_campaign_scope(u))
    if not out:
        raise HTTPException(404, "Campaign not found")       # the same answer for "none" and "not yours"
    return out


def _manager_only(u):
    if u["role"] != "manager":
        raise HTTPException(403, "Only the campaign manager can ask for an AI review")


@app.get("/api/campaigns/{cid}/review")
def campaign_review(cid: str, u=Depends(current_user)):
    _manager_only(u)
    out = campaign_advisor.get(cid, visible_team_ids(u))
    if not out:
        raise HTTPException(404, "Campaign not found")
    return out


@app.post("/api/campaigns/{cid}/review")
def campaign_review_ask(cid: str, u=Depends(current_user)):
    """Asks Claude and waits for the answer. Runs in a worker thread and holds no database lock."""
    _manager_only(u)
    try:
        review = campaign_advisor.ask(cid, visible_team_ids(u))
    except Busy as e:
        raise HTTPException(429, f"A review was just made. Try again in {e.retry_after} seconds.", headers={"Retry-After": str(e.retry_after)})
    except AiUnavailable as e:
        log.warning("AI campaign review not produced: %s", e.reason)
        raise HTTPException(503, {"ai_rejected": "The AI answer did not pass the safety checks, so it is not shown. You can try again.",
                                  "ai_not_allowed_for_this_data": "AI is not switched on for HCM data."}.get(
                                      e.reason, "The AI review is not available now. The suggestions on this page are not affected."))
    if not review:
        raise HTTPException(404, "Campaign not found")
    log_access(u, "campaign_review", cid)
    return {"available": True, "reason": None, "review": review}


@app.get("/api/campaigns/{cid}/problems/{rule_id}")
def campaign_problem(cid: str, rule_id: str, u=Depends(current_user)):
    out = campaign_totals.problem(cid, rule_id, *_campaign_scope(u))
    if not out:
        raise HTTPException(404, "Problem not found")
    return out


@app.get("/api/campaigns/{cid}/teams/{tid}")
def campaign_team(cid: str, tid: str, u=Depends(current_user)):
    out = campaign_totals.team(cid, tid, *_campaign_scope(u))
    if not out:
        raise HTTPException(404, "Team not found")
    return out


# ---------------------------------------------------------------- state
def _track(worker_id):
    """GPS pings that can be drawn and measured: a ping with a missing or impossible value is left out."""
    return [{"lat": p["lat"], "lon": p["lon"], "ts": p["ts"]}
            for p in db.all("SELECT lat, lon, ts FROM events WHERE worker_id=? AND kind='GPS' ORDER BY ts", (worker_id,))
            if valid_timestamp(p["ts"]) and has_position(p["lat"], p["lon"])]


def worker_activity(u, now):
    teams = visible_team_ids(u)
    if not teams:
        return []
    ph = ",".join("?" * len(teams))
    out = []
    for w in db.all(f"SELECT * FROM workers WHERE team_id IN ({ph}) ORDER BY id", teams):
        wid = w["id"]
        d = db.one("SELECT COUNT(*) n, MIN(CASE WHEN typeof(ts) IN ('real','integer') THEN ts END) first, "
                   "MAX(CASE WHEN typeof(ts) IN ('real','integer') THEN ts END) last, COUNT(DISTINCT household_id) hh FROM events "
                   "WHERE worker_id=? AND kind='DELIVERY'", (wid,))
        vis = db.one("SELECT COUNT(DISTINCT household_id) n FROM events WHERE worker_id=? AND kind='DELIVERY' "
                     "AND household_id IN (SELECT id FROM households WHERE worker_id=?)", (wid, wid))["n"]
        gps = _track(wid)
        dist = sum(haversine_m(a["lat"], a["lon"], b["lat"], b["lon"]) for a, b in zip(gps, gps[1:]))
        last_sync = db.one("SELECT MAX(ts) t FROM events WHERE worker_id=? AND kind='SYNC' AND typeof(ts) IN ('real','integer')", (wid,))["t"]
        open_flags = db.one("SELECT COUNT(*) n FROM flags WHERE worker_id=? AND status IN ('OPEN','IN_REVIEW','VALIDATED','ACTION_TAKEN')", (wid,))["n"]
        hours = max((now - C.SHIFT_START) / 3600, 0.01) if now > C.SHIFT_START else None
        out.append({
            "id": wid, "team_id": w["team_id"], "area": w["area_name"], "lat": w["area_lat"], "lon": w["area_lon"],
            "radius_m": w["area_radius_m"], "deliveries": d["n"], "first_delivery": d["first"], "last_delivery": d["last"],
            "per_hour": round(d["n"] / min(hours, 8.5), 1) if hours else 0, "households_visited": vis,
            "households_assigned": w["households_assigned"], "coverage_pct": round(100 * vis / w["households_assigned"], 1) if w["households_assigned"] else 0,
            "route_km": round(dist / 1000, 1), "last_gps": ({"lat": gps[-1]["lat"], "lon": gps[-1]["lon"], "ts": gps[-1]["ts"]} if gps else None),
            "last_sync": last_sync, "open_flags": open_flags,
        })
    return out


@app.get("/api/state")
def state(u=Depends(current_user)):
    now = replay.now()
    teams = visible_team_ids(u)
    ph = ",".join("?" * len(teams)) or "''"
    flags = db.all(f"SELECT id,rule_id,worker_id,team_id,severity,status,title,event_ts,flagged_sim,closed_sim,lat,lon "
                   f"FROM flags WHERE team_id IN ({ph}) ORDER BY flagged_sim DESC", teams)
    workers = worker_activity(u, now)
    counts = {}
    for f in flags:
        counts[f["status"]] = counts.get(f["status"], 0) + 1
    return {"user": {k: u[k] for k in ("id", "name", "role")}, "campaign": C.CAMPAIGN_NAME, "sim_now": now,
            "sim_start": C.SIM_START, "sim_end": C.SIM_END, "shift": [C.SHIFT_START, C.SHIFT_END],
            "speed": replay.speed, "finished": now >= C.SIM_END, "demo_reset": C.ALLOW_DEMO_RESET,
            "data_class": db.meta("data_class"), "timezone": C.CAMPAIGN_TZ_NAME, "workers": workers, "flags": flags, "counts": counts,
            "events_received": db.one(f"SELECT COUNT(*) n FROM events WHERE worker_id IN "
                                      f"(SELECT id FROM workers WHERE team_id IN ({ph}))", teams)["n"]}


@app.get("/api/flags/{flag_id}")
def flag_detail(flag_id: int, u=Depends(current_user)):
    f = db.one("SELECT * FROM flags WHERE id=?", (flag_id,))
    if not f or not workflow.can_see(u, f, db):
        raise HTTPException(404, "Flag not found")
    log_access(u, "view_flag_with_location", f"flag:{flag_id}/worker:{f['worker_id']}")
    f["evidence"] = jl(f["evidence"])
    if u["role"] != "manager":
        f["evidence"] = redact_evidence(db, f["rule_id"], f["evidence"], visible_team_ids(u))
    rule = db.one("SELECT id,name,description,severity,params,version FROM rules WHERE id=?", (f["rule_id"],))
    rule["params"] = jl(rule["params"])
    w = db.one("SELECT * FROM workers WHERE id=?", (f["worker_id"],))
    recent = db.all("SELECT ts,kind,lat,lon,household_id,beneficiary_id,qty,status FROM events WHERE worker_id=? "
                    "AND kind IN ('DELIVERY','LOAD_ISSUED','LOAD_RETURNED') ORDER BY ts DESC LIMIT 25", (w["id"],))
    route = _track(w["id"])
    hourly = db.all("SELECT CAST((ts+19800)/3600 AS INT)%24 h, COUNT(*) n FROM events WHERE worker_id=? AND kind='DELIVERY' GROUP BY h ORDER BY h", (w["id"],))
    prev = db.all("SELECT id,rule_id,status,title FROM flags WHERE worker_id=? AND id!=? ORDER BY flagged_sim DESC LIMIT 10", (w["id"], flag_id))
    audit = db.all("SELECT ts_sim,ts_wall,actor,actor_role,action,from_status,to_status,note FROM audit WHERE flag_id=? ORDER BY id", (flag_id,))
    alerts = db.all("SELECT channel,recipient_id,status,detail,ts_sim FROM outbox WHERE flag_id=? ORDER BY id", (flag_id,))
    nxt = sorted(workflow.TRANSITIONS.get(f["status"], set()))
    return {"flag": f, "rule": rule, "worker": w, "recent": recent, "route": route[-120:], "hourly": hourly,
            "other_flags_for_worker": prev, "audit": audit, "alerts": alerts,
            "next_statuses": nxt if f["supervisor_id"] == u["id"] else [],
            "dismiss_reasons": workflow.DISMISS_REASONS,
            "households": [{"lat": h["lat"], "lon": h["lon"], "visited": bool(h["visited"])} for h in db.all(
                "SELECT lat, lon, EXISTS(SELECT 1 FROM events e WHERE e.worker_id=h.worker_id AND e.kind='DELIVERY' "
                "AND e.household_id=h.id) visited FROM households h WHERE h.worker_id=?", (w["id"],))]}


class Move(BaseModel):
    to: str = Field(max_length=32)
    note: str = Field("", max_length=MAX_NOTE)
    reason_code: str | None = Field(None, max_length=64)


@app.post("/api/flags/{flag_id}/transition")
def flag_move(flag_id: int, body: Move, u=Depends(current_user)):
    try:
        workflow.transition(db, flag_id, u, body.to, replay.now(), body.note, body.reason_code)
    except workflow.WorkflowError as e:
        raise HTTPException(e.status, str(e))
    return flag_detail(flag_id, u)


class Note(BaseModel):
    note: str = Field(max_length=MAX_NOTE)


@app.post("/api/flags/{flag_id}/comment")
def flag_comment(flag_id: int, body: Note, u=Depends(current_user)):
    try:
        workflow.comment(db, flag_id, u, replay.now(), body.note)
    except workflow.WorkflowError as e:
        raise HTTPException(e.status, str(e))
    return {"ok": True}


# ---------------------------------------------------------------- investigations
def _visible_flag_or_404(flag_id, u):
    """Same answer for a missing flag and another team's flag, so flag IDs cannot be probed."""
    f = db.one("SELECT * FROM flags WHERE id=?", (flag_id,))
    if not f or not workflow.can_see(u, f, db):
        raise HTTPException(404, "Flag not found")
    return f


@app.get("/api/flags/{flag_id}/investigation")
def flag_investigation(flag_id: int, u=Depends(current_user)):
    return investigations.view(_visible_flag_or_404(flag_id, u), u)


@app.post("/api/flags/{flag_id}/investigation/regenerate", status_code=202)
def flag_investigation_regenerate(flag_id: int, ai: bool = False, u=Depends(current_user)):
    f = _visible_flag_or_404(flag_id, u)
    if f["supervisor_id"] != u["id"]:
        raise HTTPException(403, "Only the person responsible for this flag can regenerate an investigation")
    try:
        return investigations.request_regeneration(flag_id, ai)
    except InvestigationAiUnavailable:
        raise HTTPException(503, "AI explanations are not available now. The rule-based explanation is not affected")
    except InvestigationDisabled:
        raise HTTPException(503, "Investigation processing is switched off")
    except InvestigationCooldown as e:
        raise HTTPException(429, f"An investigation was just generated for this flag. Try again in {e.retry_after} seconds.",
                            headers={"Retry-After": str(e.retry_after)})
    except InvestigationBusy:
        raise HTTPException(503, "The investigation queue is full; try again shortly", headers={"Retry-After": "10"})


# ---------------------------------------------------------------- rules and feedback
@app.get("/api/rules")
def rules(u=Depends(current_user)):
    out = []
    for r in db.all("SELECT * FROM rules ORDER BY id"):
        r["params"], r["notify"], r["enabled"] = jl(r["params"]), jl(r["notify"]), bool(r["enabled"])
        r["defaults"] = DEFAULT_PARAMS[r["id"]]
        out.append(r)
    return out


class RulePatch(BaseModel):
    enabled: bool | None = None
    severity: str | None = None
    params: dict | None = None
    notify: list[str] | None = None
    acts_role: str | None = Field(None, max_length=16)


@app.put("/api/rules/{rule_id}")
def rule_update(rule_id: str, body: RulePatch, u=Depends(current_user)):
    now = replay.now()
    patch = body.model_dump(exclude_none=True)
    effect = {"created": 0, "updated": 0, "superseded": 0}
    try:
        # ONE transaction: the rule change, the flags it creates or supersedes, their audit/outbox rows and the config_audit record
        # commit together or not at all. Alerts and hooks of new flags wait until after the commit.
        with db.transaction():
            before, after = workflow.update_rule(db, rule_id, u, now, patch, DEFAULT_PARAMS.get(rule_id, {}))
            if before != after:
                effect = replay.engine.evaluate(now, rule_ids=[rule_id], reconcile=True)
                db.run("INSERT INTO config_audit(rule_id,ts_sim,ts_wall,actor,before,after,effect) VALUES(?,?,?,?,?,?,?)",
                       (rule_id, now, time.time(), u["id"], jd(before), jd(after), jd(effect)))
    except workflow.WorkflowError as e:
        replay.engine.discard_deferred()
        raise HTTPException(e.status, str(e))
    except BaseException:
        replay.engine.discard_deferred()      # rolled back: those flags do not exist, so no alert is sent for them
        raise
    replay.engine.flush_deferred()
    return {"before": before, "after": after, "effect": effect}


@app.get("/api/config-log")
def config_log(u=Depends(current_user)):
    """Rule changes are campaign policy, so every signed-in user sees them. The `effect` counts (flags created or
    superseded) are computed across all teams, so only the manager gets them; supervisors get null."""
    rows = db.all("SELECT * FROM config_audit ORDER BY id DESC LIMIT 50")
    for r in rows:
        for k in ("before", "after", "effect"):
            r[k] = jl(r[k])
        if u["role"] != "manager":
            r["effect"] = None
    return rows


@app.get("/api/feedback")
def feedback(u=Depends(current_user)):
    teams = visible_team_ids(u)
    ph = ",".join("?" * len(teams)) or "''"
    out = []
    for r in db.all("SELECT id,name,params,severity FROM rules ORDER BY id"):
        fl = db.all(f"SELECT status FROM flags WHERE rule_id=? AND team_id IN ({ph}) AND status!='SUPERSEDED'", [r["id"], *teams])
        dis = db.all(f"SELECT d.reason_code, d.note, d.ts_sim, d.actor FROM dismissals d JOIN flags f ON f.id=d.flag_id "
                     f"WHERE d.rule_id=? AND f.team_id IN ({ph}) ORDER BY d.id DESC", [r["id"], *teams])
        reasons = {}
        for d in dis:
            reasons[d["reason_code"]] = reasons.get(d["reason_code"], 0) + 1
        fin = sum(f["status"] in ("CLOSED", "DISMISSED") for f in fl)
        rate = round(100 * len(dis) / fin, 1) if fin else None
        hint = None
        if len(dis) >= 1 and rate is not None and rate >= 50:
            top = max(reasons, key=reasons.get)
            hint = f"{rate:.0f}% of reviewed flags were dismissed (most common reason: {top}). Consider relaxing this rule's thresholds."
        out.append({"rule_id": r["id"], "name": r["name"], "severity": r["severity"], "params": jl(r["params"]),
                    "raised": len(fl), "reviewed": fin, "dismissed": len(dis), "dismissal_rate": rate,
                    "reasons": reasons, "recent": dis[:5], "suggestion": hint})
    return out


@app.get("/api/metrics")
def get_metrics(u=Depends(current_user)):
    return {**metrics.compute(db, replay.now(), visible_team_ids(u)), "data_class": db.meta("data_class"), "timezone": C.CAMPAIGN_TZ_NAME}


@app.get("/api/outbox")
def outbox(u=Depends(current_user)):
    rows = db.all("SELECT id,flag_id,channel,recipient,body,status,detail,ts_sim FROM outbox WHERE recipient_id=? ORDER BY id DESC LIMIT 60", (u["id"],))
    for r in rows:
        if C.DEMO_ALERT_EMAIL and r["recipient"] == C.DEMO_ALERT_EMAIL:
            r["recipient"] = "demo inbox"                # a real person's address: never on a screen that is being presented
    return rows


# ---------------------------------------------------------------- demo controls
class Ctl(BaseModel):
    action: str = Field(max_length=16)
    speed: float | None = None


@app.post("/api/replay")
def replay_ctl(body: Ctl, u=Depends(current_user)):
    if u["role"] != "manager":
        raise HTTPException(403, "Only the campaign manager can control the replay")
    sp = body.speed
    ok_speed = sp is not None and math.isfinite(sp) and 0 <= sp <= 3000
    if body.action == "reset" and (sp is None or ok_speed):
        try:
            replay.reset(sp)
        except ResetRefused as e:
            raise HTTPException(403, str(e))
        log.warning("DEMO RESET: all application records were replaced by the synthetic day (requested by %s)", u["id"])
    elif body.action == "speed" and ok_speed:
        replay.set_speed(sp)
    elif body.action == "jump" and sp is not None and math.isfinite(sp) and 0 <= sp < 24:  # jump = advance the clock to a sim hour
        replay.jump_to(C.ist(int(sp)))
    else:
        raise HTTPException(400, "Unknown action or invalid value")
    return {"ok": True, "speed": replay.speed, "sim_now": replay.now()}


@app.get("/api/health")
def health():
    return {"ok": True}   # public liveness probe: deliberately exposes no campaign data


STATIC = Path(__file__).resolve().parent.parent / "static"
app.mount("/static", StaticFiles(directory=STATIC), name="static")


def ui_dist() -> Path | None:
    """The built React dashboard (web/dist), or None when it has not been built (then the legacy page in static/ is served).
    NIRAMAYA_UI_DIST points at another build directory. Looked up per request so a rebuild needs no restart."""
    d = Path(os.environ.get("NIRAMAYA_UI_DIST") or Path(__file__).resolve().parent.parent / "web" / "dist")
    return d if (d / "index.html").is_file() else None


@app.get("/assets/{name:path}", include_in_schema=False)
def ui_asset(name: str):
    dist = ui_dist()
    if dist is None:
        raise HTTPException(404, "Not found")
    root = (dist / "assets").resolve()
    target = (root / name).resolve()
    if root not in target.parents or not target.is_file():   # no path walking out of assets/
        raise HTTPException(404, "Not found")
    # Built file names carry a content hash, so they can be cached for good.
    return FileResponse(target, headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.get("/")
def index():
    dist = ui_dist()
    if dist is not None:
        return FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})
    return FileResponse(STATIC / "index.html")
