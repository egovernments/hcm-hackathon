"""Canned AI answers, so tests and CI never call Claude."""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

from app.adapters.llm.fake import FakeLLM

Answers = Mapping[str, str]

# The story (Ch 4.5 and 5.5): the headers and values of messy_microplan.csv.
STORY_COLUMNS = {
    "Health Area": "health_area",
    "Site Name": "site",
    "Village": "settlement",
    "Population": "population",
    "Residence Type": "residence_type",
    "Distance (km)": "distance_to_site_km",
    "Transport": "transport_mode",
    "Contact Person": "personal_data",
}
STORY_VALUES = {"urban": "urban", "rural": "rural", "motorbike": "motorbike", "motor bike": "motorbike"}


def register(llm: FakeLLM, columns: Answers, values: Answers | None = None, confidence: float = 0.95) -> None:
    """``columns``: header -> field, ``values``: raw value -> code. Anything else fits nothing."""

    def answer_columns(prompt: str) -> dict[str, Any]:
        asked: dict[str, str] = json.loads(prompt)["columns"]
        return {
            "columns": [
                {"column": letter, "field": columns[h], "confidence": confidence, "reason": f"about {h}"}
                for letter, h in asked.items()
                if h in columns
            ],
            "unmapped": [letter for letter, h in asked.items() if h not in columns],
        }

    def answer_values(prompt: str) -> dict[str, Any]:
        return {
            "values": [
                {
                    "field": field,
                    "raw": raw,
                    "code": (values or {}).get(raw, "unknown"),
                    "confidence": confidence,
                }
                for field, question in json.loads(prompt).items()
                for raw in question["values_in_file"]
            ]
        }

    llm.register("ColumnAnswers", answer_columns)
    llm.register("ValueAnswers", answer_values)
