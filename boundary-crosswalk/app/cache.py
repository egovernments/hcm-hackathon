"""Loaded trees, kept per (tenant, hierarchy type) for a limited time and up to a cap."""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from collections.abc import Callable

from app.tree import Tree

Key = tuple[str, str]


class TreeCache:
    def __init__(
        self, max_trees: int, ttl_seconds: float, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._max = max_trees
        self._ttl = ttl_seconds
        self._clock = clock
        self._lock = threading.Lock()
        self._entries: OrderedDict[Key, tuple[float, Tree]] = OrderedDict()
        self.hits = 0
        self.loads = 0

    def get(self, key: Key, load: Callable[[], Tree]) -> Tree:
        """The cached tree, or a newly loaded one. The least recently used is dropped first."""
        with self._lock:
            entry = self._entries.get(key)
            if entry and self._clock() - entry[0] < self._ttl:
                self._entries.move_to_end(key)
                self.hits += 1
                return entry[1]
        tree = load()  # outside the lock: a slow load must not block reads of other trees
        with self._lock:
            self.loads += 1
            self._entries[key] = (self._clock(), tree)
            self._entries.move_to_end(key)
            while len(self._entries) > self._max:
                self._entries.popitem(last=False)
        return tree

    def keys(self) -> list[Key]:
        with self._lock:
            return list(self._entries)
