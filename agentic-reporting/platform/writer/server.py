"""The report writer as a service: HTTP, live progress, MCP and the page to see a run. private network only, made-up data only."""
import asyncio, contextlib, json, os, re, threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import uvicorn
from mcp.server import MCPServer
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import BaseModel, ValidationError
from sse_starlette import EventSourceResponse
from starlette.applications import Starlette
from starlette.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from writer import access, person, provider, second
from writer.checkers import check
from writer.checkers.run import check_plain
from writer.data import LensSource, PROJECT, Unavailable, periods, settle
from writer.find import find
from writer.fix import lay_out
from writer.gather import gather
from writer.outline import outline
from writer.person import Unknown, demo, everyone, from_cookie, signed_in
from writer.run import APPROVE, RUNS, NotAllowed, Run, dump, from_dashboard
from writer.types import DESIGNS, Brief, Draft, FactBook, Finding
from writer.word import NotYet
from writer.write import write

ROOT = Path(__file__).resolve().parent
HOST, PORT = os.environ.get("WRITER_HOST", "127.0.0.1"), int(os.environ.get("WRITER_PORT", "8527"))
PUBLIC = os.environ.get("WRITER_URL", f"http://localhost:{PORT}")
FRAMES = os.environ.get("WRITER_FRAMES", "http://localhost:* http://127.0.0.1:*").encode()    # pages that may show this one inside them
pool, busy, waiting = ThreadPoolExecutor(2), {}, threading.Semaphore(8)
MODEL = provider.from_env()
TOKENS_ONLY = person.SIGN_IN == "token"
ADDRESS = os.environ.get("WRITER_ADDRESS", f"http://127.0.0.1:{PORT}")        # where people open the page
if TOKENS_ONLY:
    person.browser(ADDRESS)         # a missing client file stops the start, not the first visitor


class Bad(Exception):
    def __init__(self, code, why):
        self.code, self.why = code, why


def asker(rq):
    """Who is asking, kept beside the request for the access log."""
    try:
        who = rq.scope["who"] = whoever(rq)
    except Unknown as e:
        rq.scope["who"] = e.who
        raise
    return who


def whoever(rq):
    """Who is asking. A sign-in that doesn't hold is the end of it. Without one, a demo person: a stand-in for signing in, from a header
    or, for pictures and links on the page, a cookie."""
    if rq.headers.get("authorization") is not None:
        return signed_in(rq.headers["authorization"])
    if TOKENS_ONLY:
        return from_cookie(rq.cookies, rq.method, rq.headers.get("origin"))
    role, name = rq.headers.get("x-demo-role"), rq.headers.get("x-demo-person")
    if role is None:
        role, _, name = rq.cookies.get("writer_as", "").partition(".")
    return demo(role, name)


async def body(rq, limit=2_000_000):
    b = b""
    async for part in rq.stream():
        b += part
        if len(b) > limit:
            raise Bad(413, "This is too large.")
    try:
        x = json.loads(b or b"{}")
    except ValueError:
        raise Bad(400, "This is not JSON.") from None
    if not isinstance(x, dict):
        raise Bad(400, "Send a JSON object.")
    return x


def run_of(rq):
    who = asker(rq)
    try:
        r = Run(rq.path_params["id"])
    except KeyError:
        raise Bad(404, "There is no such run.") from None
    if not may_open(who, r):
        raise Bad(404, "There is no such run.")
    return r


def may_open(who, r):
    x = r.meta
    if who.role == "partner":
        return r.reader.username == who.username and (x.get("author", {}).get("username") == who.username or x["state"] == "approved")
    return who.may_write_for(r.reader)


def start(run, job):
    """Runs one job for a run in the background. One at a time for each run, eight waiting at most."""
    if busy.get(run.id):
        raise Bad(409, "This run is already working. Wait for it to finish.")
    if not waiting.acquire(blocking=False):
        raise Bad(429, "The writer is busy. Try again in a minute.")
    busy[run.id] = True
    run.save(state="working")
    def go():
        try:
            job()
        except Exception as x:
            import traceback
            traceback.print_exc()
            with contextlib.suppress(Exception):
                r = Run(run.id)
                if r.meta["state"] == "working":
                    r.fail(f"The run stopped on a mistake in the writer ({type(x).__name__}).")
        finally:
            busy.pop(run.id, None)
            waiting.release()
    pool.submit(go)


def reader_from(x, who, was=None):
    """The person the document is for: named in "for", else the asker, else for a partner version the first partner they cover."""
    name = x.get("for")
    if not name and was:
        return was
    if not name and (x.get("brief") or {}).get("audience") == "partner" and who.role != "partner":
        name = next((p.username for p in everyone() if p.role == "partner" and who.may_write_for(p)), None)
        if not name:
            raise Bad(403, "There is no partner you may write for.")
    p = who if not name or name == who.username else next((p for p in everyone() if p.username == name), None)
    if p is None or not who.may_write_for(p):
        raise Bad(403, "You can't make a document for this person.")
    if who.token and p is not who:
        raise Bad(403, "Someone who is signed in can only make a document for themselves yet.")
    if "ward" in p.limits:
        raise Bad(400, "Reports for one ward are not made yet. Choose someone who covers a district or more.")
    return p


def brief_from(x, reader):
    try:
        b = from_dashboard(x["dashboard"], **{k: x.get("brief", {}).get(k) for k in ("reader", "purpose", "language", "length", "audience")}) if x.get("dashboard") else Brief(**(x.get("brief") or {}))
    except ValidationError as e:
        raise Bad(400, "; ".join(f"{'.'.join(str(i) for i in z['loc'])}: {z['msg']}" for z in e.errors()[:4])) from None
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        raise Bad(400, str(e)[:200] or "The dashboard could not be read.") from None
    if not b.campaign.strip():
        raise Bad(400, "Choose a campaign.")
    if reader.limits.get("lga"):          # all their figures are this district's, so the document says so
        if b.area not in (None, reader.limits["lga"]):
            raise Bad(403, "This reader does not cover that district.")
        b.area = reader.limits["lga"]
    b.audience = "partner" if reader.role == "partner" else "internal"
    if b.audience == "partner" and b.design == "district-action":
        raise Bad(400, "A district action report names health facilities, so it has no partner version.")
    if b.design == "district-action" and not b.area:
        raise Bad(400, "A district action report needs a district.")
    dated(b, reader)
    return b


def dated(b, reader):
    try:
        settle(b, whole_only=reader.role == "partner")          # a partner's figures are not split by day
    except ValueError as e:
        raise Bad(400, str(e)) from None


# -- pages and runs ----------------------------------------------------------------------------------------------

async def health(rq):
    return JSONResponse({**second.said(), "model": MODEL.name if MODEL else None, "working": len(busy), "signIn": person.SIGN_IN})


_options = {}


async def options(rq):
    who = asker(rq)
    reader = reader_from({"for": rq.query_params.get("for")}, who)
    import time
    if reader.username not in _options or time.time() - _options[reader.username][0] > 300:
        def ask():
            s = LensSource(reader)
            days = s.may_ask()[1] >= {"campaign_day"}
            q = lambda d, c=None: {"kind": "breakdown", "dimension": d, "measure": "records", "limit": 200, "filters": [{"dimension": "campaign", "op": "eq", "value": c}] if c else []}
            names = lambda a: sorted(r["group"] for r in (a.get("data") or {}).get("rows", []) if r.get("group") and not re.match(r"^\(|^unknown", r["group"], re.I))
            camps = names(s.ask({"c": q("campaign")})["c"])
            got = s.ask({f"{c}|{d}": q(d, c) for c in camps for d in ("lga", "cycle", *(["campaign_day"] if days else []))})
            return [{"name": c, "areas": names(got[f"{c}|lga"]), "cycles": names(got[f"{c}|cycle"]), "days": names(got.get(f"{c}|campaign_day", {})), "periods": [{k: p[k] for k in ("cycle", "from", "to")} for p in periods(c)]} for c in camps]
        _options[reader.username] = (time.time(), await asyncio.to_thread(ask))
    led = provider.Ledger()
    return JSONResponse({"word": os.environ.get("WRITER_WORD") == "1", "campaigns": _options[reader.username][1], "you": who.saved(), "reader": reader.username, "readers": [p.saved() for p in ([who] if who.token else everyone()) if who.may_write_for(p) and "ward" not in p.limits], "designs": DESIGNS, "model": {"name": MODEL.name, "spent": round(led.spent(), 2), "daily": led.daily} if MODEL else None, "approvers": {k: sorted(v) for k, v in APPROVE.items()}})


async def runs(rq):
    who = asker(rq)
    if rq.method == "POST":
        x = await body(rq)
        reader = reader_from(x, who)
        r = Run.create(brief_from(x, reader), reader=reader, author=who, model=False)
        start(r, lambda: r.go(r.source(who)))
        return JSONResponse({"id": r.id, "page": f"/#{r.id}"}, 202)
    out = []
    for p in sorted(RUNS.glob("*/run.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        with contextlib.suppress(ValueError, OSError, KeyError):
            m = json.loads(p.read_text())
            if not may_open(who, Run(m["id"])):
                continue
            out.append({k: m.get(k) for k in ("id", "created", "state", "title", "pages", "version", "model")} | {k: m["brief"][k] for k in ("design", "campaign", "area", "language", "audience")} | {"reader": m.get("reader")})
    return JSONResponse({"runs": out})


async def run_view(rq):
    r = run_of(rq)
    return JSONResponse(await asyncio.to_thread(r.view))


async def events(rq):
    r = run_of(rq)
    async def feed():
        n = 0
        while True:
            ev = r.events()
            for e in ev[n:]:
                yield {"event": e["event"], "data": json.dumps(e)}
            n = len(ev)
            m = Run(r.id).meta
            if m["state"] not in ("working", "waiting") and not busy.get(r.id) and n == len(r.events()):
                yield {"event": "end", "data": json.dumps({"state": m["state"]})}
                return
            await asyncio.sleep(0.4)
    return EventSourceResponse(feed())


async def pdf(rq):
    r = run_of(rq)
    p = r.dir / "document.pdf"
    if not p.exists():
        raise Bad(404, "There are no pages yet.")
    name = re.sub(r"[^A-Za-z0-9]+", "-", f"{r.brief.design} {r.brief.campaign} {r.brief.area or ''}").strip("-").lower()
    return FileResponse(p, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{name}-v{r.meta["version"]}{"" if r.meta["approved"] else "-draft"}.pdf"', "Cache-Control": "no-store"})


async def word(rq):
    r = run_of(rq)
    if not (r.dir / "document.pdf").exists():
        raise Bad(404, "There is no document yet.")
    try:
        got = await asyncio.to_thread(r.word, asker(rq))
    except NotYet as e:
        raise Bad(503, str(e)) from None
    name = re.sub(r"[^A-Za-z0-9]+", "-", f"{r.brief.design} {r.brief.campaign} {r.brief.area or ''}").strip("-").lower()
    return Response(got, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers={"Content-Disposition": f'attachment; filename="{name}-v{r.meta["version"]}{"" if r.meta["approved"] else "-draft"}.docx"', "Cache-Control": "no-store"})


async def page_png(rq):
    p = run_of(rq).dir / f"page-{rq.path_params['n']}.png"
    if not p.exists():
        raise Bad(404, "There is no such page.")
    return FileResponse(p, headers={"Cache-Control": "no-store"})


async def fact(rq):
    try:
        return JSONResponse(run_of(rq).raw_fact(rq.path_params["fid"]))
    except KeyError:
        raise Bad(404, "There is no such figure.") from None


def may_edit(rq, r):
    who = asker(rq)
    if who.role == "partner" and r.meta.get("author", {}).get("username") != who.username:
        raise Bad(403, "Partners can't change this report.")
    if busy.get(r.id):
        raise Bad(409, "This run is already working. Wait for it to finish.")
    r.source(who)           # says no before anything is changed
    return who


async def set_brief(rq):
    r = run_of(rq)
    who, x = may_edit(rq, r), await body(rq)
    old = r.meta["brief"]
    x = {k: v for k, v in x.items() if k not in ("source", "pins", "drops")}
    reader = reader_from({"for": x.pop("for", None), "brief": {}}, who, was=r.reader)
    if old.get("source"):
        x["design"] = "dashboard"
    if "dates" in x:                                     # one way of saying when replaces the other
        old = {**old, "cycle": None, "day": None}
    elif "cycle" in x or "day" in x:
        old = {**old, "dates": None}
    b = brief_from({"brief": {**old, **x}}, reader)
    r.note(who.name, "Changed the brief: " + (", ".join(k for k in x if old.get(k) != getattr(b, k)) or "nothing") + ".")
    r.save(brief=b.model_dump(), reader=reader.saved(), model=False)
    start(r, lambda: r.go(r.source(who)))
    return JSONResponse({"id": r.id}, 202)


async def improve(rq):
    """Ask for better words. Only a person can: nothing here runs on a schedule or for an agent."""
    r = run_of(rq)
    who = may_edit(rq, r)
    await body(rq)
    if not MODEL:
        raise Bad(409, "No model is switched on here.")
    if r.meta["state"] not in ("ready", "needs work"):
        raise Bad(409, "Only a draft can be worded better. An approved version is finished.")
    r.save(was=r.meta["state"])
    start(r, lambda: r.improve(MODEL, who.name))
    return JSONResponse({"id": r.id}, 202)


async def decide(rq):
    r = run_of(rq)
    who, x = may_edit(rq, r), await body(rq)
    take, refuse = (x.get(k) or [] for k in ("take", "refuse"))
    if not all(isinstance(l, list) and all(isinstance(i, str) for i in l) for l in (take, refuse)):
        raise Bad(400, "take and refuse are lists of sentence ids.")
    if r.meta["state"] not in ("ready", "needs work"):
        raise Bad(409, "This version is finished.")
    try:
        changed = r.decide(take, refuse, who.name)
    except KeyError:
        raise Bad(404, "One of these offers is no longer there.") from None
    if changed:
        start(r, lambda: r.recheck(r.source(who)))
    return JSONResponse({"id": r.id, "checking": changed}, 202 if changed else 200)


async def set_finding(rq):
    r = run_of(rq)
    who = may_edit(rq, r)
    x = await body(rq)
    if x.get("how") not in ("pin", "drop", "clear"):
        raise Bad(400, "how is pin, drop or clear.")
    if rq.path_params["fid"] == "overall" and x["how"] == "drop":
        raise Bad(400, "The main result can't be left out.")
    try:
        r.pin(rq.path_params["fid"], x["how"], who.name)
    except KeyError:
        raise Bad(404, "There is no such finding.") from None
    start(r, lambda: r.go(r.source(who), fresh=False))
    return JSONResponse({"id": r.id}, 202)


async def set_sentence(rq):
    r = run_of(rq)
    who = may_edit(rq, r)
    x, sid = await body(rq), rq.path_params["sid"]
    left = []
    try:
        if x.get("restore"):
            r.restore(sid, who.name)
        else:
            left = r.edit(sid, str(x.get("text") or ""), who.name)
    except KeyError:
        raise Bad(404, "There is no such sentence, or nobody changed it.") from None
    except ValueError as e:
        raise Bad(400, str(e)) from None
    start(r, lambda: r.recheck(r.source(who)))
    return JSONResponse({"id": r.id, "untied": left}, 202)


async def approve(rq):
    r = run_of(rq)
    who = may_edit(rq, r)
    await body(rq)
    try:
        await asyncio.to_thread(r.approve, who.name, who.role)
    except NotAllowed as e:
        raise Bad(403, str(e)) from None
    except ValueError as e:
        raise Bad(409, str(e)) from None
    return JSONResponse({"id": r.id, "state": "approved"})


# -- the steps, each on its own ---------------------------------------------------------------------------------
def steps_api(name, x, who):
    b, src = for_asker(x["brief"], who)
    if name == "gather":
        return dump(gather(b, src))
    k = FactBook(**x["facts"])
    if name == "find":
        f = find(b, k)
        return {"findings": dump(f), "facts": dump(k)}        # it adds the figures it worked out
    f = [Finding(**i) for i in x["findings"]]
    if name == "outline":
        return dump(outline(b, k, f))
    d = Draft(**x["draft"])
    if name == "write":
        d, log = write(b, k, f, d)
        return {"draft": dump(d), "how": log}
    if name == "check":
        return dump(check(d, k, f, audience=b.audience, source=src))      # asks the data service again: sent figures aren't believed
    if name == "layout":
        import base64
        o = lay_out(b, k, d)
        return {"pdf": base64.b64encode(o["pdf"]).decode(), "problems": dump(o["problems"]), "tries": o["tries"], **o["info"]}
    raise KeyError(name)


def for_asker(brief, who):
    """A brief and its figures for the person asking, for the parts that don't make a run."""
    b = Brief(**brief)
    if "ward" in who.limits:
        raise Bad(400, "Reports for one ward are not made yet.")
    if who.limits.get("lga"):
        if b.area not in (None, who.limits["lga"]):
            raise Bad(403, "You don't cover that district.")
        b.area = who.limits["lga"]
    if who.role == "partner":
        b.audience = "partner"
    dated(b, who)
    return b, LensSource(who)


async def step(rq):
    name = rq.path_params["name"]
    if name not in ("gather", "find", "outline", "write", "check", "layout"):
        raise Bad(404, "The steps are gather, find, outline, write, check and layout.")
    who, x = asker(rq), await body(rq, 12_000_000)
    try:
        return JSONResponse(await asyncio.to_thread(steps_api, name, x, who))
    except (ValidationError, KeyError, TypeError, AttributeError) as e:
        raise Bad(400, f"The input does not fit this step ({type(e).__name__}). See README.md for what each step takes.") from None


def plain(text, brief, who):
    b, src = for_asker(brief, who)
    k = gather(b, src)
    find(b, k)
    rep, linked = check_plain(text, k, b.language, audience=b.audience)
    return {"ok": rep.ok, "failures": dump(rep.failures), "with_references": linked}


async def check_text(rq):
    who, x = asker(rq), await body(rq)
    t = str(x.get("text") or "")[:6000]
    if not t.strip():
        raise Bad(400, "Send some text.")
    try:
        return JSONResponse(await asyncio.to_thread(plain, t, x.get("brief") or {}, who))
    except ValidationError:
        raise Bad(400, "Send a brief with at least a campaign.") from None


# -- the same for agents ----------------------------------------------------------------------------------------
tools = MCPServer("report-writer", version="1.0.0", log_level="WARNING", instructions="Writes campaign reports from checked figures. Start a report, wait for it, read it, change it. Only a person may approve: there is no tool for that, and nothing here sends anything.")


class Started(BaseModel):
    id: str
    page: str


def tool_who(ctx):
    """An agent works as a person too, by the same headers. It never gets more than that person."""
    rq = ctx.request_context.request
    try:
        return asker(rq)
    except Unknown as e:
        access.note(rq.scope["who"], person.TENANT, "refused")
        raise ToolError(str(e)) from None


def tool_run(id, ctx):
    who = tool_who(ctx)
    try:
        r = Run(id)
    except KeyError:
        r = None
    if r is None or not may_open(who, r):
        access.note(who, person.TENANT, "refused", r and r.id)
        raise ToolError("There is no such run.")
    try:
        r.source(who)
    except NotAllowed as e:
        raise ToolError(str(e)) from None
    if who.role == "partner" and r.meta.get("author", {}).get("username") != who.username:
        r.read_only = True
    access.note(who, person.TENANT, "open", r.id)
    return r, who


def span(a, z):
    if bool(a) != bool(z):
        raise ToolError("Give both the first and the last day.")
    return [a, z] if a else None


def tool_start(x, ctx):
    who = tool_who(ctx)
    try:
        reader = reader_from(x, who)
        r = Run.create(brief_from(x, reader), reader=reader, author=who)
        start(r, lambda: r.go(r.source(who)))
        access.note(who, person.TENANT, "start", r.id)
    except Bad as e:
        raise ToolError(e.why) from None
    return Started(id=r.id, page=f"{PUBLIC}/#{r.id}")


@tools.tool()
def write_report(ctx: Context, design: str, campaign: str, area: str | None = None, from_date: str | None = None, to_date: str | None = None, language: str = "en", length: str = "standard", reader: str | None = None) -> Started:
    """Start a report. design: minister-brief, district-action (needs area) or campaign-review. from_date and to_date (2026-08-29) are both included; without them it covers the whole campaign. reader: the username of the person it is for, else you; its figures are only what that person may see. Returns at once; read it with read_report."""
    return tool_start({"for": reader, "brief": {k: v for k, v in dict(design=design, campaign=campaign, area=area, dates=span(from_date, to_date), language=language, length=length).items() if v}}, ctx)


@tools.tool()
def report_from_dashboard(ctx: Context, model: dict, language: str = "en", reader: str | None = None) -> Started:
    """Start a report from a dashboard, given as the neutral report model or a report spec. Its titles are quoted, never believed."""
    return tool_start({"for": reader, "dashboard": model, "brief": {"language": language}}, ctx)


@tools.tool()
def read_report(ctx: Context, id: str) -> dict:
    """The state of a run, its text with the figures behind each sentence, what failed, and its score."""
    v = tool_run(id, ctx)[0].view()
    return {k: v.get(k) for k in ("id", "state", "problem", "title", "pages", "version", "approved", "failed", "score")} | {"pdf": f"{PUBLIC}/api/runs/{id}/pdf", "sentences": [{"id": s["id"], "text": s["text"], "by": s["by"], "facts": [f["id"] for f in s["facts"]], "failures": [f["why"] for f in s["failures"]]} for p in v.get("parts", []) for s in p["sentences"]],
           "findings": [{k: f[k] for k in ("id", "tone", "text", "rule", "pinned", "dropped", "used")} for f in v.get("findings", [])]}


def tool_change(id, ctx, change, job):
    r, who = tool_run(id, ctx)
    if getattr(r, "read_only", False):
        raise ToolError("Partners can't change this report.")
    if busy.get(id):
        raise ToolError("This run is already working. Wait for it to finish.")
    try:
        out = change(r, f"an agent for {who.name}")
        start(r, lambda: job(r, r.source(who)))
    except KeyError:
        raise ToolError("There is no such sentence or finding.") from None
    except Bad as e:
        raise ToolError(e.why) from None
    return out


@tools.tool()
def change_sentence(ctx: Context, id: str, sentence: str, text: str) -> dict:
    """Replace one sentence. The checks run again; a sentence that isn't true of the figures blocks approval."""
    return {"id": id, "numbers_nobody_could_tie": tool_change(id, ctx, lambda r, by: r.edit(sentence, text, by), lambda r, s: r.recheck(s))}


@tools.tool()
def set_finding_use(ctx: Context, id: str, finding: str, how: str) -> dict:
    """how: pin (must be told), drop (leave out) or clear."""
    if how not in ("pin", "drop", "clear") or (finding, how) == ("overall", "drop"):
        raise ToolError("how is pin, drop or clear, and the main result can't be left out.")
    tool_change(id, ctx, lambda r, by: r.pin(finding, how, by), lambda r, s: r.go(s, fresh=False))
    return {"id": id}


@tools.tool()
def check_sentence_against_data(ctx: Context, text: str, campaign: str, area: str | None = None, from_date: str | None = None, to_date: str | None = None, language: str = "en") -> dict:
    """Check words typed by anyone against the campaign's figures, by fixed rules."""
    try:
        return plain(text[:6000], {k: v for k, v in dict(campaign=campaign, area=area, dates=span(from_date, to_date), language=language).items() if v}, tool_who(ctx))
    except Bad as e:
        raise ToolError(e.why) from None


# -- the app ----------------------------------------------------------------------------------------------------
async def on_bad(rq, e):
    return JSONResponse({"error": e.why}, e.code)


async def on_unknown(rq, e):
    return JSONResponse({"error": str(e)}, e.code, {"WWW-Authenticate": "Bearer"} if e.code == 401 else None)


async def on_no(rq, e):
    return JSONResponse({"error": str(e)}, 403)


async def on_down(rq, e):
    return JSONResponse({"error": f"The figures could not be read: {e}."}, 503)


class Headers:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        async def out(m):
            if m["type"] == "http.response.start":
                if scope["path"].startswith("/api/") and (did := access.what(scope["method"], scope["path"], m["status"])):
                    access.note(scope.get("who"), person.TENANT, *did)
                m["headers"] = [*m["headers"], (b"x-content-type-options", b"nosniff"), (b"referrer-policy", b"no-referrer"), (b"content-security-policy", b"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self' " + FRAMES + b"; base-uri 'none'; form-action 'self'")]
            await send(m)
        if scope["type"] == "http" and scope["method"] in ("POST", "PUT") and scope["path"].startswith("/api/"):
            h = dict(scope["headers"])
            # a page on another site can't start or approve anything here
            if b"json" not in h.get(b"content-type", b"") or h.get(b"sec-fetch-site", b"same-origin") not in (b"same-origin", b"same-site", b"none"):
                return await JSONResponse({"error": "Send JSON, from this site."}, 415)(scope, receive, send)
        await self.app(scope, receive, out)


async def home(rq):
    if not TOKENS_ONLY:
        return FileResponse(ROOT / "web/index.html", headers={"Cache-Control": "no-cache"})
    try:
        await asyncio.to_thread(asker, rq)
    except Unknown as e:
        return RedirectResponse("/auth/login", 303, {"Cache-Control": "no-store"}) if e.code == 401 else await on_unknown(rq, e)
    return HTMLResponse((ROOT / "web/index.html").read_text().replace("<html ", '<html data-sign-in="token" ', 1), headers={"Cache-Control": "no-store"})


async def auth(rq):
    """The browser's sign-in: /auth/login, /auth/callback and /auth/logout. Only there when a sign-in is the only way in."""
    s, h, what = person.browser(), person.library(), rq.path_params["what"]
    kept = dict(httponly=True, samesite="lax", path="/", secure=s.secure)
    try:
        if what == "login":
            to, v = s.begin(person.TENANT, "/")
            r = RedirectResponse(to, 303)
            r.set_cookie(s.login_cookie, v, max_age=600, **kept)
        elif what == "callback":
            to, v = await asyncio.to_thread(s.finish, dict(rq.query_params), rq.cookies.get(s.login_cookie))
            r = RedirectResponse(to, 303)
            r.set_cookie(s.session_cookie, v, **kept)
            r.delete_cookie(s.login_cookie, path="/")
        elif what == "logout":
            r = RedirectResponse(await asyncio.to_thread(s.end, rq.cookies.get(s.session_cookie)), 303)
            r.delete_cookie(s.session_cookie, path="/")
        else:
            raise Bad(404, "There is no such page.")
    except h.SignInError as e:
        r = PlainTextResponse(e.message, e.status)
    r.headers["Cache-Control"] = "no-store"
    return r


@contextlib.asynccontextmanager
async def life(app):
    for p in RUNS.glob("*/run.json"):           # a restart ends whatever was half done
        with contextlib.suppress(Exception):
            r = Run(p.parent.name)
            if r.meta["state"] in ("working", "waiting"):
                r.fail("The service was restarted while this run was working. Start it again.")
    async def daily():
        while True:
            await asyncio.to_thread(access.tidy)
            await asyncio.sleep(3600)
    tidy = asyncio.create_task(daily())
    trying = asyncio.create_task(asyncio.to_thread(second.try_second))
    async with tools.session_manager.run():
        yield
    tidy.cancel(), trying.cancel()


hosts = [f"{h}:{PORT}" for h in ("127.0.0.1", "localhost")] + [PUBLIC.split("//")[1]]
if TOKENS_ONLY:
    hosts.append(ADDRESS.split("://", 1)[1].rstrip("/"))
mcp_app = tools.streamable_http_app(stateless_http=True, json_response=True, host=HOST, transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=True, allowed_hosts=hosts, allowed_origins=[f"http://{h}" for h in hosts]))
app = Starlette(lifespan=life, exception_handlers={Bad: on_bad, Unavailable: on_down, Unknown: on_unknown, NotAllowed: on_no}, routes=[
    Route("/healthz", health), Route("/", home), Route("/api/options", options), Route("/api/runs", runs, methods=["GET", "POST"]), Route("/api/runs/{id}", run_view), Route("/api/runs/{id}/events", events),
    Route("/api/runs/{id}/pdf", pdf), Route("/api/runs/{id}/word", word), Route("/api/runs/{id}/improve", improve, methods=["POST"]), Route("/api/runs/{id}/offers", decide, methods=["POST"]), Route("/api/runs/{id}/pages/{n:int}.png", page_png), Route("/api/runs/{id}/facts/{fid}", fact), Route("/api/runs/{id}/brief", set_brief, methods=["POST"]),
    Route("/api/runs/{id}/findings/{fid}", set_finding, methods=["POST"]), Route("/api/runs/{id}/sentences/{sid}", set_sentence, methods=["POST"]), Route("/api/runs/{id}/approve", approve, methods=["POST"]),
    Route("/api/steps/{name}", step, methods=["POST"]), Route("/api/check-text", check_text, methods=["POST"]), *mcp_app.routes,
    *([Route("/auth/{what}", auth)] if TOKENS_ONLY else []),
    Mount("/shared", StaticFiles(directory=PROJECT / "ui/shared")), Mount("/web", StaticFiles(directory=ROOT / "web"))])
app = Headers(app)

if __name__ == "__main__":
    RUNS.mkdir(exist_ok=True)
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning", access_log=False)
