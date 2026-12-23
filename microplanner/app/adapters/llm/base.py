"""LLM port (hexagonal architecture). Nodes depend on this Protocol, never on a vendor SDK.

AI rules (LAYER_DESIGN D1/D2):
* The LLM returns **pointers and labels, never numbers** (e.g. "column K -> population").
* Every call uses a Pydantic schema (structured output); code validates the result again.
* Context comes from hard-coded JSON via :func:`app.adapters.llm.context.get_context` (no RAG).
* Prompts live in ``llm/prompts/*.md``, not inline in node code.
"""

from __future__ import annotations

from pathlib import Path
from typing import Protocol, TypeVar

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


class LLMProvider(Protocol):
    def structured(self, *, system: str, prompt: str, schema: type[T]) -> T:
        """Return an instance of ``schema`` produced by the model, or raise :class:`LLMError`."""
        ...


def load_prompt(name: str) -> str:
    return (PROMPTS_DIR / f"{name}.md").read_text(encoding="utf-8")
