"""SPAQ stock in hand, to date, for health facilities or for users.

Stock is linked to the campaign through its project: a stock record can carry a different campaign
number from its project's. A user's administered quantity comes from their successful tasks.
"""

from . import clickhouse, config, report
from .catalog import AREA_LEVELS, DATASETS, PRODUCTS, code_column, mask
from .spec import ReportSpec

ROW_LIMIT = 5000
AREAS = ("country", "state", "lga", "ward")
HOLDERS = {"stock_facility": "Health Facility", "stock_user": "STAFF"}

PRODUCT_LIST = "(" + ", ".join(f"'{name}'" for name in PRODUCTS.values()) + ")"


def records(alias: str = "") -> str:
    """Condition for this campaign's SPAQ dispatches. facility_* is the sender on a dispatch."""
    p = f"{alias}." if alias else ""
    return (
        f"{p}tenant_id = {{tenant:String}} AND {p}event_type = 'DISPATCHED'"
        f" AND {p}product_name IN {PRODUCT_LIST} AND {p}project_id IN"
        " (SELECT project_id FROM analytics.project_entity"
        " WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String})"
    )


LOST = "('LOST_IN_TRANSIT', 'LOST_IN_STORAGE', 'DAMAGED_IN_TRANSIT', 'DAMAGED_IN_STORAGE')"


def _side(own: str, other: str, direction: str) -> str:
    """One end of a stock record, seen as the holder. facility_* sends, transacting_facility_* receives."""
    return f"(s.{own}id, s.{own}name, s.{own}type, s.{other}type, s.{other}name, '{direction}')"


def flow_sql() -> str:
    """Stock quantities per holder and product. Status and entry type live in stock_campaign_field."""
    fields = (
        "SELECT f.id AS id, anyIf(f.value_string, f.key = 'status') AS status,"
        " anyIf(f.value_string, f.key = 'stockEntryType') AS entry\n"
        "    FROM analytics.stock_campaign_field AS f FINAL\n"
        "    WHERE f.tenant_id = {tenant:String} AND f.key IN ('status', 'stockEntryType')\n"
        f"      AND f.id IN (SELECT id FROM analytics.stock_entity WHERE {records()})\n"
        "    GROUP BY f.id"
    )
    codes = ", ".join(f"s.{code_column(AREA_LEVELS[a])} AS {a}" for a in (*AREAS, "health_facility"))
    lost = f"reason IN {LOST}"
    areas = ",\n    ".join(
        # Prefer the records the holder sent: their area is the holder's own.
        f"argMaxIf({a}, direction = 'out', {a} != '') AS {a}_code"
        for a in (*AREAS, "health_facility")
    )
    return f"""SELECT side.1 AS holder, product_name AS product, any(side.2) AS holder_name,
    anyIf(side.5, direction = 'in' AND side.4 = 'Health Facility') AS supplier,
    {areas},
    sumIf(qty, direction = 'in' AND entry = 'ISSUED' AND status = 'ACCEPTED' AND NOT {lost}) AS received,
    sumIf(qty, direction = 'out' AND entry = 'ISSUED' AND status != 'REJECTED' AND NOT {lost}) AS issued,
    sumIf(qty, direction = 'in' AND entry = 'RETURNED' AND status = 'ACCEPTED') AS returned_in,
    sumIf(qty, direction = 'out' AND entry = 'RETURNED' AND status != 'REJECTED') AS returned_out,
    sumIf(qty, direction = 'out' AND status != 'REJECTED' AND {lost}) AS lost,
    sumIf(qty, direction = 'in' AND status = 'IN_TRANSIT' AND NOT {lost}) AS in_transit
FROM (
    SELECT s.product_name AS product_name, s.physical_count AS qty, s.reason AS reason,
        m.status AS status, m.entry AS entry, {codes},
        arrayJoin([{_side("facility_", "transacting_facility_", "out")},
                   {_side("transacting_facility_", "facility_", "in")}]) AS side,
        side.6 AS direction
    FROM analytics.stock_entity AS s FINAL
    LEFT JOIN (
    {fields}
    ) AS m ON m.id = s.id
    WHERE {records("s")}
)
WHERE side.3 = {{holder:String}} AND side.1 != ''
GROUP BY holder, product"""


USED_SQL = (
    "SELECT created_by AS holder, product_name AS product, sum(quantity) AS administered,"
    " any(user_name) AS username, any(name_of_user) AS name_of_user\n"
    "FROM analytics.project_task_entity FINAL\n"
    f"WHERE {report.BASE} AND administration_status = 'ADMINISTRATION_SUCCESS'"
    f" AND product_name IN {PRODUCT_LIST}\n"
    "GROUP BY holder, product"
)


def resolve(spec: ReportSpec) -> tuple[ReportSpec, list[str]]:
    notes = [
        "Balances cover the whole campaign to date. Stock is linked to the campaign through its project.",
        "In transit is stock sent to this holder and not yet accepted. It is in nobody's balance.",
        "Rejected stock never moved and is ignored.",
    ]
    if spec.dataset == "stock_user":
        notes += [
            "In hand = received - returned - passed on - administered - lost or damaged.",
            "Stock is matched to administrations by user ID.",
            "Administered counts successful administrations only; later-day doses and visits are not counted.",
            "Assumed, not yet confirmed: one successful administration uses one unit of stock.",
        ]
        if not config.SHOW_PERSONAL_DATA:
            notes.append("Personal details are masked on this server.")
    else:
        notes += [
            "In hand = received + returned - issued - lost or damaged.",
            "Returned is returns from users, minus returns the facility sent up.",
            "A facility that has only received stock may show no ward, and area filters leave it out.",
        ]
    return spec, notes


def _pivot(flows: list[dict], used: list[dict], is_user: bool) -> list[dict]:
    """One row per holder, with a set of quantities for each product."""
    holders: dict[str, dict] = {}
    short = {name: key for key, name in PRODUCTS.items()}

    def holder(ref: str) -> dict:
        if ref not in holders:
            holders[ref] = {
                "codes": {},
                "facility": "",
                "holder_name": "",
                "username": "",
                "name_of_user": "",
                "totals": {},
            }
        return holders[ref]

    for f in flows:
        h = holder(f["holder"])
        for a in (*AREAS, "health_facility"):
            h["codes"][a] = h["codes"].get(a) or f[f"{a}_code"]
        h["facility"] = h["facility"] or (f["supplier"] if is_user else f["holder_name"])
        h["holder_name"] = h["holder_name"] or f["holder_name"]
        h["totals"].setdefault(short[f["product"]], {}).update(f)
    for u in used:
        h = holder(u["holder"])
        h["username"], h["name_of_user"] = u["username"], u["name_of_user"]
        h["totals"].setdefault(short[u["product"]], {})["administered"] = u["administered"]

    for h in holders.values():
        row = {}
        for key in PRODUCTS:
            t = h["totals"].get(key, {})
            received, issued, lost = (int(t.get(k, 0)) for k in ("received", "issued", "lost"))
            administered = int(t.get("administered", 0))
            returned = int(t.get("returned_out", 0)) - int(t.get("returned_in", 0))
            if is_user:
                in_hand = received - returned - issued - administered - lost
            else:
                returned = -returned
                in_hand = received + returned - issued - lost
            values = {
                "received": received,
                "issued": issued,
                "administered": administered,
                "returned": returned,
                "lost": lost,
                "in_transit": int(t.get("in_transit", 0)),
                "in_hand": in_hand,
            }
            row.update({f"{key}_{name}": value for name, value in values.items()})
        h["row"] = row
    return list(holders.values())


_OPS = {"<": float.__lt__, "<=": float.__le__, ">": float.__gt__, ">=": float.__ge__, "=": float.__eq__}


def run(spec: ReportSpec) -> dict:
    spec, notes = resolve(spec)
    is_user = spec.dataset == "stock_user"
    columns = {c.key: c for c in DATASETS[spec.dataset][1]}
    wanted_areas = [(f.level, set(report._area_codes(f.level, f.names))) for f in spec.area_filters]
    params = {**report._base_params(), "holder": HOLDERS[spec.dataset]}
    sql = flow_sql()
    flows = clickhouse.query(sql, params)
    used = clickhouse.query(USED_SQL, params) if is_user else []

    holders = [
        h for h in _pivot(flows, used, is_user) if all(h["codes"].get(level) in codes for level, codes in wanted_areas)
    ]
    names = report.area_names(
        {h["codes"][a] for h in holders for a in AREAS if a in spec.columns and h["codes"].get(a)}, params
    )

    rows = []
    for h in holders:
        row = dict(h["row"])
        for a in AREAS:
            code = h["codes"].get(a, "")
            row[a] = names.get(code, code)
        row.update(
            health_facility=h["facility"], username=h["username"] or h["holder_name"], name_of_user=h["name_of_user"]
        )
        rows.append(row)
    for f in spec.measure_filters:
        rows = [r for r in rows if _OPS[f.op](float(r[f.key]), float(f.value))]
    default_order = [a for a in (*AREAS, "health_facility", "username") if a in spec.columns]
    for key in reversed(default_order):
        rows.sort(key=lambda r: str(r[key]))
    for s in reversed(spec.sort):
        if s.key in spec.columns:
            rows.sort(key=lambda r: r[s.key], reverse=s.dir == "desc")

    truncated = len(rows) > ROW_LIMIT
    out = []
    for row in rows[:ROW_LIMIT]:
        shown = {k: row[k] for k in spec.columns}
        if not config.SHOW_PERSONAL_DATA:
            shown = {k: mask(k, v) if columns[k].sensitivity == "restricted" else v for k, v in shown.items()}
        out.append(shown)
    if truncated:
        notes.append(f"Only the first {ROW_LIMIT} rows are shown. Narrow by area.")
    if any(row[f"{p}_in_hand"] < 0 for row in rows for p in PRODUCTS):
        notes.append("Some balances are below zero: more was used or sent than was recorded as received.")
    if is_user:
        sql += "\n\n-- Administered per user:\n" + USED_SQL
    return {
        "title": spec.title,
        "columns": [{"key": k, "label": columns[k].label} for k in spec.columns],
        "rows": out,
        "spec": spec.model_dump(mode="json"),
        "logic": explain(spec) + notes,
        "sql": sql,
        "params": {"holder": params["holder"]},
    }


def explain(spec: ReportSpec) -> list[str]:
    columns = {c.key: c for c in DATASETS[spec.dataset][1]}
    lines = [f"Columns: {', '.join(columns[k].label for k in spec.columns)}."]
    lines += [f"Only {f.level.replace('_', ' ')}: {', '.join(f.names)}." for f in spec.area_filters]
    lines += [f"Only rows where {columns[f.key].label} {f.op} {f.value:g}." for f in spec.measure_filters]
    return lines


def estimate_rows(spec: ReportSpec) -> int:
    """Holders in the campaign. Area and quantity filters only reduce it."""
    return int(
        clickhouse.query(
            "SELECT uniqExact(side.1) AS n FROM (SELECT arrayJoin([(facility_id, facility_type),"
            " (transacting_facility_id, transacting_facility_type)]) AS side"
            f" FROM analytics.stock_entity WHERE {records()}) WHERE side.2 = {{holder:String}}",
            {**report._base_params(), "holder": HOLDERS[spec.dataset]},
        )[0]["n"]
    )


def sample_rows(columns: list[str], count: int = 3) -> list[dict]:
    labels = {c.key: c for _, cols in DATASETS.values() for c in cols}
    return [
        {k: 100 * (i + 1) if labels[k].kind == "measure" else f"Sample {labels[k].label} {'ABC'[i]}" for k in columns}
        for i in range(count)
    ]
