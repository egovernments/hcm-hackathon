"""Import each sample's bundle into the throwaway Superset and check every chart's data against the lenspack API.
    .venv/bin/python superset/prove.py [sample ...]"""
import os
import http.cookiejar, io, json, math, sys, time, urllib.error, urllib.request, uuid, zipfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from exporter import model
from exporter.lens import Lens

BASE, EXPORT = os.environ.get("SUPERSET_URL", "http://127.0.0.1:8517"), os.environ.get("EXPORT_URL", "http://127.0.0.1:8514")
jar = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
head = {}


def call(path, data=None, base=BASE, raw=False, **h):
    r = urllib.request.Request(base + path, data=data if data is None or isinstance(data, bytes) else json.dumps(data).encode(), headers={**({"Content-Type": "application/json"} if data is not None else {}), "Referer": BASE, **(head if base == BASE else {}), **h})
    try:
        b = jar.open(r, timeout=120).read()
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{path}: {e.code} {e.read()[:1500].decode()}")
    return b if raw else json.loads(b)


def login():
    pw = (ROOT / ".secrets/superset_admin").read_text().strip()
    head["Authorization"] = "Bearer " + call("/api/v1/security/login", {"username": "admin", "password": pw, "provider": "db", "refresh": False})["access_token"]
    head["X-CSRFToken"] = call("/api/v1/security/csrf_token/")["result"]


def norm(v):
    if v is None or v in ("", "(none)"):
        return None
    try:
        return round(float(v), 9)
    except (TypeError, ValueError):
        return str(v)


def same(a, b):
    return a == b or (isinstance(a, float) and isinstance(b, float) and math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9))


def sort_key(r):
    return [(x is None, str(x) if not isinstance(x, float) else f"{x:.6f}") for x in r]


def main():
    login()
    bad = checked = figures = fixed = 0
    for name in [a for a in sys.argv[1:]] or ["daily-smc", "cumulative-smc", "bednet-stock", "partner-summary", "cumulative-smc:partner"]:
        file, _, who = name.partition(":")
        spec = {**json.loads((ROOT / f"samples/{file}.json").read_text()), **({"audience": "partner"} if who else {})}
        z = call("/render", {"spec": spec, "format": "superset", "role": "national"}, base=EXPORT, raw=True, **{"X-Demo-Role": "national", "X-Demo-Person": "national"})
        b = uuid.uuid4().hex
        form = f'--{b}\r\nContent-Disposition: form-data; name="formData"; filename="b.zip"\r\nContent-Type: application/zip\r\n\r\n'.encode() + z + f'\r\n--{b}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--{b}--\r\n'.encode()
        call("/api/v1/dashboard/import/", form, **{"Content-Type": f"multipart/form-data; boundary={b}"})
        lens = Lens("national", time.monotonic() + 300)
        doc = model.build(spec, "national", lens, "superset")
        byname = {}
        for s in doc["sections"]:
            byname[s["title"]] = s
        zf = zipfile.ZipFile(io.BytesIO(z))
        for f in sorted(n for n in zf.namelist() if "/charts/" in n):
            c = yaml.safe_load(zf.read(f))
            s = byname[c["slice_name"].removesuffix(" (fixed copy)")]
            cid = call(f"/api/v1/chart/{c['uuid']}")["result"]["id"]
            res = call(f"/api/v1/chart/{cid}/data/?force=true")["result"][0]
            ctx = json.loads(c["query_context"])["queries"][0]
            names = [x if isinstance(x, str) else x["label"] for x in ctx["columns"]] + ctx["metrics"]
            if res["data"] and any(n not in res["data"][0] for n in names):
                print("KEYS", c["slice_name"], names, list(res["data"][0]))
            got = [[r.get(n) for n in names] for r in res["data"]]
            if c["slice_name"].endswith("(fixed copy)"):
                from exporter.superset_out import fixed as copy
                fixed += 1
                labels, _, shown, _ = copy(s)
                mi = next((i for i, k in enumerate(s["columns"]) if k["key"] == s["query"].get("measure")), 0)
                want = [[r[labels.index(n)] if n in labels else r[mi] for n in names] for r in shown]
            else:
                # The API again, straight, with only what this chart asks for.
                pos = {{"lat": "latitude", "lon": "longitude"}.get(k["key"], k["key"]): i for i, k in enumerate(s["columns"])}
                if s["query"]["kind"] == "series":
                    pos["event_time"] = 0
                    import datetime as dt
                    got = [[dt.datetime.fromtimestamp(r[0] / 1000, dt.timezone.utc).strftime("%Y-%m-%d") if isinstance(r[0], (int, float)) else str(r[0])[:10], *r[1:]] for r in got]
                want = [[(str(r[pos[n]])[:10] if n == "event_time" else r[pos[n]]) for n in names] for r in s["rows"]]
            want, got = ([[norm(x) for x in r] for r in t] for t in (want, got))
            ok = len(want) == len(got) and all(same(x, y) for a, g in zip(sorted(want, key=sort_key), sorted(got, key=sort_key)) for x, y in zip(a, g))
            checked += 1; figures += sum(isinstance(x, float) for r in got for x in r); bad += not ok
            print(f"{'same     ' if ok else 'DIFFERENT'} {name}: {c['slice_name']} [{c['viz_type']}] {len(got)} rows")
            if not ok:
                print(*[f"   API {a}\n   Superset {g}" for a, g in zip(sorted(want, key=sort_key), sorted(got, key=sort_key)) if not all(same(x, y) for x, y in zip(a, g))][:3], len(want), len(got), sep="\n")
    print(f"{checked} charts, {figures} figures compared, {fixed} fixed copies, {bad} different")
    sys.exit(bool(bad))


main()
