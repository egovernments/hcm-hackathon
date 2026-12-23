"""Replays the synthetic day: releases events at their received_ts on a (compressed) simulated clock,
evaluating rules after every step. Runs in a background thread."""
import logging
import math
import threading
import time

from . import config as C
from .alerts import Notifier
from .db import EMPTY, FOREIGN, SYNTHETIC, UNMARKED, Db, ProvenanceError
from .engine import Engine
from .seed import seed


log = logging.getLogger("anomaly.replay")


# Phones and imports re-send records. A row that says exactly what an earlier row said (everything but its id and arrival time) is the
# same record, not a second delivery, and counting it would flag a worker wrongly. It stays in events_source and is not released.
# A row without a readable time cannot be recognised this way and is released as before.
_RELEASE = """INSERT INTO events SELECT s.* FROM events_source s WHERE s.received_ts<=? AND s.received_ts>? AND NOT EXISTS (
  SELECT 1 FROM events_source o WHERE o.worker_id=s.worker_id AND o.kind=s.kind AND o.ts=s.ts
  AND (o.received_ts<s.received_ts OR (o.received_ts=s.received_ts AND o.id<s.id))
  AND """ + " AND ".join(f"o.{c} IS s.{c}" for c in ("lat", "lon", "household_id", "beneficiary_id", "qty", "status", "cycle", "extra")) + ")"


class ResetRefused(Exception):
    """A destructive demo reset was asked for and not allowed. Nothing was changed."""


class Replay:
    def __init__(self, db: Db, speed=None, on_flag_created=None, on_reset=None):
        self.db = db
        self.engine = Engine(db, Notifier(db), on_flag_created)
        self.on_reset = on_reset      # optional callback run inside reset(), while the database lock is held
        self.speed = C.DEFAULT_SPEED if speed is None else speed
        self.sim_anchor = C.SIM_START
        self.wall_anchor = time.time()
        self.released = 0.0
        self._stop = threading.Event()
        self.thread = None

    # ---- clock
    def now(self):
        return self.sim_anchor + (time.time() - self.wall_anchor) * self.speed

    def set_speed(self, speed):
        self.sim_anchor, self.wall_anchor, self.speed = self.now(), time.time(), float(speed)

    def prepare(self):
        """Start-up. NEVER deletes anything. Fails closed on provenance:
        - no records and no metadata, or marked synthetic with no records: seeded once with the synthetic day (all or nothing);
        - marked synthetic with records: kept exactly as it is, the replay resumes after the last event it released;
        - records but no metadata (an older database): kept as it is, with a warning, and it can never be reset from the app;
        - ANY other metadata (a real or unknown data_class, an unexpected key, a malformed value): ProvenanceError, so the
          service does not start. Nothing is seeded, changed or overwritten."""
        with self.db.lock:
            kind, why = self.db.provenance()
            if kind == FOREIGN:
                raise ProvenanceError(f"refusing to start: this database's provenance is not synthetic or is inconsistent ({why})")
            if kind == EMPTY or (kind == SYNTHETIC and not self.db.has_data()):
                seed(self.db, wipe=False)
                self.sim_anchor, self.wall_anchor, self.released = C.SIM_START, time.time(), 0.0
                log.info("no records: loaded the synthetic demo day")
                return "seeded"
            if kind == UNMARKED:
                log.warning("database holds records but is not marked synthetic: keeping them; demo reset is unavailable for it")
            last = self.db.one("SELECT MAX(received_ts) t FROM events")["t"]
            self.released = last or 0.0
            self.sim_anchor, self.wall_anchor = max(self.released, C.SIM_START), time.time()
            log.info("existing database kept; replay resumes at the last released event")
            return "resumed"

    def _reset_refusal(self):
        """Why a reset must not run now, or None. Non-synthetic or inconsistent provenance is refused first, even with no records."""
        kind, why = self.db.provenance()
        if kind == FOREIGN:
            return "Reset refused: this database's provenance is not synthetic or is inconsistent"
        if not self.db.has_data():
            return None                     # nothing to destroy
        if not C.ALLOW_DEMO_RESET:
            return "Reset is disabled: this deployment has not enabled the demo reset"
        if kind != SYNTHETIC:
            return "Reset refused: this database is not marked as synthetic demo data"
        return None

    def reset(self, speed=None):
        """Deliberate DEMO reset: wipes every application record and reloads the synthetic day, as ONE transaction. Raises
        ResetRefused unless the demo reset is enabled AND the database is marked synthetic. If anything fails while reloading,
        everything rolls back to the previous complete database, and neither the clock nor the investigation queue is touched.
        Never called at start-up. The speed is validated and converted BEFORE anything is checked or changed."""
        new_speed = None
        if speed is not None:
            new_speed = float(speed)                       # raises ValueError/TypeError for junk, before any destructive step
            if not math.isfinite(new_speed) or new_speed < 0:
                raise ValueError(f"invalid replay speed {speed!r}")
        with self.db.lock:
            why = self._reset_refusal()
            if why:
                raise ResetRefused(why)
            try:
                seed(self.db)               # atomic: wipe + reload commit together or not at all
            except ProvenanceError as e:    # the seeder re-checks provenance itself; a refusal there is still a refusal
                raise ResetRefused(f"Reset refused: {e}")
            self.sim_anchor, self.wall_anchor = C.SIM_START, time.time()
            if new_speed is not None:
                self.speed = new_speed
            self.released = 0.0
            if self.on_reset:
                try:
                    self.on_reset()
                except Exception:
                    log.exception("on_reset hook failed")

    # ---- stepping
    def advance_to(self, t):
        """Release every event received by t and evaluate. Deterministic; used by the tests."""
        with self.db.lock:
            self.db.run(_RELEASE, (t, self.released))
            self.released = max(self.released, t)
            return self.engine.evaluate(t)

    def jump_to(self, target, step=60):
        """Fast-forward in one-minute steps so detection times stay realistic (not one giant catch-up)."""
        with self.db.lock:
            t = self.now()
            while t < target:
                t = min(t + step, target)
                self.advance_to(t)
            self.sim_anchor, self.wall_anchor = target, time.time()

    def tick(self):
        with self.db.lock:          # the time must be read under the lock a reset holds, or a time from before the reset releases the whole day
            if self.speed > 0:
                self.advance_to(self.now())

    def start(self):
        def loop():
            while not self._stop.is_set():
                try:
                    self.tick()
                except Exception as e:  # keep the demo alive; surface in logs
                    print("replay tick error:", repr(e))
                self._stop.wait(0.5)
        self.thread = threading.Thread(target=loop, daemon=True)
        self.thread.start()

    def stop(self):
        self._stop.set()
