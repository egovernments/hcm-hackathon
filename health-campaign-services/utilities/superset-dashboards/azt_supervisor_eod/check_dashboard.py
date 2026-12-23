"""Checks the AZT supervisor dashboard: runs each chart's query (metrics, groupby, the dashboard's default
filters) through Superset's chart-data API as a given user, and reports errors, row counts and the health
facilities in the result (to check the supervisors' row-level security). Prints counts only, no row data.
Environment: SUPERSET_URL, CHECK_USER, CHECK_PASSWORD."""
import json
import os
import sys

import build_dashboard as b


def login_as(user, pw):
    b.HEADERS.pop("Authorization", None)
    tok = b.api("POST", "security/login", {"username": user, "password": pw, "provider": "db", "refresh": False})
    b.HEADERS["Authorization"] = "Bearer " + tok["access_token"]
    b.HEADERS["X-CSRFToken"] = b.api("GET", "security/csrf_token/")["result"]


def main():
    login_as(os.environ["CHECK_USER"], os.environ["CHECK_PASSWORD"])
    dash = b.api("GET", f"dashboard/{b.SLUG}")["result"]
    md = json.loads(dash["json_metadata"])
    defaults = {}
    for f in md["native_filter_configuration"]:
        flt = (f.get("defaultDataMask") or {}).get("extraFormData", {}).get("filters") or []
        for x in flt:
            defaults[x["col"]] = (x["val"], f["chartsInScope"])
    charts = b.api("GET", f"dashboard/{b.SLUG}/charts")["result"]
    todo = []   # (chart id used for filter scope, chart dict); map layers are checked under the map's scope
    for ch in charts:
        if ch["form_data"].get("viz_type") == "deck_multi":
            for lid in ch["form_data"].get("deck_slices") or []:
                lay = b.api("GET", f"chart/{lid}")["result"]
                todo.append((ch["id"], {"id": lid, "slice_name": lay["slice_name"], "form_data": json.loads(lay["params"])}))
        else:
            todo.append((ch["id"], ch))
    ok = True
    for scope_id, ch in todo:
        cid, p = ch["id"], ch["form_data"]
        viz = p.get("viz_type")
        metrics = p.get("metrics") or ([p["metric"]] if p.get("metric") else [])
        if viz == "mixed_timeseries":
            metrics = metrics + (p.get("metrics_b") or [])
        cols = list(p.get("groupby") or []) + list(p.get("groupbyRows") or []) + list(p.get("groupbyColumns") or [])
        if p.get("x_axis") and viz == "big_number":   # cards: daily time grain on the x-axis, as Superset sends it
            cols.append({"timeGrain": "P1D", "columnType": "BASE_AXIS", "sqlExpression": p["x_axis"],
                         "label": p["x_axis"], "expressionType": "SQL"})
        elif p.get("x_axis"):
            cols.append(p["x_axis"])
        if p.get("query_mode") == "raw":
            cols, metrics = list(p.get("all_columns") or []), []
        if viz in ("deck_scatter", "deck_path"):
            cols = ["latitude", "longitude"] + (["path_json"] if viz == "deck_path" else [])
            metrics = []
        cols = cols + ["health_facility"] if metrics and "health_facility" not in cols else cols
        filters = [{"col": col, "op": "IN", "val": val} for col, (val, scope) in defaults.items()
                   if scope_id in scope and col != "map_layer"]
        where = " AND ".join(x["sqlExpression"] for x in p.get("adhoc_filters") or [] if x.get("clause") == "WHERE")
        q = {"columns": cols, "metrics": metrics, "filters": filters, "row_limit": p.get("row_limit") or 1000,
             "extras": {"where": where} if where else {}}
        body = {"datasource": {"id": ch["form_data"]["datasource"].split("__")[0], "type": "table"},
                "queries": [q], "result_format": "json", "result_type": "full", "force": True}
        r = b.api_soft("POST", "chart/data", body)
        kb = len(json.dumps(r)) // 1024
        if "error" in r:
            ok = False
            print(f"chart {cid:>3} {ch['slice_name'][:45]:45} ERROR {r['error'][:300]}")
            continue
        res = r["result"][0]
        data = res.get("data") or []
        hfs = {row.get("health_facility") for row in data if isinstance(row, dict) and "health_facility" in row}
        print(f"chart {cid:>3} {ch['slice_name'][:45]:45} rows {res.get('rowcount', len(data)):>6}"
              f"  facilities {len(hfs) if hfs else '-':>4}  {kb:>6} KB")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
