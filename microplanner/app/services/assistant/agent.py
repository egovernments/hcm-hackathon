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
import time
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Literal, TypedDict

from langgraph.graph import END, START, StateGraph
from langsmith import tracing_context
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.session import transaction
from app.adapters.llm import LLMError, LLMProvider, LLMUnavailableError, ToolCall, load_prompt
from app.services.assistant import basic
from app.services.assistant.desk import Desk, Proposal
from app.services.assistant.numbers import known_numbers, made_up
from app.services.assistant.tools import SPECS, Looked, use
from app.services.microplans.commands import get_microplan

log = logging.getLogger(__name__)

ROUNDS = 6  # of looking things up for one question
SECONDS = 75  # for one question; after that the code answers alone
NOT_SURE = "I am not sure enough of the numbers to answer that. The pages Plan and Review show them all."
TOO_LONG = "I could not find that out. Please ask about one thing at a time."


@dataclass(frozen=True)
class ShownChange:
    what: str
    state: Literal["open", "made", "undone"]


@dataclass(frozen=True)
class Turn:
    """What was said before in this conversation."""

    question: str
    answer: str
    changes: Sequence[ShownChange] = ()  # the changes below the answer, and what became of them


@dataclass(frozen=True)
class Answer:
    text: str
    looked_at: list[str]
    proposals: list[Proposal]  # more than one: alternatives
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
        self.proposals: list[Proposal] = []
        self._said: list[str] = []
        self._limits: list[str] = []
        self._until = time.monotonic() + SECONDS

    def answer(self, question: str, before: Sequence[Turn]) -> str:
        messages: list[Any] = []
        note = ""
        for turn in before:
            messages += [_user(note + turn.question), {"role": "assistant", "content": turn.answer}]
            note = _what_became(turn.changes)
        messages.append(_user(note + question))
        self._said = [m["content"] for m in messages]
        start: _State = {
            "messages": messages,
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
        if time.monotonic() > self._until:
            raise LLMUnavailableError(f"no answer within {SECONDS} seconds")
        reply = self._llm.converse(system=load_prompt("assistant"), messages=state["messages"], tools=SPECS)
        said = {"role": "assistant", "content": reply.content}
        return {"messages": [said], "calls": reply.calls, "text": reply.text}

    def _look_up(self, state: _State) -> dict[str, Any]:
        results = []
        with transaction(self._sessions) as session:
            desk = Desk(session, get_microplan(session, self._plan_id), self.proposals, self._limits)
            for call in state["calls"]:
                desk.known = self._known()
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
        return {"messages": [{"role": "user", "content": results}], "rounds": state["rounds"] + 1}

    def _known(self) -> set[float]:
        return known_numbers(self.looked.results, [*self._said, *self._limits])

    def _check(self, state: _State) -> dict[str, Any]:
        if state["calls"] or not state["text"]:  # it still wants to look things up, or says nothing
            return {"text": basic.WORKED_OUT if self.proposals else TOO_LONG, "messages": []}
        wrong = made_up(state["text"], self._known())
        if not wrong:
            return {"messages": []}
        log.warning("the assistant used %d number(s) that no tool gave", len(wrong))
        if state["corrected"]:
            return {"text": basic.WORKED_OUT if self.proposals else NOT_SURE, "messages": []}
        note = (
            f"No tool gave these numbers: {', '.join(wrong)}. Answer again, only with numbers of the tools."
        )
        return {"messages": [_user(note)], "text": "", "corrected": True}


def _after_thinking(state: _State) -> Literal["look_up", "check"]:
    return "look_up" if state["calls"] and state["rounds"] < ROUNDS else "check"


def _after_checking(state: _State) -> Literal["think", "end"]:
    return "end" if state["text"] else "think"


def _what_became(changes: Sequence[ShownChange]) -> str:
    """Claude sees only the words of an earlier answer, not the changes below it."""
    states = {
        "open": "is shown below that answer with a button, not made",
        "made": "was made by the planner",
        "undone": "was made and then undone by the planner",
    }
    lines = [f"[The change “{c.what}” {states[c.state]}.]" for c in changes]
    return "".join(f"{line}\n" for line in lines)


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
            return Answer(text, looked_at, desk.proposals, by_ai=False)
    return Answer(text, agent.looked.labels, agent.proposals, by_ai=True)
