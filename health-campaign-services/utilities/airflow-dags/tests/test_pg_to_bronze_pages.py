"""pg_to_bronze._load_by_pages (checklists) against a fake Postgres: every physical page range is read exactly
once (no gaps, no overlaps, the last partial chunk included) and rows of other campaigns are left out.

The fake psycopg2 holds a small eg_service / eg_service_attribute_value table with a page number per row and
evaluates the scope SQL the loader builds, so the rows that reach ClickHouse are the rows Postgres would return.
"""
import csv
import io
import re
import sys
from types import ModuleType

import pytest
from hcm_analytics_fakes import load_dag_module

DEFINITIONS = [("d1", "AZT.HF_CHECKLIST"), ("d2", "AZT.SUPERVISOR"), ("d9", "OTHER.HF_CHECKLIST")]
# (id, page, servicedefid, lastmodifiedtime): ours on d1/d2, another campaign's on d9
SERVICES = [("s1", 0, "d1", 10), ("s2", 2, "d9", 10), ("s3", 3, "d2", 20), ("s4", 5, "d1", 30),
            ("s5", 6, "d9", 30), ("s6", 7, "d1", 40)]
# (id, page, referenceid = service id, lastmodifiedtime)
ANSWERS = [("a1", 0, "s1", 10), ("a2", 1, "s2", 10), ("a3", 4, "s3", 20), ("a4", 7, "s5", 30), ("a5", 7, "s6", 40)]
MAPPING = {"id": "b_id", "servicedefid": "b_service_def_id", "referenceid": "b_reference_id",
           "lastmodifiedtime": "b_lmt"}


def _array(sql):
    return re.findall(r"'([^']*)'", sql)


class FakeCursor:
    def __init__(self, db):
        self.db, self.rows = db, []

    def mogrify(self, sql, params):
        return sql.replace("%s", "ARRAY[" + ", ".join(f"'{v}'" for v in params[0]) + "]").encode()

    def execute(self, sql, params=None):
        services = self.db.tables["eg_service"]
        if "eg_service_definition" in sql:
            self.rows = [(i,) for i, code in DEFINITIONS if code.split(".")[0] in params[0]]
        elif sql.startswith("SELECT count(*)"):
            self.rows = [(sum(r["servicedefid"] not in params[0] for r in services),)]
        elif "FROM" in sql and "eg_service WHERE NOT" in sql:
            self.rows = [(r["id"],) for r in services if r["servicedefid"] not in params[0]]
        elif "pg_relation_size" in sql:
            self.db.table = re.search(r'"([^"]+)"$', params[0])[1]
            self.rows = [(self.db.pages,)]
        else:
            raise AssertionError(f"unexpected SQL: {sql}")

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.rows[0]

    def _keep(self, row, scope):
        services = {r["id"]: r for r in self.db.tables["eg_service"]}
        exists = re.fullmatch(r"NOT EXISTS \(SELECT 1 FROM \S+ s WHERE s\.id = referenceid "
                              r"AND NOT \(s\.servicedefid = ANY\((ARRAY\[[^]]*\])\)\)\)(.*)", scope)
        if exists:
            ref = services.get(row["referenceid"])
            if ref and ref["servicedefid"] not in _array(exists[1]):
                return False
            scope = "TRUE" + exists[2]
        for cond in scope.split(" AND "):
            if m := re.fullmatch(r"servicedefid = ANY\((.*)\)", cond):
                ok = row["servicedefid"] in _array(m[1])
            elif m := re.fullmatch(r"NOT \(referenceid = ANY\((.*)\)\)", cond):
                ok = row["referenceid"] not in _array(m[1])
            elif m := re.fullmatch(r'"lastmodifiedtime" > (\d+)', cond):
                ok = row["lastmodifiedtime"] > int(m[1])
            elif cond == "TRUE":
                ok = True
            else:
                raise AssertionError(f"unexpected scope condition: {cond}")
            if not ok:
                return False
        return True

    def copy_expert(self, sql, buf):
        m = re.fullmatch(r"COPY \(SELECT gen_random_uuid\(\)::text, (.*) FROM \S+ WHERE ctid >= '\((\d+),0\)'::tid "
                         r"AND ctid < '\((\d+),0\)'::tid AND (.*)\) TO STDOUT WITH \(FORMAT csv\)", sql)
        cols, first, last, scope = re.findall(r'"(\w+)"', m[1]), int(m[2]), int(m[3]), m[4]
        self.db.ranges.append((first, last))
        out = io.StringIO()
        for row in self.db.tables[self.db.table]:
            if first <= row["page"] < last and self._keep(row, scope):
                csv.writer(out).writerow(["uuid"] + [row[c] for c in cols])
        buf.write(out.getvalue().encode())


class FakePostgres:
    def __init__(self, pages):
        keys = ("id", "page", "servicedefid", "lastmodifiedtime")
        self.tables = {"eg_service": [dict(zip(keys, r, strict=True)) for r in SERVICES],
                       "eg_service_attribute_value": [dict(zip(("id", "page", "referenceid", "lastmodifiedtime"),
                                                               r, strict=True)) for r in ANSWERS]}
        self.pages, self.table, self.ranges, self.closed, self.url = pages, None, [], False, None

    def connect(self, url, **kwargs):
        self.url = url
        return self

    def cursor(self):
        return FakeCursor(self)

    def close(self):
        self.closed = True


class FakeClient:
    def __init__(self):
        self.rows = []

    def raw_insert(self, table, column_names, fmt, insert_block, settings):
        text = b"".join(insert_block).decode()
        self.rows += [dict(zip(column_names, r, strict=True)) for r in csv.reader(io.StringIO(text))]


@pytest.fixture
def load(monkeypatch):
    pgb = load_dag_module(monkeypatch, "pg_to_bronze")
    monkeypatch.setattr(pgb, "PAGES_PER_CHUNK", 3)
    monkeypatch.setenv("DATABASE_URL", "postgresql://reader@pg.invalid/hcm")

    def run(part, pages=8, campaigns=("AZT",), watermark=None):
        pg = FakePostgres(pages)
        monkeypatch.setitem(sys.modules, "psycopg2", ModuleType("psycopg2"))
        sys.modules["psycopg2"].connect = pg.connect
        client = FakeClient()
        table = "eg_service" if part == "service" else "eg_service_attribute_value"
        n = pgb._load_by_pages(client, part, "kb", list(campaigns), table, f"analytics.stg_{table}", MAPPING,
                               set(MAPPING) - ({"referenceid"} if part == "service" else {"servicedefid"}), watermark)
        return pgb, pg, client, n
    return run


@pytest.mark.parametrize("pages", [1, 3, 8, 9, 10])
def test_every_page_is_read_exactly_once_including_the_last_partial_chunk(load, pages):
    _, pg, _, n = load("service", pages=pages)
    read = [p for first, last in pg.ranges for p in range(first, last)]
    assert len(read) == len(set(read))                       # no page read twice
    assert set(range(pages)) <= set(read)                    # no page skipped
    assert [f for f, _ in pg.ranges] == sorted({f for f, _ in pg.ranges})   # contiguous, in order
    assert all(b == c for (_, b), (c, _) in zip(pg.ranges, pg.ranges[1:], strict=False))
    assert n == len(pg.ranges) and pg.closed


def test_services_of_other_campaigns_are_left_out(load):
    _, _, client, _ = load("service")
    assert sorted(r["b_id"] for r in client.rows) == ["s1", "s3", "s4", "s6"]     # s6 sits in the last, partial chunk
    assert {r["b_service_def_id"] for r in client.rows} == {"d1", "d2"}
    assert set(client.rows[0]) == {"event_id", "b_id", "b_service_def_id", "b_lmt"}


def test_answers_to_other_campaigns_services_are_left_out(load):
    _, _, client, _ = load("attribute")
    assert sorted(r["b_id"] for r in client.rows) == ["a1", "a3", "a5"]


def test_many_other_services_are_excluded_by_lookup_with_the_same_result(load, monkeypatch):
    pgb = load("attribute")[0]
    monkeypatch.setattr(pgb, "MAX_EXCLUDED_SERVICES", 0)     # forces the NOT EXISTS branch
    _, _, client, _ = load("attribute")
    assert sorted(r["b_id"] for r in client.rows) == ["a1", "a3", "a5"]


def test_without_other_campaigns_every_answer_is_kept(load):
    _, _, client, _ = load("attribute", campaigns=("AZT", "OTHER"))
    assert sorted(r["b_id"] for r in client.rows) == ["a1", "a2", "a3", "a4", "a5"]


def test_incremental_run_reads_only_rows_after_the_watermark(load):
    _, pg, client, _ = load("service", watermark="`lastmodifiedtime` > 25")
    assert sorted(r["b_id"] for r in client.rows) == ["s4", "s6"]
    assert set(range(8)) <= {p for first, last in pg.ranges for p in range(first, last)}


def test_campaign_without_checklists_reads_nothing(load):
    _, pg, client, n = load("service", campaigns=("NONE",))
    assert (n, pg.ranges, client.rows, pg.closed) == (0, [], [], True)
