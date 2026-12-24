"""The Claude adapter without the network: every way it can fail becomes an LLMError."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import anthropic
import httpx2
import pytest
from pydantic import BaseModel, ValidationError

from app.adapters.llm import LLMError, LLMRefusalError, LLMUnavailableError, ToolCall, ToolSpec
from app.adapters.llm.claude import ClaudeProvider


class _Answer(BaseModel):
    field: str


class _Messages:
    """Stands in for ``client.beta.messages``."""

    def __init__(self, result: Any) -> None:
        self.result = result
        self.sent: dict[str, Any] = {}

    def parse(self, **kwargs: Any) -> Any:
        self.sent = kwargs
        if isinstance(self.result, Exception):
            raise self.result
        return self.result

    create = parse


def _provider(result: Any) -> tuple[ClaudeProvider, _Messages]:
    messages = _Messages(result)
    client: Any = SimpleNamespace(beta=SimpleNamespace(messages=messages))
    return ClaudeProvider(client=client), messages


def _response(**changes: Any) -> SimpleNamespace:
    usage = SimpleNamespace(input_tokens=120, output_tokens=30)
    parsed = _Answer(field="site")
    base = {"stop_reason": "end_turn", "usage": usage, "parsed_output": parsed, "_request_id": "req_1"}
    return SimpleNamespace(**{**base, **changes})


def _ask(provider: ClaudeProvider) -> _Answer:
    return provider.structured(system="s", prompt="p", schema=_Answer)


def _validation_error() -> ValidationError:
    with pytest.raises(ValidationError) as caught:
        _Answer.model_validate({})
    return caught.value


def test_claude_answer_and_token_count() -> None:
    provider, messages = _provider(_response())
    assert _ask(provider) == _Answer(field="site")
    _ask(provider)
    assert provider.usage == {"calls": 2, "input_tokens": 240, "output_tokens": 60}
    assert messages.sent["model"] == "claude-opus-5-5"


REQUEST = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")


@pytest.mark.parametrize(
    ("result", "error"),
    [
        (anthropic.APITimeoutError(request=REQUEST), LLMUnavailableError),
        (anthropic.APIConnectionError(request=REQUEST), LLMUnavailableError),
        (anthropic.CredentialsError("no key"), LLMUnavailableError),
        (_response(stop_reason="refusal"), LLMRefusalError),
        (_response(stop_reason="max_tokens"), LLMError),
        (_response(parsed_output=None), LLMError),
    ],
)
def test_every_failure_becomes_an_llm_error(result: Any, error: type[LLMError]) -> None:
    with pytest.raises(error):
        _ask(_provider(result)[0])


def test_an_answer_that_does_not_fit_the_schema_is_an_llm_error() -> None:
    """It used to escape as a pydantic error: a 500 instead of going on without the AI."""
    with pytest.raises(LLMError, match="does not fit the schema"):
        _ask(_provider(_validation_error())[0])


TOOL = ToolSpec("plan_numbers", "The totals", {"type": "object", "properties": {}})


def test_a_conversation_with_tools() -> None:
    text = SimpleNamespace(type="text", text="Let me look.")
    use = SimpleNamespace(type="tool_use", id="tu_1", name="plan_numbers", input={"sort_by": "nets"})
    thinking = SimpleNamespace(type="thinking", thinking="", signature="s")
    provider, messages = _provider(_response(stop_reason="tool_use", content=[thinking, text, use]))
    said = [{"role": "user", "content": "How many nets?"}]
    reply = provider.converse(system="s", messages=said, tools=[TOOL])
    assert (reply.text, reply.calls) == (
        "Let me look.",
        [ToolCall("tu_1", "plan_numbers", {"sort_by": "nets"})],
    )
    assert reply.content == [thinking, text, use]  # goes back to the API unchanged
    assert messages.sent["tools"] == [
        {"name": "plan_numbers", "description": "The totals", "input_schema": TOOL.input_schema}
    ]
    assert provider.usage["calls"] == 1


@pytest.mark.parametrize(
    "result",
    [
        anthropic.APITimeoutError(request=REQUEST),
        _response(stop_reason="refusal"),
        _response(stop_reason="max_tokens"),
    ],
)
def test_a_conversation_fails_like_a_question(result: Any) -> None:
    with pytest.raises(LLMError):
        _provider(result)[0].converse(system="s", messages=[], tools=[])
