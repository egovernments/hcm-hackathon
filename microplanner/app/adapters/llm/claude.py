"""Claude adapter for :class:`LLMProvider`, using the official Anthropic SDK.

* Model: ``claude-opus-5-5`` by default (``MP_LLM_MODEL``).
* Structured output via ``messages.parse(output_format=Schema)``; the SDK validates against the schema.
* ``effort`` is set explicitly (Opus 5.5 defaults to medium); our tasks are small, so ``low``.
* Server-side refusal fallback is enabled (``fallbacks="default"``): if the model declines, the API
  re-runs the request on a fallback model inside the same call. A final refusal raises LLMRefusalError.
* A try takes ``timeout_seconds`` at most, with one retry. Every failure, also an answer that does not fit
  the schema, is an LLMError: the caller then goes on without the AI.
* Credentials: ``ANTHROPIC_API_KEY`` from settings (``microplanner/.env``) if set, otherwise the SDK's own
  resolution (environment, ``ant auth login`` profile). Never hard-code keys.
"""

from __future__ import annotations

import logging
import threading
from collections import Counter
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any

import anthropic
from pydantic import ValidationError

from app.adapters.llm.base import (
    LLMError,
    LLMRefusalError,
    LLMUnavailableError,
    Reply,
    T,
    ToolCall,
    ToolSpec,
)

log = logging.getLogger(__name__)

_MAX_TOKENS = 16000
_FALLBACK_BETA = "server-side-fallback-2026-07-01"


class ClaudeProvider:
    def __init__(
        self,
        model: str = "claude-opus-5-5",
        effort: str = "low",
        *,
        api_key: str | None = None,
        timeout_seconds: float = 30,
        client: anthropic.Anthropic | None = None,
    ) -> None:
        # api_key=None lets the SDK look for credentials itself.
        self._client = client or anthropic.Anthropic(api_key=api_key, timeout=timeout_seconds, max_retries=1)
        self._model = model
        self._effort = effort
        self._usage: Counter[str] = Counter()
        self._usage_lock = threading.Lock()  # sheets are asked about in parallel

    @property
    def usage(self) -> dict[str, int]:
        """Calls and tokens so far, to work out the cost."""
        with self._usage_lock:
            return dict(self._usage)

    def structured(self, *, system: str, prompt: str, schema: type[T]) -> T:
        output_config: Any = {"effort": self._effort}  # merged with output_format by the SDK
        with _our_errors():
            response: Any = self._client.beta.messages.parse(
                model=self._model,
                max_tokens=_MAX_TOKENS,
                system=system,
                messages=[{"role": "user", "content": prompt}],
                output_format=schema,
                output_config=output_config,
                betas=[_FALLBACK_BETA],
                fallbacks="default",
            )
        self._check(response)
        parsed = response.parsed_output
        if parsed is None:
            raise LLMError("no parsed output")
        log.info("llm.structured ok", extra={"schema": schema.__name__, "request_id": response._request_id})
        return parsed  # type: ignore[no-any-return]

    def converse(self, *, system: str, messages: Sequence[Any], tools: Sequence[ToolSpec]) -> Reply:
        output_config: Any = {"effort": self._effort}
        with _our_errors():
            response: Any = self._client.beta.messages.create(
                model=self._model,
                max_tokens=_MAX_TOKENS,
                system=system,
                messages=list(messages),
                tools=[
                    {"name": t.name, "description": t.description, "input_schema": t.input_schema}
                    for t in tools
                ],
                output_config=output_config,
                betas=[_FALLBACK_BETA],
                fallbacks="default",
            )
        self._check(response)
        return Reply(
            text="\n".join(b.text for b in response.content if b.type == "text").strip(),
            calls=[ToolCall(b.id, b.name, b.input) for b in response.content if b.type == "tool_use"],
            content=response.content,
        )

    def _check(self, response: Any) -> None:
        """Count the tokens, and refuse an answer that is none."""
        with self._usage_lock:
            self._usage.update(
                calls=1,
                input_tokens=response.usage.input_tokens,
                output_tokens=response.usage.output_tokens,
            )
        if response.stop_reason == "refusal":
            raise LLMRefusalError(f"model declined (request {response._request_id})")
        if response.stop_reason == "max_tokens":
            raise LLMError("output truncated at max_tokens")


@contextmanager
def _our_errors() -> Iterator[None]:
    try:
        yield
    except anthropic.RateLimitError as exc:
        raise LLMUnavailableError("rate limited after SDK retries") from exc
    except anthropic.APIStatusError as exc:
        raise LLMError(f"API error {exc.status_code}: {exc.message}") from exc
    except anthropic.APIConnectionError as exc:
        raise LLMUnavailableError("cannot reach the Anthropic API, or no answer in time") from exc
    except anthropic.AnthropicError as exc:  # e.g. no credentials
        raise LLMUnavailableError(f"the Anthropic SDK failed ({type(exc).__name__})") from exc
    except ValidationError as exc:
        raise LLMError("the answer does not fit the schema") from exc
