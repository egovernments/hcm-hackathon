"""Made-up data only. NBA_PG = a local Postgres where temporary databases may be made."""
import json
import os
import sys
import uuid
from pathlib import Path

import psycopg
import pytest

sys.path.insert(0, str(Path(__file__).parent))
from engine import app_api, ruleset, store  # noqa: E402

RULES = {**ruleset.from_file("mdms/rules/azt-default.json"), "code": "AZT.camp-1", "campaignNumber": "camp-1", "startDate": "2026-02-12", "plannedDays": 4,
         "previousRounds": [["2025-09-05", "2025-09-20"], ["2025-02-15", "2025-02-22"]]}
DAY, FAC = "2026-02-14", "IN_X_1_1_1"


def area(n=1, **k):
    return {"project_id": "p", "area": f"{FAC}_{n}", "visits": 50, "given": 50, "refused": 0, "not_given_other": 0, "night": 0, **k}


def worker(**k):
    return {"worker": "aaaaaaaa-1", "project_id": "p", "area": FAC + "_1", "visits": 100, "given": 100, "first_given": "08:00", "burst_minutes": 0, "max_in_minute": 0,
            "burst_records": 0, "given_before": 100, "outside": 0, "lag_hours": 1, "late_24h": 0, **k}


def data(given=300, target=400, repeats=0, day=DAY, **k):
    d = {"projects": [{"project_id": "p", "facility": FAC}], "targets": [{"code": FAC, "target": target}], "places": [{"code": FAC, "name": "Old Town"}, {"code": FAC + "_2", "name": "Lake Side"}],
         "facility_day": [{"project_id": "p", "day": day, "given": given, "children_today": 100, "repeats": repeats}], "area_day": [area()],
         "area_total": [{"project_id": "p", "area": FAC + "_1", "given": given, "visits": given, "refused": 0}],
         "worker_day": [], "missed": [], "stock": [], "stock_count": [], "history": [{}, {}]}
    return {**d, **k}


class Chdb:                 # a real ClickHouse engine inside Python
    def __init__(self):
        from chdb import session
        self.s = session.Session()

    def query(self, q):
        return [json.loads(x) for x in self.s.query(q, "JSONEachRow").bytes().decode().splitlines() if x]

    def command(self, q):
        self.s.query(q)

    def insert(self, t, rows):
        self.s.query(f"INSERT INTO {t} FORMAT JSONEachRow\n" + "\n".join(json.dumps(r) for r in rows))


@pytest.fixture(scope="session")
def server():
    return Chdb()


@pytest.fixture
def ch(server):
    r = store.Results(server, "t_" + uuid.uuid4().hex[:8])
    r.setup(); r.setup()
    yield r
    server.command(f"DROP DATABASE {r.db}")


@pytest.fixture
def pg(monkeypatch):
    base, name = os.environ["NBA_PG"], "t_" + uuid.uuid4().hex[:8]
    with psycopg.connect(base, autocommit=True) as a:
        a.execute(f"CREATE DATABASE {name}")
        monkeypatch.setenv("NBA_PG", psycopg.conninfo.make_conninfo(base, dbname=name))
        with app_api.connect() as c:
            app_api.setup(c); app_api.setup(c)
            yield c
        a.execute(f"DROP DATABASE {name} WITH (FORCE)")
