"""freeze_history.py: the SQL it builds, and the order of its steps against a recording fake ClickHouse."""
import importlib.util
from pathlib import Path

import pytest

_SPEC = importlib.util.spec_from_file_location(
    "freeze_history", Path(__file__).parents[1] / "hcm_analytics_deploy" / "freeze_history.py")
fh = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(fh)

N = fh.Names()

MV_WITH_COLUMNS = (
    "CREATE MATERIALIZED VIEW analytics.mv_dm_x\nREFRESH EVERY 80 YEAR DEPENDS ON analytics.mv_dm_y\n"
    "TO analytics.dm_x\n(\n    `campaign_number` LowCardinality(String),\n"
    "    `note` String COMMENT 'has ) and ( inside'\n)\nAS WITH t AS (SELECT 1)\n"
    "SELECT campaign_number FROM analytics.dm_y")
MV_PLAIN = "CREATE MATERIALIZED VIEW analytics.mv_dm_z REFRESH EVERY 80 YEAR TO analytics.dm_z AS SELECT 1"


def test_target_of():
    assert fh.target_of(MV_WITH_COLUMNS) == ("analytics", "dm_x")
    assert fh.target_of("CREATE MATERIALIZED VIEW a.b TO `analytics`.`dm_q` AS SELECT 1") == ("analytics", "dm_q")
    assert fh.target_of("CREATE VIEW analytics.v AS SELECT 1") is None


def test_retarget_puts_definer_after_the_column_list():
    out = fh.retarget(MV_WITH_COLUMNS, "analytics_live", "mart_live")
    assert "TO analytics_live.dm_x" in out and "TO analytics.dm_x" not in out
    assert "COMMENT 'has ) and ( inside'\n) DEFINER = mart_live SQL SECURITY DEFINER\nAS WITH" in out
    assert "DEPENDS ON analytics.mv_dm_y" in out          # dependencies kept
    assert out.endswith("FROM analytics.dm_y")            # reads the union view, by its old name


def test_retarget_without_columns_and_replacing_an_old_definer():
    out = fh.retarget(MV_PLAIN.replace(" AS SELECT", " DEFINER = admin SQL SECURITY DEFINER AS SELECT"),
                      "analytics_live", "mart_live")
    assert out == ("CREATE MATERIALIZED VIEW analytics.mv_dm_z REFRESH EVERY 80 YEAR TO analytics_live.dm_z"
                   " DEFINER = mart_live SQL SECURITY DEFINER AS SELECT 1")


def test_retarget_needs_a_to_clause():
    with pytest.raises(ValueError):
        fh.retarget("CREATE MATERIALIZED VIEW a.b ENGINE = Memory AS SELECT 1", "l", "u")


def test_union_view_hides_frozen_rows_of_the_live_table():
    sql = fh.union_view_sql(N, "dm_x")
    assert sql.startswith("CREATE VIEW analytics.dm_x AS")
    assert "SELECT * FROM analytics_hist.dm_x\nUNION ALL" in sql
    assert sql.endswith("FROM analytics_live.dm_x WHERE campaign_number NOT IN "
                        "(SELECT campaign_number FROM analytics_hist.frozen_campaigns)")


def test_frozen_campaigns_are_those_with_every_task_before_the_cutoff():
    sql = fh.frozen_campaigns_sql(N, "2026-12-22")
    assert "FROM analytics.project_task_entity" in sql
    assert "campaign_number != ''" in sql
    assert "HAVING max(synced_date) < toDate('2026-12-22')" in sql


def test_policies_let_everyone_else_see_all_rows_first():
    silver = fh.policy_sql(N, "analytics.t", hide_all=False)
    assert silver[0] == "CREATE ROW POLICY IF NOT EXISTS everyone_else ON analytics.t USING 1 TO ALL EXCEPT mart_live"
    assert "USING campaign_number NOT IN (SELECT" in silver[1] and silver[1].endswith("TO mart_live")
    assert fh.policy_sql(N, "analytics_hist.t", hide_all=True)[1].endswith("USING 0 TO mart_live")


def test_restricted_user_writes_only_to_the_live_database():
    setup = fh.setup_sql(N)
    assert "CREATE USER IF NOT EXISTS mart_live IDENTIFIED WITH no_password HOST NONE" in setup
    assert "GRANT INSERT, CREATE TABLE, DROP TABLE ON analytics_live.* TO mart_live" in setup
    assert not any("INSERT" in s and "analytics.*" in s for s in setup)


def test_undo_restores_history_rows_once():
    sql = fh.undo_mart_sql(N, "dm_x")
    assert sql[0] == "DROP VIEW IF EXISTS analytics.dm_x"
    assert sql[1] == "RENAME TABLE analytics_live.dm_x TO analytics.dm_x"
    assert sql[2].startswith("DELETE FROM analytics.dm_x WHERE campaign_number IN")
    assert sql[3] == "INSERT INTO analytics.dm_x SELECT * FROM analytics_hist.dm_x"


# --- apply() against a fake ClickHouse --------------------------------------------------------------------
class FakeClickHouse:
    """Keeps a tiny catalogue {(db, name): engine} and the log table; records every statement."""

    def __init__(self):
        self.statements: list[str] = []
        self.tables = {("analytics", "mv_dm_x"): "MaterializedView", ("analytics", "dm_x"): "MergeTree",
                       ("analytics", "project_task_entity"): "ReplacingMergeTree"}
        self.views = {"mv_dm_x": MV_WITH_COLUMNS}
        self.log: list[list[str]] = []

    def run(self, sql):
        self.statements.append(sql)
        words = sql.split()
        if sql.startswith("INSERT INTO analytics_hist.freeze_log"):
            self.log.append(["mv_dm_x", "dm_x", MV_WITH_COLUMNS])
        elif sql.startswith("DROP VIEW analytics.mv_dm_x"):
            del self.tables[("analytics", "mv_dm_x")]
            del self.views["mv_dm_x"]
        elif sql.startswith("CREATE TABLE analytics_hist.dm_x"):
            self.tables[("analytics_hist", "dm_x")] = "MergeTree"
        elif sql.startswith("RENAME TABLE analytics.dm_x"):
            self.tables[("analytics_live", "dm_x")] = self.tables.pop(("analytics", "dm_x"))
        elif sql.startswith("CREATE VIEW analytics.dm_x"):
            self.tables[("analytics", "dm_x")] = "View"
        elif words[:3] == ["CREATE", "MATERIALIZED", "VIEW"]:
            self.tables[("analytics", "mv_dm_x")] = "MaterializedView"
            self.views["mv_dm_x"] = sql
        return ""

    def rows(self, sql):
        if "FROM analytics_hist.freeze_log" in sql:
            return [r[:1] for r in self.log] if sql.startswith("SELECT view FROM") else self.log
        if "engine = 'MaterializedView'" in sql:
            return [[v, q] for v, q in self.views.items()]
        if "name = 'campaign_number'" in sql:
            return [["project_task_entity"]]
        return []

    def scalar(self, sql):
        if sql.startswith("SELECT engine FROM system.tables"):
            db = sql.split("database = '")[1].split("'")[0]
            name = sql.split("name = '")[1].split("'")[0]
            return self.tables.get((db, name), "")
        return "0" if "count()" in sql else ""


def _first(statements, prefix):
    return next(i for i, s in enumerate(statements) if s.startswith(prefix))


def test_apply_order_and_rerun():
    ch = FakeClickHouse()
    fh.apply(ch, N, "2026-12-22")
    s = ch.statements
    # the view stops before its table moves, the history is copied before the move, the view comes back last
    assert _first(s, "DROP VIEW analytics.mv_dm_x") < _first(s, "INSERT INTO analytics_hist.dm_x")
    assert _first(s, "INSERT INTO analytics_hist.dm_x") < _first(s, "RENAME TABLE analytics.dm_x")
    assert _first(s, "CREATE VIEW analytics.dm_x") < _first(s, "CREATE MATERIALIZED VIEW")
    assert "TO analytics_live.dm_x" in ch.views["mv_dm_x"]
    assert _first(s, "CREATE ROW POLICY IF NOT EXISTS everyone_else ON analytics.project_task_entity") < \
        _first(s, "CREATE ROW POLICY IF NOT EXISTS mart_live_only ON analytics.project_task_entity")

    ch.statements.clear()
    fh.apply(ch, N, "2026-12-22")  # second run: nothing copied, moved or recreated again
    assert not [x for x in ch.statements if x.startswith(("INSERT INTO analytics_hist.dm_x", "RENAME",
                                                          "DROP VIEW", "CREATE MATERIALIZED VIEW"))]


@pytest.mark.parametrize("bad", ["2026-12", "x; DROP"])
def test_cutoff_is_validated(bad):
    with pytest.raises(SystemExit):
        fh.main(["--cutoff", bad])
