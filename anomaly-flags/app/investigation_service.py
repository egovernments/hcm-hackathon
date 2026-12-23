"""Background investigation processing (Stage 3).

Flow: the engine's `on_flag_created` hook calls `enqueue(flag_id)` (O(1), never blocks detection) -> one worker thread
takes jobs -> builds the evidence pack -> runs the rule-based investigator -> validates the result -> stores it as a new
version in `investigations`.

Guarantees:
- Nothing here can break detection, alerts or the workflow. The engine swallows hook errors, and the worker catches
  everything and records a FAILED attempt instead of raising.
- Investigations never write to `audit`; they have their own table.
- A database reset clears queued jobs and bumps a generation counter, so a job that was running during the reset cannot
  write a result against the new flag that happens to reuse its id.
- Lock order is always database lock -> queue lock, and the worker never holds the queue lock while taking the database
  lock, so the two cannot deadlock.
- The queue is in memory. Investigations are derived data, so after a restart a supervisor can simply regenerate.
"""
import collections
import json
import logging
import math
import sqlite3
import threading
import time

from . import config as C
from . import evidence, investigator, llm_investigator
from .db import Db, jl
from .visibility import is_cross_team

log = logging.getLogger("anomaly.investigation")
Job = collections.namedtuple("Job", "flag_id generation manual ai", defaults=(False,))
STATUS_OK = ("DONE", "FALLBACK")


class InvestigationDisabled(Exception):
    pass


class InvestigationBusy(Exception):
    """The job queue is full."""


class InvestigationAiUnavailable(Exception):
    """An AI explanation was asked for and cannot be made now. str() is the reason code."""


class InvestigationCooldown(Exception):
    def __init__(self, retry_after):
        super().__init__(f"Try again in {retry_after} seconds")
        self.retry_after = retry_after


class InvestigationService:
    def __init__(self, db: Db, now_fn, clock=time.time):
        self.db = db
        self.now_fn = now_fn              # simulated time, stamped on each investigation
        self.clock = clock                # wall time, used for the cooldown (replaceable in tests)
        self.build_pack = evidence.build_pack
        self.investigate = investigator.investigate
        self.llm = llm_investigator.LlmInvestigator()
        self._cv = threading.Condition()
        self._queue = collections.deque()
        self._pending = set()             # flag ids queued or running
        self._generation = 0
        self._stop = threading.Event()
        self._thread = None
        self._stats = {"processed": 0, "fallback": 0, "failed": 0, "dropped": 0, "skipped": 0, "stale": 0}

    # ------------------------------------------------------------ queue
    def enqueue(self, flag_id, manual=False, ai=False):
        """Returns 'queued', 'already_pending', 'full' or 'disabled'. Never raises."""
        with self._cv:
            if not C.INVESTIGATION_ENABLED:
                return "disabled"
            if flag_id in self._pending:
                return "already_pending"
            if len(self._queue) >= C.INVESTIGATION_QUEUE_MAX:
                if not manual:
                    self._stats["dropped"] += 1
                    log.warning("investigation queue full; dropped automatic job for flag %s", flag_id)
                return "full"
            self._queue.append(Job(flag_id, self._generation, manual, ai))
            self._pending.add(flag_id)
            self._cv.notify()
            return "queued"

    def on_flag_created(self, flag_id):
        """Hook for the engine."""
        self.enqueue(flag_id)

    def clear(self):
        """Drop queued jobs and invalidate running ones. Called by the database reset while it holds the database lock."""
        with self._cv:
            self._queue.clear()
            self._pending.clear()
            self._generation += 1

    def pending_count(self):
        with self._cv:
            return len(self._pending)

    def is_pending(self, flag_id):
        with self._cv:
            return flag_id in self._pending

    def stats(self):
        with self._cv:
            return {**self._stats, "queued": len(self._queue), "pending": len(self._pending), "generation": self._generation}

    def _pop(self, timeout=0.0):
        with self._cv:
            if not self._queue and timeout and not self._stop.is_set():
                self._cv.wait(timeout)
            return self._queue.popleft() if self._queue else None

    def _done(self, job):
        with self._cv:
            if job.generation == self._generation:      # a reset may already have discarded this flag's marker
                self._pending.discard(job.flag_id)

    # ------------------------------------------------------------ worker
    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="investigation-worker", daemon=True)
        self._thread.start()

    def stop(self, timeout=5.0):
        self._stop.set()
        with self._cv:
            self._cv.notify_all()
        if self._thread:
            self._thread.join(timeout)
            self._thread = None

    def _loop(self):
        while not self._stop.is_set():
            job = self._pop(timeout=0.5)
            if job is None:
                continue
            try:
                self._run(job)
            except Exception:                 # _run already handles its own errors; this keeps the thread alive no matter what
                log.exception("investigation worker error")
            finally:
                self._done(job)

    def process_pending(self, limit=None):
        """Run queued jobs in the calling thread (used by tests and for manual draining). Returns how many ran."""
        n = 0
        while limit is None or n < limit:
            job = self._pop()
            if job is None:
                break
            try:
                self._run(job)
            finally:
                self._done(job)
            n += 1
        return n

    def _run(self, job):
        """Build, investigate, validate, store. Returns 'done', 'fallback', 'failed', 'skipped' or 'stale'."""
        if not C.INVESTIGATION_ENABLED:
            self._count("skipped")
            return "skipped"
        t0 = time.monotonic()
        try:
            with self.db.lock:                # one consistent snapshot for the whole pack
                if job.generation != self._generation or not self.db.one("SELECT 1 x FROM flags WHERE id=?", (job.flag_id,)):
                    self._count("stale")
                    return "stale"
                now = self.now_fn()
                pack = self.build_pack(self.db, job.flag_id, now)
            result = self.investigate(pack)
            errs = investigator.validate(result, pack, allowed_sources=("rules",))
            if errs:                          # second, independent check on whatever the investigator returned
                result = investigator.safe_fallback(pack, "post_validation_failed: " + "; ".join(errs[:3]))
                again = investigator.validate(result, pack, allowed_sources=("rules",))
                if again:
                    raise RuntimeError("fallback result failed validation")
            status = "FALLBACK" if result.get("fallback_reason") else "DONE"
            reason, used = result.get("fallback_reason"), None
            if job.ai:                        # outside the database lock; any failure keeps the rule-based result above
                try:
                    result, used = self.llm.investigate(pack, self._data_class())
                    status, reason = "DONE", None
                except llm_investigator.AiUnavailable as e:
                    used = e.tokens or None
                    if status == "DONE":
                        reason = e.reason
            saved = self._save(job, now, status, pack, result, reason, t0, used)
        except Exception as e:
            log.exception("investigation failed for flag %s", job.flag_id)
            try:
                saved = self._save(job, self.now_fn(), "FAILED", None, None, f"worker_error: {type(e).__name__}", t0)
            except Exception:
                log.exception("could not record the failed investigation for flag %s", job.flag_id)
                saved = None
            self._count("failed")
            return "failed" if saved is not None else "stale"
        if saved is None:
            self._count("stale")
            return "stale"
        self._count("fallback" if status == "FALLBACK" else "processed")
        return "fallback" if status == "FALLBACK" else "done"

    def _data_class(self):
        return self.db.provenance()[0]

    def _count(self, key):
        with self._cv:
            self._stats[key] += 1

    def _save(self, job, now, status, pack, result, reason, t0, tokens=None):
        """Insert the next version for the flag. Returns the version, or None if a reset made this job obsolete."""
        latency = int((time.monotonic() - t0) * 1000)
        for _ in range(3):
            with self.db.lock:
                if job.generation != self._generation or not self.db.one("SELECT 1 x FROM flags WHERE id=?", (job.flag_id,)):
                    return None
                v = self.db.one("SELECT COALESCE(MAX(version),0)+1 v FROM investigations WHERE flag_id=?", (job.flag_id,))["v"]
                try:
                    self.db.run(
                        "INSERT INTO investigations(flag_id,version,status,source,pack,result,fallback_reason,latency_ms,created_sim,created_wall,"
                        "tokens,model,prompt_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (job.flag_id, v, status, result["source"] if result else None, json.dumps(pack, separators=(",", ":")) if pack else None,
                         json.dumps(result, separators=(",", ":")) if result else None, reason, latency, now, self.clock(),
                         tokens, *((C.AI_MODEL, llm_investigator.PROMPT_VERSION) if job.ai else (None, None))))
                    return v
                except sqlite3.IntegrityError:      # another writer took this version; look again
                    continue
        raise RuntimeError("could not allocate an investigation version")

    # ------------------------------------------------------------ reading and regenerating
    def cooldown_remaining(self, flag_id):
        last = self.db.one("SELECT created_wall FROM investigations WHERE flag_id=? ORDER BY version DESC LIMIT 1", (flag_id,))
        if not last or last["created_wall"] is None:
            return 0
        cd = max(C.INVESTIGATION_COOLDOWN_SECONDS, 0)
        left = last["created_wall"] + cd - self.clock()
        return min(math.ceil(left), cd) if left > 0 else 0       # capped, so a wall-clock step backwards cannot lock a flag for long

    def view(self, flag, user):
        """The API response for one flag. `flag` must already have passed the team-access check."""
        fid = flag["id"]
        rows = self.db.all("SELECT version,status,source,fallback_reason,created_sim FROM investigations WHERE flag_id=? ORDER BY version DESC", (fid,))
        ok = self.db.one("SELECT * FROM investigations WHERE flag_id=? AND status IN ('DONE','FALLBACK') ORDER BY version DESC LIMIT 1", (fid,))
        # A pack stored before cross-team redaction (or before another team's record joined the flag) may hold that team's
        # details, so it is not served; regenerating builds a redacted one.
        if is_cross_team(self.db, flag):
            rows = [{**r, "fallback_reason": None} for r in rows]
            if ok and not (jl(ok["pack"]) or {}).get("privacy", {}).get("cross_team_redacted"):
                ok, rows = None, []
        pending, enabled = self.is_pending(fid), C.INVESTIGATION_ENABLED
        investigation = None
        if ok:
            pack = jl(ok["pack"]) or {}
            investigation = {
                "version": ok["version"], "status": ok["status"], "source": ok["source"], "fallback_reason": ok["fallback_reason"],
                "created_sim": ok["created_sim"], "result": jl(ok["result"]),
                "facts": [{"id": f["id"], "kind": f["kind"], "statement": f["statement"], "source": f["source"]} for f in pack.get("facts", [])],
            }
        if pending:
            state = "pending"
        elif ok:
            state = "ready"
        elif rows:
            state = "failed"
        else:
            state = "disabled" if not enabled else "none"
        owner = user["role"] == "supervisor" and flag["supervisor_id"] == user["id"]
        wait = self.cooldown_remaining(fid)
        reason = (None if owner and enabled and not pending and not wait else
                  "not_owner" if not owner else "disabled" if not enabled else "pending" if pending else "cooldown")
        return {"flag_id": fid, "enabled": enabled, "state": state, "investigation": investigation,
                "ai_available": enabled and self.llm.unavailable_reason(self._data_class()) is None,
                "last_attempt_status": rows[0]["status"] if rows else None, "versions": rows,
                "regenerate": {"allowed": reason is None, "reason": reason, "retry_after_seconds": wait if reason == "cooldown" else 0}}

    def request_regeneration(self, flag_id, ai=False):
        """Queue a new run. Raises InvestigationDisabled, InvestigationAiUnavailable, InvestigationCooldown or InvestigationBusy. Idempotent while a job is pending."""
        if not C.INVESTIGATION_ENABLED:
            raise InvestigationDisabled()
        why = self.llm.unavailable_reason(self._data_class()) if ai else None
        if why:
            raise InvestigationAiUnavailable(why)
        if self.is_pending(flag_id):
            return {"queued": False, "already_pending": True}
        wait = self.cooldown_remaining(flag_id)
        if wait:
            raise InvestigationCooldown(wait)
        outcome = self.enqueue(flag_id, manual=True, ai=ai)
        if outcome == "full":
            raise InvestigationBusy()
        if outcome == "disabled":
            raise InvestigationDisabled()
        return {"queued": outcome == "queued", "already_pending": outcome == "already_pending"}
