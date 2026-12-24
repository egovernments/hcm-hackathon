"""What Claude is asked, and what we accept from it (D2)."""

from __future__ import annotations

import json
from typing import Any

from app.adapters.llm.fake import FakeLLM
from app.domain.profile import load_profile
from app.services.mapping.ai import ask_columns, ask_values
from app.services.mapping.matching import Guess

PROFILE = load_profile("llin_mass_campaign")


def test_only_headers_are_sent_and_wrong_answers_are_dropped(fake_llm: FakeLLM) -> None:
    fake_llm.register(
        "ColumnAnswers",
        lambda _: {
            "columns": [
                {"column": "A", "field": "settlement", "confidence": 1.7, "reason": "a name"},
                {"column": "B", "field": "total_people", "confidence": 0.9, "reason": "invented field"},
                {"column": "Z", "field": "population", "confidence": 0.9, "reason": "invented column"},
            ],
            "unmapped": ["C", "Y"],
        },
    )
    answers = ask_columns(fake_llm, {"A": "Village", "B": "People", "C": "Remarks", "D": None}, PROFILE)
    assert answers == {"A": Guess("settlement", 100.0, "a name"), "C": Guess(None, 100.0)}

    [(_, prompt)] = fake_llm.calls
    question = json.loads(prompt)
    assert question["columns"] == {"A": "Village", "B": "People", "C": "Remarks"}
    assert "personal_data" in question["target_fields"]


def test_invented_codes_are_dropped(fake_llm: FakeLLM) -> None:
    def answer(raw: str, code: str, field: str = "transport_mode") -> dict[str, Any]:
        return {"field": field, "raw": raw, "code": code, "confidence": 0.9}

    fake_llm.register(
        "ValueAnswers",
        lambda _: {
            "values": [
                answer("boat", "canoe"),
                answer("bicycle", "unknown"),
                answer("jet", "helicopter"),
                answer("not asked", "canoe"),
                answer("boat", "urban", "no_such_field"),
            ]
        },
    )
    answers = ask_values(fake_llm, {"transport_mode": ["boat", "bicycle", "jet"]}, PROFILE)
    assert answers == {
        ("transport_mode", "boat"): Guess("canoe", 90.0),
        ("transport_mode", "bicycle"): Guess(None, 90.0),
    }


def test_nothing_to_ask_means_no_call(fake_llm: FakeLLM) -> None:
    assert ask_values(fake_llm, {}, PROFILE) is None
    assert ask_columns(fake_llm, {"A": None}, PROFILE) is None
    assert fake_llm.calls == []
