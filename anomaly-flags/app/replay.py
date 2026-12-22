"""Replays the synthetic day: releases events at their received_ts on a (compressed) simulated clock,
evaluating rules after every step. Runs in a background thread."""
import logging
import threading
import time

from . import config as C
from .alerts import Notifier
from .db import Db
from .engine import Engine
from .seed import seed


log = logging.getLogger("anomaly.replay")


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

    def reset(self, speed=None):
        with self.db.lock:
            seed(self.db)
            self.sim_anchor, self.wall_anchor = C.SIM_START, time.time()
            if speed is not None:
                self.speed = float(speed)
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
            self.db.run("INSERT INTO events SELECT * FROM events_source WHERE received_ts<=? AND received_ts>?", (t, self.released))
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
        t = self.now()
        if self.speed > 0:
            self.advance_to(t)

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
