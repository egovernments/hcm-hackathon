"""POST /render and GET /formats (docs/REPORT-SPEC.md). Standard library only: the document code runs in worker processes."""
import base64, contextlib, hmac, json, os, re, shutil, stat, sys, tempfile, threading, time, unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlsplit

from exporter import finished, model, policy, layout, sentences, wording, worker
from exporter.formats import FORMATS
from exporter.lens import Denied, Lens, Person, Unavailable

HOST, PORT = os.environ.get("EXPORT_HOST", "127.0.0.1"), int(os.environ.get("EXPORT_PORT", "8514"))
LIM = policy.config()["limits"]
# The report writer's key, for finished documents only. Read once at start; never printed. Without the file nobody can send one.
_key = Path(os.environ.get("EXPORT_WRITER_KEY_FILE", Path(__file__).resolve().parents[2] / "platform/writer/state/keys/export.key"))
WRITER_KEY = _key.read_text().strip().encode() if _key.is_file() else b""
# The made-up role headers, for the demonstration without sign-in. EXPORT_DEMO_HEADERS=off: only a sign-in token or a scheduled run's ticket counts.
DEMO_HEADERS = os.environ.get("EXPORT_DEMO_HEADERS", "on") != "off"
# Files being drawn lie here, readable by this account only. Emptied at each start: a stop in the middle of a drawing leaves nothing behind for long.
TMP = Path(os.environ.get("EXPORT_TMP") or policy.ROOT / "state" / f"tmp-{PORT}")
running, waiting = threading.BoundedSemaphore(LIM["concurrent"]), threading.BoundedSemaphore(LIM["concurrent"] + LIM["queue"])
MIME = {"json": "application/json", "pdf": "application/pdf", "csv": "text/csv; charset=utf-8", "zip": "application/zip", "png": "image/png", "txt": "text/plain; charset=utf-8", **{f: FORMATS[f][3] for f in ("xlsx", "docx", "pptx")}}


def own_folder(folder):
    """Makes the folder ours alone and empty, and has everything in this process and its workers use it for temporary files."""
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    at = os.lstat(folder)
    if not stat.S_ISDIR(at.st_mode) or at.st_uid != os.getuid():
        raise SystemExit(f"{folder} is not a folder of this account")
    folder.chmod(0o700)
    for x in folder.iterdir():
        shutil.rmtree(x) if x.is_dir() and not x.is_symlink() else x.unlink()
    os.environ["TMPDIR"] = tempfile.tempdir = str(folder)


class Problem(Exception):
    def __init__(self, status, code, words):
        self.status, self.code, self.words = status, code, words


def names(title, kind, ext, day):
    base = re.sub(r"[^\w]+", "-", unicodedata.normalize("NFKC", title)).strip("-_")[:80] or "report"
    extra = "" if kind in ("pdf", "xlsx", "docx", "pptx", "csv") else f"-{kind}"
    n = f"{base}{extra}-{day}.{ext}"
    return unicodedata.normalize("NFKD", n).encode("ascii", "ignore").decode() or f"report.{ext}", quote(n)


def person(headers):
    """Who the file is for, from the request's headers only. Nobody named, nothing made."""
    token = headers.get("Authorization")
    if token is not None:
        return Person(token=token)
    if not DEMO_HEADERS:
        raise Problem(401, "who", "Say who this file is for: send their sign-in token")
    role, name = (headers.get("X-Demo-Role") or "").strip(), (headers.get("X-Demo-Person") or "").strip()
    if not role or not name:
        raise Problem(401, "who", "Say who this file is for: send their sign-in token, or X-Demo-Role and X-Demo-Person")
    return Person(role=role, name=name)


@contextlib.contextmanager
def turn():
    """A place in the queue, then a folder that is gone when the file is made. Gives the folder, the deadline and the seconds waited."""
    if not waiting.acquire(blocking=False):
        raise Problem(429, "busy", "Other files are being made; try again in a minute")
    try:
        t0 = time.monotonic()
        if not running.acquire(timeout=30):
            raise Problem(429, "busy", "Other files are being made; try again in a minute")
        tmp = tempfile.mkdtemp(prefix="hack-export-")
        try:
            yield tmp, t0 + LIM["render_seconds"] + 15, time.monotonic() - t0
        finally:
            running.release()
            shutil.rmtree(tmp, ignore_errors=True)
    except TimeoutError:
        raise Problem(504, "too_slow", "This report took too long to draw; use fewer sections or narrower filters")
    finally:
        waiting.release()


def draw(kind, tmp, doc, deadline):
    Path(tmp, "doc.json").write_text(json.dumps(doc))
    ext, why = worker.draw(kind, tmp, LIM, max(5, deadline - time.monotonic()))
    big = "This report is too big for one file; use fewer sections or narrower filters"
    if why:
        print(f"render failed: {kind} {why}", file=sys.stderr, flush=True)
        raise Problem(413, "too_big", big) if any(w in why for w in ("MemoryError", "File too large")) else Problem(500, "render_failed", "The file could not be made")
    out = Path(tmp, "out")
    if out.stat().st_size > LIM["output_mb"] * 2**20:
        raise Problem(413, "too_big", big)
    return out.read_bytes(), ext


def from_writer(headers, address):
    """Only the report writer, on this machine and with its key, may send in a finished document: such a file can say "approved" and looks official."""
    key = (headers.get("X-Writer-Key") or "").encode("latin-1", "replace")
    if not WRITER_KEY or address not in ("127.0.0.1", HOST) or not hmac.compare_digest(key, WRITER_KEY):
        raise Problem(403, "writer_only", "Only the report writer can send a finished document. Send a report (spec) instead")


def make_finished(body, role=None):
    """A finished document as Word, drawn as given. Asks no data service, and keeps and logs none of its text."""
    if "spec" in body or body.get("format") != "docx":
        raise Problem(400, "bad_document", "A finished document goes alone, with format docx")
    try:
        doc = finished.check(body["document"], policy.config()["finished"], role)
    except Denied as e:
        raise Problem(e.status, "no_partner_version", str(e))
    except model.BadSpec as e:
        raise Problem(400, "bad_document", str(e))
    except policy.NoSettings as e:
        raise Problem(503, "settings_missing", str(e)[:1].upper() + str(e)[1:])
    with turn() as (tmp, deadline, waited):
        t = time.monotonic()
        data, ext = draw("finished", tmp, doc, deadline)
        return doc["title"], data, ext, f"(wait {waited:.1f}, draw {time.monotonic()-t:.1f})"


def make(body, who, words=False, page=False):
    """The document and its file. words: no file, only the texts as this reader gets them; page: no file, the same blocks as the PDF for the web page to draw (layout.py); "texts" beside a PDF: also where each text stands on the page."""
    kind, spec, texts = "pdf" if words or page else body.get("format"), body.get("spec"), body.get("texts") is True
    if isinstance(spec, dict):
        spec = {**{k: v for k, v in spec.items() if k != "texts"}, **({"texts": True} if texts and kind == "pdf" else {})}
    role = who.role
    if kind not in FORMATS:
        raise Problem(400, "unknown_format", f"format must be one of {', '.join(FORMATS)}")
    if who.signed_in and role is None:
        try:
            Lens(who, time.monotonic() + 20).pack()  # a token that doesn't hold gives 401 here, before its missing role is mentioned
        except Denied as e:
            raise Problem(e.status, "not_allowed", str(e))
        except Unavailable as e:
            raise Problem(503, "data_unavailable", str(e)[:1].upper() + str(e)[1:])
        raise Problem(403, "no_role", "This sign-in has no single role that can read reports")
    if role not in policy.ROLES:
        raise Problem(400, "unknown_role", f"role must be one of {', '.join(policy.ROLES)}")
    if body.get("role") not in (None, "", *policy.ROLES):
        raise Problem(400, "unknown_role", f"role must be one of {', '.join(policy.ROLES)}")
    if body.get("role") == "partner":
        role = "partner"  # asked for as a partner would see it: narrower than the person's own, so allowed. No other role in the body counts.
    try:
        with turn() as (tmp, deadline, waited):
            t1 = time.monotonic()
            lens = Lens(who, deadline)
            doc = model.build(spec, role, lens, kind)
            t2 = time.monotonic()
            if words:
                sentences.more(doc, spec, lens)
                return doc, json.dumps(wording.words(doc, spec), ensure_ascii=False).encode(), "json", f"(wait {waited:.1f}, data {t2-t1:.1f})"
            if page:
                return doc, json.dumps(layout.page(doc), ensure_ascii=False).encode(), "json", f"(wait {waited:.1f}, data {t2-t1:.1f})"
            data, ext = draw(kind, tmp, doc, deadline)
            if "texts" in doc:
                data, ext = json.dumps({"file": base64.b64encode(data).decode(), **doc["texts"], "places": json.loads(Path(tmp, "places.json").read_text())}, ensure_ascii=False).encode(), "json"
            return doc, data, ext, f"(wait {waited:.1f}, data {t2-t1:.1f}, draw {time.monotonic()-t2:.1f})"
    except model.BadSpec as e:
        raise Problem(400, "bad_spec", str(e))
    except Denied as e:
        raise Problem(e.status, "not_allowed", str(e))
    except policy.NoSettings as e:
        print(f"SETTINGS MISSING: {e}", file=sys.stderr, flush=True)
        raise Problem(503, "settings_missing", str(e)[:1].upper() + str(e)[1:])
    except Unavailable as e:
        raise Problem(503, "data_unavailable", str(e)[:1].upper() + str(e)[1:])


class H(BaseHTTPRequestHandler):
    server_version, sys_version, protocol_version, timeout = "hack-export", "", "HTTP/1.1", 40

    def send(self, status, body, mime="application/json", **h):
        b = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        for k, v in {"Content-Type": mime, "Content-Length": str(len(b)), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", **{k.replace("_", "-"): v for k, v in h.items()}}.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(b)

    def do_GET(self):
        p = urlsplit(self.path).path
        if p == "/healthz":
            return self.send(200, {"ok": True})
        if p == "/formats":
            return self.send(200, {"formats": [{"key": k, "label": a, "plain": b, "file": "csv or zip" if k == "csv" else {"superset": "zip", "phone": "png", "message": "txt", "checklist": "pdf"}.get(k, k), "mime": m} for k, (a, b, _, m) in FORMATS.items()],
                                   "limits": {k: LIM[k] for k in ("sections", "render_seconds", "concurrent", "output_mb", "doc_rows", "sheet_rows")}, "roles": list(policy.ROLES), "simulatedRoles": DEMO_HEADERS, "synthetic": bool(policy.config().get("synthetic"))})
        self.send(404, {"error": "not_found", "message": "Try GET /formats or POST /render"})

    do_HEAD = do_GET

    def do_POST(self):
        t = time.monotonic()
        kind, who, report = "?", None, "-"
        noted = lambda: f"who={who.noted() if who else '-'} report={report}"  # who opened what, never a title or a figure
        try:
            path = urlsplit(self.path).path
            if path not in ("/render", "/words", "/page"):
                self.close_connection = True
                raise Problem(404, "not_found", "Try POST /render")
            # A JSON body only: a web page elsewhere can't send one here without a browser check this service never passes.
            if "application/json" not in (self.headers.get("Content-Type") or ""):
                self.close_connection = True
                raise Problem(415, "json_only", "Send application/json")
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = 0
            if not 0 < n <= LIM["body_kb"] * 1024:
                self.close_connection = True
                left = min(max(n, 0), 8 << 20)  # read a little of what is refused, or the sender sees a broken pipe instead of the reason
                while left > 0 and (got := len(self.rfile.read1(min(left, 65536)))):
                    left -= got
                raise Problem(413 if n > 0 else 400, "body_size", f"The request must be 1 byte to {LIM['body_kb']} KB")
            try:
                body = json.loads(self.rfile.read(n))
                assert isinstance(body, dict)
            except (ValueError, AssertionError, RecursionError):
                raise Problem(400, "bad_json", "The request is not a JSON object")
            kind = path[1:] if path in ("/words", "/page") else str(body.get("format"))[:20]
            if isinstance(body.get("report"), str) and re.fullmatch(r"[\w.:-]{1,80}", body["report"]):
                report = body["report"]  # the caller's own id for the report
            if "document" in body and path == "/render":
                from_writer(self.headers, self.client_address[0])
                title, data, ext, took = make_finished(body, (who := person(self.headers)).role)
                ascii_name, utf = names(title, "docx", ext, time.strftime("%Y-%m-%d"))
                self.send(200, data, MIME[ext], Content_Disposition=f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{utf}")
                print(f"ok finished {len(data)} bytes {time.monotonic()-t:.1f}s {took} {noted()}", flush=True)
                return
            doc, data, ext, took = make(body, who := person(self.headers), path == "/words", path == "/page")
            ascii_name, utf = names(doc["title"] + (" whole campaign" if doc.get("whole") and (kind == "csv" or doc["audience"] == "partner") else ""), kind, ext, doc["now"][:10])
            bad = [{"id": s["id"], "title": s["title"], "status": s["status"], "message": s["message"]} for s in doc["sections"] if s["status"] in ("empty", "refused", "error")]
            self.send(200, data, MIME[ext], Content_Disposition=f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{utf}", X_Report_Audience=doc["audience"], X_Report_Synthetic=str(bool(doc["synthetic"])).lower(),
                      X_Report_Problems=base64.b64encode(json.dumps(bad).encode()).decode()[:6000] if len(json.dumps(bad)) < 4000 else str(len(bad)))
            print(f"ok {kind} {len(data)} bytes {time.monotonic()-t:.1f}s {took} audience={doc['audience']} role={doc['role']} problems={len(bad)} {noted()}", flush=True)
        except Problem as e:
            print(f"refused {kind} {e.code} {time.monotonic()-t:.1f}s {noted()}", flush=True)
            self.send(e.status, {"error": e.code, "message": e.words}, **({"Retry_After": "30"} if e.status in (429, 503) else {}))
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except Exception as e:
            print(f"error {kind} {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            self.send(500, {"error": "failed", "message": "The file could not be made"})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    policy.check()
    ThreadingHTTPServer.daemon_threads, ThreadingHTTPServer.request_queue_size = True, 32
    service = ThreadingHTTPServer((HOST, PORT), H)  # first the port: a second copy started by mistake stops here and empties nothing
    own_folder(TMP)
    worker.warm()
    print(f"hack-export on http://{HOST}:{PORT}", flush=True)
    service.serve_forever()
