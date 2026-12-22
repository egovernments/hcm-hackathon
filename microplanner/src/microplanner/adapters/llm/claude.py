"""Claude adapter for :class:`LLMProvider`, using the official Anthropic SDK.

* Model: ``claude-opus-5-5`` by default (``MP_LLM_MODEL``).
* Structured output via ``messages.parse(output_format=Schema)``; the SDK validates against the schema.
* ``effort`` is set explicitly (Opus 5.5 defaults to medium); our tasks are small, so ``low``.
* Server-side refusal fallback is enabled (``fallbacks="default"``): if the model declines, the API
  re-runs the request on a fallback model inside the same call. A final refusal raises LLMRefusalError.
* Credentials: ``ANTHROPIC_API_KEY`` from settings (``microplanner/.env``) if set, otherwise the SDK's own
  resolution (environment, ``ant auth login`` profile). Never hard-code keys.
"""

from __future__ import annotations

import logging
from typing import Any

import anthropic

from microplanner.adapters.llm.base import LLMError, LLMRefusalError, T

log = logging.getLogger(__name__)

_FALLBACK_BETA = "server-side-fallback-2026-07-01"


class ClaudeProvider:
    def __init__(
        self,
        model: str = "claude-opus-5-5",
        effort: str = "low",
        *,
        api_key: str | None = None,
        client: anthropic.Anthropic | None = None,
    ) -> None:
        self._client = client or (anthropic.Anthropic(api_key=api_key) if api_key else anthropic.Anthropic())
        self._model = model
        self._effort = effort

    def structured(self, *, system: str, prompt: str, schema: type[T]) -> T:
        output_config: Any = {"effort": self._effort}  # merged with output_format by the SDK
        try:
            response: Any = self._client.beta.messages.parse(
                model=self._model,
                max_tokens=16000,
                system=system,
                messages=[{"role": "user", "content": prompt}],
                output_format=schema,
                output_config=output_config,
                betas=[_FALLBACK_BETA],
                fallbacks="default",
            )
        except anthropic.RateLimitError as exc:
            raise LLMError("rate limited after SDK retries") from exc
        except anthropic.APIStatusError as exc:
            raise LLMError(f"API error {exc.status_code}: {exc.message}") from exc
        except anthropic.APIConnectionError as exc:
            raise LLMError("cannot reach the Anthropic API") from exc

        if response.stop_reason == "refusal":
            raise LLMRefusalError(f"model declined (request {response._request_id})")
        if response.stop_reason == "max_tokens":
            raise LLMError("output truncated at max_tokens")
        parsed = response.parsed_output
        if parsed is None:
            raise LLMError("no parsed output")
        log.info("llm.structured ok", extra={"schema": schema.__name__, "request_id": response._request_id})
        return parsed  # type: ignore[no-any-return]
