"""Puts dashboards from an export file into a Superset, and checks what each role gets to see. Used by switch.py."""
import http.cookiejar, io, json, re, subprocess, urllib.error, urllib.parse, urllib.request, uuid, zipfile

import yaml

TOKENS = '''
import json
from datetime import timedelta
from superset.app import create_app
app = create_app()
with app.app_context():
    from flask_jwt_extended import create_access_token
    from superset import security_manager as sm
    print("TOKENS" + json.dumps({u.username: [create_access_token(identity=str(u.id), expires_delta=timedelta(minutes=10)), [r.name for r in u.roles]] for u in sm.get_all_users() if u.username.startswith("hcm_") and u.active}))'''


class Api:
    """Superset's API as one person."""
    def __init__(self, url, token):
        self.url, self.open = url + "/api/v1", urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())).open
        self.head = {"Accept": "application/json", "Authorization": f"Bearer {token}", "Referer": url}
        self.head["X-CSRFToken"] = self("/security/csrf_token/")["result"]

    def __call__(self, path, body=None, method=None, kind="application/json", raw=False):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
        try: r = self.open(urllib.request.Request(self.url + path, data=data, method=method, headers={**self.head, **({"Content-Type": kind} if data else {})}), timeout=120).read()
        except urllib.error.HTTPError as e: raise RuntimeError(f"{path.split('?')[0]}: {e.code} {e.read().decode(errors='replace')[:300]}") from None
        return r if raw else json.loads(r or b"{}")


def admin(url, file):
    r = urllib.request.Request(f"{url}/api/v1/security/login", data=json.dumps({"username": "admin", "password": open(file).read().strip(), "provider": "db", "refresh": False}).encode(), headers={"Content-Type": "application/json"})
    return Api(url, json.loads(urllib.request.urlopen(r, timeout=60).read())["access_token"])


def every(api, what):
    out = []
    while True:
        page = api(f"/{what}/?q=" + urllib.parse.quote(f"(page:{len(out) // 100},page_size:100)", safe=""))["result"]; out += page
        if len(page) < 100: return out


def saved_metrics(params):
    """The metrics a chart only names. One with its formula in the chart is an object, not a name."""
    if isinstance(params, str): params = json.loads(params)
    out = set()
    for k in ("metric", "metrics", "metrics_b", "metric_2", "percent_metrics", "secondary_metric", "timeseries_limit_metric", "series_limit_metric", "size", "x", "y"):
        v = params.get(k); out |= {m for m in (v if isinstance(v, list) else [v]) if isinstance(m, str) and m}
    return out


def put(api, file):
    """Imports and publishes the dashboards in the file. They may only use the access owner's datasets, and must find them here: an import never brings a dataset
    of its own, because that one would have no row rules. Datasets have another id in every Superset, so they are matched by name."""
    z = zipfile.ZipFile(file); names = [n for n in z.namelist() if n.endswith(".yaml")]; text = {n: z.read(n).decode() for n in names}
    part = lambda kind: {n: t for n, t in text.items() if f"/{kind}/" in n}
    field = lambda t, k: (re.search(rf"^{k}: *['\"]?([^'\"\n]+)", t, re.M) or [None, None])[1]
    here = {k: {d[n]: d for d in every(api, k)} for k, n in (("dataset", "table_name"), ("database", "database_name"))}; change, sets = {}, {}
    for kind, name in (("dataset", "table_name"), ("database", "database_name")):
        for n, t in part(kind + "s").items():
            x = field(t, name)
            if not str(x).startswith("hcm_"): raise RuntimeError(f"the file uses the {kind} “{x}”, which has no rules for who sees which rows")
            if x not in here[kind]: raise RuntimeError(f"this Superset has no {kind} “{x}”")
            full = api(f"/{kind}/{here[kind][x]['id']}")["result"]; change[field(t, "uuid")] = str(full.get("uuid") or here[kind][x]["uuid"])
            if kind == "dataset": sets[field(t, "uuid")] = (x, {m["metric_name"] for m in full["metrics"]})
    # A saved metric is one a chart only names. Its formula lives in the dataset, so it must be there already, or the chart arrives broken.
    lacks = {}
    for t in part("charts").values():
        c = yaml.safe_load(t); name, has = sets[c["dataset_uuid"]] if c.get("dataset_uuid") in sets else (None, set())
        if name is None: raise RuntimeError(f"the chart “{c['slice_name']}” uses a dataset that is not in the file")
        for m in sorted(saved_metrics(c.get("params") or {}) - has): lacks.setdefault(f"{name}: {m}", []).append(c["slice_name"])
    if lacks: raise RuntimeError("these saved metrics are not on the datasets here: " + "; ".join(f"{k} (chart “{v[0]}”{f' and {len(v) - 1} more' if v[1:] else ''})" for k, v in lacks.items()))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as w:
        for n, t in text.items():
            for a, b in change.items(): t = t.replace(a, b)
            w.writestr(n, t)
    mark = uuid.uuid4().hex; body = b"".join(f'--{mark}\r\nContent-Disposition: form-data; name="{k}"{f}\r\n\r\n'.encode() + v + b"\r\n" for k, f, v in (("formData", '; filename="d.zip"', out.getvalue()), ("overwrite", "", b"true"), ("passwords", "", b"{}"))) + f"--{mark}--\r\n".encode()
    api("/dashboard/import/", body, kind=f"multipart/form-data; boundary={mark}")
    ids = [field(t, "uuid") for t in part("dashboards").values()]; done = []
    for i in ids:
        d = api(f"/dashboard/{i}")["result"]; ruled = {x["id"] for n, x in here["dataset"].items() if n.startswith("hcm_")}
        uses = {t["datasetId"] for f in json.loads(d.get("json_metadata") or "{}").get("native_filter_configuration") or [] for t in f.get("targets") or [] if "datasetId" in t} | {int(str(c["form_data"].get("datasource", "0")).split("__")[0]) for c in api(f"/dashboard/{d['id']}/charts")["result"]}
        if uses - ruled: raise RuntimeError(f"“{d['dashboard_title']}” has a chart or filter on a dataset without rules after the import: {sorted(uses - ruled)}. It stays unpublished")
        api(f"/dashboard/{d['id']}", {"published": True}, "PUT"); done.append(d["dashboard_title"])
    return done


def figures(api, dash):
    """How many charts of this dashboard give this person at least one number. A chart has no saved query here, so it is put together from its settings, as the page does."""
    good, bad = 0, []
    for c in api(f"/dashboard/{dash}/charts")["result"]:
        f = c["form_data"]; metrics = f.get("metrics") or ([f["metric"]] if f.get("metric") else []); x = f.get("x_axis")
        kind, _, _ = str(f.get("datasource", "")).partition("__"); columns = [g for g in [*(f.get("groupby") or []), *(f.get("columns") or []), *([x] if x else [])] if isinstance(g, str)]
        if not kind.isdigit() or not (metrics or columns or f.get("all_columns")): continue
        q = {"metrics": metrics, "columns": columns or ([] if metrics else f["all_columns"]), "row_limit": 50}
        try: r = api("/chart/data", {"datasource": {"id": int(kind), "type": "table"}, "force": True, "result_format": "json", "result_type": "full", "queries": [q]})["result"][0]
        except RuntimeError as e: bad.append(f"{c['slice_name']}: {e}"); continue
        if any(isinstance(v, (int, float)) and not isinstance(v, bool) for row in r.get("data") or [] for v in row.values()): good += 1
        else: bad.append(f"{c['slice_name']}: {r.get('error') or 'no figures'}")
    return good, bad


def by_role(url, container):
    """For the access owner's test account of every person: the dashboards they can open that give figures. {account: ([titles], [what is wrong], has any data at all)}"""
    r = subprocess.run(["docker", "exec", "-i", container, "python", "-"], input=TOKENS, text=True, capture_output=True); m = re.search(r"TOKENS(.*)", r.stdout)
    if not m: raise RuntimeError(f"no test accounts to look with: {r.stderr[-200:]}")
    out = {}
    for user, (token, roles) in sorted(json.loads(m[1]).items()):
        api, fine, wrong = Api(url, token), [], []
        for d in every(api, "dashboard"):
            good, bad = figures(api, d["id"])
            if good: fine.append(d["dashboard_title"])
            wrong += [f"{d['dashboard_title']}, {b}" for b in bad]
        rows = 0
        if not fine:
            for d in every(api, "dataset"):
                if rows: break
                try: rows += api("/chart/data", {"datasource": {"id": d["id"], "type": "table"}, "force": True, "result_format": "json", "result_type": "full", "queries": [{"columns": [], "metrics": [{"expressionType": "SQL", "sqlExpression": "count(*)", "label": "n"}], "row_limit": 1}]})["result"][0]["data"][0]["n"] or 0
                except (RuntimeError, IndexError, KeyError): pass
        out[user] = (fine, wrong, bool(fine or rows))
    return out
