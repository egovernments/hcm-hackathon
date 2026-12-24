"""The assistant: a LangGraph agent that answers questions about one plan and works out changes.

    think -> look_up -> think -> ... -> check -> answer

* ``think``: Claude reads the question and asks for tools, or answers.
* ``look_up``: our code runs the tools (:mod:`.tools`). They read and calculate; none of them writes.
* ``check``: every number of the answer has to come from a tool or from the user. If not, Claude gets one more
  try, and then no answer is better than a wrong one.

A change is only a proposal: the user makes it with a button. No transaction is open while Claude thinks.
Without Claude, :mod:`.basic` answers the most common questions.
"""

from __future__ import annotations

import json
import logging
import operator
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Literal, TypedDict

from langgraph.graph import END, START, StateGraph
from langsmith import tracing_context
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.session import transaction
from app.adapters.llm import LLMError, LLMProvider, ToolCall, load_prompt
from app.services.assistant import basic
from app.services.assistant.numbers import known_numbers, made_up
from app.services.assistant.tools import SPECS, Desk, Looked, Proposal, use
from app.services.microplans.commands import get_microplan

log = logging.getLogger(__name__)

ROUNDS = 6  # of looking things up for one question
NOT_SURE = "I am not sure enough of the numbers to answer that. The pages Plan and Review show them all."
TOO_LONG = "I could not find that out. Please ask about one thing at a time."


@dataclass(frozen=True)
class Turn:
    """What was said before in this conversation."""

    question: str
    answer: str


@dataclass(frozen=True)
class Answer:
    text: str
    looked_at: list[str]
    proposal: Proposal | None
    by_ai: bool


class _State(TypedDict):
    messages: Annotated[list[Any], operator.add]  # only ever longer: Claude's own turns stay as they were
    calls: list[ToolCall]
    text: str
    rounds: int
    corrected: bool


class _Agent:
    """One question about one plan."""

    def __init__(self, sessions: sessionmaker[Session], llm: LLMProvider, microplan_id: str) -> None:
        self._sessions, self._llm, self._plan_id = sessions, llm, microplan_id
        self.looked = Looked()
        self.proposal: Proposal | None = None
        self._said: list[str] = []

    def answer(self, question: str, before: Sequence[Turn]) -> str:
        self._said = [question, *(t.question for t in before), *(t.answer for t in before)]
        messages: list[Any] = []
        for turn in before:
            messages += [_user(turn.question), {"role": "assistant", "content": turn.answer}]
        start: _State = {
            "messages": [*messages, _user(question)],
            "calls": [],
            "text": "",
            "rounds": 0,
            "corrected": False,
        }
        with tracing_context(enabled=False):  # LangGraph could send every step to LangSmith: never here
            return str(self._graph().invoke(start, {"recursion_limit": 4 * ROUNDS})["text"])

    def _graph(self) -> Any:
        graph = StateGraph(_State)
        graph.add_node("think", self._think)
        graph.add_node("look_up", self._look_up)
        graph.add_node("check", self._check)
        graph.add_edge(START, "think")
        graph.add_conditional_edges("think", _after_thinking, ["look_up", "check"])
        graph.add_edge("look_up", "think")
        graph.add_conditional_edges("check", _after_checking, {"think": "think", "end": END})
        return graph.compile()

    def _think(self, state: _State) -> dict[str, Any]:
        reply = self._llm.converse(system=load_prompt("assistant"), messages=state["messages"], tools=SPECS)
        said = {"role": "assistant", "content": reply.content}
        return {"messages": [said], "calls": reply.calls, "text": reply.text}

    def _look_up(self, state: _State) -> dict[str, Any]:
        results = []
        with transaction(self._sessions) as session:
            desk = Desk(session, get_microplan(session, self._plan_id), self.proposal)
            for call in state["calls"]:
                worked, result = use(desk, call.name, call.input)
                if worked:
                    self.looked.add(call.name, result)
                results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": call.id,
                        "content": json.dumps(result, ensure_ascii=False, default=str),
                        "is_error": not worked,
                    }
                )
            self.proposal = desk.proposal
        return {"messages": [{"role": "user", "content": results}], "rounds": state["rounds"] + 1}

    def _check(self, state: _State) -> dict[str, Any]:
        if state["calls"] or not state["text"]:  # it still wants to look things up, or says nothing
            return {"text": TOO_LONG, "messages": []}
        wrong = made_up(state["text"], known_numbers(self.looked.results, self._said))
        if not wrong:
            return {"messages": []}
        log.warning("the assistant used %d number(s) that no tool gave", len(wrong))
        if state["corrected"]:
            self.proposal = None
            return {"text": NOT_SURE, "messages": []}
        numbers = ", ".join(f"{n:g}" for n in wrong)
        note = f"No tool gave these numbers: {numbers}. Answer again with numbers of the tool results only."
        return {"messages": [_user(note)], "text": "", "corrected": True}


def _after_thinking(state: _State) -> Literal["look_up", "check"]:
    return "look_up" if state["calls"] and state["rounds"] < ROUNDS else "check"


def _after_checking(state: _State) -> Literal["think", "end"]:
    return "end" if state["text"] else "think"


def _user(text: str) -> dict[str, Any]:
    return {"role": "user", "content": text}


def ask(
    sessions: sessionmaker[Session],
    llm: LLMProvider,
    microplan_id: str,
    question: str,
    before: Sequence[Turn] = (),
) -> Answer:
    agent = _Agent(sessions, llm, microplan_id)
    try:
        text = agent.answer(question, before)
    except LLMError as exc:
        log.warning("the assistant goes on without the AI: %s", exc)
        with transaction(sessions) as session:
            desk = Desk(session, get_microplan(session, microplan_id))
            text, looked_at = basic.answer(desk, question)
            return Answer(text, looked_at, desk.proposal, by_ai=False)
    return Answer(text, agent.looked.labels, agent.proposal, by_ai=True)
