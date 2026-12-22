from types import SimpleNamespace

import pytest

from app import agent
from tests.helpers import spec


class FakeClient:
    """Stands in for the Anthropic client and records what was sent."""

    def __init__(self, *replies):
        self.replies, self.sent = list(replies), []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.sent.append([m for m in kwargs["messages"]])
        return self.replies.pop(0)


def reply(name, args, call_id="t1"):
    block = SimpleNamespace(type="tool_use", name=name, input=args, id=call_id)
    return SimpleNamespace(stop_reason="tool_use", content=[block])


def test_question_then_answer_returns_tool_result():
    client = FakeClient(
        reply("ask_user", {"question": "Which level?", "options": ["Ward"]}),
        reply("refuse", {"reason": "Not available."}, "t2"),
    )
    session = {}
    assert agent.chat(session, "coverage", None, client)["type"] == "question"
    assert agent.chat(session, "ward", None, client)["type"] == "refusal"
    assert client.sent[1][-1]["content"][0]["tool_use_id"] == "t1"


def test_bad_spec_is_sent_back_to_claude():
    bad = {"columns": ["nonsense"]}
    client = FakeClient(reply("propose_report", bad), reply("refuse", {"reason": "no"}, "t2"))
    assert agent.chat({}, "x", None, client)["type"] == "refusal"
    assert client.sent[1][-1]["content"][0]["is_error"] is True


def test_failed_turn_leaves_session_unchanged():
    client = FakeClient(SimpleNamespace(stop_reason="refusal", content=[]))
    session = {}
    with pytest.raises(agent.AgentError):
        agent.chat(session, "x", None, client)
    assert session == {}


def said(*texts):
    return [{"role": "user", "content": [{"type": "text", "text": t}]} for t in texts]


def test_proposal_needs_the_users_own_words():
    basis = {"report_type": "coverage", "area": "by ward", "period": "latest cycle"}
    with pytest.raises(ValueError, match="period"):
        agent.check_basis(basis, spec(cycles=[4]), said("coverage by ward"), None)
    agent.check_basis(basis, spec(cycles=[4]), said("coverage by ward", "Latest cycle"), None)


def test_vague_words_do_not_settle_the_report_type():
    basis = {"report_type": "performance", "area": "ward", "period": "cycle 4"}
    with pytest.raises(ValueError, match="report type"):
        agent.check_basis(basis, spec(cycles=[4]), said("ward performance cycle 4"), None)


def test_refinement_keeps_what_is_on_screen():
    on_screen = spec(cycles=[4]).model_dump(mode="json")
    refined = spec(cycles=[4], sort=[{"key": "coverage_pct", "dir": "asc"}])
    agent.check_basis({}, refined, said("lowest first"), on_screen)


def test_stock_proposal_needs_the_holder_choice_but_no_period():
    s = spec(dataset="stock_user", columns=["username"])
    with pytest.raises(ValueError, match="area"):
        agent.check_basis({"report_type": "stock"}, s, said("stock in hand"), None)
    agent.check_basis({"report_type": "stock", "area": "by user"}, s, said("stock in hand by user"), None)


def test_all_transactions_needs_no_area():
    s = spec(dataset="stock_transactions", columns=["date", "ward"])
    words = "show all the stock transactions"
    agent.check_basis({"report_type": "stock transactions", "period": "all the stock"}, s, said(words), None)
