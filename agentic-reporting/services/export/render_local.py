"""Render sample files without the service: render_local.py <outdir> <format,format> <spec.json>... [--role r]"""
import json, sys, time
from pathlib import Path
from exporter import model, lens
from exporter.formats import renderer

args = sys.argv[1:]
role = "national"
if "--role" in args:
    i = args.index("--role"); role = args[i + 1]; del args[i:i + 2]
out = Path(args[0]); out.mkdir(parents=True, exist_ok=True)
for p in args[2:]:
    spec = json.loads(Path(p).read_text())
    for f in args[1].split(","):
        t = time.time()
        doc = model.build(spec, role.split("-")[0], lens.Lens(lens.Person(role=role.split("-")[0], name=role), time.monotonic() + 60), f)
        doc = json.loads(json.dumps(doc))
        body, ext = renderer(f)(doc)
        o = out / f"{Path(p).stem}{'' if f in ('pdf','xlsx','docx','pptx') else '-' + f}.{ext}"
        o.write_bytes(body)
        print(o, len(body), f"{time.time()-t:.1f}s", [s["status"] for s in doc["sections"] if s["status"] not in ("ok", "text")])
