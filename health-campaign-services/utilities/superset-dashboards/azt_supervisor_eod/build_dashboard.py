"""Builds the AZT Supervisor End of Day Report in Superset through its REST API, with two personas.

Layout and look follow the Chad "Supervisor End of Day Report". The data is campaign AZT (tenant kb,
azithromycin for children 1-59 months) in the ClickHouse tables analytics.su_azt_* (see deploy_marts.py).

Personas
  Campaign manager  role "AZT Campaign Manager": every health facility.
  HF supervisor     role "AZT HF Supervisor": only the health facility mapped to the login in
                    analytics.su_azt_user_facility, enforced by one row-level-security rule on every dataset
                    (needs FEATURE_FLAGS ENABLE_TEMPLATE_PROCESSING in superset_config.py).
Users: one campaign manager (azt_manager) and a few test supervisors with facility-based usernames
(sup_<facility code>), all with the password in USER_PASSWORD.

Re-running updates everything in place. Chart ids are kept in chart_ids.json (git-ignored); delete it when
the Superset instance is new.

Environment: SUPERSET_URL, SUPERSET_PASSWORD (admin), USER_PASSWORD, CH_URL / CH_USER / CH_PASSWORD (to write
the login -> facility mapping), optional TEST_SUPERVISORS (number, default 3), optional AZT_CAMPAIGN_NUMBER and
AZT_ROUND (the campaign and round every dataset is limited to; defaults below).
"""
import http.cookiejar
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATE = HERE / "chart_ids.json"
BASE = os.environ.get("SUPERSET_URL", "http://localhost:8088").rstrip("/")
SCHEMA = "analytics"
TITLE, SLUG = "AZT Supervisor End of Day Report", "azt-supervisor-eod"
ROLE_SUP, ROLE_MGR = "AZT HF Supervisor", "AZT Campaign Manager"
MANAGER = "azt_manager"
OSM = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
RLS_NAME = "AZT supervisor: own health facility"
RLS_CLAUSE = ("hf_code IN (SELECT hf_code FROM analytics.su_azt_user_facility FINAL "
              "WHERE username = '{{ current_username() }}')")
# The dashboards show one campaign and one round: the synthetic campaign number of the AZT data (see DATA.md) and
# round 3, the round that has next-best-action cards. There is no Round filter, so the Campaign day filter lists 5 days.
CAMPAIGN_NUMBER = os.environ.get("AZT_CAMPAIGN_NUMBER", "CMP-2026-02-12-999001")
ROUND = int(os.environ.get("AZT_ROUND", "3"))
SCOPE = f"campaign_number = '{CAMPAIGN_NUMBER}' AND cycle_no = {ROUND}"

op = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl.create_default_context()),
                                 urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
HEADERS = {"Content-Type": "application/json", "Referer": BASE}


def api(method, path, body=None):
    req = urllib.request.Request(BASE + "/api/v1/" + path, method=method, headers=HEADERS,
                                 data=json.dumps(body).encode() if body is not None else None)
    try:
        with op.open(req, timeout=300) as f:
            return json.loads(f.read() or b"{}")
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path} failed: HTTP {e.code} {e.read().decode()[:800]}")


def api_soft(method, path, body=None):
    """Like api(), but returns {"error": message} instead of stopping (used by check_dashboard.py)."""
    req = urllib.request.Request(BASE + "/api/v1/" + path, method=method, headers=HEADERS,
                                 data=json.dumps(body).encode() if body is not None else None)
    try:
        with op.open(req, timeout=300) as f:
            return json.loads(f.read() or b"{}")
    except urllib.error.HTTPError as e:
        return {"error": f"HTTP {e.code} {e.read().decode()[:600]}"}


def login():
    tok = api("POST", "security/login", {"username": "admin", "password": os.environ["SUPERSET_PASSWORD"],
                                         "provider": "db", "refresh": False})
    HEADERS["Authorization"] = "Bearer " + tok["access_token"]
    HEADERS["X-CSRFToken"] = api("GET", "security/csrf_token/")["result"]


def find(resource, col, value):
    q = urllib.parse.quote(f"(filters:!((col:{col},opr:eq,value:'{value}')),page_size:100)")
    res = api("GET", f"{resource}/?q=" + q)["result"]
    return res[0]["id"] if res else None


DB_ID = None


def run_sql(sql):
    r = api("POST", "sqllab/execute/", {"database_id": DB_ID, "sql": sql, "runAsync": False, "schema": SCHEMA,
                                         "queryLimit": 100000})
    return r.get("data") or []


def ch_write(sql):
    """Writes go straight to ClickHouse (Superset's SQL Lab does not allow DML): CH_URL, CH_USER, CH_PASSWORD."""
    req = urllib.request.Request(os.environ["CH_URL"].rstrip("/") + "/", data=sql.encode(), method="POST")
    req.add_header("X-ClickHouse-User", os.environ.get("CH_USER", "admin"))
    req.add_header("X-ClickHouse-Key", os.environ["CH_PASSWORD"])
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            r.read()
    except urllib.error.HTTPError as e:
        sys.exit(f"ClickHouse error: {e.read().decode()[:800]}")


# ---------------------------------------------------------------- SQL pieces (aggregates over team-day rows)
V, T = "SUM(treated)", "SUM(daily_target)"
NT, MISSED, FM = "SUM(not_treated)", "SUM(missed_not_reached)", "SUM(fast_minutes)"
EV = "(SUM(records) > 0 AND SUM(records_before_17h) = 0)"
CRIT = f"({V} = 0 AND {T} > 0)"
BEHIND = f"({T} > 0 AND {V} / {T} < 0.85)"
HIGH = f"({NT} >= 10 OR {BEHIND})"
STOCK_ODD = "(MAX(stock_returned_to_date) > MAX(stock_issued_to_date))"
MED = f"({MISSED} >= 30 OR {EV} OR {FM} > 0 OR {STOCK_ODD})"
LATE = "(ifNull(MIN(first_minute), 0) > 540)"
RANK = f"multiIf({CRIT}, 1, {HIGH}, 2, {MED}, 3, {LATE}, 4, 5)"


def hhmm(e):
    return f"ifNull(concat(leftPad(toString(intDiv({e}, 60)), 2, '0'), ':', leftPad(toString({e} % 60), 2, '0')), '')"


def M(label, expr):
    return {"expressionType": "SQL", "sqlExpression": expr, "label": label, "hasCustomLabel": True,
            "optionName": "metric_" + uuid.uuid5(uuid.NAMESPACE_URL, label + expr).hex[:12]}


def F(expr, clause="WHERE"):
    return {"expressionType": "SQL", "sqlExpression": expr, "clause": clause,
            "filterOptionName": "filter_" + uuid.uuid5(uuid.NAMESPACE_URL, expr).hex[:12]}


# ---------------------------------------------------------------- datasets
CARD_TREND_SQL = """-- KPI cards: every team-day row repeated once for each "as of" day on or after it in the same round.
-- day_label = the as-of day (what the day filter selects); trend_ts = the row's own day; the dataset column trend_date (card x-axis) is
-- calculated from it, so Superset's time-grain alias "AS trend_date" never clashes with a real column (ClickHouse code 215).
SELECT t.round_label AS round_label, t.cycle_no AS cycle_no, t.state AS state, t.lga AS lga, t.ward AS ward,
       t.health_facility AS health_facility, t.hf_code AS hf_code, t.team AS team,
       a.campaign_day AS as_of_day, a.day_label AS day_label, t.campaign_day AS trend_day,
       toDateTime(t.event_date) AS trend_ts,
       t.treated AS treated, t.treated_to_date AS treated_to_date, t.team_target AS team_target,
       t.daily_target AS daily_target, t.not_treated AS not_treated, t.referred AS referred,
       t.missed_not_reached AS missed_not_reached, t.stock_issued AS stock_issued, t.stock_returned AS stock_returned,
       t.campaign_number AS campaign_number
FROM analytics.su_azt_team_day AS t
INNER JOIN analytics.su_azt_days AS a ON a.cycle_no = t.cycle_no
WHERE t.campaign_day <= a.campaign_day AND t.""" + SCOPE.replace(" AND ", " AND t.")


def scoped_sql(table):
    """A mart limited to the dashboards' campaign and round, as a virtual dataset named like the table."""
    return f"-- {table}, only campaign {CAMPAIGN_NUMBER}, round {ROUND}.\nSELECT * FROM analytics.{table} WHERE {SCOPE}"

PILL_HTML = ('<span style="display:inline-block;font-size:12px;font-weight:600;border-radius:4px;padding:1px 8px;'
             'background:{bg};color:{fg}">{label}</span>')
PILLS = {"Critical": ("#EFA1AA", "#8A1C2B"), "High": ("#FEC0A1", "#8A3A10"), "Medium": ("#FDE380", "#6B5300"),
         "Low": ("#F0F0F0", "#666666"), "OK": ("#ACE1C4", "#1E5E3B")}


def pill_sql(label):
    bg, fg = PILLS[label]
    return "'" + PILL_HTML.format(bg=bg, fg=fg, label=label) + "'"


ACTIONS_SQL = f"""-- Actions for tonight's review meeting: one row per issue per team and day (severity rules in Metric definitions).
SELECT round_label, cycle_no, state, lga, ward, health_facility, hf_code, team, campaign_day, day_label,
       tupleElement(i, 1) AS severity_order,
       multiIf(tupleElement(i, 1) = 1, {pill_sql('Critical')}, tupleElement(i, 1) = 2, {pill_sql('High')},
               tupleElement(i, 1) = 3, {pill_sql('Medium')}, {pill_sql('Low')}) AS severity,
       tupleElement(i, 2) AS issue, tupleElement(i, 3) AS detail, '' AS action_for_tomorrow
FROM analytics.su_azt_team_day
ARRAY JOIN arrayFilter(x -> tupleElement(x, 1) > 0, [
    tuple(toUInt8(if(treated = 0 AND daily_target > 0, 1, 0)), 'No treatments recorded',
          concat('Nothing received from the team on ', day_label, '.')),
    tuple(toUInt8(if(not_treated >= 10, 2, 0)), concat(toString(not_treated), ' children visited, not treated'),
          'Check the reasons (absent, refused, not eligible) and plan revisits.'),
    tuple(toUInt8(if(daily_target > 0 AND treated > 0 AND treated / daily_target < 0.85, 2, 0)),
          concat(toString(toInt64(round(daily_target - treated))), ' children short of target'),
          concat(toString(treated), ' treated, daily target ', toString(toInt64(round(daily_target))),
                 ' (', toString(toInt64(round(100 * treated / greatest(daily_target, 1)))), '%).')),
    tuple(toUInt8(if(stock_returned_to_date > stock_issued_to_date, 3, 0)),
          'Stock forms don''t add up (more returned than received)', ''),
    tuple(toUInt8(if(missed_not_reached_to_date >= 30 AND (missed > 0 OR treated > 0), 3, 0)),
          concat(toString(missed_not_reached_to_date), ' missed children not yet reached'),
          concat(toString(missed_to_date), ' missed this round, ',
                 toString(missed_to_date - missed_not_reached_to_date), ' treated on revisit.')),
    tuple(toUInt8(if(records > 0 AND records_before_17h = 0, 3, 0)), 'All records arrived after 17:00',
          concat(toString(records), ' records, none during working hours.')),
    tuple(toUInt8(if(fast_minutes > 0, 3, 0)), concat(toString(fast_minutes), ' minutes with 4+ treatments entered'),
          'Entries recorded faster than a distributor can treat.'),
    tuple(toUInt8(if(ifNull(first_minute, 0) > 540 AND treated > 0, 4, 0)),
          concat('Started at ', leftPad(toString(intDiv(ifNull(first_minute, 0), 60)), 2, '0'), ':',
                 leftPad(toString(ifNull(first_minute, 0) % 60), 2, '0')),
          'First treatment after 09:00.')
]) AS i"""

DOT = ('<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:{c};'
       'margin-right:8px"></span>')
LEGEND_ROWS = [(1, DOT.format(c="#1FA8C9") + "Child treated", "Visits"),
               (2, DOT.format(c="#5AC189") + "Missed, treated later in the round", "Missed children"),
               (3, DOT.format(c="#FF7F44") + "Visited, not treated (not reached since)", "Missed children"),
               (4, DOT.format(c="#E04355") + "Referred, not treated (not reached since)", "Missed children"),
               (5, '<span style="display:inline-block;width:16px;height:0;border-top:2px solid #454E7C;margin-right:8px;'
                   'vertical-align:middle"></span>Team route: treatments in time order', "Team routes")]
LEGEND_SQL = ("-- Map legend rows (table chart keeps the colours) and the list of map layers for the Map layers filter.\n"
              "SELECT ord, item, map_layer FROM VALUES('ord UInt8, item String, map_layer String',\n  "
              + ",\n  ".join("(%d, '%s', '%s')" % (o, i.replace("'", "\\'"), m) for o, i, m in LEGEND_ROWS) + ")")


def upsert_virtual(name, sql):
    ds_id = find("dataset", "table_name", name)
    if ds_id:
        api("PUT", f"dataset/{ds_id}", {"sql": sql})
    else:
        ds_id = api("POST", "dataset/", {"database": DB_ID, "schema": SCHEMA, "table_name": name, "sql": sql})["id"]
    api("PUT", f"dataset/{ds_id}/refresh")
    print(f"dataset {name}: id {ds_id}")
    return ds_id


HEADINGS = {"team": "Team", "health_facility": "Health facility", "community": "Community", "lga": "LGA",
            "ward": "Ward", "state": "State", "hour": "Hour", "day_label": "Campaign day", "round_label": "Round",
            "severity": "Severity", "issue": "Issue", "detail": "Detail", "action_for_tomorrow": "Action for tomorrow"}


def set_columns(ds_id, calc=None):
    """Column headings (verbose names), calculated columns, trend_date as a time column."""
    keep = ("id", "column_name", "expression", "filterable", "groupby", "is_active", "is_dttm", "python_date_format",
            "type", "verbose_name", "description", "advanced_data_type", "extra", "uuid")
    cols = [{k: c[k] for k in keep if k in c and c[k] is not None} for c in api("GET", f"dataset/{ds_id}")["result"]["columns"]]
    for c in cols:
        if c["column_name"] in HEADINGS:
            c["verbose_name"] = HEADINGS[c["column_name"]]
        if c["column_name"] == "trend_date":
            c["is_dttm"] = True
    for name, expr in (calc or {}).items():
        mine = next((c for c in cols if c["column_name"] == name), None)
        if mine:
            mine["expression"] = expr
        else:
            cols.append({"column_name": name, "expression": expr, "type": "DateTime" if name == "trend_date" else "String",
                         "filterable": True, "groupby": True, "is_active": True, "is_dttm": name == "trend_date"})
    api("PUT", f"dataset/{ds_id}", {"columns": cols})


# ---------------------------------------------------------------- charts
STATE_IDS = json.loads(STATE.read_text()) if STATE.exists() else {}


def chart(key, name, viz, ds_id, params):
    params = dict(params, viz_type=viz, datasource=f"{ds_id}__table")
    body = {"slice_name": name, "viz_type": viz, "datasource_id": ds_id, "datasource_type": "table",
            "params": json.dumps(params), "cache_timeout": 600}
    cid = STATE_IDS.get(key)
    if cid:
        try:
            got = api("GET", f"chart/{cid}")["result"]
            cid = cid if got.get("slice_name") else None
        except SystemExit:
            cid = None
    if cid:
        api("PUT", f"chart/{cid}", body)
    else:
        cid = api("POST", "chart/", body)["id"]
        STATE_IDS[key] = cid
        STATE.write_text(json.dumps(STATE_IDS, indent=1))
    print(f"chart {key}: {cid} '{name}'")
    return cid


def card(key, name, ds, metric, subheader, fmt=",d", rgb=(31, 168, 201)):
    return chart(key, name, "big_number", ds, {
        "metric": metric, "x_axis": "trend_date", "granularity_sqla": "trend_date", "time_grain_sqla": "P1D",
        "time_range": "No filter", "adhoc_filters": [], "compare_lag": 1, "compare_suffix": "vs previous day",
        "show_timestamp": False, "show_trend_line": True, "start_y_axis_at_zero": True, "time_range_fixed": False,
        "rolling_type": "None", "y_axis_format": fmt, "header_font_size": 0.3, "subheader_font_size": 0.125,
        "subheader": subheader, "color_picker": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "a": 1}})


HTML_COL_WIDTH = {"Status": 90, "Coverage to date": 120, "Coverage": 100, "Severity": 90}


def table(key, name, ds, groupby, metrics, sort_metric=None, asc=True, formatting=(), formats=None,
          totals=False, row_limit=1000, bars=()):
    return chart(key, name, "table", ds, {
        "query_mode": "aggregate", "groupby": groupby, "metrics": metrics, "all_columns": [], "percent_metrics": [],
        "adhoc_filters": [], "row_limit": row_limit, "timeseries_limit_metric": sort_metric, "order_desc": not asc,
        "server_pagination": False, "show_totals": totals, "include_search": False, "show_cell_bars": bool(bars),
        "align_pn": False, "color_pn": False, "allow_rearrange_columns": False, "allow_render_html": True,
        "conditional_formatting": list(formatting),
        "column_config": {m["label"]: dict({"d3NumberFormat": (formats or {})[m["label"]]} if m["label"] in (formats or {}) else {},
                                           **({} if m["label"] in bars else {"showCellBars": False}),
                                           **({"columnWidth": HTML_COL_WIDTH[m["label"]]} if m["label"] in HTML_COL_WIDTH else {}))
                          for m in metrics},
        "table_timestamp_format": "smart_date"})


OK_BG, WARN_BG, ERR_BG, ORANGE_BG = "#EAF7F0", "#FFF7D6", "#FCE6E8", "#FFEDE3"
C1, C2, C3, C4 = "#1FA8C9", "#454E7C", "#5AC189", "#FF7F44"
SEVERITY_PILL = (f"multiIf({CRIT}, {pill_sql('Critical')}, {HIGH}, {pill_sql('High')}, {MED}, {pill_sql('Medium')}, "
                 f"{LATE}, {pill_sql('Low')}, {pill_sql('OK')})")


def pct_format(col):
    return [{"column": col, "operator": "<", "targetValue": 0.85, "colorScheme": ERR_BG},
            {"column": col, "operator": "between", "targetValueLeft": 0.85, "targetValueRight": 1, "colorScheme": WARN_BG},
            {"column": col, "operator": ">=", "targetValue": 1, "colorScheme": OK_BG}]


def to_date(col, key="team"):
    """Running total at the latest selected day, summed over teams (also right in the totals row)."""
    return f"arraySum(mapValues(maxMap(map({key}, {col}))))"


def plan(day_col):   # share of the round target expected by the end of the selected day (days 1-4)
    return f"(least(MAX({day_col}), 4) / 4)"


def coverage_cell(cov, pln, one_row):
    plain = f"concat(toDecimalString(100 * ifNull({cov}, 0), 1), '%')"
    return (f"if(NOT ({one_row}), {plain}, concat('<span style=\"display:block;margin:-7px -8px;padding:7px 8px;text-align:right;color:#323232;background:', "
            f"multiIf({cov} >= {pln}, '#EAF7F0', {cov} >= {pln} - 0.15, '#FFF7D6', '#FCE6E8'), '\">', "
            f"toDecimalString(100 * ifNull({cov}, 0), 1), '%</span>'))")


CUM = to_date("treated_to_date")
TGT = "arraySum(mapValues(maxMap(map(team, team_target))))"
ONE_TEAM = "uniqExact(team) = 1"
CARD_KEYS = ("k_treated", "k_pct", "k_missed", "k_nt", "k_teams")
STOCK_CARD_KEYS = ("s_issued", "s_ret", "s_ratio")


def build_charts(ds, view):
    td, sh, ct, ac, lo, ro, lg, pt = (ds[k] for k in ("team_day", "sync_hour", "card", "actions", "locality",
                                                       "routes", "legend", "points"))
    c = {}
    per = "uniqExact(as_of_day)"   # card rows are repeated once per selected day
    c["k_treated"] = card("k_treated", "Treated", ct, M("Treated", f"SUM(treated) / {per}"),
                          "children treated on the selected day")
    c["k_pct"] = card("k_pct", "Coverage to date", ct,
                      M("Coverage to date", "SUM(treated_to_date) / nullIf(SUM(team_target), 0)"),
                      "treated this round to date ÷ round target", ".1%", (69, 78, 124))
    c["k_missed"] = card("k_missed", "Missed, not yet reached", ct,
                         M("Missed, not yet reached", f"SUM(missed_not_reached) / {per}"),
                         "missed that day, not treated since", ",d", (255, 127, 68))
    c["k_nt"] = card("k_nt", "Visited, not treated", ct, M("Visited, not treated", f"SUM(not_treated) / {per}"),
                     "children visited but not treated that day", ",d", (224, 67, 85))
    c["k_teams"] = card("k_teams", "Distributors treating", ct,
                        M("Distributors treating", "uniqExactIf(team, treated > 0)"),
                        "distributors with at least one treatment", ",d", (90, 193, 137))

    c["actions"] = chart("actions", "Actions for tonight's review meeting", "table", ac, {
        "query_mode": "raw", "all_columns": ["severity", "team", "health_facility", "issue", "detail",
                                             "action_for_tomorrow"],
        "order_by_cols": [json.dumps(["severity_order", True]), json.dumps(["team", True])],
        "groupby": [], "metrics": [], "percent_metrics": [], "adhoc_filters": [], "row_limit": 5000,
        "server_pagination": False, "include_search": False, "show_cell_bars": False, "align_pn": False,
        "color_pn": False, "allow_rearrange_columns": False, "allow_render_html": True,
        "column_config": {"severity": {"columnWidth": 90}},
        "conditional_formatting": [], "table_timestamp_format": "smart_date"})
    rank = M("Severity order", RANK)
    pct = M("% of target", f"{V} / nullIf({T}, 0)")
    c["summary"] = table("summary", "Team end-of-day summary", td, ["team", "health_facility"], [
        M("Status", f"if({ONE_TEAM}, {SEVERITY_PILL}, '')"), M("Treated", V), M("Target", f"toInt64(round({T}))"), pct,
        M("Coverage to date", coverage_cell(f"({CUM} / nullIf({TGT}, 0))", plan("campaign_day"), ONE_TEAM)),
        M("Visited, not treated", NT), M("Referred", "SUM(referred)"), M("Revisited and treated", "SUM(revisit_treated)"),
        M("Missed outstanding", to_date("missed_not_reached_to_date")),
        M("Worked", f"if(NOT {ONE_TEAM}, '', if(MIN(first_minute) IS NULL, '–', concat({hhmm('MIN(first_minute)')}, '–', {hhmm('MAX(last_minute)')})))"),
        M("Records", "SUM(records)"),
        M("Last arrival", f"if(NOT {ONE_TEAM}, '', ifNull(concat(leftPad(toString(MAX(last_sync_hour)), 2, '0'), 'h'), '–'))")],
        sort_metric=rank, asc=True, totals=True, bars=("Treated",),
        formatting=pct_format("% of target") + [
            {"column": "Visited, not treated", "operator": ">=", "targetValue": 10, "colorScheme": ERR_BG},
            {"column": "Missed outstanding", "operator": ">=", "targetValue": 30, "colorScheme": ORANGE_BG}],
        formats={"% of target": ".0%", "Treated": ",d", "Target": ",d"})
    common = {"groupby": [], "adhoc_filters": [], "row_limit": 1000, "show_legend": True, "legendOrientation": "top",
              "xAxisLabelRotation": 45, "y_axis_format": ",d", "rich_tooltip": True, "zoomable": False,
              "color_scheme": "supersetColors", "x_axis_sort_asc": True}
    c["bars"] = chart("bars", "Children treated by team vs daily target", "mixed_timeseries", td, dict(common, **{
        "x_axis": "team", "metrics": [M("Treated", V)], "metrics_b": [M("Daily target", f"round({T})")],
        "groupby_b": [], "adhoc_filters_b": [], "row_limit_b": 1000, "seriesType": "bar", "seriesTypeB": "scatter",
        "markerEnabledB": True, "markerSizeB": 10, "yAxisIndex": 0, "yAxisIndexB": 0, "show_value": False,
        "showValueB": False}))
    c["missed"] = chart("missed", "Missed children by team, to date", "echarts_timeseries_bar", td, dict(common, **{
        "x_axis": "team", "metrics": [M("Treated on revisit", "MAX(missed_to_date) - MAX(missed_not_reached_to_date)"),
                                      M("Still outstanding", "MAX(missed_not_reached_to_date)")],
        "stack": "Stack", "show_value": True, "only_total": True}))
    c["heat"] = chart("heat", "Records reaching the server by hour", "pivot_table_v2", sh, {
        "groupbyRows": ["team"], "groupbyColumns": ["hour"], "metrics": [M("Records", "SUM(records)")],
        "metricsLayout": "COLUMNS", "aggregateFunction": "Sum", "rowTotals": True, "colTotals": True,
        "rowSubTotals": False, "colSubTotals": False, "transposePivot": False, "combineMetric": False,
        "valueFormat": ",d", "rowOrder": "key_a_to_z", "colOrder": "key_a_to_z", "row_limit": 10000,
        "adhoc_filters": [], "date_format": "smart_date",
        "conditional_formatting": [{"column": "Records", "operator": ">", "targetValue": 0, "colorScheme": "#1A85A0"}]})

    def scatter(key, name, where, rgba, radius):
        tip = [("point_type", "Point"), ("recorded_at", "Recorded at"), ("team", "Team"),
               ("day_label", "Campaign day"), ("health_facility", "Health facility")]
        return chart(key, name, "deck_scatter", pt, {
            "spatial": {"type": "latlong", "latCol": "latitude", "lonCol": "longitude"},
            "point_radius_fixed": {"type": "fix", "value": str(radius)}, "point_unit": "radius_m", "multiplier": 1,
            "min_radius": 3, "max_radius": 250, "row_limit": 10000, "adhoc_filters": [F(where)],   # 10k cap: browser memory in the manager view
            "color_scheme_type": "fixed_color", "color_picker": rgba, "mapbox_style": OSM, "viewport": view,
            "autozoom": True, "tooltip_template": "",
            "tooltip_contents": [{"item_type": "column", "column_name": k, "verbose_name": v} for k, v in tip]})
    layers = [
        chart("l_route", "AZT SUP layer - team routes", "deck_path", ro, {
            "line_column": "path_json", "line_type": "json", "line_width": 2, "line_width_unit": "pixels",
            "color_picker": {"r": 69, "g": 78, "b": 124, "a": 0.85}, "reverse_long_lat": False, "row_limit": 1000,
            "adhoc_filters": [], "mapbox_style": OSM, "viewport": view, "autozoom": True, "js_columns": [],
            "tooltip_contents": [{"item_type": "column", "column_name": "team", "verbose_name": "Team"},
                                 {"item_type": "column", "column_name": "day_label", "verbose_name": "Campaign day"},
                                 {"item_type": "column", "column_name": "start_time", "verbose_name": "Started (first treatment)"},
                                 {"item_type": "column", "column_name": "end_time", "verbose_name": "Ended (last treatment)"},
                                 {"item_type": "column", "column_name": "points", "verbose_name": "Treatments"}],
            "tooltip_template": ""}),
        scatter("l_treated", "AZT SUP layer - treated", "point_type = 'Treated'", {"r": 31, "g": 168, "b": 201, "a": 0.85}, 12),
        scatter("l_later", "AZT SUP layer - missed, treated later", "point_type = 'Missed, treated later'",
                {"r": 90, "g": 193, "b": 137, "a": 0.95}, 16),
        scatter("l_nt", "AZT SUP layer - visited, not treated", "point_type = 'Visited, not treated'",
                {"r": 255, "g": 127, "b": 68, "a": 0.95}, 18),
        scatter("l_ref", "AZT SUP layer - referred, not treated", "point_type = 'Referred, not treated'",
                {"r": 224, "g": 67, "b": 85, "a": 0.95}, 18)]
    c["map"] = chart("map", "Treatments, team routes and missed children", "deck_multi", ro, {
        "deck_slices": layers, "mapbox_style": OSM, "viewport": view, "autozoom": True,
        "adhoc_filters": [{"clause": "WHERE", "expressionType": "SQL", "sqlExpression": "latitude != 0"}]})
    c["layers"] = layers
    c["findings"] = chart("findings", "Map findings", "handlebars", lg, {
        "query_mode": "raw", "all_columns": ["ord"], "row_limit": 1, "adhoc_filters": [], "order_by_cols": [],
        "handlebarsTemplate": " ", "styleTemplate": ""})
    c["legend"] = chart("legend", "Legend", "table", lg, {
        "query_mode": "raw", "all_columns": ["item"], "order_by_cols": [json.dumps(["ord", True])],
        "groupby": [], "metrics": [], "percent_metrics": [], "adhoc_filters": [], "row_limit": 20,
        "server_pagination": False, "include_search": False, "show_cell_bars": False, "align_pn": False,
        "color_pn": False, "allow_rearrange_columns": False, "allow_render_html": True, "column_config": {},
        "conditional_formatting": [], "table_timestamp_format": "smart_date"})

    # lowest-coverage team in the selection (one cell)
    def per_team(agg, col):
        return f"mapValues({agg}(map(team, toFloat64({col}))))"
    teams_k = "mapKeys(maxMap(map(team, toFloat64(team_target))))"
    cov_a = (f"arrayMap((cv, tg) -> cv / greatest(tg, 1), {per_team('maxMap', 'treated_to_date')}, "
             f"{per_team('maxMap', 'team_target')})")
    score = f"arrayMap((cv, tg) -> if(tg >= 1, cv, 999), {cov_a}, {per_team('sumMap', 'daily_target')})"
    idx = f"arrayFirstIndex(x -> x = arrayMin({score}), {score})"
    def pick(arr):
        return f"arrayElement({arr}, {idx})"

    team_n = pick(teams_k)
    hf_n = f"tupleElement(arrayFirst(x -> tupleElement(x, 1) = {team_n}, groupUniqArray(tuple(team, health_facility))), 2)"
    def num(agg, col):
        return f"toString(toInt64(round({pick(per_team(agg, col))})))"

    day_cols = ["treated", "daily_target", "records", "not_treated", "referred",
                "ifNull(first_minute, 9999)", "ifNull(last_minute, -1)"]
    day_row = (f"arrayElement(arrayReverseSort(x -> tupleElement(x, 1), arrayFilter(x -> tupleElement(x, 2) = {team_n}, "
               f"groupArray(tuple(campaign_day, team, day_label, "
               f"{', '.join(f'toFloat64({c})' for c in day_cols)})))), 1)")
    def day_v(col):
        return f"tupleElement({day_row}, {day_cols.index(col) + 4})"

    def day_num(col):
        return f"toString(toInt64(round({day_v(col)})))"

    first_m = f"toInt64({day_v('ifNull(first_minute, 9999)')})"
    last_m = f"toInt64({day_v('ifNull(last_minute, -1)')})"
    def hm(e):
        return f"concat(leftPad(toString(intDiv({e}, 60)), 2, '0'), ':', leftPad(toString({e} % 60), 2, '0'))"

    def kv(k, v):
        return (f"'<div style=\"color:#666666;font-size:12px;margin-top:6px\">{k}</div>"
                f"<div style=\"font-weight:600;font-size:13px\">', {v}, '</div>'")

    card_html = ("if(arrayMin(" + score + ") = 999, 'No team with a target in this selection.', concat("
                 "'<div style=\"font-size:14px;font-weight:600;margin-bottom:8px\">', " + team_n + ", ' · ', " + hf_n
                 + ", '</div>', "
                 + ", ".join([
                     kv("Coverage so far", f"toDecimalString(100 * {pick(cov_a)}, 1), '% of target (plan ', "
                                           f"toString(toInt64(100 * {plan('campaign_day')})), '%)'"),
                     kv("Day", f"tupleElement({day_row}, 3)"),
                     kv("Treated that day", f"{day_num('treated')}, ' (daily target ', {day_num('daily_target')}, ')'"),
                     kv("Records that day", day_num("records")),
                     kv("Visited not treated / referred that day", f"{day_num('not_treated')}, ' / ', {day_num('referred')}"),
                     kv("Missed, still not treated", num("maxMap", "missed_not_reached_to_date")),
                     kv("First – last treatment", f"if({first_m} = 9999, '–', concat({hm(first_m)}, ' – ', {hm(last_m)}))"),
                 ]) + "))")
    c["teamcard"] = chart("teamcard", "Team detail", "table", td, {
        "query_mode": "aggregate", "groupby": [], "metrics": [M("Team detail", card_html)], "percent_metrics": [],
        "adhoc_filters": [], "row_limit": 10, "server_pagination": False,
        "include_search": False, "show_cell_bars": False, "align_pn": False, "color_pn": False,
        "allow_rearrange_columns": False, "allow_render_html": True, "column_config": {},
        "conditional_formatting": [], "table_timestamp_format": "smart_date"})

    # localities: values at the latest selected as-of day
    def last(col):
        return f"argMax({col}, as_of_day)"

    tgt_l, vac_l, pln_l = "MAX(community_target)", last("treated_to_date"), last("plan_share")
    short_l = f"greatest(0, round({tgt_l} * {pln_l} - {vac_l}))"
    one_l = "uniqExact(community_code) = 1"
    c["settle"] = table("settle", "Coverage by community", lo, ["community", "health_facility"], [
        M("Teams", f"if({one_l}, {last('teams')}, '')"),
        M("Target", f"toInt64({tgt_l})"), M("Treated to date", vac_l),
        M("Coverage", coverage_cell(f"({vac_l} / nullIf({tgt_l}, 0))", pln_l, one_l)),
        M("Short of plan", f"if({short_l} = 0, '–', toString(toInt64({short_l})))"),
        M("Missed outstanding", last("missed_not_reached_to_date"))],
        sort_metric=M("Short of plan order", short_l), asc=False, totals=False, bars=("Treated to date",),
        formats={"Target": ",d", "Treated to date": ",d", "Missed outstanding": ",d"}, row_limit=5000)

    iss, ret = to_date("stock_issued_to_date"), to_date("stock_returned_to_date")
    used = f"({iss} - {ret})"
    c["s_issued"] = card("s_issued", "AZM received by distributors", ct,
                         M("AZM received", f"SUM(stock_issued) / {per}"), "units distributors received that day")
    c["s_ret"] = card("s_ret", "AZM returned", ct, M("AZM returned", f"SUM(stock_returned) / {per}"),
                      "units distributors returned that day", ",d", (69, 78, 124))
    c["s_ratio"] = card("s_ratio", "Children treated per unit used", ct,
                        M("Children per unit", "SUM(treated) / nullIf(SUM(stock_issued) - SUM(stock_returned), 0)"),
                        "treated ÷ (received − returned) that day", ",.1f", (255, 127, 68))
    c["s_team"] = table("s_team", "AZM by team, round to date", td, ["team"], [
        M("Received", iss), M("Returned", ret), M("Used or held", used), M("Children treated", CUM),
        M("Children per unit used", f"if({used} > 0, {CUM} / {used}, NULL)")],
        sort_metric=M("Used order", used), asc=False, totals=True,
        formats={"Children per unit used": ",.1f"},
        formatting=[{"column": "Used or held", "operator": "<", "targetValue": 0, "colorScheme": ERR_BG}])
    return c


# ---------------------------------------------------------------- layout, filters, css
CARD_DIV = ("<div style='background:light-dark(#FFFFFF,#141414);border-radius:4px;padding:12px 16px 14px;"
            "height:100%;box-sizing:border-box'>")
H3 = "<div style='font-size:14px;font-weight:600;margin-bottom:8px'>{}</div>"
DESC = "<div style='font-size:12px;color:light-dark(#666666,#A6A6A6);margin:-4px 0 10px'>{}</div>"
DEF_ROWS = [
    ("Treated (team, day)", "su_azt_team_day", "distinct children with a successful AZM administration (status ADMINISTRATION_SUCCESS), by team and campaign day"),
    ("Team", "su_azt_team_day", "community distributor's app login; the team's health facility = where it recorded most of its work in the round"),
    ("Campaign day", "su_azt_days", "round 3 (Feb 2026) only, its 5 days with the most treatments; day 1 = first of them; campaign number CMP-2026-02-12-999001 is synthetic (see DATA.md)"),
    ("Daily target / target", "su_azt_team_day", "health facility project's INDIVIDUAL target (children 1–59 months, per round) ÷ the facility's teams ÷ 4 days, on days 1–4; mop-up days (5+): 0, results counted; several days selected: their targets add up"),
    ("% of target", "su_azt_team_day", "treated ÷ target of the selected day(s)"),
    ("Coverage to date", "su_azt_team_day", "treated this round up to the selected day ÷ round target; plan = min(day, 4) ÷ 4"),
    ("Visited, not treated / Referred", "su_azt_team_day", "distinct children with status VISITED / BENEFICIARY_REFERRED on the selected day(s)"),
    ("Missed outstanding", "su_azt_team_day", "children visited or referred without treatment, counted on the day first missed, with no treatment later in the round"),
    ("Revisited and treated", "su_azt_team_day", "children treated on a later day than the day they were first missed"),
    ("Worked (first–last)", "su_azt_task", "first and last treatment of the team on the day, India Standard Time (UTC+5:30)"),
    ("Records, Last arrival, hourly grid", "su_azt_sync_hour", "records reaching the server by team and hour (IST)"),
    ("Fast-entry minutes", "su_azt_team_day", "minutes with 4 or more treatments entered by the team"),
    ("AZM received / returned", "su_azt_team_day", "the distributor's own stock forms: received from the health facility / sent back to it (stock units)"),
    ("Children per unit used", "su_azt_team_day", "children treated ÷ (received − returned); informational, the stock unit is not a single dose so no wastage is computed"),
    ("Communities", "su_azt_locality", "communities (boundary level 6) where the team worked; target = the community project's INDIVIDUAL target"),
    ("Map", "su_azt_points, su_azt_routes", "treatments and missed children at the visit GPS; route = treatments in time order (GPS errors over 1.5 km away with accuracy 20 m+ dropped)"),
    ("Severity rules", "dashboard", "Critical: no treatments although a target exists. High: 10+ visited not treated, below 85 % of target. Medium: 30+ missed outstanding, stock forms don't add up, all records after 17:00, fast entries. Low: first treatment after 09:00."),
]
DEFS = (CARD_DIV + H3.format("Metric definitions")
        + DESC.format("Campaign AZT (azithromycin, children 1–59 months), tenant kb. Data: hackathon ClickHouse, "
                      "tables analytics.su_azt_*, refreshed every hour. Supervisors see only their own health facility.")
        + "<table style='width:100%;border-collapse:collapse;font-size:13px'><thead><tr>"
        + "".join(f"<th style='text-align:left;padding:8px;border-bottom:1px solid light-dark(#E0E0E0,#424242)'>{h}</th>"
                  for h in ("Metric", "Table", "Calculation"))
        + "</tr></thead><tbody>"
        + "".join(f"<tr><td style='padding:7px 8px;border-bottom:1px solid light-dark(#F0F0F0,#262626)'>{a}</td>"
                  f"<td style='padding:7px 8px;border-bottom:1px solid light-dark(#F0F0F0,#262626);font-family:ui-monospace,Consolas,monospace;font-size:12px'>{b}</td>"
                  f"<td style='padding:7px 8px;border-bottom:1px solid light-dark(#F0F0F0,#262626);font-size:12px'>{c}</td></tr>"
                  for a, b, c in DEF_ROWS)
        + "</tbody></table></div>")


def layout(c):
    pos = {"DASHBOARD_VERSION_KEY": "v2",
           "ROOT_ID": {"type": "ROOT", "id": "ROOT_ID", "children": ["GRID_ID"]},
           "HEADER_ID": {"id": "HEADER_ID", "type": "HEADER", "meta": {"text": TITLE}},
           "GRID_ID": {"type": "GRID", "id": "GRID_ID", "children": ["TABS-sup"], "parents": ["ROOT_ID"]},
           "TABS-sup": {"type": "TABS", "id": "TABS-sup", "children": [], "parents": ["ROOT_ID", "GRID_ID"], "meta": {}}}
    uuids = {}

    def chart_node(cid, parents, width, height, nid):
        if cid not in uuids:
            uuids[cid] = api("GET", f"chart/{cid}")["result"].get("uuid") or str(uuid.uuid4())
        pos[nid] = {"type": "CHART", "id": nid, "children": [], "parents": parents,
                    "meta": {"chartId": cid, "width": width, "height": height, "uuid": uuids[cid]}}

    def tab(key, text, rows):
        tid = f"TAB-sup-{key}"
        parents = ["ROOT_ID", "GRID_ID", "TABS-sup"]
        pos[tid] = {"type": "TAB", "id": tid, "children": [], "parents": parents,
                    "meta": {"text": text, "defaultText": "Tab title", "placeholder": "Tab title"}}
        pos["TABS-sup"]["children"].append(tid)
        for i, row in enumerate(rows):
            rid = f"ROW-sup-{key}-{i}"
            pos[rid] = {"type": "ROW", "id": rid, "children": [], "parents": parents + [tid],
                        "meta": {"background": "BACKGROUND_TRANSPARENT"}}
            pos[tid]["children"].append(rid)
            for j, (item, width, height) in enumerate(row):
                if isinstance(item, list):
                    col_id = f"COLUMN-sup-{key}-{i}-{j}"
                    pos[col_id] = {"type": "COLUMN", "id": col_id, "children": [], "parents": parents + [tid, rid],
                                   "meta": {"width": width, "background": "BACKGROUND_TRANSPARENT"}}
                    for sub, sub_h in item:
                        sid = f"CHART-sup-{sub}"
                        chart_node(sub, parents + [tid, rid, col_id], width, sub_h, sid)
                        pos[col_id]["children"].append(sid)
                    pos[rid]["children"].append(col_id)
                    continue
                if isinstance(item, str):
                    nid = f"MARKDOWN-sup-{key}-{i}-{j}"
                    pos[nid] = {"type": "MARKDOWN", "id": nid, "children": [], "parents": parents + [tid, rid],
                                "meta": {"width": width, "height": height, "code": item}}
                else:
                    nid = f"CHART-sup-{item}"
                    chart_node(item, parents + [tid, rid], width, height, nid)
                pos[rid]["children"].append(nid)

    tab("teams", "Teams today", [
        [(c[k], 2, 26) for k in CARD_KEYS],
        [(c["actions"], 12, 70)],
        [(c["summary"], 12, 90)],
        [(c["bars"], 6, 60), (c["missed"], 6, 60)],
        [(c["heat"], 12, 90)]])
    tab("map", "Map", [[([(c["map"], 156)], 9, 0), ([(c["findings"], 60), (c["teamcard"], 56), (c["legend"], 36)], 3, 0)]])
    tab("settle", "Communities", [[(c["settle"], 12, 120)]])
    tab("stock", "Drug stock", [[(c[k], 4, 26) for k in STOCK_CARD_KEYS], [(c["s_team"], 12, 100)]])
    tab("defs", "Metric definitions", [[(DEFS, 12, 110)]])
    return pos


MAP_LAYERS_DEFAULT = ["Visits", "Missed children", "Team routes"]


def filters(ds, chart_ids, no_filter, map_id, defaults):
    td = ds["team_day"]

    def f(fid, name, col, parent=None, excluded=(), default=None, asc=True, multi=True, required=False, target_ds=None,
          extra_no_filter=True):
        ex = sorted(set(excluded) | (set(no_filter) if extra_no_filter else set()))
        vals = default if isinstance(default, list) else [default]
        return {"id": f"NATIVE_FILTER-sup-{fid}", "name": name, "filterType": "filter_select", "type": "NATIVE_FILTER",
                "description": "", "targets": [{"column": {"name": col}, "datasetId": target_ds or td}],
                "controlValues": {"enableEmptyFilter": required, "defaultToFirstItem": False, "multiSelect": multi,
                                  "searchAllOptions": False, "inverseSelection": False, "sortAscending": asc},
                "defaultDataMask": ({"extraFormData": {"filters": [{"col": col, "op": "IN", "val": vals}]},
                                     "filterState": {"value": vals, "label": ", ".join(vals)}, "ownState": {}}
                                    if default else {"extraFormData": {}, "filterState": {}, "ownState": {}}),
                "cascadeParentIds": [f"NATIVE_FILTER-sup-{parent}"] if parent else [],
                "scope": {"rootPath": ["ROOT_ID"], "excluded": ex},
                "chartsInScope": sorted(set(chart_ids) - set(ex)), "tabsInScope": []}
    # no Round filter: every dataset is limited to ROUND (SCOPE)
    return [f("lga", "LGA", "lga"), f("ward", "Ward", "ward", "lga"),
            f("facility", "Health facility", "health_facility", "ward"), f("team", "Team", "team", "facility"),
            f("day", "Campaign day", "day_label", default=defaults["day"], asc=False),
            f("layers", "Map layers", "map_layer", target_ds=ds["legend"], default=MAP_LAYERS_DEFAULT,
              extra_no_filter=False, excluded=[cid for cid in chart_ids if cid != map_id])]


CSS = """
.dashboard-content-wrapper, .dashboard-content, .grid-container, .dashboard-component-tabs,
.dashboard-component-tabs .ant-tabs-content-holder, .dashboard-component-tabs .ant-tabs-tabpane,
.grid-row, .dragdroppable-row { background-color: light-dark(#F3F4F6, #000000) !important; }
.dashboard-component-chart-holder { background-color: light-dark(#FFFFFF, #141414); border: none !important;
  border-radius: 4px; box-shadow: none; }
.dashboard-component-chart-holder table.table-striped tbody tr:nth-of-type(odd) { background-color: transparent !important; }
.dashboard-component-chart-holder table.table th, .dashboard-component-chart-holder table.table td,
.dashboard-component-chart-holder table.pvtTable th, .dashboard-component-chart-holder table.pvtTable td {
  border-left: none !important; border-right: none !important; border-top: none !important;
  border-bottom: 1px solid light-dark(#F0F0F0, #262626) !important; padding: 7px 8px !important; font-size: 13px; }
.dashboard-component-chart-holder table.table thead th, .dashboard-component-chart-holder table.pvtTable thead th {
  border-bottom: 1px solid light-dark(#E0E0E0, #424242) !important; font-weight: 600; }
.dashboard-component-chart-holder table.table tfoot td, .dashboard-component-chart-holder table.table .dt-totals td {
  border-top: 1px solid light-dark(#E0E0E0, #424242) !important; border-bottom: none !important; font-weight: 600; }
.dashboard-markdown, .dashboard-markdown .dashboard-component-chart-holder { background-color: transparent !important; border: none !important; }
.dashboard-component-tabs .ant-tabs-nav { background-color: transparent; border: none;
  border-bottom: 1px solid light-dark(#E0E0E0, #424242); margin-bottom: 16px; }
.dashboard-component-chart-holder .cell-bar { background-color: #A5DBE9 !important; }
.grid-row:has({CARDS}) > * { flex: 1 1 0 !important; min-width: 0 !important; }
.grid-row:has({CARDS}) .resizable-container { width: 100% !important; min-width: 0 !important; }
"""
SUBTITLES = {
    "actions": "One row per issue, most serious first. Bring this list to the evening meeting and agree an owner for each.",
    "summary": "Coverage is against each team's round target; the plan expects min(day, 4) ÷ 4 of it by the end of the selected day.",
    "heat": "India Standard Time (UTC+5:30). A team whose records only arrive in the evening was invisible to you all day.",
    "teamcard": "Lowest-coverage team in the selection, or the team you pick.",
    "map": "Treatments, missed children and each team's route through its treatments in time order. Select a health facility or team and zoom in.",
    "settle": "Plan expects min(day, 4) ÷ 4 of the target by the end of the selected day. Sorted by children short of plan.",
    "s_team": "Stock units received and returned by each distributor, compared with children treated.",
}


def extra_css(c):
    out = [""]
    for key, text in SUBTITLES.items():
        sel = f".dashboard-chart-id-{c[key]} [data-test=\"slice-header\"]"
        out += [f"{sel} {{ flex-wrap: wrap; }}",
                f"{sel}::after {{ content: \"{text}\"; flex-basis: 100%; order: 99; font-size: 12px; font-weight: 400; "
                f"color: light-dark(#666666, #A6A6A6); margin-top: 2px; white-space: normal; }}"]
    cards = ", ".join(f".dashboard-chart-id-{c[k]} [data-test=\"slice-header\"] .header-title" for k in CARD_KEYS + STOCK_CARD_KEYS)
    out += [f"{cards} {{ font-size: 14px !important; white-space: nowrap; }}"]
    compact = ", ".join(f".dashboard-chart-id-{c[k]} table.table th, .dashboard-chart-id-{c[k]} table.table td"
                        for k in ("summary", "settle", "s_team"))
    out += [f"{compact} {{ white-space: nowrap; }}"]
    lg, tc = f".dashboard-chart-id-{c['legend']}", f".dashboard-chart-id-{c['teamcard']}"
    out += [f"{lg} table thead th, {tc} table thead th {{ font-size: 0 !important; padding: 0 !important; "
            f"border: none !important; height: 0 !important; line-height: 0 !important; }}",
            f"{lg} table.table > tbody > tr > td, {tc} table.table > tbody > tr > td {{ border: none !important; "
            f"white-space: normal !important; }}",
            f"{lg} table.table td {{ padding: 3px 0 !important; font-size: 12px; color: light-dark(#666666, #A6A6A6); }}",
            f"{tc} table.table > tbody > tr > td {{ padding: 0 !important; }}"]
    return "\n".join(out) + "\n"


def upsert_dashboard(c, ds, defaults):
    pos = layout(c)
    chart_ids = sorted({n["meta"]["chartId"] for n in pos.values() if isinstance(n, dict) and n.get("type") == "CHART"})
    md = {"native_filter_configuration": filters(ds, chart_ids, (c["findings"], c["legend"]), c["map"], defaults),
          "color_scheme": "", "label_colors": {"Treated": C1, "Daily target": C2, "Treated on revisit": C3,
                                               "Still outstanding": C4},
          "shared_label_colors": [], "color_scheme_domain": [], "refresh_frequency": 0, "cross_filters_enabled": False,
          "expanded_slices": {}, "timed_refresh_immune_slices": [], "chart_configuration": {},
          "global_chart_configuration": {"scope": {"rootPath": ["ROOT_ID"], "excluded": []}, "chartsInScope": chart_ids}}
    css = CSS.replace("{CARDS}", ", ".join(f".dashboard-chart-id-{c[k]}" for k in CARD_KEYS)) + extra_css(c)
    body = {"dashboard_title": TITLE, "slug": SLUG, "position_json": json.dumps(pos), "json_metadata": json.dumps(md),
            "published": True, "css": css}
    dash_id = find("dashboard", "slug", SLUG)
    if dash_id:
        api("PUT", f"dashboard/{dash_id}", body)
    else:
        dash_id = api("POST", "dashboard/", body)["id"]
    for cid in chart_ids:   # attach the charts on the page
        ch = api("GET", f"chart/{cid}")["result"]
        have = [d["id"] for d in ch.get("dashboards", [])]
        if dash_id not in have:
            api("PUT", f"chart/{cid}", {"dashboards": have + [dash_id]})
    for cid in c["layers"]:   # map layers are only parts of the map: not on the page (Superset appends them)
        ch = api("GET", f"chart/{cid}")["result"]
        have = [d["id"] for d in ch.get("dashboards", [])]
        if dash_id in have:
            api("PUT", f"chart/{cid}", {"dashboards": [d for d in have if d != dash_id]})
    print(f"dashboard {dash_id} '{TITLE}' ({len(chart_ids)} charts)")
    return dash_id


# ---------------------------------------------------------------- roles, RLS, users
def perm_ids(ds_ids):
    pid = api("GET", "security/permissions/?q=" + urllib.parse.quote(
        "(filters:!((col:name,opr:eq,value:datasource_access)))"))["result"][0]["id"]
    found, page = {}, 0
    while len(found) < len(ds_ids):
        qs = urllib.parse.quote(f"(filters:!((col:permission,opr:rel_o_m,value:{pid})),page:{page},page_size:100)")
        res = api("GET", "security/permissions-resources/?q=" + qs)["result"]
        if not res:
            break
        for p in res:
            for d in ds_ids:
                if p["view_menu"]["name"].endswith(f"(id:{d})"):
                    found[d] = p["id"]
        page += 1
    missing = set(ds_ids) - set(found)
    if missing:
        sys.exit(f"datasource permissions not found for datasets {missing}")
    return sorted(found.values())


def role(name, ds_ids):
    roles = api("GET", "security/roles/?q=(page_size:100)")["result"]
    r = next((x for x in roles if x["name"] == name), None)
    rid = r["id"] if r else api("POST", "security/roles/", {"name": name})["id"]
    api("POST", f"security/roles/{rid}/permissions", {"permission_view_menu_ids": perm_ids(ds_ids)})
    print(f"role {name}: id {rid}, access to datasets {sorted(ds_ids)}")
    return rid


def rls(ds_ids, sup_role):
    body = {"name": RLS_NAME, "filter_type": "Regular", "tables": ds_ids, "roles": [sup_role], "clause": RLS_CLAUSE,
            "group_key": "", "description": "HF supervisors see only the health facility mapped to their login "
                                            "in analytics.su_azt_user_facility"}
    rid = find("rowlevelsecurity", "name", RLS_NAME)
    if rid:
        api("PUT", f"rowlevelsecurity/{rid}", body)
    else:
        rid = api("POST", "rowlevelsecurity/", body)["id"]
    print(f"row level security '{RLS_NAME}': id {rid} on {len(ds_ids)} datasets")


def user(username, first, last, role_ids, password):
    gamma = next(r["id"] for r in api("GET", "security/roles/?q=(page_size:100)")["result"] if r["name"] == "Gamma")
    found = api("GET", "security/users/?q=" + urllib.parse.quote(f"(filters:!((col:username,opr:eq,value:'{username}')))"))["result"]
    body = {"first_name": first, "last_name": last, "email": f"{username}@example.invalid", "active": True,
            "roles": [gamma] + role_ids, "password": password}
    if found:
        api("PUT", f"security/users/{found[0]['id']}", body)
    else:
        api("POST", "security/users/", dict(body, username=username))
    print(f"user {username}: roles Gamma + {role_ids}")


def main():
    global DB_ID
    login()
    DB_ID = find("database", "database_name", "ClickHouse (team)")
    password = os.environ["USER_PASSWORD"]
    n_sup = int(os.environ.get("TEST_SUPERVISORS", "3"))

    ds = {k: upsert_virtual(f"su_azt_{k}", scoped_sql(f"su_azt_{k}")) for k in ("team_day", "sync_hour", "locality", "points", "routes")}
    ds["card"] = upsert_virtual("su_azt_card_trend", CARD_TREND_SQL)
    ds["actions"] = upsert_virtual("su_azt_actions", ACTIONS_SQL)
    ds["legend"] = upsert_virtual("su_azt_map_legend", LEGEND_SQL)
    for k, d in ds.items():
        set_columns(d, {"map_layer": "'Team routes'"} if k == "routes" else {"trend_date": "trend_ts"} if k == "card" else None)

    # default day = the round's last day with a target (day 4): the mop-up day after it is small
    latest = run_sql("SELECT round_label, argMaxIf(day_label, campaign_day, campaign_day <= 4) AS day_label, "
                     "median(latitude) AS lat, median(longitude) AS lon FROM analytics.su_azt_points "
                     f"WHERE {SCOPE} GROUP BY round_label")[0]
    defaults = {"day": latest["day_label"]}
    view = {"latitude": latest["lat"], "longitude": latest["lon"], "zoom": 9, "bearing": 0, "pitch": 0}
    c = build_charts(ds, view)
    dash_id = upsert_dashboard(c, ds, defaults)

    data_ds = [ds[k] for k in ("team_day", "sync_hour", "locality", "points", "routes", "card", "actions")]
    all_ds = data_ds + [ds["legend"]]
    sup, mgr = role(ROLE_SUP, all_ds), role(ROLE_MGR, all_ds)
    rls(data_ds, sup)
    api("PUT", f"dashboard/{dash_id}", {"roles": [sup, mgr]})

    user(MANAGER, "AZT", "Campaign Manager", [mgr], password)
    # test supervisors: the facilities with most treatments in the round, one login each
    hfs = run_sql(f"SELECT hf_code, any(health_facility) AS name, sum(treated) AS n FROM analytics.su_azt_team_day "
                  f"WHERE {SCOPE} GROUP BY hf_code "
                  f"ORDER BY n DESC LIMIT {n_sup}")
    rows = []
    for h in hfs:
        uname = "sup_" + "".join(ch if ch.isalnum() else "_" for ch in h["hf_code"].lower())
        user(uname, "HF Supervisor", h["name"][:60], [sup], password)
        rows.append(f"('{uname}', '{h['hf_code']}')")
    ch_write("INSERT INTO analytics.su_azt_user_facility (username, hf_code) VALUES " + ", ".join(rows))
    print("supervisor logins -> facility:")
    for h, r in zip(hfs, rows, strict=True):
        print(f"  {r.split(',')[0][2:-1]}  ->  {h['name']} ({h['hf_code']})")
    print(f"dashboard: {BASE}/superset/dashboard/{SLUG}/")


if __name__ == "__main__":
    main()
