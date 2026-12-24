"""Shared helpers for the UI test modules."""
import time

from app import config as C


class FakeClock:
    def __init__(self):
        self.t = 1_000_000.0

    def __call__(self):
        return self.t

    def advance(self, seconds):
        self.t += seconds


def advance(replay, until, step=300):
    t = max(replay.released, C.SIM_START)
    while t < until:
        t = min(t + step, until)
        replay.advance_to(t)
    return t


def build_main_day(main):
    """Reset the shared app and replay the whole simulated day (13 flags)."""
    main.replay.reset()
    t = advance(main.replay, C.SIM_END)
    main.replay.sim_anchor, main.replay.wall_anchor = t, time.time()
