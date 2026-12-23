"""clickhouse_dump_restore: what the dump writes, the restore order, and which row counts the restore accepts.

A fake ClickHouse HTTP endpoint (requests.Session stand-in) keeps a tiny catalogue and records every statement."""
import importlib
import json
import sys
from pathlib import Path
from types import ModuleType

import pytest

DAGS = Path(__file__).parents[1] / "dags" / "hcm_analytics"

TABLES = [  # database, name, engine, rows
    ("analytics", "stg_project", "MergeTree", 3),
    ("analytics", "project_entity", "ReplacingMergeTree", 5),
    ("analytics", "dm_x", "View", 0),
    ("analytics", "mv_dm_x", "MaterializedView", 0),
]


class Response:
    def __init__(self, text="", status=200, body=b"", headers=None):
        self.text, self.status_code, self.raw, self.headers = text, status, None, headers or {}
        self._body = body

    def __enter__(self):
        import io
        self.raw = io.BytesIO(self._body)
        return self

    def __exit__(self, *exc):
        return False


class FakeClickHouse:
    def __init__(self, tables=(), counts=None):
        self.tables = {f"{d}.{n}": e for d, n, e, _ in tables}
        self.counts = counts if counts is not None else {f"{d}.{n}": r for d, n, _, r in tables}
        self.statements: list[str] = []
        self.last, self.short = "", False

    def post(self, url, params=None, data=None, headers=None, stream=False, timeout=None):
        sql = params.get("query") if params and "query" in params else data.decode() if isinstance(data, bytes) else ""
        if hasattr(data, "read"):  # INSERT ... FORMAT Native with a file body
            data.read()
        self.statements.append(sql)
        if "FROM system.tables" in sql and "create_table_query" in sql:
            rows = [{"database": d, "name": n, "engine": e, "create_table_query": f"CREATE {e} {d}.{n}",
                     "bytes": 100} for d, n, e, _ in TABLES]
            return Response(json.dumps({"data": rows}))
        if "FROM system.databases" in sql:
            return Response(json.dumps({"data": [{"name": "analytics"}]}))
        if "concat(database, '.', name) AS key" in sql:
            return Response(json.dumps({"data": [{"key": k} for k in self.tables]}))
        if sql.startswith("SHOW CREATE DATABASE"):
            return Response("CREATE DATABASE analytics\n")
        if sql.startswith("SHOW ACCESS"):
            return Response("CREATE USER mart_live\nCREATE ROW POLICY p ON analytics.project_entity\n")
        if sql.startswith("SELECT count() FROM"):
            key = sql.split("FROM ")[1].replace("`", "").strip()
            return Response(f"{self.counts.get(key, 0)}\n")
        if sql.startswith("SELECT * FROM"):
            self.last = sql.split("FROM ")[1].split(" FORMAT")[0].replace("`", "")
            return Response(body=b"native-bytes", headers={"Content-Encoding": "zstd"})
        if "FROM system.columns" in sql:
            return Response(json.dumps({"data": [{"name": "id", "type": "String"}]}))
        if sql.startswith("INSERT INTO FUNCTION null"):
            rows = self.counts[self.last] - (1 if self.short else 0)
            return Response(headers={"X-ClickHouse-Summary": json.dumps({"written_rows": str(rows)})})
        if sql.startswith("CREATE "):
            name = sql.split()[-1]
            self.tables[name] = sql.split()[1]
        return Response("")


@pytest.fixture
def mod(monkeypatch, tmp_path):
    def module(name, **attrs):
        m = ModuleType(name)
        m.__dict__.update(attrs)
        monkeypatch.setitem(sys.modules, name, m)

    class Conn:
        login, password, host, port = "admin", "pw", "clickhouse", 8123

    module("airflow")
    module("airflow.sdk", dag=lambda **_: lambda f: lambda: None, task=lambda f: f)
    module("airflow.hooks")
    module("airflow.hooks.base", BaseHook=type("BaseHook", (), {"get_connection": staticmethod(lambda _: Conn)}))
    module("pendulum", datetime=lambda *a, **k: None,
           now=lambda tz=None: type("T", (), {"to_iso8601_string": lambda self: "2026-12-23T10:00:00Z"})())
    monkeypatch.setenv("CLICKHOUSE_DUMP_DIR", str(tmp_path))
    monkeypatch.syspath_prepend(str(DAGS))
    monkeypatch.delitem(sys.modules, "clickhouse_dump_restore", raising=False)
    m = importlib.import_module("clickhouse_dump_restore")
    return m


def use(monkeypatch, mod, ch):
    monkeypatch.setattr(mod, "_session", lambda: (ch, "http://clickhouse:8123/"))
    monkeypatch.setattr(mod.shutil, "disk_usage", lambda _: type("U", (), {"free": 10**12})())


def test_dump_writes_data_tables_only_checks_each_file_and_resumes(monkeypatch, mod, tmp_path):
    ch = FakeClickHouse(TABLES)
    use(monkeypatch, mod, ch)
    out = mod.dump()
    assert out["tables"] == 2 and out["rows"] == 8           # views have no rows to dump
    manifest = json.loads((tmp_path / "manifest.json").read_text())
    assert set(manifest["rows"]) == {"analytics.stg_project", "analytics.project_entity"}
    assert manifest["encoding"]["analytics.stg_project"] == "zstd"
    assert len(manifest["tables"]) == 4 and manifest["access"][0] == "CREATE USER mart_live"
    assert (tmp_path / "analytics.stg_project.native.zst").read_bytes() == b"native-bytes"
    assert sum(s.startswith("INSERT INTO FUNCTION null") for s in ch.statements) == 2   # each file parsed back

    ch.statements.clear()
    mod.dump()                                               # second run: verified files are not read again
    assert not any(s.startswith("SELECT * FROM") for s in ch.statements)


def test_dump_retries_then_fails_on_a_short_file(monkeypatch, mod):
    ch = FakeClickHouse(TABLES)
    ch.short = True                                          # the parsed file has fewer rows than the table
    use(monkeypatch, mod, ch)
    monkeypatch.setattr(mod.time, "sleep", lambda _: None)
    with pytest.raises(RuntimeError, match="dump has"):
        mod.dump()
    assert sum(s.startswith("SELECT * FROM `analytics`.`stg_project`") for s in ch.statements) == 3


def test_restore_order_and_merge_tolerant_counts(monkeypatch, mod, tmp_path):
    manifest = {
        "databases": {"analytics": "CREATE DATABASE analytics"},
        "access": ["CREATE USER mart_live"],
        "tables": [{"database": d, "name": n, "engine": e, "create_table_query": f"CREATE {e} {d}.{n}"}
                   for d, n, e, _ in TABLES],
        "rows": {"analytics.stg_project": 3, "analytics.project_entity": 5},
        "encoding": {"analytics.stg_project": "zstd", "analytics.project_entity": "zstd"},
    }
    (tmp_path / "manifest.json").write_text(json.dumps(manifest))
    for key in manifest["rows"]:
        (tmp_path / f"{key}.native.zst").write_bytes(b"x")
    # after the load ReplacingMergeTree merged 2 superseded versions away: accepted
    ch = FakeClickHouse(counts={"analytics.stg_project": 3, "analytics.project_entity": 3})
    use(monkeypatch, mod, ch)
    out = mod.restore()
    assert out == {"tables": 2, "rows": 8, "access_skipped": 0}
    s = ch.statements
    first = {k: next(i for i, x in enumerate(s) if x.startswith(k)) for k in
             ("CREATE DATABASE", "CREATE USER", "CREATE MergeTree", "INSERT INTO", "CREATE View",
              "CREATE MaterializedView")}
    assert first["CREATE DATABASE"] < first["CREATE USER"] < first["CREATE MergeTree"] < first["INSERT INTO"]
    assert first["INSERT INTO"] < first["CREATE View"] < first["CREATE MaterializedView"]  # views last


def test_restore_fails_when_a_plain_table_lost_rows(monkeypatch, mod, tmp_path):
    manifest = {"databases": {}, "access": [], "rows": {"analytics.stg_project": 3}, "encoding": {},
                "tables": [{"database": "analytics", "name": "stg_project", "engine": "MergeTree",
                            "create_table_query": "CREATE MergeTree analytics.stg_project"}]}
    (tmp_path / "manifest.json").write_text(json.dumps(manifest))
    (tmp_path / "analytics.stg_project.native.zst").write_bytes(b"x")
    use(monkeypatch, mod, FakeClickHouse(counts={"analytics.stg_project": 2}))
    with pytest.raises(RuntimeError, match="row counts differ"):
        mod.restore()


def test_restore_refuses_a_partly_filled_server(monkeypatch, mod, tmp_path):
    manifest = {"databases": {}, "access": [], "tables": [], "encoding": {},
                "rows": {"analytics.stg_project": 3, "analytics.project_entity": 5}}
    (tmp_path / "manifest.json").write_text(json.dumps(manifest))
    use(monkeypatch, mod, FakeClickHouse([TABLES[0]]))
    with pytest.raises(RuntimeError, match="some of the dump's tables"):
        mod.restore()
