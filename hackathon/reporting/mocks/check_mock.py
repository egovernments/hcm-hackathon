#!/usr/bin/env python3
import argparse, json, sys, time, urllib.error, urllib.request
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
fails = 0


def ops(doc):
    return [p for p, item in doc.get("paths", {}).items() if "post" in item]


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
    extra = sorted(p for p, item in paths.items() if set(item) - {"post", "parameters", "summary", "description", "servers"})
    report(bool(paths) and not extra, "every path is POST only", f"not POST only: {extra}")
    for p in ops(doc):
        op = paths[p]["post"]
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
    for p in ops(doc):
        op = doc["paths"][p]["post"]
        requests = json_media(doc, op["requestBody"])["examples"]
        _, first_body = first_example(doc, json_media(doc, op["requestBody"]))
        for code, resp in op["responses"].items():
            for name, ex in json_media(doc, resp)["examples"].items():
                body = deref(doc, requests[name])["value"] if name in requests else first_body
                status, got = post(base + p, body, f"code={code}, example={name}")
                ok = str(status) == code and got == deref(doc, ex)["value"]
                if ok and code != "200":
                    ok = "ResponseInfo" in got and bool((got.get("Errors") or [{}])[0].get("code"))
                report(ok, f"POST {p} {code} [{name}]", f"status={status}" if str(status) != code else "body differs from example")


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
