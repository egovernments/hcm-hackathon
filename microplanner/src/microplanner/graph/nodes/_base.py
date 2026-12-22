"""Node contract helpers.

Every node is ``def node(state: PlanState, *, deps: Deps) -> dict`` and:
1. reads only the state keys it needs,
2. calls plain functions from ingest/ matching/ engine/ checks/ ... (no business logic in the node),
3. returns a partial update (only changed keys),
4. is idempotent: running it twice on the same state gives the same result.
Human nodes call ``interrupt()`` FIRST-THING-AFTER cheap preparation, because LangGraph re-runs the
whole node when it resumes.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from functools import wraps
from typing import Any

from microplanner.graph.deps import Deps
from microplanner.graph.state import PlanState

log = logging.getLogger("microplanner.graph")

NodeFn = Callable[..., dict[str, Any]]


def node(name: str) -> Callable[[NodeFn], NodeFn]:
    def decorate(fn: NodeFn) -> NodeFn:
        @wraps(fn)
        def wrapper(state: PlanState, *, deps: Deps) -> dict[str, Any]:
            started = time.perf_counter()
            log.info("node.start", extra={"node": name, "plan_id": state.get("plan_id")})
            update = fn(state, deps=deps)
            log.info(
                "node.end",
                extra={
                    "node": name,
                    "plan_id": state.get("plan_id"),
                    "ms": round((time.perf_counter() - started) * 1000),
                    "keys": sorted(update),
                },
            )
            return update

        wrapper.node_name = name  # type: ignore[attr-defined]
        return wrapper

    return decorate
