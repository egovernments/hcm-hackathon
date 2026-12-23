"""Supervisor Next Best Action engine.

Each step is a plain function so the Airflow tasks, a CLI run and tests share
the same code:

    resolve_run  -> which campaign, day and cycle; opens the run log
    load_rules   -> active rules from MDMS, validated
    extract      -> carre-day numbers from ClickHouse (read-only)
    evaluate     -> recommendation rows with evidence and action
    store        -> Postgres, rerun-safe per rule + version   (NBA_SINK=postgres)
    publish      -> one Kafka message; persister writes it     (NBA_SINK=kafka)
    mark_ready   -> run log SUCCESS + ready before the meeting or not

Failures are loud: bad config or rules raise ConfigError (no retry), a day
outside every cycle raises NoCycleError (the run is skipped, logged NO_CYCLE).
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import string
import time
import uuid
from pathlib import Path

import yaml

HERE = Path(__file__).parent
SQL_DIR = Path(os.environ.get("NBA_SQL_DIR", str(Path(__file__).parent / "sql")))
SEVERITY_RANK = {"CRITICAL": 1, "HIGH": 2, "MEDIUM": 3, "LOW": 4}
OPS = {
    "==": lambda v, t: v == t,
    ">=": lambda v, t: v >= t,
    ">": lambda v, t: v > t,
    "<=": lambda v, t: v <= t,
}
# Every metric a rule may use: extract columns + derived values.
EXTRACT_COLUMNS = {
    "carre_code", "carre_name", "target", "visits_today", "kids_today",
    "kids_to_date", "refused_today", "refused_to_date",
}
DERIVED = {"coverage_pct", "plan_pct", "coverage_gap_pts", "cycle_day"}
METRICS = EXTRACT_COLUMNS | DERIVED
# Roll-up metrics for a boundary at level L, about its units at a lower level k
# (L < k <= base level):
#   units_l{k}        units at level k under it
#   flagged_l{k}      of those, units with a recommendation today
#   flagged_l{k}_pct  the same as % of units_l{k}
#   again_l{k}        units flagged today AND the day before (any rule)
ROLLUP_METRIC = re.compile(r"^(units|flagged|again)_l(\d+)$|^flagged_l(\d+)_pct$")
# Summed from the base level to every level above it; coverage and gap are recomputed.
SUMS = ("target", "visits_today", "kids_today", "kids_to_date", "refused_today", "refused_to_date")
REQUIRED_RULE_FIELDS = {
    "ruleId", "version", "campaignNumber", "enabled", "severity", "level", "metric",
    "operator", "threshold", "evidenceTemplate", "action",
}
# Boundary levels are not fixed here: how many there are and what each is called come
# from boundary-service (load_boundary_types), which columns exist from ClickHouse
# (level_columns), and the base level from the rules (pick_base_level).


def level_keys(k: int) -> tuple[str, str]:
    """Row keys holding the level-k code and name (any depth: l1_code, l2_code, ...)."""
    return f"l{k}_code", f"l{k}_name"


# The source tables name level columns level_one_code, level_two_code ...; the words are
# the data platform's naming, matched against the columns the table really has.
_ORDINALS = ("one two three four five six seven eight nine ten eleven twelve thirteen fourteen "
             "fifteen sixteen seventeen eighteen nineteen twenty").split()
# supervisor_recommendation stores one code column per level, level_one_code ..
# level_nine_code (the same names and depth as the ClickHouse source tables).
TABLE_LEVELS = 9
LEVEL_CODE_COLUMNS = [f"level_{w}_code" for w in _ORDINALS[:TABLE_LEVELS]]


def _rollup_level(name: str) -> int | None:
    """Lower level k a roll-up metric is about, or None if `name` is not one."""
    m = ROLLUP_METRIC.match(name)
    return int(m.group(2) or m.group(3)) if m else None


class ConfigError(Exception):
    """Bad campaign config or rule record: retrying will not help."""


class NoCycleError(Exception):
    """The day is outside every cycle window: nothing to evaluate."""


# ---------------------------------------------------------------- connections
def clickhouse_client():
    import clickhouse_connect

    return clickhouse_connect.get_client(
        host=os.environ.get("CH_HOST", "clickhouse.hack.digit.org"),
        port=int(os.environ.get("CH_PORT", "443")),
        secure=os.environ.get("CH_SECURE", "true").lower() == "true",
        database=os.environ.get("CH_DATABASE", "analytics"),
        username=os.environ["CH_USER"],
        password=os.environ.get("CH_PASSWORD", ""),
        settings={"max_execution_time": 120},
    )


def pg_conn():
    import psycopg2

    return psycopg2.connect(os.environ["NBA_PG_DSN"])


def pg_exec(sql: str, params=None, fetch: bool = False):
    conn = pg_conn()
    try:
        with conn, conn.cursor() as cur:
            cur.execute(sql, params)
            return cur.fetchall() if fetch else None
    finally:
        conn.close()


def ensure_schema():
    pg_exec((SQL_DIR / "schema.sql").read_text())


# ---------------------------------------------------------------- 1. resolve
def load_campaign(tenant_id: str) -> dict:
    campaigns = yaml.safe_load((HERE / "campaign.yaml").read_text())["campaigns"]
    matches = [c for c in campaigns if c["tenant_id"] == tenant_id]
    if not matches:
        raise ConfigError(f"No campaign for tenant '{tenant_id}' in campaign.yaml")
    c = matches[0]
    for key in ("campaign_number", "utc_offset_minutes", "meeting_time_local",
                "planned_days_per_cycle", "cycle_days_with_mopup", "cycles"):
        if key not in c:
            raise ConfigError(f"campaign.yaml ({tenant_id}): '{key}' is missing")
    if not 0 < c["planned_days_per_cycle"] <= c["cycle_days_with_mopup"]:
        raise ConfigError(
            f"campaign.yaml ({tenant_id}): planned_days_per_cycle must be > 0 and "
            f"<= cycle_days_with_mopup (got {c['planned_days_per_cycle']}, {c['cycle_days_with_mopup']})"
        )
    return c


def local_today(campaign: dict, run_time_utc: dt.datetime) -> dt.date:
    return (run_time_utc + dt.timedelta(minutes=campaign["utc_offset_minutes"])).date()


def cycle_for_day(campaign: dict, day: dt.date):
    """(cycle_index, cycle_day) when `day` is inside a cycle window, else NoCycleError."""
    span = campaign["cycle_days_with_mopup"]
    for idx, start in campaign["cycles"].items():
        start_d = dt.date.fromisoformat(str(start))
        if start_d <= day < start_d + dt.timedelta(days=span):
            return int(idx), (day - start_d).days + 1
    raise NoCycleError(
        f"{day} is outside every cycle of {campaign['campaign_number']} "
        f"(each cycle = {span} days from its start date in campaign.yaml)"
    )


def resolve_run(tenant_id: str, campaign_day: str | None, run_time_utc: dt.datetime) -> dict:
    """Which day to evaluate: the given day, else the configured replay day,
    else today in the campaign's local time."""
    campaign = load_campaign(tenant_id)
    if campaign_day:
        day = dt.date.fromisoformat(campaign_day)
        source = "requested"
    elif campaign.get("replay_day"):
        day = dt.date.fromisoformat(str(campaign["replay_day"]))
        source = "replay_day (snapshot data)"
    else:
        day = local_today(campaign, run_time_utc)
        source = "today (local time)"

    run_id = f"{tenant_id}-{day}-{uuid.uuid4().hex[:8]}"
    ensure_schema()
    pg_exec(
        "INSERT INTO nba_run_log (run_id, tenant_id, campaign_number, campaign_day, rules_version, status)"
        " VALUES (%s,%s,%s,%s,'pending','RUNNING')",
        (run_id, tenant_id, campaign["campaign_number"], day),
    )
    try:
        cycle_index, cycle_day = cycle_for_day(campaign, day)
    except NoCycleError as exc:
        pg_exec(
            "UPDATE nba_run_log SET status='NO_CYCLE', finished_at=now(), error=%s WHERE run_id=%s",
            (str(exc), run_id),
        )
        raise
    return {
        "run_id": run_id, "tenant_id": tenant_id, "campaign_number": campaign["campaign_number"],
        "day": day.isoformat(), "day_source": source, "cycle": cycle_index, "cycle_day": cycle_day,
    }


# ---------------------------------------------------------------- 2. rules
def validate_rule(rec: dict):
    rid = rec.get("ruleId", "<no ruleId>")
    missing = REQUIRED_RULE_FIELDS - rec.keys()
    if missing:
        raise ConfigError(f"MDMS rule {rid}: missing fields {sorted(missing)}")
    level = rec["level"]
    if not isinstance(level, int) or level < 1:
        raise ConfigError(f"MDMS rule {rid}: level must be a whole number from 1, got {level!r}")

    def known(name: str) -> bool:
        k = _rollup_level(name)
        return name in METRICS if k is None else k > level  # roll-ups only look at lower levels

    if not known(rec["metric"]):
        raise ConfigError(
            f"MDMS rule {rid}: unknown metric '{rec['metric']}' at level {level} (known: {sorted(METRICS)},"
            f" plus units_l<k>, flagged_l<k>, flagged_l<k>_pct, again_l<k> for a lower level k)")
    if rec["operator"] not in OPS:
        raise ConfigError(f"MDMS rule {rid}: unknown operator '{rec['operator']}' (known: {sorted(OPS)})")
    if rec["severity"] not in SEVERITY_RANK:
        raise ConfigError(f"MDMS rule {rid}: unknown severity '{rec['severity']}'")
    fields = {f for _, f, _, _ in string.Formatter().parse(rec["evidenceTemplate"]) if f}
    unknown = {f for f in fields if f != "threshold" and not known(f)}
    if unknown:
        raise ConfigError(f"MDMS rule {rid}: evidenceTemplate uses unknown fields {sorted(unknown)}")


def platform_url(name: str) -> str:
    """HCM address from the settings, never from the code. BOUNDARY_URL is only needed when it differs from HCM_URL."""
    url = os.environ.get(name) or os.environ.get("HCM_URL")
    if not url:
        raise ConfigError("HCM_URL is not set: the address of HCM")
    return url.rstrip("/")


def load_rules(campaign_number: str) -> list[dict]:
    """Active rules from MDMS v2; a record for this campaign overrides the '*' record
    of the same ruleId. No rules in the code: none in MDMS -> ConfigError."""
    import requests

    base = platform_url("HCM_URL")
    tenant = os.environ.get("MDMS_TENANT", "kb")
    schema = os.environ.get("MDMS_RULES_SCHEMA", "HCM-SUPERVISOR-NBA.rules")
    body = {"RequestInfo": {"apiId": "supervisor-nba"},
            "MdmsCriteria": {"tenantId": tenant, "schemaCode": schema, "isActive": True, "limit": 500}}
    resp = requests.post(f"{base}/mdms-v2/v2/_search", json=body, timeout=30)
    resp.raise_for_status()
    records = [m["data"] for m in resp.json().get("mdms", []) if m.get("isActive", True)]
    return choose_rules(records, campaign_number, source=f"MDMS {schema} (tenant {tenant})")


def choose_rules(records: list[dict], campaign_number: str, source: str) -> list[dict]:
    chosen: dict[str, dict] = {}
    for rec in records:
        validate_rule(rec)
        if rec["campaignNumber"] not in ("*", campaign_number):
            continue
        cur = chosen.get(rec["ruleId"])
        if cur is None or (cur["campaignNumber"] == "*" and rec["campaignNumber"] != "*"):
            chosen[rec["ruleId"]] = rec
    if not chosen:
        raise ConfigError(f"No active rules in {source} for campaign {campaign_number}")
    return sorted(chosen.values(), key=lambda r: r["ruleId"])


def pick_base_level(rules: list[dict]) -> int:
    """The level the numbers are built from = the lowest level any enabled rule uses
    (5 = Health Facility today). The rule authors decide it in MDMS, not the code."""
    levels = [r["level"] for r in rules if r.get("enabled", True)]
    if not levels:
        raise ConfigError("No enabled rules: nothing decides the base level")
    return max(levels)


def campaign_hierarchy_type(run: dict) -> str:
    """The boundary hierarchy the campaign was set up with, from its own target data."""
    res = clickhouse_client().query(
        "SELECT any(hierarchy_type) FROM analytics.dm_targets_base"
        " WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String}",
        parameters={"tenant": run["tenant_id"], "campaign": run["campaign_number"]})
    htype = res.result_rows[0][0] if res.result_rows else ""
    if not htype:
        raise ConfigError(f"No hierarchy_type for campaign {run['campaign_number']} in dm_targets_base")
    return htype


def load_boundary_types(hierarchy_type: str) -> dict[int, str]:
    """{level: boundary type} from boundary-service's hierarchy definition, e.g.
    {1: 'Country', 2: 'State', 3: 'LGA', 4: 'Ward', 5: 'Health Facility', 6: 'Community'}.
    Looked up in the same tenant as the MDMS rules (MDMS_TENANT)."""
    import requests

    token = os.environ.get("HCM_AUTH_TOKEN")
    if not token:
        raise ConfigError("HCM_AUTH_TOKEN is not set: boundary-service needs a token to read the hierarchy")
    base = platform_url("BOUNDARY_URL")
    tenant, htype = os.environ.get("MDMS_TENANT", "kb"), hierarchy_type
    body = {"RequestInfo": {"apiId": "supervisor-nba", "authToken": token},
            "BoundaryTypeHierarchySearchCriteria": {"tenantId": tenant, "hierarchyType": htype,
                                                    "limit": 10, "offset": 0}}
    resp = requests.post(f"{base}/boundary-service/boundary-hierarchy-definition/_search", json=body, timeout=30)
    if resp.status_code in (401, 403):
        raise ConfigError(f"boundary-service refused the token ({resp.status_code}): renew HCM_AUTH_TOKEN")
    resp.raise_for_status()
    defs = [h for h in resp.json().get("BoundaryHierarchy", []) if h.get("hierarchyType") == htype]
    if not defs:
        raise ConfigError(f"No boundary hierarchy '{htype}' for tenant {tenant} in boundary-service")
    types = [x["boundaryType"] for x in defs[0].get("boundaryHierarchy", [])]
    if not types:
        raise ConfigError(f"Hierarchy {htype} for tenant {tenant} has no levels")
    return {i: t for i, t in enumerate(types, start=1)}


def check_levels(rules: list[dict], boundary_types: dict[int, str], base_level: int):
    """Every enabled rule must sit on a level of the hierarchy, at or above the base
    level, and roll-up metrics may only look down to the base level."""
    if base_level > TABLE_LEVELS:
        raise ConfigError(f"base_level {base_level} is deeper than the {TABLE_LEVELS} level"
                          " columns of supervisor_recommendation")
    if base_level not in boundary_types:
        raise ConfigError(f"base_level {base_level} is not in the hierarchy (levels {sorted(boundary_types)})")
    for r in rules:
        if not r.get("enabled", True):
            continue
        if r["level"] not in boundary_types or r["level"] > base_level:
            raise ConfigError(
                f"MDMS rule {r['ruleId']}: level {r['level']} is not a level from 1 to the base level "
                f"{base_level} ({boundary_types.get(base_level)})")
        fields = [r["metric"]] + [f for _, f, _, _ in string.Formatter().parse(r["evidenceTemplate"]) if f]
        for f in fields:
            k = _rollup_level(f)
            if k is not None and k > base_level:
                raise ConfigError(f"MDMS rule {r['ruleId']}: '{f}' looks below the base level {base_level}")


# ---------------------------------------------------------------- 3. extract
def level_columns(client) -> dict[int, str]:
    """{level: column} for the level columns the source tables really have, e.g.
    {1: 'level_one_code', ..., 9: 'level_nine_code'}. Read from ClickHouse, not fixed."""
    res = client.query(
        "SELECT name FROM system.columns WHERE database = 'analytics' AND table = {t:String}"
        " AND match(name, '^level_[a-z]+_code$')",
        parameters={"t": "dm_targets_base"})
    have = {r[0] for r in res.result_rows}
    cols = {}
    for k, word in enumerate(_ORDINALS, start=1):
        if f"level_{word}_code" not in have:
            break
        cols[k] = f"level_{word}_code"
    return cols


def extract(run: dict, planned_days: int, base_level: int = 5) -> list[dict]:
    client = clickhouse_client()
    cols = level_columns(client)
    missing = [k for k in range(1, base_level + 1) if k not in cols]
    if missing:
        raise ConfigError(f"ClickHouse dm_targets_base has no column for level(s) {missing}"
                          f" (it has levels {sorted(cols)})")
    # Column names come from system.columns above (never user input); values are parameters.
    ancestors = ",\n           ".join(f"any({cols[k]}) AS l{k}_code" for k in range(1, base_level)) or "1 AS no_ancestors"
    sql = ((SQL_DIR / "extract_carre_day.sql").read_text()
           .replace("{base_col}", cols[base_level]).replace("{base_level}", str(int(base_level)))
           .replace("{ancestor_cols}", ancestors))
    params = {"tenant": run["tenant_id"], "campaign": run["campaign_number"],
              "day": dt.date.fromisoformat(run["day"]), "cycle": run["cycle"]}
    res = client.query(sql, parameters=params)
    rows = [dict(zip(res.column_names, row)) for row in res.result_rows]
    base_code, base_name = level_keys(base_level)
    above = range(1, base_level)
    # Names of the levels above the base, one small lookup (not a join per level).
    codes = sorted({r.get(level_keys(lv)[0]) or "" for r in rows for lv in above} - {""})
    names = {}
    if codes:
        res = client.query((SQL_DIR / "boundary_names.sql").read_text(), parameters={"codes": codes})
        names = dict(res.result_rows)
    for r in rows:
        r["target"] = float(r["target"] or 0)
        r[base_code], r[base_name] = r["carre_code"], r["carre_name"]
        for lv in above:
            code_key, name_key = level_keys(lv)
            r[code_key] = r.get(code_key) or ""
            r[name_key] = names.get(r[code_key], r[code_key])
        add_derived(r, run["cycle_day"], planned_days)
    return rows


def add_derived(row: dict, cycle_day: int, planned_days: int):
    target = row["target"]
    row["coverage_pct"] = round(100.0 * row["kids_to_date"] / target, 1) if target else None
    row["plan_pct"] = round(100.0 * min(cycle_day, planned_days) / planned_days, 1)
    row["coverage_gap_pts"] = (
        round(row["plan_pct"] - row["coverage_pct"], 1) if row["coverage_pct"] is not None else None
    )
    row["cycle_day"] = cycle_day


# ---------------------------------------------------------------- 4. evaluate
def boundary_path(row: dict, level: int) -> str:
    """Codes from level 1 down to the row's own level, e.g. '/NAT/ST/D1/W1/'. Any depth.
    Drill-down: boundary_path LIKE '%/<my code>/%' = my row and every row below it."""
    codes = [row.get(level_keys(k)[0]) for k in range(1, level + 1)]
    return "/" + "/".join(c for c in codes if c) + "/"


def level_codes(row: dict, level: int) -> dict:
    """level_one_code .. level_nine_code for a row at `level`: its own code and its
    parents'; levels below it are None."""
    return {col: (row.get(level_keys(k)[0]) or None) if k <= level else None
            for k, col in enumerate(LEVEL_CODE_COLUMNS, start=1)}


def level_units(rows: list[dict], level: int, base_level: int = 5) -> list[dict]:
    """The boundaries at `level`, each with the numbers the rules use.
    Base level = the extract rows; levels above = sums of their base rows, so every
    level adds up to the same campaign total."""
    code_key, name_key = level_keys(level)
    parent_key = level_keys(level - 1)[0] if level > 1 else None
    groups: dict[str, list[dict]] = {}
    for r in rows:
        if r.get(code_key):
            groups.setdefault(r[code_key], []).append(r)
    units = []
    for code, members in groups.items():
        first = members[0]
        if level == base_level:
            unit = dict(first)
        else:
            unit = {k: sum(m[k] for m in members) for k in SUMS}
            unit["target"] = float(unit["target"])
            unit["plan_pct"], unit["cycle_day"] = first["plan_pct"], first["cycle_day"]
            t = unit["target"]
            unit["coverage_pct"] = round(100.0 * unit["kids_to_date"] / t, 1) if t else None
            unit["coverage_gap_pts"] = (round(unit["plan_pct"] - unit["coverage_pct"], 1)
                                        if unit["coverage_pct"] is not None else None)
        unit.update(code=code, name=first.get(name_key) or code, level=level,
                    parent_code=first.get(parent_key, "") if parent_key else "", members=members)
        units.append(unit)
    return units


def evaluate(rows: list[dict], rules: list[dict], yesterday: set | None = None,
             base_level: int = 5, boundary_types: dict[int, str] | None = None) -> list[dict]:
    """Rules run at their own level, from the base level up, so a level can count what
    was flagged below it (flagged_l5_pct, again_l5 ...). `yesterday` = (boundary_code,
    rule_id) pairs flagged the day before, for the again_l<k> metrics. `boundary_types`
    (from boundary-service) names each level on the rows, e.g. 'LGA'."""
    types = boundary_types or {}
    if types:
        check_levels(rules, types, base_level)
    active = [r for r in rules if r.get("enabled", True)]
    flagged_before = {code for code, _ in (yesterday or set())}
    flagged: dict[int, set] = {lv: set() for lv in range(1, base_level + 1)}
    out = []
    for level in sorted({r["level"] for r in active}, reverse=True):
        units = level_units(rows, level, base_level)
        if level < base_level:
            for u in units:
                for k in range(level + 1, base_level + 1):
                    below = {m.get(level_keys(k)[0]) or "" for m in u["members"]} - {""}
                    hit = below & flagged[k]
                    u[f"units_l{k}"] = len(below)
                    u[f"flagged_l{k}"] = len(hit)
                    u[f"flagged_l{k}_pct"] = round(100.0 * len(hit) / len(below), 1) if below else None
                    u[f"again_l{k}"] = len(hit & flagged_before)
        for rule in (r for r in active if r["level"] == level):
            threshold, op = rule["threshold"], OPS[rule["operator"]]
            for u in units:
                value = u.get(rule["metric"])
                if value is None or not op(value, threshold):
                    continue
                flagged[level].add(u["code"])
                fields = {k: v for k, v in u.items() if k != "members"}
                out.append({
                    "boundary_path": boundary_path(u["members"][0], level),
                    **level_codes(u["members"][0], level),
                    "boundary_code": u["code"], "boundary_level": level,
                    "boundary_type": types.get(level),
                    "parent_boundary_code": u["parent_code"], "boundary_name": u["name"],
                    "rule_id": rule["ruleId"], "rule_version": rule["version"],
                    "severity": rule["severity"], "severity_rank": SEVERITY_RANK[rule["severity"]],
                    "metric_value": value, "threshold": threshold,
                    "evidence": rule["evidenceTemplate"].format(threshold=threshold, **fields),
                    "action": rule["action"],
                    "ai_message": None, "ai_model": None,  # set only by the optional Claude step
                })
    return out


# ---------------------------------------------------------------- 5. store
def sink() -> str:
    """Where recommendations go: 'postgres' (direct write) or 'kafka' (topic -> persister)."""
    value = os.environ.get("NBA_SINK", "postgres").lower()
    if value not in ("postgres", "kafka"):
        raise ConfigError(f"NBA_SINK must be 'postgres' or 'kafka', got '{value}'")
    return value


def _yesterday(cur, run: dict, day: dt.date):
    cur.execute(
        "SELECT DISTINCT boundary_code, rule_id FROM supervisor_recommendation"
        " WHERE tenant_id=%s AND campaign_number=%s AND campaign_day=%s",
        (run["tenant_id"], run["campaign_number"], day - dt.timedelta(days=1)),
    )
    yesterday = set(cur.fetchall())
    return yesterday, bool(yesterday) or _previous_day_ran(cur, run, day)


def read_yesterday(run: dict) -> set:
    """(boundary_code, rule_id) pairs flagged the day before. Read only."""
    conn = pg_conn()
    try:
        with conn.cursor() as cur:
            yesterday, _ = _yesterday(cur, run, dt.date.fromisoformat(run["day"]))
        conn.rollback()
    finally:
        conn.close()
    return yesterday


def publish(run: dict, rules: list[dict], recos: list[dict], boundary_level: int) -> dict:
    """Send ONE message for the run to Kafka; the persister writes it to Postgres
    (persister/supervisor-nba-persister.yml). The engine does not write here: it only
    READS yesterday's flags; the recommendations and rules_version go in the message."""
    from confluent_kafka import Producer

    day = dt.date.fromisoformat(run["day"])
    version = ",".join(f"{r['ruleId']}:{r['version']}" for r in rules)
    conn = pg_conn()
    try:
        with conn.cursor() as cur:
            yesterday, previous_day_run = _yesterday(cur, run, day)
        conn.rollback()  # read only
    finally:
        conn.close()

    message = {
        "RequestInfo": {"apiId": "supervisor-nba", "ts": int(dt.datetime.now(dt.timezone.utc).timestamp() * 1000)},
        "run": {"run_id": run["run_id"], "tenant_id": run["tenant_id"],
                "campaign_number": run["campaign_number"], "campaign_day": run["day"],
                "boundary_level": boundary_level, "rules_version": version},
        "rules": [{"ruleId": r["ruleId"], "version": r["version"]} for r in rules],
        "recommendations": [
            {**x, "flagged_previous_day": (x["boundary_code"], x["rule_id"]) in yesterday} for x in recos
        ],
    }
    topic = os.environ.get("NBA_KAFKA_TOPIC", "save-supervisor-recommendation")
    errors = []
    producer = Producer({"bootstrap.servers": os.environ["KAFKA_BOOTSTRAP"], "acks": "all",
                         "enable.idempotence": True, "message.max.bytes": 10_000_000})
    producer.produce(topic, key=f"{run['tenant_id']}|{run['campaign_number']}|{run['day']}",
                     value=json.dumps(message, default=str),
                     on_delivery=lambda err, _m: err and errors.append(str(err)))
    left = producer.flush(30)
    if left or errors:
        raise RuntimeError(f"Kafka publish to {topic} failed: {errors or f'{left} message(s) not delivered'}")
    return {"stored": len(recos), "rules_version": version, "previous_day_run": previous_day_run,
            "sink": "kafka", "topic": topic}


def wait_persisted(run_id: str, expected: int, timeout_s: int = 120):
    """With Kafka the rows land asynchronously: wait until the persister has written them."""
    deadline = time.monotonic() + timeout_s
    while True:
        (n,), = pg_exec("SELECT count(*) FROM supervisor_recommendation WHERE run_id=%s", (run_id,), fetch=True)
        if n == expected:
            return n
        if time.monotonic() > deadline:
            raise RuntimeError(f"persister wrote {n} of {expected} rows for run {run_id} within {timeout_s}s")
        time.sleep(2)


def store(run: dict, rules: list[dict], recos: list[dict], boundary_level: int) -> dict:
    from psycopg2.extras import execute_values

    day = dt.date.fromisoformat(run["day"])
    version = ",".join(f"{r['ruleId']}:{r['version']}" for r in rules)
    conn = pg_conn()
    try:
        with conn, conn.cursor() as cur:
            # Rerun with the same rule versions replaces only those rows; older versions stay.
            for r in rules:
                cur.execute(
                    "DELETE FROM supervisor_recommendation WHERE tenant_id=%s AND campaign_number=%s"
                    " AND campaign_day=%s AND rule_id=%s AND rule_version=%s",
                    (run["tenant_id"], run["campaign_number"], day, r["ruleId"], r["version"]),
                )
            yesterday, previous_day_run = _yesterday(cur, run, day)
            execute_values(
                cur,
                "INSERT INTO supervisor_recommendation (tenant_id, campaign_number, boundary_code,"
                " boundary_level, parent_boundary_code, boundary_name, campaign_day, rule_id,"
                " rule_version, severity, severity_rank, metric_value, threshold, evidence, action,"
                " flagged_previous_day, run_id, ai_message, ai_model, boundary_path, boundary_type, "
                + ", ".join(LEVEL_CODE_COLUMNS) + ") VALUES %s",
                [(
                    run["tenant_id"], run["campaign_number"], x["boundary_code"],
                    x.get("boundary_level", boundary_level),
                    x["parent_boundary_code"], x["boundary_name"], day, x["rule_id"], x["rule_version"],
                    x["severity"], x["severity_rank"], x["metric_value"], x["threshold"],
                    x["evidence"], x["action"], (x["boundary_code"], x["rule_id"]) in yesterday,
                    run["run_id"], x.get("ai_message"), x.get("ai_model"),
                    x.get("boundary_path"),
                    x.get("boundary_type"),
                    *(x.get(c) for c in LEVEL_CODE_COLUMNS),
                ) for x in recos],
            )
            cur.execute("UPDATE nba_run_log SET rules_version=%s WHERE run_id=%s", (version, run["run_id"]))
    finally:
        conn.close()
    return {"stored": len(recos), "rules_version": version, "previous_day_run": previous_day_run,
            "sink": "postgres"}


def _previous_day_ran(cur, run: dict, day: dt.date) -> bool:
    cur.execute(
        "SELECT 1 FROM nba_run_log WHERE tenant_id=%s AND campaign_number=%s AND campaign_day=%s"
        " AND status='SUCCESS' LIMIT 1",
        (run["tenant_id"], run["campaign_number"], day - dt.timedelta(days=1)),
    )
    return cur.fetchone() is not None


# ---------------------------------------------------------------- 6. ready
def mark_ready(run: dict, carre_rows: int, stored: dict, meeting_time_local: str, utc_offset_minutes: int):
    hh, mm = (int(x) for x in meeting_time_local.split(":"))
    note = None
    if run["cycle_day"] > 1 and not stored["previous_day_run"]:
        note = "previous campaign day not run: 'flagged yesterday' unknown"
    pg_exec(
        "UPDATE nba_run_log SET status='SUCCESS', finished_at=now(), carre_rows=%s, recommendations=%s,"
        " ready_before_meeting = ((now() AT TIME ZONE 'UTC') + make_interval(mins => %s))::time <= make_time(%s, %s, 0),"
        " note=%s WHERE run_id=%s",
        (carre_rows, stored["stored"], utc_offset_minutes, hh, mm, note, run["run_id"]),
    )


def mark_failed(run_id: str, step: str, error: str):
    pg_exec(
        "UPDATE nba_run_log SET status='FAILED', finished_at=now(), error=%s WHERE run_id=%s AND status='RUNNING'",
        (f"{step}: {error}"[:2000], run_id),
    )
