"""Draws one file in its own process, so a slow or huge one can be stopped without harming the service.
The process starts as a copy of one that already has the drawing libraries, so no file waits for them to load."""
import json, multiprocessing, resource, sys, traceback
from pathlib import Path

LIBRARIES = [f"exporter.{m}" for m in ("worker", "pdf", "docx_out", "finished_out", "pptx_out", "xlsx_out", "phone_out", "message_out", "checklist_out", "csv_out", "superset_out")]
_ctx = multiprocessing.get_context("forkserver")
_ctx.set_forkserver_preload(LIBRARIES)


def work(kind, folder, lim):
    """Leaves "out" and "ext" in the folder, or "why"."""
    folder = Path(folder)
    try:
        resource.setrlimit(resource.RLIMIT_AS, (lim["memory_mb"] * 2**20,) * 2)
        resource.setrlimit(resource.RLIMIT_FSIZE, (lim["output_mb"] * 2**20 * 2,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (lim["render_seconds"],) * 2)
        from . import fmt, policy
        from .formats import renderer
        doc = json.loads((folder / "doc.json").read_text())
        if kind != "finished":
            policy.use_bands(doc["bands"])
            fmt.use_zone(doc.get("zone"))
        if "texts" in doc and kind == "pdf":
            from . import wording
            (body, ext), places = wording.recorded(renderer(kind), doc)
            (folder / "places.json").write_text(json.dumps(places))
        else:
            body, ext = renderer(kind)(doc)
        (folder / "out").write_bytes(body)
        (folder / "ext").write_text(ext)
    except BaseException as e:
        # A finished document's words never reach the log: only the kind of fault and the lines of this code.
        (folder / "why").write_text(traceback.format_exc()[-1500:] if kind != "finished" else type(e).__name__ + " at " + ", ".join(f"{Path(f.filename).name}:{f.lineno}" for f in traceback.extract_tb(e.__traceback__)[-6:]))
        sys.exit(1)


def warm():
    """Starts the waiting process with its libraries, before the first file is asked for."""
    p = _ctx.Process(target=int)
    p.start(); p.join(60)


def draw(kind, folder, lim, seconds):
    """(extension, None) or (None, why). Raises TimeoutError when it takes too long."""
    p = _ctx.Process(target=work, args=(kind, str(folder), lim), daemon=True)
    p.start()
    p.join(seconds)
    if p.is_alive():
        p.kill(); p.join(5)
        raise TimeoutError
    if p.exitcode == 0:
        return (Path(folder) / "ext").read_text(), None
    why = Path(folder) / "why"
    return None, why.read_text() if why.exists() else f"MemoryError or stopped by a limit (exit {p.exitcode})"
