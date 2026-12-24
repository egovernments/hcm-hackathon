"""LLM port (hexagonal architecture). Services depend on this Protocol, never on a vendor SDK.

AI rules (LAYER_DESIGN D1/D2):
* The LLM returns **pointers and labels, never numbers** (e.g. "column K -> population"). The assistant may
  repeat numbers our code gave it; ``app/services/assistant/numbers.py`` checks that it did.
* A question about a file uses a Pydantic schema (structured output); code validates the result again.
* Context comes from hard-coded JSON via :func:`app.adapters.llm.context.get_context` (no RAG).
* Prompts live in ``llm/prompts/*.md``, not inline in code.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol, TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)

PROMPTS_DIR = Path(__file__).resolve().parent / "prompts"


class LLMError(RuntimeError):
    """The LLM call failed or returned something unusable. Callers fall back to a human checkpoint."""


class LLMUnavailableError(LLMError):
    """No answer at all: no credentials, no connection, a timeout, too many requests. Trying the next
    question right away would fail the same way."""


class LLMRefusalError(LLMError):
    """The model declined the request (stop_reason == "refusal")."""


@dataclass(frozen=True)
class ToolSpec:
    """Something the model may ask our code to do."""

    name: str
    description: str
    input_schema: dict[str, Any]


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    input: Any  # what the model wrote: check it before use


@dataclass(frozen=True)
class Reply:
    text: str
    calls: list[ToolCall]
    content: Any  # the whole answer; goes back unchanged with the next message of the same conversation


class LLMProvider(Protocol):
    def structured(self, *, system: str, prompt: str, schema: type[T]) -> T:
        """Return an instance of ``schema`` produced by the model, or raise :class:`LLMError`."""
        ...

    def converse(self, *, system: str, messages: Sequence[Any], tools: Sequence[ToolSpec]) -> Reply:
        """The next answer of a conversation (messages as in Claude's Messages API), or :class:`LLMError`."""
        ...


def load_prompt(name: str) -> str:
    return (PROMPTS_DIR / f"{name}.md").read_text(encoding="utf-8")
