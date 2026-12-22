"""Saves all dashboards of a Superset as they are now: an export file, and a list to compare with later. It only reads.
    python3 keep.py URL ADMINFILE            saves two files in platform/identity/state/dashboards/ and prints their paths
    python3 keep.py URL ADMINFILE LIST.json  the same, and says what is new, changed or gone since that list
"""
import io, json, os, sys, time, urllib.parse, zipfile
from pathlib import Path
import dashboards as boards
url, file, *old = sys.argv[1:]; call = boards.admin(url, file)
rows = [{k: d.get(k) for k in ("id", "uuid", "slug", "dashboard_title", "published", "changed_on_utc")} for d in boards.every(call, "dashboard")]
for d in rows: d["uuid"] = d["uuid"] or call(f"/dashboard/{d['id']}")["result"].get("uuid")
raw = call("/dashboard/export/?q=" + urllib.parse.quote(f"!({','.join(str(d['id']) for d in rows)})", safe=""), raw=True)
inside = [n for n in zipfile.ZipFile(io.BytesIO(raw)).namelist() if "/dashboards/" in n]
if len(inside) != len(rows): sys.exit(f"The export holds {len(inside)} dashboards, but Superset has {len(rows)}. Nothing was saved.")
to = Path(__file__).resolve().parent.parent / "state/dashboards"; to.mkdir(parents=True, exist_ok=True); name = to / f"{urllib.parse.urlsplit(url).port}-{time.strftime('%Y%m%d-%H%M%S')}"
Path(f"{name}.zip").write_bytes(raw); Path(f"{name}.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False))
print(f"{len(rows)} dashboards: {name}.zip\nthe list: {name}.json")
if old:
    key = lambda d: d["uuid"] or d["id"]; was = {key(d): d for d in json.loads(Path(old[0]).read_text())}; now = {key(d): d for d in rows}
    for what, l in (("new", [d for k, d in now.items() if k not in was]), ("changed", [d for k, d in now.items() if k in was and d["changed_on_utc"] != was[k]["changed_on_utc"]]), ("gone", [d for k, d in was.items() if k not in now])): print(f"{what}: " + (", ".join(f"{d['dashboard_title']} ({d['slug'] or d['id']})" for d in l) or "none"))
