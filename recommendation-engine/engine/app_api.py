"""The app's side. A phone cannot read Kafka itself (the broker must stay private, and the phone is often offline), so this small service
reads the topic into our Postgres and gives the list to the app. It also saves what the supervisor decided.
Start: python -m engine.app_api   Settings: NBA_PG, KAFKA_BOOTSTRAP, and USER_URL (DIGIT user service, checks the login) or NBA_LOCAL=1 (laptop only)."""
import json
import os
import threading
from contextlib import asynccontextmanager
from datetime import date, datetime
from pathlib import Path
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import Depends, FastAPI, Header, HTTPException
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from .publish import TOPIC
from .mdms import post
from .score import REASONS

PG_COLS = {"recommendation_id": "recommendationId", "campaign_day": "campaignDay", "rule_id": "ruleId", "rule_version": "ruleVersion", "severity": "severity", "rank": "rank",
           "areas": "areas", "area_names": "areaNames", "workers": "workers", "issue": "issue", "detail": "detail", "action": "action", "action_by": "actionBy",
           "ai_reason": "reason", "ai_model": "aiModel", "prompt_version": "promptVersion", "source": "source", "days_in_a_row": "daysInARow", "campaign_type": "campaignType", "plan_id": "planId", "priority": "priority", "penalty": "penalty"}


def connect():
    return psycopg.connect(os.environ["NBA_PG"], autocommit=True, row_factory=dict_row)


def setup(pg):
    with pg.transaction():
        pg.execute("SELECT pg_advisory_xact_lock(727001)")     # two starts together must not both create the tables
        pg.execute((Path(__file__).parent / "postgres_tables.sql").read_text())


def save_message(pg, m: dict) -> None:
    """One facility's newest list. Reading a message twice changes nothing. A recommendation that already has a decision keeps its old text."""
    base = {"tenant_id": m["tenantId"], "campaign_number": m["campaignNumber"], "day": m["day"], "facility": m["facility"], "run_id": m["runId"], **m["levels"]}
    cols = [*base, *PG_COLS]
    ids = [r["recommendationId"] for r in m["recommendations"]]
    with pg.transaction(), pg.cursor() as c:
        c.execute("INSERT INTO nba.facility_day (tenant_id, campaign_number, day, facility, facility_name, summary, facts, run_id) VALUES (%s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (campaign_number, day, facility) "
                  "DO UPDATE SET facility_name = excluded.facility_name, summary = excluded.summary, facts = excluded.facts, run_id = excluded.run_id, saved_at = now()",
                  (m["tenantId"], m["campaignNumber"], m["day"], m["facility"], m["facilityName"], m["summary"], Jsonb(m["facts"]), m["runId"]))
        c.execute("UPDATE nba.recommendation SET is_current = recommendation_id = ANY(%s::uuid[]) WHERE campaign_number = %s AND day = %s AND facility = %s", (ids, m["campaignNumber"], m["day"], m["facility"]))
        if ids:
            c.executemany(f"INSERT INTO nba.recommendation ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))}) ON CONFLICT (recommendation_id) DO UPDATE SET "
                          + ", ".join(f"{k} = excluded.{k}" for k in cols if k != "recommendation_id")
                          + ", saved_at = now() WHERE NOT EXISTS (SELECT 1 FROM nba.decision d WHERE d.recommendation_id = nba.recommendation.recommendation_id)",
                          [[*base.values(), *(r[v] for v in PG_COLS.values())] for r in m["recommendations"]])


def consume(stop: threading.Event, state: dict) -> None:
    """The place in the topic is saved only after Postgres has the list, so nothing is lost on a restart."""
    from confluent_kafka import Consumer
    c = Consumer({"bootstrap.servers": os.environ["KAFKA_BOOTSTRAP"], "group.id": os.environ.get("NBA_GROUP", "nba-app-api"), "auto.offset.reset": "earliest", "enable.auto.commit": False})
    c.subscribe([TOPIC])
    while not stop.is_set():
        try:
            with connect() as pg:
                while not stop.is_set():
                    got = [m for m in c.consume(200, 1.0) if not m.error()]
                    for m in got:
                        save_message(pg, json.loads(m.value()))
                    if got:
                        c.commit(asynchronous=False)
                        state["read"] += len(got)
                    state["error"] = ""
        except Exception as e:                       # Postgres is away or a message is broken: say so in /health and try again from the last saved place
            state["error"] = f"{type(e).__name__}: {e}"[:300]
            c.unsubscribe(); c.subscribe([TOPIC]); stop.wait(5)
    c.close()


STATE = {"read": 0, "error": ""}


@asynccontextmanager
async def life(app):
    if not os.environ.get("USER_URL") and os.environ.get("NBA_LOCAL") != "1":
        raise RuntimeError("set USER_URL (login check), or NBA_LOCAL=1 on a laptop")
    with connect() as pg:
        setup(pg)
    stop = threading.Event()
    t = threading.Thread(target=consume, args=(stop, STATE), daemon=True)
    if os.environ.get("KAFKA_BOOTSTRAP"):
        t.start()
    yield
    stop.set()
    if t.is_alive():
        t.join(10)


app = FastAPI(title="Supervisor next best action", lifespan=life)


def user(authorization: str = Header(""), x_user_id: str = Header("")) -> dict:
    """Who is asking. The app cannot choose this itself: it comes from the DIGIT login."""
    if not os.environ.get("USER_URL"):
        if not x_user_id:
            raise HTTPException(401, "X-User-Id header is needed (laptop mode)")
        return {"id": x_user_id, "roles": "LOCAL"}
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(401, "login is needed")
    try:
        u = post(f"{os.environ['USER_URL']}/user/_details?access_token={token}", {})
    except Exception:
        raise HTTPException(401, "login is not valid") from None
    return {"id": u["uuid"], "roles": ",".join(sorted({r["code"] for r in u.get("roles", [])}))}


@app.get("/health")
def health():
    return STATE


@app.get("/nba/v1/recommendations")
def recommendations(campaignNumber: str, day: date, facility: str, _=Depends(user)):
    with connect() as pg:
        head = pg.execute("SELECT facility, facility_name, summary, facts, saved_at FROM nba.facility_day WHERE campaign_number = %s AND day = %s AND facility = %s", (campaignNumber, day, facility)).fetchone()
        if not head:
            raise HTTPException(404, "no list for this facility and day yet")
        rows = pg.execute(f"""SELECT {', '.join(f'r.{k} AS "{v}"' for k, v in PG_COLS.items())}, d.decision, d.final_action AS "finalAction", d.reason_code AS "reasonCode", d.reason AS "decisionReason"
            FROM nba.recommendation r LEFT JOIN LATERAL (SELECT * FROM nba.decision x WHERE x.recommendation_id = r.recommendation_id ORDER BY received_at DESC, decided_at DESC LIMIT 1) d ON true
            WHERE r.campaign_number = %s AND r.day = %s AND r.facility = %s AND r.is_current ORDER BY r.rank""", (campaignNumber, day, facility)).fetchall()
    return {"facility": head["facility"], "facilityName": head["facility_name"], "day": day, "summary": head["summary"], "facts": head["facts"], "updatedAt": head["saved_at"], "recommendations": rows}


class Decision(BaseModel):
    decisionId: UUID                       # made on the phone, so sending twice is safe
    recommendationId: UUID
    decision: Literal["ACCEPTED", "CHANGED", "REJECTED"]
    shownAction: str = Field(min_length=1)
    finalAction: str | None = None
    reasonCode: Literal[tuple(REASONS)] | None = None
    reason: str | None = None
    decidedAt: datetime
    deviceId: str | None = None
    appVersion: str | None = None


@app.post("/nba/v1/decisions")
def decisions(items: list[Decision], who=Depends(user)):
    """Feedback only: it never changes the rules or that day's list. The phone may have been offline, so many decisions come at once. One wrong item does not stop the others."""
    out = []
    with connect() as pg:
        for d in items:
            try:
                n = pg.execute("INSERT INTO nba.decision (decision_id, recommendation_id, decision, shown_action, final_action, reason_code, reason, decided_by, decided_by_role, decided_at, device_id, "
                               "app_version) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT (decision_id) DO NOTHING",
                               (d.decisionId, d.recommendationId, d.decision, d.shownAction, d.finalAction, d.reasonCode, d.reason, who["id"], who["roles"], d.decidedAt, d.deviceId, d.appVersion)).rowcount
                out.append({"decisionId": d.decisionId, "status": "saved" if n else "already saved"})
            except psycopg.errors.ForeignKeyViolation:
                out.append({"decisionId": d.decisionId, "status": "error", "message": "this recommendation is not known"})
            except psycopg.errors.CheckViolation:
                out.append({"decisionId": d.decisionId, "status": "error", "message": "reasonCode is needed (with OTHER also reason), and for CHANGED also finalAction"})
    return out


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=os.environ.get("NBA_HOST", "127.0.0.1"), port=int(os.environ.get("NBA_PORT", "8095")))
