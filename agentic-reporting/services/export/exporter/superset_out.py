"""A Superset import bundle. Each fact table becomes a dataset with the pack's own definitions, so charts stay live and
can be filtered. A question Superset can't ask live (a compute step, say) is put in as a fixed copy, and says so.
Shapes follow lenspack/packages/hosts/superset/src/query.ts and layout.ts."""
import ast, io, json, re, uuid, zipfile

import yaml

from . import policy
from .fmt import cell, parse_time, resolve_time, rich, verdict
from .charts import TONE_FILL
from .model import below, chartable, low, meta, table_of, tone
from .silent import HALVES, SILENT, is_count, needs

NS = uuid.UUID("5b0c1f0e-3f0a-4d4e-9c60-6f2f6a1d7e10")
GRAIN = {"hour": "PT1H", "day": "P1D", "week": "P1W", "month": "P1M", "quarter": "P3M", "year": "P1Y"}
OPS = {"eq": "==", "neq": "!=", "in": "IN", "not_in": "NOT IN", "gte": ">=", "lte": "<="}


# A Superset table cuts long column names, so the two halves of Treated have the short names the other dashboards there use.
SHORT = {"treated_in_coverage": "Treated, with a target", "treated_without_target": "Treated, no target set"}


class NotLive(Exception):
    pass


def uid(*parts):
    return str(uuid.uuid5(NS, "/".join(map(str, parts))))


def ident(s):
    return '"' + str(s).replace('"', '""') + '"'


def lit(v):
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, (int, float)):
        return repr(v)
    # Superset may run dataset SQL through Jinja: a brace pair in data must never open a template.
    s = str(v).replace("'", "''")
    return "'" + re.sub(r"\{(?=[{%#])", "{' || '", s) + "'"


class Pack:
    def __init__(self, text, dialect, tenant):
        d = policy.read_yaml(text)
        self.d, self.dialect, self.tenant = d, dialect, tenant
        self.entities = d["entities"]
        self.dims = {x["key"]: x for x in d["dimensions"]}
        self.measures = {x["key"]: x for x in d["measures"]}
        self.needs = needs(d["measures"])

    def frag(self, s):
        if isinstance(s, dict):
            s = s.get(self.dialect) or s.get("default")
        if not isinstance(s, str):
            raise NotLive(f"it has no definition for {self.dialect}")
        return s

    def expr(self, x):
        return ident(x["field"]) if x.get("field") else f"({self.frag(x['sql'])})"

    def dim_on(self, key, entity):
        """The dimension's own expression on an entity, or None when it lives elsewhere."""
        d = self.dims.get(key)
        if not d:
            raise NotLive(f"{key} is not in the pack")
        if d["entity"] == entity:
            return self.expr(d)
        a = (d.get("also") or {}).get(entity)
        return self.expr(a) if a else None

    def time(self, entity):
        t = self.entities[entity].get("time")
        if not t:
            raise NotLive("its data has no date")
        if t.get("sql"):
            return self.frag(t["sql"])
        if t.get("unit") == "epoch_ms":
            return {"duckdb": f"epoch_ms(CAST({ident(t['field'])} AS BIGINT))", "postgres": f"(to_timestamp({ident(t['field'])} / 1000.0) AT TIME ZONE 'UTC')"}.get(self.dialect) or self.frag(None)
        return f"CAST({ident(t['field'])} AS TIMESTAMP)"

    def where(self, entity):
        e = self.entities[entity]
        w = []
        if e.get("tenant") and self.tenant:
            w.append(f"{ident(e['tenant'])} = {lit(self.tenant)}")
        w += [f"({self.frag(e[k])})" for k in ("filter", "where") if e.get(k)]
        return f" WHERE {' AND '.join(w)}" if w else ""

    def path(self, a, want):
        """Joins from an entity to one holding the dimension: many-to-one only, so no row is counted twice."""
        seen, queue = {a}, [(a, [])]
        while queue:
            e, p = queue.pop(0)
            if want(e):
                return e, p
            for j in self.entities[e].get("joins") or []:
                if j["type"] in ("many_to_one", "one_to_one") and j["to"] not in seen:
                    seen.add(j["to"]); queue.append((j["to"], p + [(j["to"], j["on"])]))
        raise NotLive("its parts can't be joined")


class Dataset:
    """One fact table with just the columns and metrics this report uses."""

    def __init__(self, pack, entity):
        self.p, self.entity = pack, entity
        self.dims, self.cols, self.metrics, self.joins, self.has_time = {}, {}, {}, {}, False

    def dim(self, key):
        if key not in self.dims:
            e, path = self.p.path(self.entity, lambda e: self.p.dim_on(key, e) is not None)
            for to, on in path:
                self.joins.setdefault(to, on)
            self.dims[key] = (e, self.p.dim_on(key, e))
        return key

    def time(self):
        self.p.time(self.entity)
        self.has_time = True
        return "event_time"

    def agg(self, key, depth=0):
        m = self.p.measures.get(key)
        if not m or depth > 6:
            raise NotLive(f"{key} is not a plain measure")
        if m["entity"] != self.entity:
            raise NotLive("it divides figures from two tables")
        if m.get("derived"):
            x = self.derived(m["derived"], depth)
            # A place that sent no records has no share: empty, not 0%.
            sent = [f"COALESCE({self.agg(b, depth + 1)}, 0) <> 0" if is_count(b) else f"{self.agg(b, depth + 1)} IS NOT NULL" for b in self.p.needs.get(key, ()) if self.p.measures[b]["entity"] == self.entity] if not depth else []
            return f"CASE WHEN {' AND '.join(sent)} THEN {x} END" if sent else x
        col = "m_" + key
        body = self.p.expr(m) if (m.get("field") or m.get("sql")) else "1"
        self.cols[col] = f"CASE WHEN ({self.p.frag(m['filter'])}) THEN {body} END" if m.get("filter") else body
        a, c = m.get("agg"), ident(col)
        simple = {"count": f"COUNT({c})", "sum": f"SUM({c})", "avg": f"AVG({c})", "min": f"MIN({c})", "max": f"MAX({c})", "count_distinct": f"COUNT(DISTINCT {c})"}
        if a in simple:
            return simple[a]
        q = {"median": 0.5, "p90": 0.9, "p95": 0.95, "p99": 0.99}.get(a)
        if q is None:
            raise NotLive(f"Superset has no {a}")
        return f"quantile_cont({c}, {q})" if self.p.dialect == "duckdb" else f"percentile_cont({q}) WITHIN GROUP (ORDER BY {c})"

    def derived(self, s, depth):
        def go(n):
            if isinstance(n, ast.Expression):
                return go(n.body)
            if isinstance(n, ast.Name):
                return self.agg(n.id, depth + 1)
            if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
                return repr(n.value)
            if isinstance(n, ast.BinOp):
                a, b = go(n.left), go(n.right)
                if isinstance(n.op, ast.Div):
                    return f"(CAST({a} AS DOUBLE PRECISION) / NULLIF({b}, 0))"
                op = {ast.Add: "+", ast.Sub: "-", ast.Mult: "*"}.get(type(n.op))
                if op:
                    return f"({a} {op} {b})"
            raise NotLive("its formula has a part Superset can't be given")
        try:
            return go(ast.parse(s, mode="eval"))
        except SyntaxError as e:
            raise NotLive("its formula can't be read") from e

    def metric(self, key, w):
        if key not in self.metrics:
            x = self.agg(key)
            if HALVES.search(key) and (self.p.measures.get("records") or {}).get("entity") == self.entity:  # as in the files: nothing arrived is not "0 treated"
                x = f"CASE WHEN COALESCE({self.agg('records')}, 0) <> 0 THEN {x} END"
            self.metrics[key] = x
        return key

    def sql(self):
        p = self.p
        by = {}
        for k, (e, x) in self.dims.items():
            by.setdefault(e, []).append(f"{x} AS {ident('d_' + k)}")
        root = by.pop(self.entity, []) + [f"{x} AS {ident(c)}" for c, x in self.cols.items()]
        if self.has_time:
            root.append(f"{p.time(self.entity)} AS {ident('t_event')}")
        E = ident(self.entity)
        pick = ([f"{E}.{ident('t_event')} AS event_time"] if self.has_time else []) + [f"{ident(e)}.{ident('d_' + k)} AS {ident(k)}" for k, (e, _) in self.dims.items()] + [f"{E}.{ident(c)} AS {ident(c)}" for c in self.cols]
        sub = lambda e, xs: f"(SELECT *{''.join(', ' + x for x in xs)} FROM {ident(p.entities[e]['source'])}{p.where(e)}) AS {ident(e)}"
        s = f"SELECT {', '.join(pick) or '1 AS one'}\nFROM {sub(self.entity, root)}"
        for to, on in self.joins.items():
            m = re.fullmatch(r"\s*(\w+)\.(\w+)\s*=\s*(\w+)\.(\w+)\s*", on)
            if not m:
                raise NotLive("a join can't be read")
            s += f"\nLEFT JOIN {sub(to, by.get(to, []))} ON {ident(m[1])}.{ident(m[2])} = {ident(m[3])}.{ident(m[4])}"
        return s


def adhoc(col, op, val, i):
    return {"expressionType": "SIMPLE", "clause": "WHERE", "subject": col, "operator": op, "comparator": val, "filterOptionName": f"filter_{i}"}


def live(s, ds, w, now):
    """(viz_type, params, query) for one section on its dataset. Raises NotLive with the reason."""
    q = s["query"]
    if q.get("compute"):
        raise NotLive("it has a calculation over time")
    if q["kind"] in ("rows", "points") and s.get("cut"):
        raise NotLive("it is a cut list whose order Superset would not repeat")
    if q.get("share") or q.get("other"):
        raise NotLive("it shows shares of a whole")
    where = []
    for f in q.get("filters") or []:
        c = ds.dim(f["dimension"])
        op, v = f.get("op", "eq"), f["value"]
        if op in OPS:
            where.append((c, OPS[op], v))
        elif op == "between":
            where += [(c, ">=", v[0]), (c, "<=", v[1])]
        elif op == "contains":
            where.append((c, "ILIKE", f"%{v}%"))
        else:
            raise NotLive(f"Superset has no “{op}” filter")
    params = {"adhoc_filters": [adhoc(c, o, v, i) for i, (c, o, v) in enumerate(where)], "color_scheme": "supersetColors"}
    span = "No filter"
    if q.get("time"):
        r = resolve_time(q["time"], now)
        if not r:
            raise NotLive("its dates can't be said to Superset")
        span = " : ".join(x.strftime("%Y-%m-%dT%H:%M:%S") for x in r)
    if q.get("time") or q["kind"] == "series":
        t = ds.time()
        params["adhoc_filters"].append(adhoc(t, "TEMPORAL_RANGE", span, "time"))
    ms = [ds.metric(m, w) for m in dict.fromkeys(m for m in [q.get("measure"), *(q.get("measures") or [])] if m)]
    query = {"columns": [], "metrics": ms, "orderby": [], "row_limit": 1000, "filters": [{"col": c, "op": o, "val": v} for c, o, v in where], "extras": {"where": "", "having": ""}, "annotation_layers": [], "post_processing": []}
    if q.get("time") or q["kind"] == "series":
        query["filters"].append({"col": "event_time", "op": "TEMPORAL_RANGE", "val": span})
    fmt = lambda m: {"percent": ".1%", "duration": ",.1f"}.get(next((c.get("format") for c in s["columns"] if c["key"] == m), None), ",d" if ds.p.measures[m].get("agg") in ("count", "sum", "count_distinct") else ",.2~f")
    if q["kind"] == "value":
        params.update(metric=ms[0], y_axis_format=fmt(ms[0]), header_font_size=0.4, subheader_font_size=0.15)
        if len(ms) > 1:
            params.update(query_mode="aggregate", metrics=ms, groupby=[])
            return "table", params, query
        return "big_number_total", params, query
    if q["kind"] == "series":
        g = q.get("grain", "day")
        query["columns"] = [{"timeGrain": GRAIN[g], "columnType": "BASE_AXIS", "sqlExpression": "event_time", "label": "event_time", "expressionType": "SQL"}]
        by = [ds.dim(q["by"])] if q.get("by") else []
        if by and len(table_of(s)[1]) and not s.get("grid"):
            raise NotLive("it has more lines than one chart holds")
        query["columns"] += by
        query["extras"]["time_grain_sqla"] = GRAIN[g]
        query["row_limit"] = 10000
        # Two units never share an axis: only the main measure is drawn, and the table has the rest.
        if s["show"] == "table" or len(ms) > 1 and s["show"] not in ("line", "bar"):
            params.update(query_mode="aggregate", groupby=["event_time", *by], metrics=ms, time_grain_sqla=GRAIN[g], temporal_columns_lookup={"event_time": True}, row_limit=10000, column_config={m: {"d3NumberFormat": fmt(m)} for m in ms})
            return "table", params, query
        query["metrics"] = ms[:1]
        params.update(x_axis="event_time", time_grain_sqla=GRAIN[g], metrics=ms[:1], groupby=by, y_axis_format=fmt(ms[0]), rich_tooltip=True, show_legend=bool(by), row_limit=10000, x_axis_time_format="%d %b", truncateYAxis=False)
        return ("echarts_timeseries_bar" if s["show"] == "bar" else "echarts_timeseries_line"), params, query
    if q["kind"] == "breakdown":
        d = [ds.dim(q["dimension"])] + ([ds.dim(q["by"])] if q.get("by") else [])
        pairs = {str(r[0]) for r in s["rows"]}
        if q.get("by") and s.get("maybe_more") and len(s["rows"]) != len(pairs):
            raise NotLive("it is cut to its top groups, each in several parts")
        asc = q.get("sort") == "asc"
        group = q.get("sortBy") == "group"
        n = len(s["rows"])
        order = ms[0]
        if s.get("maybe_more") and not q.get("by") and ms[0] in ds.p.needs:
            # Places without records come last, whichever way the list runs and whatever the database does with empty figures.
            order = {"expressionType": "SQL", "sqlExpression": f"COALESCE({ds.metrics[ms[0]]}, {'1e9' if asc else '-1e9'})", "label": "sort order", "hasCustomLabel": True, "optionName": "metric_sort_order"}
        if asc and q.get("by") and s.get("maybe_more"):
            # In a lowest-first list of split groups the data service counts "no figure" as nothing, so it comes first.
            order = {"expressionType": "SQL", "sqlExpression": f"COALESCE({ds.metrics[ms[0]]}, 0)", "label": "sort order", "hasCustomLabel": True, "optionName": "metric_sort_order"}
        query.update(columns=d, orderby=[[d[0] if group else order, asc], [d[0], True]] if not group else [[d[0], asc]], row_limit=n)
        if s["show"] == "table":
            params.update(query_mode="aggregate", groupby=d, metrics=ms, row_limit=n, order_desc=not asc, timeseries_limit_metric=None if group else order, column_config={m: {"d3NumberFormat": fmt(m)} for m in ms}, server_pagination=False)
            return "table", params, query
        query["metrics"] = ms[:1]
        stack = {"stack": "Stack"} if q.get("by") and ds.p.measures[ms[0]].get("agg") in ("count", "sum", "count_distinct") else {}
        params.update(x_axis=d[0], metrics=ms[:1], groupby=d[1:], orientation="horizontal", y_axis_format=fmt(ms[0]), row_limit=n, order_desc=not asc, xAxisForceCategorical=True, show_value=True, show_legend=bool(d[1:]), truncateYAxis=False,
                      x_axis_sort=d[0] if group else ms[0], x_axis_sort_asc=(not asc) if group else asc, **stack)
        return "echarts_timeseries_bar", params, query
    if q["kind"] == "rows":
        cs = [ds.dim(c) for c in q["columns"]]
        query.update(columns=cs, metrics=[], row_limit=1000, orderby=[])
        params.update(query_mode="raw", all_columns=cs, row_limit=1000)
        if q.get("orderBy"):
            query["orderby"] = [[q["orderBy"]["key"], q["orderBy"].get("dir") == "asc"]]
            params["order_by_cols"] = [json.dumps(query["orderby"][0])]
        return "table", params, query
    if q["kind"] == "points":
        raise NotLive("a live map would put a dot on every recorded position; these pins are one average for each place")
    raise NotLive("Superset has no chart for it")


def fixed(s):
    """The answer itself as a dataset: no source table needed, and it never changes."""
    cols, rows = s["columns"], s["rows"][:500]
    names, seen = [], set()
    for c in cols:
        n = c["label"]
        while n in seen:
            n += " "
        seen.add(n); names.append(n)
    # A column with a word in it ("Under 10") is text all the way down: a database won't mix the two.
    text = [any(isinstance(r[i], str) for r in rows) for i, c in enumerate(cols)]
    rows = [[cell(v, c) if t and c["kind"] == "measure" else v for v, c, t in zip(r, cols, text)] for r in rows]
    vals = ",\n".join("(" + ", ".join(lit(v) for v in r) + ")" for r in rows)
    return names, text, rows, f"SELECT * FROM (VALUES\n{vals}\n) AS fixed_copy({', '.join(ident(n) for n in names)})"


def dump(d):
    return yaml.safe_dump(d, sort_keys=False, allow_unicode=True, width=110)


def md(s):
    """User text inside dashboard Markdown: no HTML, links or styling of its own."""
    s = str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return re.sub(r"([\\`*_\[\]()#!|~])", r"\\\1", s)


def styled(text):
    """A text part's own bold and lists, with everything else in it made inert."""
    out = ["- " * item + "".join(f"**{md(t.strip())}**" if b else md(t) for t, b in bits) for item, bits in rich(text)]
    return "\n\n".join(out)


def file_name(s):
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")[:60] or "item"


def render(doc):
    p = doc["pack"]
    dialect = {"postgresql": "postgres"}.get(doc["source_kind"], doc["source_kind"])
    pack = Pack(p["yaml"], dialect, p["tenant"]) if p["yaml"] else None
    now = parse_time(doc["now"])
    key = doc["id"] + ("/partner" if doc["audience"] == "partner" else "")
    db = uid("database", dialect)
    uri = "duckdb:////data/reporting.duckdb?access_mode=read_only" if dialect == "duckdb" else "postgresql+psycopg2://YOUR-READER@YOUR-DATABASE-HOST:5432/YOUR-DATABASE"
    files, sets, charts, notes, used = {}, {}, [], [], []
    # A status keeps its own colour, whatever other words are in the dashboard.
    colours = {}
    for s in doc["sections"]:
        if s["status"] == "ok" and s.get("band"):
            for x in s["rows"]:
                v = x[s["band"]["col"]]
                if tone(v):
                    colours[cell(v, s["columns"][s["band"]["col"]])] = colours[str(v)] = {"DIFFERENT IN EACH CYCLE": "#0B9A8A"}.get(str(v).upper(), TONE_FILL[tone(v)])
    for i, s in enumerate(doc["sections"], 1):
        if s["status"] != "ok":
            notes.append(f"{s['title']}: {s['message']}") if s["query"] else None
            continue
        q = s["query"]
        why = None
        try:
            if doc["audience"] == "partner":
                # A live chart would read the counts this file hides, so partners get the checked figures and nothing else.
                raise NotLive("partner files hold only figures checked for small numbers")
            if pack is None:
                raise NotLive("the data service does not show its definitions to this person")
            ent = q.get("entity") or (pack.measures.get(q.get("measure")) or {}).get("entity")
            if ent not in pack.entities:
                raise NotLive("its table is not in the pack")
            # A trial first, so a section that turns out not to work leaves nothing behind in the shared dataset.
            trial = Dataset(pack, ent); live(s, trial, None, now); trial.sql()
            ds = sets.setdefault(ent, Dataset(pack, ent))
            viz, params, query = live(s, ds, None, now)
            dsid, name = uid(key, "dataset", ent), s["title"]
        except NotLive as e:
            why = str(e)
            names, text, _, sql = fixed(s)
            viz, name, dsid = "table", s["title"] + " (fixed copy)", uid(key, "fixed", s["id"], i)
            params = {"query_mode": "raw", "all_columns": names, "row_limit": 1000, "adhoc_filters": [],
                      "column_config": {n: {"d3NumberFormat": ".1%" if c.get("format") == "percent" else ",.2~f"} for n, c, t in zip(names, s["columns"], text) if c["kind"] == "measure" and not t}}
            query = {"columns": names, "metrics": [], "orderby": [], "row_limit": 1000, "filters": [], "extras": {"where": "", "having": ""}}
            mi = next((n for n, c in enumerate(s["columns"]) if c["key"] == q.get("measure")), None)
            draw = mi is not None and not text[mi] and not q.get("by")
            if draw and (q["kind"] == "value" or chartable(s) in ("bar", "columns", "line")):
                f = ".1%" if s["columns"][mi].get("format") == "percent" else ",.2~f"
                query.update(columns=[] if q["kind"] == "value" else names[:1], metrics=["figure"], orderby=[["figure", False]] if q["kind"] == "breakdown" else [])
                if q["kind"] == "value":
                    viz, params = "big_number_total", {"metric": "figure", "y_axis_format": f, "adhoc_filters": [], "header_font_size": 0.4, "subheader_font_size": 0.15}
                else:
                    viz, params = "echarts_timeseries_bar", {"x_axis": names[0], "metrics": ["figure"], "groupby": [], "adhoc_filters": [], "xAxisForceCategorical": True, "show_value": True, "y_axis_format": f, "row_limit": 1000,
                                                             "x_axis_sort": names[0] if q["kind"] == "series" else "figure", "x_axis_sort_asc": q["kind"] == "series", **({"orientation": "horizontal"} if q["kind"] == "breakdown" else {})}
            if chartable(s) == "map":
                ks = [c["key"] for c in s["columns"]]
                lat, lon = names[ks.index("lat")], names[ks.index("lon")]
                colour = names[s["band"]["col"]] if s.get("band") else None
                query.update(columns=list(dict.fromkeys([lon, lat, names[0], *([colour] if colour else [])])))
                viz, params = "deck_scatter", {"spatial": {"type": "latlong", "lonCol": lon, "latCol": lat}, "row_limit": 5000, "filter_nulls": True, "point_radius_fixed": {"type": "fix", "value": 2000}, "point_unit": "square_m", "min_radius": 5, "max_radius": 14, "multiplier": 1,
                                               "adhoc_filters": [], "js_columns": [names[0]], "mapbox_style": "tile://https://tile.openstreetmap.org/{z}/{x}/{y}.png", "autozoom": True, "legend_position": "tr", "viewport": {"longitude": 8, "latitude": 9.5, "zoom": 6, "bearing": 0, "pitch": 0},
                                               **({"dimension": colour, "color_scheme": "supersetColors"} if colour else {"color_picker": {"r": 26, "g": 100, "b": 150, "a": 1}})}
            sets[("fixed", i)] = {"uuid": dsid, "name": f"{doc['title']}: {name}"[:200], "sql": sql, "figure": f"SUM({ident(names[mi])})" if draw else None, "cols": [(n, "STRING" if c["kind"] != "measure" or t else "FLOAT") for n, c, t in zip(names, s["columns"], text)], "why": why}
            notes.append(f"{s['title']}: a fixed copy of the figures, {low(doc['upto'])}, because {why}. It does not update.") if doc["audience"] != "partner" else None
        params["viz_type"] = viz
        # Importing a dashboard again replaces the dashboard but keeps charts it already knows. A changed chart needs a new id.
        same = json.dumps([viz, params, query, dsid if not why else sets[("fixed", i)]["sql"], doc["data_time"]], sort_keys=True, default=str)
        cid = uid(key, "chart", s["id"], i, same)
        if why:
            dsid = sets[("fixed", i)]["uuid"] = uid(dsid, sets[("fixed", i)]["sql"])
        if below(s):
            notes.append(f"{s['title']}: {below(s)}")
        if not why and any(SILENT in r for r in s["rows"]):
            notes.append(f"{s['title']}: this chart is live. A place that sent no records has an empty figure in it, not 0%.")
        used.append((cid, dsid, i, name, viz, params, query, why, s))
    ids = {uid(key, "dataset", e): uid(key, "dataset", e, d.sql(), json.dumps(d.metrics, sort_keys=True)) for e, d in sets.items() if isinstance(d, Dataset)}
    for cid, dsid, i, name, viz, params, query, why, s in used:
        dsid = ids.get(dsid, dsid)
        cid = uid(cid, dsid)
        ctx = {"datasource": {"id": 1, "type": "table"}, "force": False, "queries": [query], "form_data": {**params, "datasource": "1__table"}, "result_format": "json", "result_type": "full"}
        desc = f"{s['words']} {doc['upto']}." + (f" Fixed copy: {why}." if why else "")
        charts.append((s, cid, name, viz))
        files[f"charts/{i:02d}_{file_name(name)}.yaml"] = dump({"slice_name": name[:250], "description": desc[:3000], "certified_by": None, "certification_details": None, "viz_type": viz, "params": params, "query_context": json.dumps(ctx), "cache_timeout": None, "uuid": cid, "version": "1.0.0", "dataset_uuid": dsid})
    if doc["audience"] == "partner":
        notes.append(f"Partner version: every chart is a fixed copy of the figures, {low(doc['upto'])}, after small numbers were taken out. Nothing here reads the campaign's tables.")
    labels = {d["key"]: {**d, "label": SHORT.get(d["key"], d["label"])} for d in doc["definitions"]}
    dbname = "Campaign reporting data" + (" (synthetic)" if doc["synthetic"] else "")
    for ent, ds in sets.items():
        base = {"main_dttm_col": None, "default_endpoint": None, "offset": 0, "cache_timeout": None, "schema": None, "params": None, "template_params": None, "filter_select_enabled": True, "fetch_values_predicate": None, "extra": None, "normalize_columns": False, "always_filter_main_dttm": False}
        col = lambda n, t, dt=False, label=None: {"column_name": n, "verbose_name": label, "is_dttm": dt, "is_active": True, "type": t, "groupby": True, "filterable": True, "expression": None, "description": None, "python_date_format": None, "extra": None}
        if isinstance(ds, dict):
            y = {"table_name": ds["name"], "description": f"Fixed copy, {low(doc['upto'])}: {ds['why']}.", **base, "sql": ds["sql"], "uuid": ds["uuid"], "metrics": [{"metric_name": "count", "verbose_name": "Rows", "metric_type": "count", "expression": "COUNT(*)"}, *([{"metric_name": "figure", "verbose_name": "Figure", "metric_type": None, "expression": ds["figure"]}] if ds["figure"] else [])], "columns": [col(n, t) for n, t in ds["cols"]]}
        else:
            cs = ([col("event_time", "TIMESTAMP", True, "Date")] if ds.has_time else []) + [col(k, "VARCHAR", label=doc["dim_labels"].get(k)) for k in ds.dims] + [{**col(c, "DOUBLE"), "groupby": False, "filterable": False} for c in ds.cols]
            ms = [{"metric_name": k, "verbose_name": labels.get(k, {}).get("label", k), "metric_type": None, "expression": x, "description": " ".join(v for v in (labels.get(k, {}).get("plain"), labels.get(k, {}).get("formula") and f"Formula: {labels[k]['formula']}") if v) or None,
                   "d3format": ".1%" if ds.p.measures[k].get("format") == "percent" else None, "warning_text": None, "extra": None} for k, x in ds.metrics.items()]
            y = {"table_name": f"{doc['title']}: {ent.replace('_', ' ')}"[:200], "description": f"{pack.entities[ent].get('grain', '')}. Made by the export service from the reporting pack's definitions.", **base, "main_dttm_col": "event_time" if ds.has_time else None, "sql": ds.sql(), "uuid": ids[uid(key, "dataset", ent)], "metrics": ms, "columns": cs}
        y.update(version="1.0.0", database_uuid=db)
        files[f"datasets/{file_name(dbname)}/{file_name(y['table_name'])}_{y['uuid'][:6]}.yaml"] = dump(y)
    files[f"databases/{file_name(dbname)}.yaml"] = dump({"database_name": dbname, "sqlalchemy_uri": uri, "cache_timeout": None, "expose_in_sqllab": False, "allow_run_async": False, "allow_ctas": False, "allow_cvas": False, "allow_dml": False, "allow_csv_upload": False,
                                                           "extra": {"metadata_params": {}, "engine_params": {}, "metadata_cache_timeout": {}, "schemas_allowed_for_csv_upload": []}, "uuid": db, "version": "1.0.0"})

    # Layout: the title, then neighbouring figures in one row, then each section.
    pos = {"DASHBOARD_VERSION_KEY": "v2", "ROOT_ID": {"id": "ROOT_ID", "type": "ROOT", "children": ["GRID_ID"]}, "GRID_ID": {"id": "GRID_ID", "type": "GRID", "children": [], "parents": ["ROOT_ID"]}, "HEADER_ID": {"id": "HEADER_ID", "type": "HEADER", "meta": {"text": doc["title"]}}}

    def row(items):
        rid = f"ROW-{len(pos)}"
        pos[rid] = {"id": rid, "type": "ROW", "children": [x["id"] for x in items], "parents": ["ROOT_ID", "GRID_ID"], "meta": {"background": "BACKGROUND_TRANSPARENT"}}
        pos["GRID_ID"]["children"].append(rid)
        for x in items:
            pos[x["id"]] = {**x, "children": [], "parents": ["ROOT_ID", "GRID_ID", rid]}

    def words(text, h):
        return {"id": f"MARKDOWN-{len(pos)}", "type": "MARKDOWN", "meta": {"width": 12, "height": h, "code": text}}

    facts = "  \n".join(f"**{k}:** {md(v)}" for k, v in meta(doc))
    a = doc.get("answer")
    lead = "" if not a else f"## {md(a['line'])}\n" + "\n\n".join(x for x in (md(a["detail"]), f"**{md(a['title'])}** " + "; ".join(md(p["name"] + (f" {p['value']}" + "".join(f" ({x})" for x in verdict(p)[1:-1]) if p["status"] else "")) for p in a["places"]) if a["places"] else "") if x) + "\n\n"
    built = doc.get("parts_first")
    head = ("" if built else lead) + (f"**{md(doc['limits'])}**\n\n" if doc["limits"] else "") + (f"### {md(doc['subtitle'])}\n" if doc["subtitle"] else "") + (f"**{md(doc['synthetic'])}**\n\n" if doc["synthetic"] else "") + facts
    row([words(head, (26 if doc["synthetic"] else 22) + (14 if lead and not built else 0))])
    by_sec = {id(s): (cid, name, viz) for s, cid, name, viz in charts}
    tiles = []
    def flush():
        while tiles:
            part = tiles[:4]; del tiles[:4]
            for x in part:
                x["meta"]["width"] = 12 // len(part)
            row(part)
    for n, s in enumerate(doc["sections"]):
        if s.get("heading"):
            flush(); row([words(f"## {md(s['title'])}", 10)])
        if s["text"]:
            flush()
            row([words(f"### {md(s['title'])}\n\n{styled(s['text'])}", min(60, 12 + len(s["text"]) // 40))])
        if id(s) not in by_sec:
            continue
        cid, name, viz = by_sec[id(s)]
        x = {"id": f"CHART-{n}", "type": "CHART", "meta": {"width": 12, "height": 18 if viz == "big_number_total" else 60 if viz == "deck_scatter" else 50, "uuid": cid, "sliceName": name, "chartId": n + 1}}
        if viz == "big_number_total":
            tiles.append(x)
        else:
            flush(); row([x])
    flush()
    if built and lead:
        row([words(lead.strip(), 20)])
    how = ["### How the numbers were worked out", ""] + [f"- **{md(d['label'])}**: {md(d['plain'])}{' Formula: ' + md(d['formula']) if d['formula'] else ''}" for d in doc["definitions"]] + [f"- **{md(k)}**: {md(v)}" for k, v in doc["notes"]] + [f"- {md(x)}" for x in notes]
    row([words("\n".join(how), min(100, 14 + 4 * len(how)))])
    files[f"dashboards/{file_name(doc['title'])}.yaml"] = dump({"dashboard_title": doc["title"], "description": f"{doc['campaign']}. {doc['upto']}. Generated {doc['generated']}. {doc['synthetic'] or ''}".strip(), "css": "", "slug": None, "uuid": uid(key, "dashboard"), "position": pos,
                                                                "metadata": {"color_scheme": "supersetColors", "label_colors": colours, "refresh_frequency": 0, "expanded_slices": {}, "timed_refresh_immune_slices": [], "cross_filters_enabled": True, "native_filter_configuration": []}, "version": "1.0.0", "published": False})
    files["metadata.yaml"] = dump({"version": "1.0.0", "type": "Dashboard", "timestamp": doc["now"]})
    files["README.md"] = f"""# {doc['title']}: Superset bundle

{doc['synthetic'] or ''}

1. In Superset open Dashboards, then Import, and choose this zip.
2. The database is `{dbname}` ({dialect}). The address in the bundle is a placeholder with no password. Set the real one, with a read-only account, under Settings, Database Connections{'; the `duckdb-engine` package must be installed in Superset' if dialect == 'duckdb' else ''}.
3. {'Charts show a fixed copy of the figures; any DuckDB or Postgres connection can draw them.' if doc['audience'] == 'partner' else "Charts are live on the reporting tables, with dates fixed to those of the report. Edit a chart's time range to make it move."}

{'Good to know:' if notes else 'Every section is live.'}
{chr(10).join('- ' + n for n in notes)}

Superset applies its own access rules, not the reporting tool's roles.
"""
    b = io.BytesIO()
    root = f"dashboard_export_{file_name(doc['title'])}"
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for k, v in files.items():
            z.writestr(f"{root}/{k}", v)
    return b.getvalue(), "zip"
