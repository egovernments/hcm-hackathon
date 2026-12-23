#!/usr/bin/env python3
import argparse, json, sys, time, urllib.error, urllib.request
from pathlib import Path

import yaml

OPS = """/reports/_preview /reports/_create /reports/_search /reports/_get /reports/_cancel
/reports/_download /reports/_share /templates/_create /templates/_search /templates/_get
/schedules/_create /schedules/_search /schedules/_cancel /alerts/_create /alerts/_search /alerts/_cancel /chat/sessions/_create /chat/sessions/_get
/chat/messages/_create /insights/_search /insights/_acknowledge /notifications/_search
/notifications/_acknowledge /meta/datasets/_search /meta/context/_search /meta/audit/_search
/internal/runs/_execute /internal/schedules/_dispatch /internal/insights/_refresh""".split()
HERE = Path(__file__).resolve().parent
fails = 0


def report(ok, name, detail=""):
    global fails
    fails += not ok
    print(f"{'PASS' if ok else 'FAIL'} {name}" + (f" - {detail}" if detail and not ok else ""))


def deref(doc, node):
    while isinstance(node, dict) and "$ref" in node:
        target = doc
        for part in node["$ref"].lstrip("#/").split("/"):
            target = target[part.replace("~1", "/").replace("~0", "~")]
        node = target
    return node


def json_media(doc, holder):
    return deref(doc, holder or {}).get("content", {}).get("application/json", {})


def first_example(doc, media):
    name, ex = next(iter(media["examples"].items()))
    return name, deref(doc, ex)["value"]


def static(doc):
    paths = doc.get("paths", {})
    found = {p for p, item in paths.items() if "post" in item}
    extra = {p for p, item in paths.items() if set(item) - {"post", "parameters", "summary", "description", "servers"}}
    report(found == set(OPS) and not extra, "operations", f"missing={sorted(set(OPS) - found)} extra={sorted(found - set(OPS) | extra)}")
    for p in OPS:
        op = paths.get(p, {}).get("post")
        if not op:
            continue
        missing = []
        if not json_media(doc, op.get("requestBody")).get("examples"):
            missing.append("request")
        for status, resp in op.get("responses", {}).items():
            if not json_media(doc, resp).get("examples"):
                missing.append(status)
        report(not missing, f"examples {p}", f"missing: {missing}")
    enum = set(doc["components"]["schemas"]["ErrorCode"]["enum"])
    cat = {e["code"] for e in doc["x-error-catalogue"]}
    report(enum == cat, "ErrorCode matches x-error-catalogue", f"only enum={sorted(enum - cat)} only catalogue={sorted(cat - enum)}")


def post(url, body, prefer=None):
    headers = {"Content-Type": "application/json", "auth-token": "mock-token", "Authorization": "Bearer mock-token"}
    if prefer:
        headers["Prefer"] = prefer
    req = urllib.request.Request(url, json.dumps(body).encode(), headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        raw = e.read()
        return e.code, json.loads(raw) if raw[:1] in (b"{", b"[") else raw.decode(errors="replace")


def live(doc, base, wait):
    deadline = time.time() + wait
    while True:
        try:
            urllib.request.urlopen(base, timeout=3)
        except urllib.error.HTTPError:
            break
        except OSError:
            if time.time() > deadline:
                return report(False, "mock reachable", base)
            time.sleep(2)
            continue
        break
    for p in OPS:
        op = doc["paths"][p]["post"]
        requests = json_media(doc, op["requestBody"])["examples"]
        _, first_body = first_example(doc, json_media(doc, op["requestBody"]))
        for name, ex in json_media(doc, op["responses"]["200"])["examples"].items():
            body = deref(doc, requests[name])["value"] if name in requests else first_body
            status, got = post(base + p, body, f"example={name}")
            ok = status == 200 and got == deref(doc, ex)["value"]
            report(ok, f"POST {p} [{name}]", f"status={status}" if status != 200 else "body differs from example")
    p = OPS[0]
    op = doc["paths"][p]["post"]
    _, body = first_example(doc, json_media(doc, op["requestBody"]))
    status, got = post(base + p, body, "code=403")
    ok = status == 403 and isinstance(got, dict) and "ResponseInfo" in got and bool((got.get("Errors") or [{}])[0].get("code"))
    report(ok, f"POST {p} Prefer code=403", f"status={status}")


ap = argparse.ArgumentParser()
ap.add_argument("--static", action="store_true")
ap.add_argument("--base-url", default="http://127.0.0.1:4010")
ap.add_argument("--wait", type=int, nargs="?", const=60, default=0, help="seconds to wait for the mock")
ap.add_argument("--spec", default=str(HERE.parent / "openapi" / "report-service.yaml"))
a = ap.parse_args()
spec = yaml.safe_load(Path(a.spec).read_text())
static(spec) if a.static else live(spec, a.base_url.rstrip("/"), a.wait)
print("FAILED" if fails else "OK", fails)
sys.exit(1 if fails else 0)
