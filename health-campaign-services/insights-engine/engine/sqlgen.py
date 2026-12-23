"""The query generator: one rule (JSON) in, one ClickHouse query out.

    condition.metric      -> metrics/<subject>/<METRIC>.sql, the inner query
    condition.operator    -> the comparison sign
    condition.threshold   -> bound as {threshold}
    params                -> bound by name, e.g. {dosesPerVial}
    preconditions         -> one joined metric query and one comparison each

A metric that reads task_records or placed_records gets those queries from
metrics/ in front: the first cleans the records, the second puts each one in a
carré.

The operator comes from a fixed list and every value is a bound parameter,
so text in the ruleset can never become SQL.
"""
import re
import textwrap
from pathlib import Path

from .ruleset import OPERATORS, RuleError, validate

METRICS = Path(__file__).resolve().parent.parent / "metrics"
PLACEHOLDER = re.compile(r"\{(\w+):([^}]+)\}")

# Metrics the ruleset uses that can't be measured until we have the data.
BLOCKED = {
    "PLANNED_ZONES_WITHOUT_VISITS": "needs the microplan's daily zones",
    "PLANNED_BLOCKS_WITHOUT_VISITS": "needs the microplan zones and a definition of a block",
}


class BlockedMetric(Exception):
    pass


def metric_sql(subject, metric):
    if metric in BLOCKED:
        raise BlockedMetric(f"{metric} {BLOCKED[metric]}")
    path = METRICS / subject.lower() / f"{metric}.sql"
    if not path.is_file():
        raise RuleError(f"no query for metric {metric} ({subject})")
    return _read(path)


def _read(path):
    lines = path.read_text(encoding="utf8").splitlines()
    return "\n".join(l for l in lines if not l.startswith("--")).strip()


def place(sql):
    """Put the shared queries in front that sql reads from."""
    names = [n for n in ("task_records", "placed_records") if n in sql]
    if "placed_records" in names:
        names = ["task_records", "placed_records"]  # the second reads the first
    if not names:
        return sql
    shared = [f"{n} AS (\n{textwrap.indent(_read(METRICS / f'{n}.sql'), '  ')}\n)" for n in names]
    return "WITH " + ",\n".join(shared) + f"\n{sql}"


def _values(sql, given):
    """What the query needs: its bound values and, if it places records, the outlines."""
    needed = {name for name, _ in PLACEHOLDER.findall(sql)}
    if "FROM outlines" in sql:
        needed.add("outlines")
    return {name: given[name] for name in sorted(needed)}


def placement(run_params):
    """How today's records were placed. Goes in the run log."""
    sql = place("""SELECT
  countIf(placed_by = 'GPS') AS by_gps,
  countIf(placed_by = 'GPS' AND boundary_code != selected_code) AS moved,
  countIf(placed_by = 'SELECTED') AS by_selected,
  countIf(poor_gps) AS poor
FROM placed_records
WHERE task_dates = {day:Date}""")
    return sql, _values(sql, run_params)


def build(rule, run_params):
    """Return (sql, params) for one rule."""
    validate(rule)
    subject, condition = rule["subject"], rule["condition"]
    key = "boundary_code" if subject == "BOUNDARY" else "team_login"
    kind = "String" if condition.get("unit") == "LOCAL_TIME" else "Float64"

    given = {**run_params, **rule.get("params", {}), "threshold": condition["threshold"]}
    tests = [f"m.value {OPERATORS[condition['operator']]} {{threshold:{kind}}}"]
    joins = []
    source = metric_sql(subject, condition["metric"])
    checks = rule.get("preconditions", [])
    for i, pre in enumerate(checks, 1):
        given[f"pre{i}"] = pre["value"]
        test = f"p{i}.value {OPERATORS[pre['operator']]} {{pre{i}:Float64}}"
        inner = textwrap.indent(metric_sql(subject, pre["metric"]), "  ")
        join = f"LEFT JOIN (\n{inner}\n) AS p{i} ON p{i}.{key} = m.{key}"
        if i < len(checks):
            # Nested, because ClickHouse renames the columns of m.* once a
            # query has more than one join.
            source = (f"SELECT\n  m.*,\n  {test} AS check{i}\nFROM (\n"
                      f"{textwrap.indent(source, '  ')}\n) AS m\n{join}")
            tests.append(f"m.check{i}")
        else:
            tests.append(test)
            joins.append(join)

    inner = textwrap.indent(source, "  ")
    sql = place("\n".join([
        "SELECT",
        "  m.*,",
        f"  {tests[0]} AS over_threshold,",
        "  " + "\n    AND ".join(["over_threshold", *tests[1:]]) + " AS triggered",
        "FROM (",
        inner,
        ") AS m",
        *joins,
    ]))

    needed = {name for name, _ in PLACEHOLDER.findall(sql)}
    if needed - given.keys():
        raise RuleError(f"missing params: {sorted(needed - given.keys())}")
    unused = rule.get("params", {}).keys() - needed
    if unused:
        raise RuleError(f"params that no query uses: {sorted(unused)}")
    return sql, _values(sql, given)


def _quote(value):
    return "'" + str(value).replace("\\", "\\\\").replace("'", "\\'") + "'"


def _list(value):
    return "[" + ", ".join(_quote(v) for v in value) + "]"


def _map(value):
    return "{" + ", ".join(f"{_quote(k)}: {_quote(v)}" for k, v in value.items()) + "}"


def readable(sql, params):
    """The query with its values filled in. For people to read; not executed."""
    def fill(match):
        value = params[match.group(1)]
        if isinstance(value, dict):
            return _map(value)
        if isinstance(value, list):
            return _list(value)
        if match.group(2) == "Date":
            return f"toDate({_quote(value)})"
        return _quote(value) if match.group(2) == "String" else str(value)
    return PLACEHOLDER.sub(fill, sql)


def wire(params):
    """Bound parameters in the text form ClickHouse expects."""
    escape = {"\\": "\\\\", "\t": "\\t", "\n": "\\n"}
    return {k: _map(v) if isinstance(v, dict) else _list(v) if isinstance(v, list)
            else "".join(escape.get(c, c) for c in str(v))
            for k, v in params.items()}
