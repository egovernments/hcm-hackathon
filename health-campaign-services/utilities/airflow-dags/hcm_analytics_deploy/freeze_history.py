"""Freezes the gold marts of finished campaigns, so the hourly mart refresh only recomputes new campaigns.

Every gold mart is a refreshable materialized view analytics.mv_dm_<x> that rebuilds the whole table
analytics.dm_<x> from silver on each refresh. With a long, finished history in silver (the one-off AZT
load) a few of those rebuilds need more memory than the sandbox ClickHouse has. The history never changes,
so this script computes it once and keeps it:

  analytics_hist.frozen_campaigns   campaigns whose tasks all synced before the cut-off (--cutoff)
  analytics_hist.dm_<x>             the mart rows of those campaigns, copied once from analytics.dm_<x>
  analytics_live.dm_<x>             the view's new target: the rows of every other campaign
  analytics.dm_<x>                  a view: history UNION ALL live, so readers see the same table as before
  analytics.mv_dm_<x>               the same view, recreated to write to analytics_live and to run as user
                                    mart_live; a row policy hides frozen campaigns from mart_live in silver
                                    and hides analytics_hist from it, so a refresh only reads new campaigns

Everyone else (Superset, Airflow, the AZT su_azt_* views) still sees every row: each policy has a twin
"USING 1 TO ALL EXCEPT mart_live". The upstream view SQL is unchanged; only its target and its user move.
The refresh DAG (silver_to_gold_mart_refresh) needs no change.

Run it once, after a complete mart refresh (every analytics.dm_<x> must hold the history):

  python freeze_history.py              shows what it would do (frozen campaigns, marts, live rows)
  python freeze_history.py --apply      does it; safe to re-run, finished marts are skipped
  python freeze_history.py --undo       puts every mart back as it was (history copied back in)

Connection from the environment: CH_URL, CH_USER (default admin), CH_PASSWORD. A ClickHouse that restarts
empty needs nothing: ensure_schema recreates the plain upstream marts and only new data is loaded.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_CUTOFF = "2026-12-22"
MART_USER = "mart_live"


class Names:
    """Database and user names; tests point them at a scratch database."""

    def __init__(self, db: str = "analytics", live: str = "analytics_live", hist: str = "analytics_hist",
                 user: str = MART_USER):
        self.db, self.live, self.hist, self.user = db, live, hist, user
        self.frozen = f"{hist}.frozen_campaigns"
        self.log = f"{hist}.freeze_log"

    def not_frozen(self, column: str = "campaign_number") -> str:
        return f"{column} NOT IN (SELECT campaign_number FROM {self.frozen})"


# --- ClickHouse over HTTP (stdlib only, like deploy_marts.py) --------------------------------------------
class ClickHouse:
    def __init__(self, url: str, user: str, password: str):
        self.url, self.user, self.password = url.rstrip("/"), user, password

    def run(self, sql: str, timeout: int = 1800) -> str:
        req = urllib.request.Request(self.url + "/?" + urllib.parse.urlencode({"wait_end_of_query": 1}),
                                     data=sql.encode(), method="POST")
        req.add_header("X-ClickHouse-User", self.user)
        req.add_header("X-ClickHouse-Key", self.password)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - URL comes from CH_URL
                return resp.read().decode()
        except urllib.error.HTTPError as err:
            raise RuntimeError(f"{err.read().decode()[:1500]}\n--- statement:\n{sql[:600]}") from err

    def rows(self, sql: str) -> list[list]:
        return json.loads(self.run(sql + " FORMAT JSONCompact"))["data"]

    def scalar(self, sql: str) -> str:
        rows = self.rows(sql)
        return str(rows[0][0]) if rows else ""


# --- pure helpers (unit-tested) ------------------------------------------------------------------------
_TO = re.compile(r"\sTO\s+(`?[\w]+`?)\.(`?[\w]+`?)")
_SECURITY = re.compile(r"\s(?:DEFINER\s*=\s*\S+\s+)?SQL\s+SECURITY\s+(?:DEFINER|INVOKER|NONE)")


def target_of(create_query: str) -> tuple[str, str] | None:
    """(database, table) of a materialized view's TO clause, or None."""
    match = _TO.search(create_query)
    if not match:
        return None
    return match.group(1).strip("`"), match.group(2).strip("`")


def _end_of_parens(text: str, start: int) -> int:
    """Index just after the parenthesis group opening at text[start] == '(' (quotes and backticks aware)."""
    depth, i, quote = 0, start, None
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = None
        elif ch in "'`\"":
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    raise ValueError("unbalanced parentheses in view definition")


def retarget(create_query: str, live_db: str, user: str) -> str:
    """The view's CREATE statement writing to live_db.<same table>, run as `user` (SQL SECURITY DEFINER)."""
    query = _SECURITY.sub("", create_query)
    match = _TO.search(query)
    if not match:
        raise ValueError("materialized view has no TO clause")
    table = match.group(2)
    query = query[:match.start()] + f" TO {live_db}.{table}" + query[match.end():]
    pos = query.index(f" TO {live_db}.{table}") + len(f" TO {live_db}.{table}")
    rest = query[pos:]
    stripped = rest.lstrip()
    if stripped.startswith("("):  # explicit column list
        pos += (len(rest) - len(stripped))
        pos = _end_of_parens(query, pos)
    return query[:pos] + f" DEFINER = {user} SQL SECURITY DEFINER" + query[pos:]


def union_view_sql(n: Names, table: str) -> str:
    return (f"CREATE VIEW {n.db}.{table} AS\n"
            f"SELECT * FROM {n.hist}.{table}\n"
            f"UNION ALL\n"
            f"SELECT * FROM {n.live}.{table} WHERE {n.not_frozen()}")


def frozen_campaigns_sql(n: Names, cutoff: str) -> str:
    """Campaigns with tasks, all synced before the cut-off."""
    return (f"INSERT INTO {n.frozen} (campaign_number)\n"
            f"SELECT campaign_number FROM {n.db}.project_task_entity\n"
            f"WHERE campaign_number != ''\n"
            f"GROUP BY campaign_number\n"
            f"HAVING max(synced_date) < toDate('{cutoff}')")


def setup_sql(n: Names) -> list[str]:
    """Databases, the frozen-campaign table, the change log and the restricted user."""
    return [
        f"CREATE DATABASE IF NOT EXISTS {n.live}",
        f"CREATE DATABASE IF NOT EXISTS {n.hist}",
        f"CREATE TABLE IF NOT EXISTS {n.frozen} (campaign_number String, frozen_at DateTime DEFAULT now()) "
        f"ENGINE = MergeTree ORDER BY campaign_number",
        f"CREATE TABLE IF NOT EXISTS {n.log} (view String, target String, create_query String, "
        f"done_at DateTime DEFAULT now()) ENGINE = MergeTree ORDER BY view",
        f"CREATE USER IF NOT EXISTS {n.user} IDENTIFIED WITH no_password HOST NONE",
        f"GRANT SELECT, CREATE TEMPORARY TABLE ON *.* TO {n.user}",
        f"GRANT INSERT, CREATE TABLE, DROP TABLE ON {n.live}.* TO {n.user}",
    ]


def policy_sql(n: Names, table: str, hide_all: bool) -> list[str]:
    """Row policies on `table`: mart_live sees only new campaigns (or nothing), everyone else sees all.
    The everyone-else policy goes first so nobody loses rows in between."""
    condition = "0" if hide_all else n.not_frozen()
    return [f"CREATE ROW POLICY IF NOT EXISTS everyone_else ON {table} USING 1 TO ALL EXCEPT {n.user}",
            f"CREATE ROW POLICY IF NOT EXISTS {n.user}_only ON {table} USING {condition} TO {n.user}"]


def copy_history_sql(n: Names, table: str) -> list[str]:
    """The frozen campaigns' rows of a mart, into the history database, hidden from mart_live."""
    return [
        f"CREATE TABLE {n.hist}.{table} AS {n.db}.{table}",
        f"INSERT INTO {n.hist}.{table} SELECT * FROM {n.db}.{table} "
        f"WHERE campaign_number IN (SELECT campaign_number FROM {n.frozen})",
        *policy_sql(n, f"{n.hist}.{table}", hide_all=True),
    ]


def move_to_live_sql(n: Names, table: str) -> list[str]:
    """The mart table moves to the live database; the union view takes its name."""
    return [f"RENAME TABLE {n.db}.{table} TO {n.live}.{table}", union_view_sql(n, table)]


def undo_mart_sql(n: Names, table: str) -> list[str]:
    """Back to one table: drop the union view, move the live table back, put the history rows back in."""
    return [
        f"DROP VIEW IF EXISTS {n.db}.{table}",
        f"RENAME TABLE {n.live}.{table} TO {n.db}.{table}",
        f"DELETE FROM {n.db}.{table} WHERE campaign_number IN (SELECT campaign_number FROM {n.frozen})",
        f"INSERT INTO {n.db}.{table} SELECT * FROM {n.hist}.{table}",
    ]


# --- what is there -------------------------------------------------------------------------------------
def mart_views(ch: ClickHouse, n: Names) -> dict[str, tuple[str, str]]:
    """{view: (target table, create query)} for the upstream gold views (mv_dm_*) in n.db."""
    out = {}
    for view, query in ch.rows(f"SELECT name, create_table_query FROM system.tables WHERE database = '{n.db}' "
                               f"AND engine = 'MaterializedView' AND name LIKE 'mv\\\\_dm\\\\_%' ORDER BY name"):
        target = target_of(query)
        if target and target[1].startswith("dm_"):
            out[view] = (target[1], query)
    return out


def campaign_tables(ch: ClickHouse, n: Names) -> list[str]:
    """Tables in n.db with a campaign_number column that the marts read (silver), excluding the marts."""
    return [r[0] for r in ch.rows(
        f"SELECT t.name FROM system.tables t WHERE t.database = '{n.db}' AND t.engine LIKE '%MergeTree%' "
        f"AND t.name NOT LIKE 'dm\\\\_%' AND t.name IN (SELECT table FROM system.columns "
        f"WHERE database = '{n.db}' AND name = 'campaign_number') ORDER BY t.name")]


def engine(ch: ClickHouse, db: str, table: str) -> str:
    """The table's engine, '' when it does not exist."""
    return ch.scalar(f"SELECT engine FROM system.tables WHERE database = '{db}' AND name = '{table}'")


def is_view(ch: ClickHouse, db: str, table: str) -> bool:
    return engine(ch, db, table) == "View"


# --- commands ------------------------------------------------------------------------------------------
def plan(ch: ClickHouse, n: Names, cutoff: str) -> None:
    views = mart_views(ch, n)
    pending = {v: t for v, (t, _) in views.items() if not is_view(ch, n.db, t)}
    print(f"mart views: {len(views)}, still to freeze: {len(pending)}")
    never = [v for v in views if not ch.scalar(
        f"SELECT last_success_time IS NOT NULL FROM system.view_refreshes WHERE database = '{n.db}' "
        f"AND view = '{v}'") == "1"]
    if never:
        print(f"WARNING never refreshed successfully (their history would be empty): {never}")
    frozen = ch.scalar(f"SELECT uniqExact(campaign_number) FROM {n.db}.project_task_entity "
                       f"WHERE campaign_number != '' AND campaign_number IN (SELECT campaign_number FROM "
                       f"{n.db}.project_task_entity GROUP BY campaign_number "
                       f"HAVING max(synced_date) < toDate('{cutoff}'))")
    print(f"campaigns to freeze (all tasks synced before {cutoff}): {frozen}")
    print(f"tables that get the row policy: {', '.join(campaign_tables(ch, n))}")


def apply(ch: ClickHouse, n: Names, cutoff: str) -> None:
    for stmt in setup_sql(n):
        ch.run(stmt)
    if ch.scalar(f"SELECT count() FROM {n.frozen}") == "0":
        ch.run(frozen_campaigns_sql(n, cutoff))
    print(f"frozen campaigns: {ch.scalar(f'SELECT count() FROM {n.frozen}')}")

    for table in campaign_tables(ch, n):
        for stmt in policy_sql(n, f"{n.db}.{table}", hide_all=False):
            ch.run(stmt)

    # 1. Log every view still writing to n.db (its original definition, for --undo), then drop it, so no
    #    refresh runs while its table moves. A re-run finds the dropped ones in the log.
    logged = {view for view, in ch.rows(f"SELECT view FROM {n.log}")}
    for view, (target, query) in mart_views(ch, n).items():
        if target_of(query)[0] != n.db:
            continue  # already writes to the live database
        if view not in logged:
            ch.run(f"INSERT INTO {n.log} (view, target, create_query) VALUES "
                   f"('{view}', '{target}', '{_escape(query)}')")
        ch.run(f"DROP VIEW {n.db}.{view}")

    # 2. Per mart table: history copy (once), then the move to live (once). Each step checks its state.
    log = ch.rows(f"SELECT view, target, create_query FROM {n.log} ORDER BY view")
    for target in sorted({t for _, t, _ in log}):
        if engine(ch, n.hist, target) == "":
            for stmt in copy_history_sql(n, target):
                ch.run(stmt)
        if not is_view(ch, n.db, target):
            for stmt in move_to_live_sql(n, target):
                ch.run(stmt)
        print(f"{target}: {ch.scalar(f'SELECT count() FROM {n.hist}.{target}')} history rows kept")

    # 3. All tables are in place: recreate the logged views that do not exist (yet) as live views.
    for view, _, query in log:
        if engine(ch, n.db, view) == "":
            ch.run(retarget(query, n.live, n.user))
    print("done; the next silver_to_gold_mart_refresh run fills the live tables")


def undo(ch: ClickHouse, n: Names) -> None:
    if engine(ch, n.hist, "freeze_log") == "":
        sys.exit(f"nothing to undo: {n.log} does not exist")
    logged = ch.rows(f"SELECT view, target, create_query FROM {n.log} ORDER BY view")
    for view, _, _ in logged:
        ch.run(f"DROP VIEW IF EXISTS {n.db}.{view}")
    for target in sorted({t for _, t, _ in logged}):
        if is_view(ch, n.db, target):
            for stmt in undo_mart_sql(n, target):
                ch.run(stmt)
            print(f"{target}: restored")
    for _, _, query in logged:
        ch.run(query)
    for table in campaign_tables(ch, n):
        ch.run(f"DROP ROW POLICY IF EXISTS everyone_else, {n.user}_only ON {n.db}.{table}")
    for (table,) in ch.rows(f"SELECT name FROM system.tables WHERE database = '{n.hist}' AND name LIKE 'dm\\\\_%'"):
        ch.run(f"DROP ROW POLICY IF EXISTS everyone_else, {n.user}_only ON {n.hist}.{table}")
    ch.run(f"DROP DATABASE IF EXISTS {n.live}")
    ch.run(f"DROP DATABASE IF EXISTS {n.hist}")
    ch.run(f"DROP USER IF EXISTS {n.user}")
    print("undone; every mart is one table again, written by its original view")


def _escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("'", "\\'")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--apply", action="store_true", help="freeze the history")
    parser.add_argument("--undo", action="store_true", help="put every mart back as it was")
    parser.add_argument("--cutoff", default=DEFAULT_CUTOFF, help="campaigns with no task on/after this date")
    parser.add_argument("--db", default="analytics")
    parser.add_argument("--live-db", default="analytics_live")
    parser.add_argument("--hist-db", default="analytics_hist")
    parser.add_argument("--user", default=MART_USER)
    args = parser.parse_args(argv)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", args.cutoff):
        sys.exit("--cutoff must be YYYY-MM-DD")
    for name in (args.db, args.live_db, args.hist_db, args.user):
        if not re.fullmatch(r"\w+", name):
            sys.exit(f"invalid name: {name}")
    ch = ClickHouse(os.environ["CH_URL"], os.environ.get("CH_USER", "admin"), os.environ["CH_PASSWORD"])
    names = Names(args.db, args.live_db, args.hist_db, args.user)
    if args.undo:
        undo(ch, names)
    elif args.apply:
        apply(ch, names, args.cutoff)
    else:
        plan(ch, names, args.cutoff)


if __name__ == "__main__":
    main()
