"""Deterministic fake LLM for tests and offline development (``MP_LLM_PROVIDER=fake``).

Register canned responses per schema; anything unregistered raises LLMUnavailableError, which exercises the
"AI unavailable -> human decides" path that every caller must support.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from app.adapters.llm.base import LLMUnavailableError, T


class FakeLLM:
    def __init__(self) -> None:
        self._handlers: dict[str, Callable[[str], Any]] = {}
        self.calls: list[tuple[str, str]] = []

    def register(self, schema_name: str, handler: Callable[[str], Any]) -> None:
        self._handlers[schema_name] = handler

    def structured(self, *, system: str, prompt: str, schema: type[T]) -> T:
        self.calls.append((schema.__name__, prompt))
        handler = self._handlers.get(schema.__name__)
        if handler is None:
            raise LLMUnavailableError(f"FakeLLM has no handler for {schema.__name__}")
        return schema.model_validate(handler(prompt))
