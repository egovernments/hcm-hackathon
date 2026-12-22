"""Turns a validated spec into parameterised SQL, runs it, and explains it."""

import random
from datetime import timedelta

from . import clickhouse, config, scope
from .catalog import AREA_LEVELS, BY_KEY, code_column
from .spec import ReportSpec

PAGE_LIMIT = 5000
CAMPAIGN_LIMIT = 2000
BASE = "tenant_id = {tenant:String} AND campaign_number = {campaign:String}"
REACHED = "delivered_to = 'INDIVIDUAL' AND administration_status = 'ADMINISTRATION_SUCCESS' AND cycle_index > 0"


class ReportError(ValueError):
    pass


def _base_params() -> dict:
    tenant, campaign = scope.current()
    if not (tenant and campaign):
        raise ReportError("Choose a tenant and campaign number first.")
    return {"tenant": tenant, "campaign": campaign, "locale": config.LOCALE}


def list_campaigns(tenant: str) -> list[dict]:
    """Campaigns of one tenant that have SMC deliveries, the most recent first."""
    rows = clickhouse.query(
        "SELECT campaign_number AS campaign, max(cycle_index) AS latest_cycle, max(event_date) AS last_date"
        " FROM analytics.dm_smc_administered_by_beneficiary"
        f" WHERE tenant_id = {{tenant:String}} AND {REACHED}"
        " GROUP BY campaign_number ORDER BY last_date DESC, sum(task_rows) DESC, campaign LIMIT {limit:UInt32}",
        {"tenant": tenant, "limit": CAMPAIGN_LIMIT},
    )
    names = _campaign_names(tenant, [r["campaign"] for r in rows])
    return [{**r, "name": names.get(r["campaign"], "")} for r in rows]


def _campaign_names(tenant: str, numbers: list[str]) -> dict[str, str]:
    """A campaign's name is the project name its projects share."""
    if not numbers:
        return {}
    rows = clickhouse.query(
        "SELECT campaign_number AS campaign, any(project_name) AS name FROM analytics.project_entity"
        f" WHERE tenant_id = {{tenant:String}} AND campaign_number IN {clickhouse.quote_list(numbers)}"
        " GROUP BY campaign_number",
        {"tenant": tenant},
    )
    return {r["campaign"]: r["name"] for r in rows}


def campaign_info() -> dict:
    row = clickhouse.query(
        "SELECT max(cycle_index) AS latest_cycle, min(event_date) AS first_date,"
        " max(event_date) AS last_date"
        f" FROM analytics.dm_smc_administered_by_beneficiary WHERE {BASE} AND {REACHED}",
        _base_params(),
    )[0]
    if not int(row["latest_cycle"]):
        raise ReportError("No SMC delivery data for this tenant and campaign number.")
    return row


def find_areas(level: str, search: str = "", limit: int = 30) -> list[str]:
    """Area names at one level of this campaign that contain the search text."""
    if level not in AREA_LEVELS:
        raise ReportError(f"Unknown area level: {level}")
    number = AREA_LEVELS[level]
    rows = clickhouse.query(
        f"""SELECT DISTINCT n.name AS name
FROM (SELECT DISTINCT {code_column(number)} AS code FROM analytics.dm_targets_base
      WHERE {BASE} AND node_level = {{level:UInt8}}) AS t
INNER JOIN (SELECT code, any(value) AS name FROM analytics.boundary_hierarchy_localization_dim
            WHERE tenant_id = {{tenant:String}} AND locale = {{locale:String}} GROUP BY code) AS n USING (code)
WHERE positionCaseInsensitiveUTF8(n.name, {{search:String}}) > 0 OR {{search:String}} = ''
ORDER BY name LIMIT {{limit:UInt32}}""",
        {**_base_params(), "level": number, "search": search, "limit": limit},
    )
    return [r["name"] for r in rows]


def _area_codes(level: str, names: list[str]) -> list[str]:
    number = AREA_LEVELS[level]
    rows = clickhouse.query(
        f"""SELECT DISTINCT t.code AS code, n.name AS name
FROM (SELECT DISTINCT {code_column(number)} AS code FROM analytics.dm_targets_base
      WHERE {BASE} AND node_level = {{level:UInt8}}) AS t
INNER JOIN (SELECT code, any(value) AS name FROM analytics.boundary_hierarchy_localization_dim
            WHERE tenant_id = {{tenant:String}} AND locale = {{locale:String}} GROUP BY code) AS n USING (code)
WHERE lowerUTF8(n.name) IN {{names:Array(String)}}""",
        {**_base_params(), "level": number, "names": [n.lower() for n in names]},
    )
    found = {r["name"].lower() for r in rows}
    missing = [n for n in names if n.lower() not in found]
    if missing:
        raise ReportError(f"No {level.replace('_', ' ')} called: {', '.join(missing)}")
    return [r["code"] for r in rows]


def area_names(codes: set[str], params: dict) -> dict[str, str]:
    """Display names for area codes."""
    if not codes:
        return {}
    rows = clickhouse.query(
        "SELECT code, any(value) AS name FROM analytics.boundary_hierarchy_localization_dim"
        " WHERE tenant_id = {tenant:String} AND locale = {locale:String}"
        f" AND code IN {clickhouse.quote_list(codes)} GROUP BY code",
        params,
    )
    return {r["code"]: r["name"] for r in rows}


def resolve(spec: ReportSpec) -> tuple[ReportSpec, list[str]]:
    """Fill defaults that depend on the data, and say what was assumed."""
    info = campaign_info()
    notes = ["Coverage divides children reached by the target for one cycle. Cycle 0 records are excluded."]
    update = {}
    if spec.last_days:
        last = info["last_date"]
        update["date_to"] = last
        update["date_from"] = str(_as_date(last) - timedelta(days=spec.last_days - 1))
        notes.append(f"'Last {spec.last_days} days' counts back from the latest delivery date, {last}.")
    by_cycle = "cycle" in spec.columns
    dated = bool(spec.last_days or spec.date_from or spec.date_to)
    if not by_cycle and len(spec.cycles) != 1:
        if dated:
            raise ReportError("Add the Cycle column or choose one cycle: totals cannot be added across cycles.")
        latest = int(info["latest_cycle"])
        update["cycles"] = [latest]
        notes.append(f"Showing cycle {latest}, the latest. Add the Cycle column to compare cycles.")
    if dated:
        notes.append("Coverage for a date range is measured against the full cycle target.")
    resolved = ReportSpec.model_validate({**spec.model_dump(mode="json"), **update})
    return resolved, notes


def _as_date(value):
    from datetime import date

    return date.fromisoformat(str(value))


def build(spec: ReportSpec, area_codes: list[list[str]]) -> tuple[str, dict]:
    """SQL for a resolved spec. Identifiers come from the catalogue; values are parameters."""
    params = _base_params()
    dims = [k for k in spec.columns if k in AREA_LEVELS]
    dims.sort(key=AREA_LEVELS.get)
    by_cycle = "cycle" in spec.columns
    # The target is read at the deepest level used, then added up to the grouping.
    depth = max([AREA_LEVELS[k] for k in dims] + [AREA_LEVELS[f.level] for f in spec.area_filters] + [1])
    group_codes = [code_column(AREA_LEVELS[k]) for k in dims]

    area_sql = ""
    for i, (area, codes) in enumerate(zip(spec.area_filters, area_codes, strict=True)):
        area_sql += f" AND {code_column(AREA_LEVELS[area.level])} IN {{area{i}:Array(String)}}"
        params[f"area{i}"] = codes

    fact_sql = ""
    if spec.cycles:
        fact_sql += " AND cycle_index IN {cycles:Array(UInt8)}"
        params["cycles"] = spec.cycles
    if spec.date_from:
        fact_sql += " AND event_date >= {date_from:Date32}"
        params["date_from"] = str(spec.date_from)
    if spec.date_to:
        fact_sql += " AND event_date <= {date_to:Date32}"
        params["date_to"] = str(spec.date_to)
    if "cycles" in params:  # numeric array: no quotes
        params["cycles"] = "[" + ",".join(str(int(c)) for c in spec.cycles) + "]"

    fact_group = group_codes + (["cycle_index"] if by_cycle else [])
    totals = ["uniqExactMerge(administered_uniq) AS reached", "sum(resource_quantity_sum) AS quantity"]
    reached = (
        f"SELECT {', '.join(fact_group + totals)}\n"
        f"    FROM analytics.dm_smc_administered_by_beneficiary\n"
        f"    WHERE {BASE} AND {REACHED}{area_sql}{fact_sql}"
        + (f"\n    GROUP BY {', '.join(fact_group)}" if fact_group else "")
    )
    target = (
        f"SELECT {', '.join(group_codes + ['sum(target_population) AS target'])}\n"
        f"    FROM analytics.dm_targets_base\n"
        f"    WHERE {BASE} AND target_type = 'INDIVIDUAL' AND node_level = {{depth:UInt8}}{area_sql}"
        + (f"\n    GROUP BY {', '.join(group_codes)}" if group_codes else "")
    )
    params["depth"] = depth

    # Start from targets so that areas with nobody reached still appear.
    if by_cycle:
        wanted = spec.cycles or None
        cycles = (
            "arrayJoin({cycles:Array(UInt8)})"
            if wanted
            else "arrayJoin((SELECT arraySort(groupUniqArray(cycle_index))"
            f" FROM analytics.dm_smc_administered_by_beneficiary WHERE {BASE} AND {REACHED}))"
        )
        target = f"SELECT *, {cycles} AS cycle_index FROM ({target})"
    keys = group_codes + (["cycle_index"] if by_cycle else [])
    join = (
        f"LEFT JOIN (\n    {reached}\n) AS r USING ({', '.join(keys)})"
        if keys
        else f"CROSS JOIN (\n    {reached}\n) AS r"
    )

    selects, name_joins = [], []
    for i, key in enumerate(dims):
        column = code_column(AREA_LEVELS[key])
        selects.append(f"if(n{i}.name = '', t.{column}, n{i}.name) AS {key}")
        name_joins.append(
            f"LEFT JOIN (SELECT code, any(value) AS name FROM analytics.boundary_hierarchy_localization_dim\n"
            f"    WHERE tenant_id = {{tenant:String}} AND locale = {{locale:String}}"
            f" GROUP BY code) AS n{i} ON n{i}.code = t.{column}"
        )
    if by_cycle:
        selects.append("t.cycle_index AS cycle")
    selects += [
        "toInt64(t.target) AS target",
        "toInt64(r.reached) AS reached",
        "toInt64(r.quantity) AS quantity",
        "round(100 * r.reached / nullIf(t.target, 0), 1) AS coverage_pct",
        "toInt64(t.target) - toInt64(r.reached) AS gap",
    ]
    inner = "SELECT " + ",\n    ".join(selects) + f"\nFROM (\n    {target}\n) AS t\n{join}\n" + "\n".join(name_joins)

    filters = []
    for i, f in enumerate(spec.measure_filters):
        filters.append(f"{f.key} {f.op} {{m{i}:Float64}}")
        params[f"m{i}"] = f.value
    visible = dims + (["cycle"] if by_cycle else [])
    order = [
        f"{s.key} {s.dir.upper()}"
        for s in spec.sort
        if s.key in BY_KEY and (s.key in visible or BY_KEY[s.key].kind != "dimension")
    ]
    order += [k for k in visible if k not in [s.key for s in spec.sort]]
    sql = f"SELECT * FROM (\n{inner}\n)"
    if filters:
        sql += "\nWHERE " + " AND ".join(filters)
    if order:
        sql += "\nORDER BY " + ", ".join(order)
    sql += f"\nLIMIT {PAGE_LIMIT + 1}"
    return sql, params


def explain(spec: ReportSpec) -> list[str]:
    labels = [BY_KEY[k].label for k in spec.columns]
    lines = [f"Columns: {', '.join(labels)}."]
    lines += [f"{BY_KEY[k].label}: {BY_KEY[k].description}." for k in spec.columns if BY_KEY[k].kind != "dimension"]
    if spec.cycles:
        lines.append(f"Cycles: {', '.join(map(str, spec.cycles))}.")
    lines += [f"Only {f.level.replace('_', ' ')}: {', '.join(f.names)}." for f in spec.area_filters]
    lines += [f"Only rows where {BY_KEY[f.key].label} {f.op} {f.value:g}." for f in spec.measure_filters]
    if spec.date_from or spec.date_to:
        lines.append(f"Dates: {spec.date_from or 'start'} to {spec.date_to or 'latest'}.")
    return lines


def estimate_rows(spec: ReportSpec) -> int:
    """Upper bound: areas at the deepest grouping, times cycles. Measure filters only reduce it."""
    dims = [AREA_LEVELS[k] for k in spec.columns if k in AREA_LEVELS]
    areas = 1
    if dims:
        areas = int(
            clickhouse.query(
                f"SELECT count() AS n FROM analytics.dm_targets_base WHERE {BASE}"
                " AND target_type = 'INDIVIDUAL' AND node_level = {level:UInt8}",
                {**_base_params(), "level": max(dims)},
            )[0]["n"]
        )
    cycles = 1
    if "cycle" in spec.columns:
        cycles = len(spec.cycles) or int(campaign_info()["latest_cycle"])
    return areas * cycles


def sample_rows(columns: list[str], count: int = 3) -> list[dict]:
    """Made-up rows for the preview. No campaign data is read."""
    rng = random.Random(1)
    rows = []
    for i in range(count):
        target = 1000
        reached = rng.randrange(600, 950, 10)
        values = {
            "target": target,
            "reached": reached,
            "quantity": reached,
            "cycle": 1,
            "coverage_pct": round(reached / target * 100, 1),
            "gap": target - reached,
        }
        rows.append({k: values.get(k, f"Sample {BY_KEY[k].label} {'ABC'[i]}") for k in columns})
    return rows


def run(spec: ReportSpec) -> dict:
    spec, notes = resolve(spec)
    codes = [_area_codes(f.level, f.names) for f in spec.area_filters]
    sql, params = build(spec, codes)
    rows = clickhouse.query(sql, params)
    truncated = len(rows) > PAGE_LIMIT
    rows = [{k: row[k] for k in spec.columns} for row in rows[:PAGE_LIMIT]]
    if any(k in AREA_LEVELS for k in spec.columns):
        notes.append(
            "A child recorded in two areas counts in each, so rows can add up to slightly more than the total."
        )
    if truncated:
        notes.append(f"Only the first {PAGE_LIMIT} rows are shown. Narrow by area or cycle.")
    shown_params = {k: v for k, v in params.items() if k not in ("tenant", "campaign")}
    return {
        "title": spec.title,
        "columns": [{"key": k, "label": BY_KEY[k].label} for k in spec.columns],
        "rows": rows,
        "spec": spec.model_dump(mode="json"),
        "logic": explain(spec) + notes,
        "sql": sql,
        "params": shown_params,
    }
