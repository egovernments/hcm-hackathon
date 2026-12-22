"""The children list: one row per child and dose. Rows go to the user only, never to the AI."""
from datetime import date

from . import clickhouse, config, report
from .catalog import AREA_LEVELS, CHILD_BY_KEY, code_column
from .clickhouse import quote_list
from .spec import ReportSpec

ROW_LIMIT = 5000
AREAS = ("country", "state", "lga", "ward", "health_facility", "community")
TASKS = "analytics.project_task_entity"


def _field(name: str) -> str:
    """A value from the task's additional_details list of {key, value} pairs."""
    return (
        "JSONExtractString(arrayFirst(x -> JSONExtractString(x, 'key') = '" + name + "',"
        " JSONExtractArrayRaw(additional_details, 'fields')), 'value')"
    )


def resolve(spec: ReportSpec) -> tuple[ReportSpec, list[str]]:
    notes = ["One row per child and dose."]
    if spec.last_days:
        last = date.fromisoformat(str(report.campaign_info()["last_date"]))
        start = date.fromordinal(last.toordinal() - spec.last_days + 1)
        spec = ReportSpec.model_validate({**spec.model_dump(mode="json"), "date_from": str(start), "date_to": str(last)})
        notes.append(f"'Last {spec.last_days} days' counts back from the latest delivery date, {last}.")
    if not config.SHOW_PERSONAL_DATA and any(CHILD_BY_KEY[c].sensitivity == "restricted" for c in spec.columns):
        notes.append("Personal details are masked on this server.")
    return spec, notes


def where(spec: ReportSpec, area_codes: list[list[str]]) -> tuple[str, dict]:
    params = report._base_params()
    sql = report.BASE + " AND delivered_to = 'INDIVIDUAL'"
    if spec.date_from:
        sql += " AND task_dates >= {date_from:Date32}"
        params["date_from"] = str(spec.date_from)
    if spec.date_to:
        sql += " AND task_dates <= {date_to:Date32}"
        params["date_to"] = str(spec.date_to)
    for i, (area, codes) in enumerate(zip(spec.area_filters, area_codes)):
        sql += f" AND {code_column(AREA_LEVELS[area.level])} IN {{area{i}:Array(String)}}"
        params[f"area{i}"] = codes
    if spec.cycles:
        sql += f" AND toUInt8OrZero({_field('cycleIndex')}) IN ({','.join(str(int(c)) for c in spec.cycles)})"
    return sql, params


def _codes(spec: ReportSpec) -> list[list[str]]:
    return [report._area_codes(f.level, f.names) for f in spec.area_filters]


def estimate_rows(spec: ReportSpec) -> int:
    sql, params = where(spec, _codes(spec))
    return int(clickhouse.query(f"SELECT uniqExact(id) AS n FROM {TASKS} WHERE {sql}", params)[0]["n"])


def explain(spec: ReportSpec) -> list[str]:
    lines = [f"Columns: {', '.join(CHILD_BY_KEY[k].label for k in spec.columns)}."]
    if spec.cycles:
        lines.append(f"Cycles: {', '.join(map(str, spec.cycles))}.")
    lines += [f"Only {f.level.replace('_', ' ')}: {', '.join(f.names)}." for f in spec.area_filters]
    if spec.date_from or spec.date_to:
        lines.append(f"Dates: {spec.date_from or 'start'} to {spec.date_to or 'latest'}.")
    return lines


def sample_rows(columns: list[str], count: int = 3) -> list[dict]:
    fake = {"date": "2000-01-01", "cycle": 1, "dose": 1, "product": "Sample product", "status": "Sample status",
            "quantity": 1, "gender": "Sample", "age_months": 24, "latitude": 0.0, "longitude": 0.0}
    return [{k: fake.get(k, f"Sample {CHILD_BY_KEY[k].label} {'ABC'[i]}") for k in columns} for i in range(count)]


def mask(key: str, value):
    if value in (None, ""):
        return value
    if key in ("latitude", "longitude"):
        return "hidden"
    text = str(value)
    if key in ("beneficiary_id", "username"):
        return "***" + text[-3:]
    return " ".join(word[0] + "***" for word in text.split())


def _people(refs: set[str], params: dict) -> dict[str, dict]:
    if not refs:
        return {}
    rows = clickhouse.query(
        "SELECT client_reference_id AS ref, any(individual_id) AS beneficiary_id,"
        " any(trimBoth(concat(given_name, ' ', family_name))) AS name, toString(any(date_of_birth)) AS dob"
        " FROM analytics.stg_individual WHERE tenant_id = {tenant:String}"
        f" AND client_reference_id IN {quote_list(refs)} GROUP BY client_reference_id",
        params,
    )
    return {r["ref"]: r for r in rows}


def _household_heads(children: set[str], params: dict) -> dict[str, str]:
    """Child reference -> reference of the head of that child's household."""
    if not children:
        return {}
    members = clickhouse.query(
        "SELECT DISTINCT individual_client_reference_id AS child, household_client_reference_id AS household"
        f" FROM analytics.household_member_entity WHERE {report.BASE}"
        f" AND individual_client_reference_id IN {quote_list(children)} AND household_client_reference_id != ''",
        params,
    )
    if not members:
        return {}
    heads = clickhouse.query(
        "SELECT household_client_reference_id AS household, any(individual_client_reference_id) AS head"
        f" FROM analytics.household_member_entity WHERE {report.BASE} AND is_head_of_household AND NOT is_deleted"
        f" AND household_client_reference_id IN {quote_list({m['household'] for m in members})}"
        " GROUP BY household_client_reference_id",
        params,
    )
    by_household = {h["household"]: h["head"] for h in heads}
    return {m["child"]: by_household.get(m["household"], "") for m in members}


def _area_names(codes: set[str], params: dict) -> dict[str, str]:
    if not codes:
        return {}
    rows = clickhouse.query(
        "SELECT code, any(value) AS name FROM analytics.boundary_hierarchy_localization_dim"
        " WHERE tenant_id = {tenant:String} AND locale = {locale:String}"
        f" AND code IN {quote_list(codes)} GROUP BY code",
        params,
    )
    return {r["code"]: r["name"] for r in rows}


def _age_months(dob: str, on: str):
    if not dob or dob <= "1901":
        return None
    born, day = date.fromisoformat(dob[:10]), date.fromisoformat(on[:10])
    return max(0, (day.year - born.year) * 12 + day.month - born.month - (day.day < born.day))


def run(spec: ReportSpec) -> dict:
    spec, notes = resolve(spec)
    condition, params = where(spec, _codes(spec))
    area_selects = "".join(f" {code_column(AREA_LEVELS[a])} AS {a}," for a in AREAS)
    sql = (
        f"SELECT id, individual_id AS child,{area_selects} toString(task_dates) AS date,\n"
        f"    toUInt8OrZero({_field('cycleIndex')}) AS cycle, toUInt8OrZero({_field('doseIndex')}) AS dose,\n"
        f"    {_field('gender')} AS gender, product_name AS product, administration_status AS status,\n"
        "    quantity, user_name AS username, name_of_user, latitude, longitude\n"
        f"FROM {TASKS}\nWHERE {condition}\n"
        f"ORDER BY date, id, last_modified_time DESC\nLIMIT 1 BY id\nLIMIT {ROW_LIMIT + 1}"
    )
    tasks = clickhouse.query(sql, params)
    truncated = len(tasks) > ROW_LIMIT
    tasks = tasks[:ROW_LIMIT]

    wanted = set(spec.columns)
    children = {t["child"] for t in tasks if t["child"]}
    heads = _household_heads(children, params) if "household_head" in wanted else {}
    refs = set()
    if wanted & {"child_name", "beneficiary_id", "age_months"}:
        refs |= children
    refs |= {h for h in heads.values() if h}
    people = _people(refs, params)
    names = _area_names({t[a] for t in tasks for a in AREAS if a in wanted and t[a]}, params)

    rows = []
    for t in tasks:
        child = people.get(t["child"], {})
        row = {**t, "child_name": child.get("name"), "beneficiary_id": child.get("beneficiary_id"),
               "age_months": _age_months(child.get("dob", ""), t["date"]),
               "household_head": people.get(heads.get(t["child"], ""), {}).get("name")}
        for a in AREAS:
            row[a] = names.get(t[a], t[a])
        out = {k: row[k] for k in spec.columns}
        if not config.SHOW_PERSONAL_DATA:
            out = {k: mask(k, v) if CHILD_BY_KEY[k].sensitivity == "restricted" else v for k, v in out.items()}
        rows.append(out)
    for s in reversed(spec.sort):
        if s.key in wanted:
            rows.sort(key=lambda r: (r[s.key] is None, r[s.key] if r[s.key] is not None else 0), reverse=s.dir == "desc")
    if truncated:
        notes.append(f"Only the first {ROW_LIMIT} rows are shown. Narrow by date or area.")
    return {
        "title": spec.title,
        "columns": [{"key": k, "label": CHILD_BY_KEY[k].label} for k in spec.columns],
        "rows": rows,
        "spec": spec.model_dump(mode="json"),
        "logic": explain(spec) + notes,
        "sql": sql + "\n\n-- Names, household heads and area names are then looked up for these rows only.",
        "params": {k: v for k, v in params.items() if k not in ("tenant", "campaign")},
    }
