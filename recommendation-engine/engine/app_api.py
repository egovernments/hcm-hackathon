"""The app's side: get the list, accept or reject a rule, suggest something better. A phone must not hold the password of our Postgres, so this small service
reads the list from it for the app, checks who is asking, and saves what the supervisor says. Paths, fields and errors follow the team's APP_API_CONTRACT.md.
Start: python -m engine.app_api   Settings: NBA_PG, HCM_TENANT_ID, and HCM_BASE_URL, HCM_USERNAME, HCM_PASSWORD
(our own login, to ask HCM who a phone's login belongs to) or NBA_LOCAL=1 (laptop only)."""
import os
from contextlib import asynccontextmanager
from typing import Annotated, Literal
from urllib.error import HTTPError
from urllib.parse import quote
from uuid import UUID, uuid4

import psycopg
from fastapi import FastAPI, Header
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StringConstraints

from . import access
from .brief import brief, millis
from .mdms import PAGE, login, post
from .score import REASONS
from .store import connect, setup


@asynccontextmanager
async def life(app):
    if not os.environ.get("HCM_BASE_URL") and os.environ.get("NBA_LOCAL") != "1":
        raise RuntimeError("set HCM_BASE_URL (login check), or NBA_LOCAL=1 on a laptop")
    if not os.environ.get("HCM_TENANT_ID"):
        raise RuntimeError("set HCM_TENANT_ID")
    with connect() as pg:
        setup(pg)
    yield


app = FastAPI(title="Supervisor next best action", lifespan=life)


class ApiError(Exception):
    def __init__(self, status, code, message):
        self.status, self.code, self.message = status, code, message


def answer(status, code, message):
    return JSONResponse({"Errors": [{"code": code, "message": message}]}, status)


app.exception_handler(ApiError)(lambda request, e: answer(e.status, e.code, e.message))
app.exception_handler(RequestValidationError)(lambda request, e: answer(400, "INVALID_REQUEST", "; ".join(f"{x['loc'][-1]}: {x['msg']}" for x in e.errors())))
app.exception_handler(psycopg.OperationalError)(lambda request, e: answer(503, "SERVICE_UNAVAILABLE", "the database does not answer"))
FORBIDDEN = (403, "FORBIDDEN", "this login has no access to this campaign or boundary")
# What an answer is about: the rule in its present version, or, where the AI wrote the action, only this card.
ASKED = "CASE WHEN r.action_by = 'ai' THEN r.recommendation_id::text ELSE r.question END"
OWN = {}         # our own login at HCM, used until HCM no longer takes it


def hcm(path, **body):
    """HCM does not let a supervisor ask these things, so the service asks with its own login."""
    for last_try in (False, True):
        try:
            if last_try or not OWN:
                OWN["url"], got = login(os.environ, os.environ["HCM_TENANT_ID"])
                OWN["token"] = got["access_token"]
            return post(OWN["url"] + path, {"RequestInfo": {"apiId": "nba", "authToken": OWN["token"]}, **body})
        except HTTPError as e:
            if e.code == 400 and path.startswith("/user/_details"):      # HCM does not know the phone's login
                raise ApiError(401, "UNAUTHORIZED", "the login is not valid") from None
            if e.code != 401 or last_try:                                # 401 = our own login is too old: log in again, once
                raise ApiError(503, "SERVICE_UNAVAILABLE", "the login cannot be checked now") from None
        except OSError:
            raise ApiError(503, "SERVICE_UNAVAILABLE", "the login cannot be checked now") from None


def user(token, local_user, api) -> dict:
    """Who is asking. The app cannot choose this itself: it comes from the DIGIT login, never from RequestInfo.userInfo."""
    tenant = os.environ["HCM_TENANT_ID"]
    if not os.environ.get("HCM_BASE_URL"):
        if not local_user:
            raise ApiError(401, "UNAUTHORIZED", "X-User-Id header is needed (laptop mode)")
        return {"id": local_user, "tenant": tenant, "roles": "LOCAL"}
    if not token:
        raise ApiError(401, "UNAUTHORIZED", "login is needed")
    u = hcm(f"/user/_details?access_token={quote(token, safe='')}&tenantId={tenant}")
    roles = sorted({r["code"] for r in u.get("roles", [])})
    here = {r["code"] for r in u.get("roles", []) if r.get("tenantId") == tenant}      # as the gateway: a role counts only in its own tenant
    if not here & access.roles(hcm, tenant)[api]:
        raise ApiError(403, "FORBIDDEN", "your role may not use this")
    return {"id": u["uuid"], "tenant": u["tenantId"], "roles": ",".join(roles)}


def search_all(path, key, tenant, **body):
    """Every row of an HCM search. HCM gives them in pages, so one call is not enough for a supervisor with many projects."""
    found, page = [], None
    while page is None or len(page) >= PAGE:
        page = hcm(f"{path}?tenantId={quote(tenant)}&limit={PAGE}&offset={len(found)}", **body).get(key) or []
        found += page
    return found


def check_boundary(who, campaign, kind, *boundaries):
    """A supervisor sees and answers only what lies in a project of this campaign that is assigned to them.
    Older projects have a number of their own, so there only the campaign type can tell, as in facts.campaign_filter."""
    if who["roles"] == "LOCAL":      # laptop mode only; no setting switches this off for a DIGIT login
        return
    tenant = who["tenant"]
    ids = sorted({s["projectId"] for s in search_all("/project/staff/v1/_search", "ProjectStaff", tenant, ProjectStaff={"staffId": [who["id"]]})})
    mine = search_all("/project/v1/_search", "Project", tenant, Projects=[{"tenantId": tenant, "id": i} for i in ids]) if ids else []
    here = [p for p in mine if (p.get("address") or {}).get("boundary") in boundaries]
    if any(p.get("referenceID") == campaign for p in here):
        return
    known = lambda: hcm(f"/project/v1/_search?tenantId={quote(tenant)}&limit=1&offset=0", Projects=[{"tenantId": tenant, "referenceID": campaign}]).get("Project")
    if not (kind and any(p.get("projectType") == kind for p in here)) or known():
        raise ApiError(*FORBIDDEN)


class Body(BaseModel):
    RequestInfo: dict = {}

    def who(self, local_user, api):
        return user(self.RequestInfo.get("authToken"), local_user, api)


Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
Needed = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class Search(Body):
    campaignNumber: Needed
    boundaryCode: Needed                   # a health facility, or one community of it


class Decision(Body):
    insightId: UUID                        # the one inside `rules` of the card
    decision: Literal["ACCEPTED", "REJECTED"]
    reason: Text | None = None
    reasonCode: Literal[tuple(REASONS)] | None = None      # our addition: the penalty counts only codes


class Suggestion(Body):
    insightId: UUID
    id: UUID = Field(default_factory=uuid4)      # our addition: when the phone makes it, sending twice is safe
    suggestion: Needed


@app.get("/health")
def health():
    with connect() as pg:
        pg.execute("SELECT 1")
    return {"status": "UP"}


@app.post(access.SEARCH)
def search(q: Search, x_user_id: str = Header("")):
    """The newest list of the facility, or only the cards of one community."""
    who, parent = q.who(x_user_id, access.SEARCH), q.boundaryCode.rsplit("_", 1)[0]
    with connect() as pg:
        day = pg.execute("SELECT max(day) AS day FROM nba.facility_day WHERE tenant_id = %s AND campaign_number = %s", (who["tenant"], q.campaignNumber)).fetchone()["day"]
        head = pg.execute("""SELECT f.facility, f.facility_name, u.campaign_type, f.day, f.saved_at, f.day - (u.rules ->> 'startDate')::date + 1 AS campaign_day
            FROM nba.facility_day f JOIN nba.run u USING (run_id) WHERE f.tenant_id = %s AND f.campaign_number = %s AND f.day = %s AND f.facility IN (%s, %s)
            ORDER BY f.facility = %s DESC LIMIT 1""", (who["tenant"], q.campaignNumber, day, q.boundaryCode, parent, q.boundaryCode)).fetchone()
        check_boundary(who, q.campaignNumber, head and head["campaign_type"], q.boundaryCode, *([head["facility"]] if head else []))
        if day and not head:
            raise ApiError(404, "BOUNDARY_NOT_FOUND", "this boundary is not in the list of this campaign")
        rows = pg.execute("""SELECT r.*, d.decision FROM nba.recommendation r LEFT JOIN nba.decision d ON d.campaign_number = r.campaign_number AND d.question = """ + ASKED + """ AND d.decided_by = %s
            WHERE r.campaign_number = %s AND r.day = %s AND r.facility = %s AND r.is_current AND (r.facility = %s OR %s = ANY (r.areas)) ORDER BY r.rank""",
                          (who["id"], q.campaignNumber, day, head["facility"], q.boundaryCode, q.boundaryCode)).fetchall() if head else []
    return brief(head, rows)


def insight(pg, who, insight_id) -> dict:
    r = pg.execute(f"SELECT r.*, {ASKED} AS asked FROM nba.recommendation r WHERE recommendation_id = %s AND tenant_id = %s", (insight_id, who["tenant"])).fetchone()
    if not r:
        raise ApiError(404, "INSIGHT_NOT_FOUND", "this insight is not known")
    check_boundary(who, r["campaign_number"], r["campaign_type"], r["facility"], *r["areas"])
    return r


def decided(pg, who, r) -> dict | None:
    return pg.execute("SELECT * FROM nba.decision WHERE campaign_number = %s AND question = %s AND decided_by = %s", (r["campaign_number"], r["asked"], who["id"])).fetchone()


@app.post(access.DECIDE)
def decide(d: Decision, x_user_id: str = Header("")):
    """Accept or reject. Each supervisor answers a version of a rule once, or each text of the AI once, and the answer is final. It never changes the rules or that day's list."""
    who = d.who(x_user_id, access.DECIDE)
    reason, code = (d.reason or None, d.reasonCode) if d.decision == "REJECTED" else (None, None)
    if d.decision == "REJECTED" and not reason and code in (None, "OTHER"):
        raise ApiError(400, "REASON_REQUIRED", "A reason is needed to reject")
    with connect() as pg:
        r = insight(pg, who, d.insightId)
        pg.execute("INSERT INTO nba.decision (decision_id, recommendation_id, campaign_number, question, decision, shown_action, reason_code, reason, decided_by, decided_by_role, decided_at) "
                   "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now()) ON CONFLICT DO NOTHING",
                   (uuid4(), d.insightId, r["campaign_number"], r["asked"], d.decision, r["action"], code, reason, who["id"], who["roles"]))
        saved = decided(pg, who, r)
    if (saved["decision"], saved["reason"], saved["reason_code"]) != (d.decision, reason, code):
        raise ApiError(409, "ALREADY_DECIDED", "you already answered this")
    return {"decision": {"insightId": saved["recommendation_id"], "ruleId": r["rule_id"], "ruleVersion": r["rule_version"], "decision": saved["decision"], "reason": saved["reason"], "decidedAt": millis(saved["decided_at"])}}


@app.post(access.SUGGEST)
def suggest(s: Suggestion, x_user_id: str = Header("")):
    """What the supervisor would do instead: at any time after accepting or rejecting the rule, as often as they like."""
    who = s.who(x_user_id, access.SUGGEST)
    with connect() as pg:
        r = insight(pg, who, s.insightId)
        if not decided(pg, who, r):
            raise ApiError(409, "DECISION_REQUIRED", "accept or reject this rule first")
        pg.execute("INSERT INTO nba.suggestion (suggestion_id, recommendation_id, suggestion, suggested_by, suggested_by_role, suggested_at) VALUES (%s, %s, %s, %s, %s, now()) ON CONFLICT DO NOTHING",
                   (s.id, s.insightId, s.suggestion, who["id"], who["roles"]))
        saved = pg.execute("SELECT * FROM nba.suggestion WHERE suggestion_id = %s", (s.id,)).fetchone()
    if (saved["recommendation_id"], saved["suggestion"], saved["suggested_by"]) != (s.insightId, s.suggestion, who["id"]):
        raise ApiError(400, "INVALID_REQUEST", "id: already used for another suggestion")
    return {"suggestion": {"id": s.id, "insightId": s.insightId, "ruleId": r["rule_id"], "ruleVersion": r["rule_version"], "suggestion": s.suggestion, "suggestedAt": millis(saved["suggested_at"])}}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=os.environ.get("NBA_HOST", "127.0.0.1"), port=int(os.environ.get("NBA_PORT", "8095")))
