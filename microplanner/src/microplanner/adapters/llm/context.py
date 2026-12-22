"""get_context(name): hard-coded JSON context for the AI (decision D1: tool calling, no RAG).

Add a service = add ``context/<name>.json``. The copilot exposes this as a tool; nodes call it directly.
"""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from microplanner.core.config import get_settings


def available_contexts() -> list[str]:
    return sorted(p.stem for p in get_settings().context_dir.glob("*.json"))


@lru_cache(maxsize=32)
def get_context(name: str) -> dict[str, Any]:
    path = get_settings().context_dir / f"{name}.json"
    if not path.is_file():
        raise KeyError(f"unknown context {name!r}; available: {available_contexts()}")
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data
