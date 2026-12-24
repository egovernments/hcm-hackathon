"""Deterministic fake LLM for tests and offline development (``MP_LLM_PROVIDER=fake``).

Register canned responses per schema; anything unregistered raises LLMUnavailableError, which exercises the
"AI unavailable -> human decides" path that every caller must support.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any

from app.adapters.llm.base import LLMUnavailableError, Reply, T, ToolSpec


class FakeLLM:
    def __init__(self) -> None:
        self._handlers: dict[str, Callable[[str], Any]] = {}
        self.calls: list[tuple[str, str]] = []
        self.replies: list[Reply] = []  # of a conversation, in this order
        self.heard: list[list[Any]] = []  # the messages of each call

    def register(self, schema_name: str, handler: Callable[[str], Any]) -> None:
        self._handlers[schema_name] = handler

    def structured(self, *, system: str, prompt: str, schema: type[T]) -> T:
        self.calls.append((schema.__name__, prompt))
        handler = self._handlers.get(schema.__name__)
        if handler is None:
            raise LLMUnavailableError(f"FakeLLM has no handler for {schema.__name__}")
        return schema.model_validate(handler(prompt))

    def converse(self, *, system: str, messages: Sequence[Any], tools: Sequence[ToolSpec]) -> Reply:
        self.heard.append(list(messages))
        if not self.replies:
            raise LLMUnavailableError("FakeLLM has no reply left")
        return self.replies.pop(0)
