"""The forms made from the campaign template, and the JSON Schema of an answer (docs/database.md, Ch 14)."""

from __future__ import annotations

from typing import Any

import pytest
from jsonschema import Draft202012Validator

from app.core.errors import InvalidInputError
from app.domain.profile import load_profile
from app.services.collecting.forms import (
    Kind,
    Layout,
    OwnQuestion,
    answer_schema,
    form_template,
    make_layout,
    questions_of,
    site_questions,
)

PROFILE = load_profile("llin_mass_campaign")

SITE_QUESTIONS = ["transport_mode", "access", "depot_distance_km"]  # what the cost of the transport needs


def layout(code: str = "standard", *, own: list[OwnQuestion] | None = None) -> Layout:
    template = form_template(PROFILE, code)
    return make_layout(PROFILE, template.fields, template.required, own or [])


def answer(**village: Any) -> dict[str, Any]:
    return {
        "sites": [{"name": "School", "transport_mode": "cart"}],
        "villages": {"TST_A_V1": village},
        "new_villages": [],
        "empty": [],
    }


def errors(form: Layout, value: dict[str, Any]) -> list[str]:
    return [e.message for e in Draft202012Validator(answer_schema(form)).iter_errors(value)]


@pytest.mark.parametrize(
    ("code", "villages", "sites"),
    [
        ("quick", ["population"], []),
        ("standard", ["population", "site", "distance_to_site_km"], SITE_QUESTIONS),
        (
            "full",
            [
                "population",
                "site",
                "distance_to_site_km",
                "residence_type",
                "terrain",
                "road_condition",
                "lat",
                "lon",
            ],
            SITE_QUESTIONS,
        ),
    ],
)
def test_the_three_forms_of_the_template(code: str, villages: list[str], sites: list[str]) -> None:
    form = layout(code)
    assert [q.key for q in form.villages] == villages
    assert [q.key for q in form.sites] == sites
    Draft202012Validator.check_schema(answer_schema(form))
    assert Layout.load(form.model_dump(mode="json")) == form  # as the database keeps it


def test_a_form_never_asks_for_what_the_plan_calculates_or_must_not_keep() -> None:
    asked = questions_of(PROFILE).keys()
    assert not asked & {"households", "nets", "bales", "teams", "personal_data", "health_area", "settlement"}
    assert site_questions(PROFILE) == {"transport_mode", "access", "depot_distance_km", "facility_type"}


def test_an_answer_must_follow_the_form() -> None:
    form = layout()
    assert errors(form, answer(population=900, site="School", distance_to_site_km=2.5)) == []
    assert errors(form, answer(site="School")) == ["'population' is a required property"]
    for wrong in ("900", 12.5, 0, -3, 5_000_000, True):
        assert errors(form, answer(population=wrong, site="School")), wrong
    assert errors(form, answer(population=900, site="School", nets=500))  # not a question of this form


def test_a_quick_form_has_no_sites() -> None:
    assert errors(layout("quick"), answer(population=900)) != []
    assert errors(layout("quick"), answer(population=900) | {"sites": []}) == []


def test_half_a_position_is_refused() -> None:
    assert errors(layout("full"), answer(population=9, site="School", lat=10.1)) == [
        "'lon' is a dependency of 'lat'"
    ]


def test_a_new_village_must_say_where_it_is() -> None:
    """Also when the form does not ask it about the villages HCM knows."""
    form = layout("quick", own=[OwnQuestion(label="Market day", kind=Kind.TEXT)])
    assert [q.key for q in form.villages] == ["population", "own_1"]
    asked = [("population", True), ("lat", True), ("lon", True), ("own_1", False)]
    assert [(q.key, q.required) for q in form.new_villages] == asked

    def with_new(**village: Any) -> dict[str, Any]:
        return answer(population=9) | {
            "sites": [],
            "new_villages": [{"name": "New", "population": 5} | village],
        }

    assert errors(form, with_new(lat=10.1, lon=15.2)) == []
    assert errors(form, with_new()) == ["'lat' is a required property", "'lon' is a required property"]
    assert errors(form, answer(population=9, lat=10.1, lon=15.2) | {"sites": []})  # only of new villages


def test_a_form_from_before_new_villages_had_their_own_questions() -> None:
    stored = layout("quick").model_dump(mode="json")
    del stored["new_villages"]
    assert Layout.load(stored).new_villages == layout("quick").villages


def test_own_questions_come_after_the_others() -> None:
    form = layout(
        own=[
            OwnQuestion(label=" Mobile  network? ", kind=Kind.YES_NO),
            OwnQuestion(label="Market day", kind=Kind.CHOICE, options=["Monday", " Friday", "Monday"]),
        ]
    )
    network, market = form.villages[-2:]
    assert (network.key, network.label, market.key, market.options) == (
        "own_1",
        "Mobile network?",
        "own_2",
        ["Monday", "Friday"],
    )
    asked = {"population": 9, "site": "School"}
    assert errors(form, answer(**asked, own_1=True, own_2="Friday")) == []
    assert errors(form, answer(**asked, own_2="Sunday")) != []


@pytest.mark.parametrize(
    ("own", "why"),
    [
        ({"label": "Phone number of the chief", "kind": "text"}, "details of people"),
        ({"label": "People living there", "kind": "number"}, "twice"),
        ({"label": "Market day", "kind": "choice", "options": ["Monday"]}, "at least two"),
        ({"label": "Another site", "kind": "site"}, "can't be of the kind"),
        ({"label": "  ", "kind": "text"}, "a text"),
    ],
)
def test_own_questions_that_make_no_sense(own: dict[str, Any], why: str) -> None:
    with pytest.raises(InvalidInputError, match=why):
        layout(own=[OwnQuestion.model_validate(own)])


@pytest.mark.parametrize(
    ("fields", "required", "why"),
    [
        (["site"], [], "a plan needs: People living there"),
        (["population", "transport_mode"], [], "need the question 'Distribution site'"),
        (["population", "nets"], [], "can't ask for: nets"),
        (["population", "lat"], [], "together"),
        (["population"], ["site"], "only a question of the form"),
    ],
)
def test_forms_that_can_not_lead_to_a_plan(fields: list[str], required: list[str], why: str) -> None:
    with pytest.raises(InvalidInputError, match=why):
        make_layout(PROFILE, fields, required)


def test_population_is_always_required() -> None:
    assert make_layout(PROFILE, ["population"], []).villages[0].required


def test_an_unknown_form_is_refused() -> None:
    with pytest.raises(InvalidInputError, match="it has: quick, standard, full"):
        form_template(PROFILE, "polio")
