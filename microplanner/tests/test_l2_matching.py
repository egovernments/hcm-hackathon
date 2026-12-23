"""L2 rules without database or AI: which header is which field, and who wins (docs/database.md, Ch 4-5)."""

from __future__ import annotations

from collections.abc import Sequence

import pytest

from app.adapters.db.models import PERSONAL_DATA, UNMAPPED, MappingMethod
from app.domain.profile import Profile, load_profile
from app.services.mapping.matching import (
    ColumnProposal,
    Decision,
    GridRow,
    Guess,
    decide,
    find_header_row,
    match_header,
    match_value,
    propose_columns,
    propose_value,
)

AUTO = 90.0
RULE, AI, BOTH = MappingMethod.RULE, MappingMethod.AI, MappingMethod.AI_AND_RULE


@pytest.fixture
def profile() -> Profile:
    return load_profile("llin_mass_campaign")


def _rows(*rows: Sequence[object]) -> list[GridRow]:
    return [
        GridRow(number, {"ABCDEFGH"[i]: v for i, v in enumerate(row) if v is not None})
        for number, row in enumerate(rows, start=1)
    ]


def _propose(
    profile: Profile, rows: list[GridRow], ai: dict[str, Guess] | None = None, max_category_values: int = 50
) -> dict[str, ColumnProposal]:
    found = propose_columns(rows, 1, profile, ai, auto_accept=AUTO, max_category_values=max_category_values)
    return {c.letter: c for c in found}


# ---------------------------------------------------------------- headers
@pytest.mark.parametrize(
    ("header", "field"),
    [
        ("Health Area", "health_area"),
        ("HEALTH CENTRE (CS)", "health_area"),
        ("PHC Name", "health_area"),
        ("Village Name", "settlement"),
        ("Villages/Neighbourhoods", "settlement"),
        ("Total Population", "population"),
        ("Distance from site to village (km)", "distance_to_site_km"),
        ("Mode of Transport", "transport_mode"),
        ("Road Type", "road_condition"),
        ("Number of households", "households"),
        ("Number of nets (LLIN)", "nets"),
        ("Bales of 50", "bales"),
        ("Pop 2026", "population"),
        ("Aire de santé", "health_area"),
        ("Population totale", "population"),
        ("Distance site -> village (km)", "distance_to_site_km"),
        ("État de la route", "road_condition"),
        ("Moyen de transport", "transport_mode"),
        ("Nombre de moustiquaires", "nets"),
    ],
)
def test_code_recognises_common_headers(profile: Profile, header: str, field: str) -> None:
    guess = match_header(header, profile)
    assert guess.pick == field and guess.score >= AUTO


@pytest.mark.parametrize(
    "header",
    [
        "Population under 5",
        "Population (under 5)",
        "Population (male)",
        "Population source",
        "Number of villages",
        "Number of distribution sites",
        "Village no.",
        "Site type",
        "TRANSPORT COST (fuel per km x distance)",
        "TOTAL COST (XAF, transport + handling)",
        "Health-centre head transport",
        "Number of supervisors",
        "Total",
        "Remarks",
        "2026",
        "Moins de 5 ans",
        "Population moins de 5 ans",
    ],
)
def test_a_known_word_inside_a_header_is_not_enough(profile: Profile, header: str) -> None:
    """The old matcher gave all of these 100 or close to it, and ticked them with the AI off."""
    assert match_header(header, profile).score < AUTO


@pytest.mark.parametrize(
    "header",
    [
        "Contact Person",
        "Phone",
        "Site contact phone",
        "Health-centre head phone",
        "PHONE NUMBER OF SITE NET-DEPOT MANAGER (on the SITE TOTAL row)",
        "NAME OF HEALTH-CENTRE HEAD (on the CS TOTAL row)",
        "Supervisor name",
        "E-mail",
        "Village chief",
        "Site in-charge",
        "Personne de contact",
        "Chef de village",
        "Nom du responsable",
    ],
)
def test_personal_data_is_caught_without_the_ai(profile: Profile, header: str) -> None:
    assert match_header(header, profile) == Guess(PERSONAL_DATA, 100.0)


def test_header_row_is_the_one_with_the_most_known_names(profile: Profile) -> None:
    title = ["Microplan of the health area"]
    header = ["Health Area", "Village", "Population"]
    assert find_header_row(_rows(title, [], header, ["A", "B", 1]), profile, auto_accept=AUTO) == 3
    assert find_header_row(_rows(["Village"], ["Kalgoa 1"]), profile, auto_accept=AUTO) is None
    late = [*([[]] * 30), header]
    assert find_header_row(_rows(*late), profile, auto_accept=AUTO) is None  # only the first 30 rows


# ---------------------------------------------------------------- values
@pytest.mark.parametrize(
    ("raw", "field", "code"),
    [
        ("motor bike", "transport_mode", "motorbike"),
        ("pick-up", "transport_mode", "pickup"),
        ("rural dense", "residence_type", "rural_dense"),
        ("boat", "transport_mode", None),
        ("bicycle", "transport_mode", None),
        ("truck", "transport_mode", None),  # which truck?
        ("camp", "residence_type", None),
        ("semi-urban", "residence_type", None),
        ("unpaved", "road_condition", None),
    ],
)
def test_code_matches_only_clear_values(profile: Profile, raw: str, field: str, code: str | None) -> None:
    proposal = propose_value(raw, field, profile, None, auto_accept=AUTO)
    assert (proposal.code, proposal.confirmed) == (code, code is not None)


def test_the_story_scores(profile: Profile) -> None:
    assert match_value("motor bike", "transport_mode", profile) == Guess("motorbike", 94.7)
    assert match_value("urban", "residence_type", profile) == Guess("urban", 100.0)


# ---------------------------------------------------------------- Ch 4.4: AI and code together
@pytest.mark.parametrize(
    ("ai", "ai_ran", "rule", "expected"),
    [
        (Guess("site", 80), True, Guess("site", 95), Decision("site", BOTH, True)),
        (Guess("site", 80), True, Guess("site", 60), Decision("site", AI, False)),
        (Guess("site", 80), True, Guess("population", 100), Decision("site", AI, False)),
        (Guess(None, 100), True, Guess("site", 60), Decision(None, AI, True)),
        (Guess(None, 100), True, Guess("site", 100), Decision(None, AI, False)),  # Claude is followed
        (None, True, Guess("site", 100), Decision("site", RULE, False)),  # no valid answer for this one
        (None, False, Guess("site", 100), Decision("site", RULE, True)),
        (None, False, Guess("site", 89), Decision(None, RULE, False)),
    ],
)
def test_how_ai_and_code_are_combined(
    ai: Guess | None, ai_ran: bool, rule: Guess, expected: Decision
) -> None:
    assert decide(rule, ai, ai_ran=ai_ran, auto_accept=AUTO) == expected


def test_no_code_fits_always_needs_a_person(profile: Profile) -> None:
    answers = {("transport_mode", "bicycle"): Guess(None, 90)}
    proposal = propose_value("bicycle", "transport_mode", profile, answers, auto_accept=AUTO)
    assert (proposal.code, proposal.method, proposal.confirmed) == (None, AI, False)


# ---------------------------------------------------------------- one column per field
def test_a_code_guess_never_beats_claude(profile: Profile) -> None:
    """Claude did not answer for "Distance", so code's guess (100) stands there; Claude chose B (95)."""
    rows = _rows(["Distance", "How far is the village"], [1, 2])
    columns = _propose(profile, rows, {"B": Guess("distance_to_site_km", 95)})
    assert (columns["B"].field, columns["B"].method) == ("distance_to_site_km", AI)
    assert (columns["A"].field, columns["A"].confirmed) == (UNMAPPED, False)


def test_two_equal_claims_are_left_to_the_user(profile: Profile) -> None:
    rows = _rows(["Village", "Population", "Population"], ["Kalgoa 1", 900, 950])
    both = {x: Guess(f, 95) for x, f in {"A": "settlement", "B": "population", "C": "population"}.items()}
    for ai in (None, both):
        columns = _propose(profile, rows, ai)
        assert (columns["B"].field, columns["B"].confirmed) == ("population", False)
        assert (columns["C"].field, columns["C"].confirmed) == (UNMAPPED, False)
        assert columns["A"].confirmed


# ---------------------------------------------------------------- what the cells say
def test_a_count_of_villages_is_not_a_list_of_villages(profile: Profile) -> None:
    """Claude sees only the header "Villages", so it agrees with the code; the cells decide."""
    rows = _rows(["Villages", "Population"], [2, 1731], ["1", 1200], ["Total", 2931])
    columns = _propose(profile, rows, {"A": Guess("settlement", 99), "B": Guess("population", 99)})
    assert (columns["A"].field, columns["A"].confirmed) == (UNMAPPED, False)
    assert columns["A"].rejected_because == "column A holds numbers, not village names"


def test_a_column_with_many_different_values_is_not_a_category(profile: Profile) -> None:
    rows = _rows(["Transport"], ["Motorbike"], ["Name One"], ["Name Two"])
    assert _propose(profile, rows, max_category_values=3)["A"].field == "transport_mode"
    assert _propose(profile, rows, max_category_values=2)["A"].field == UNMAPPED


def test_personal_data_wins_over_claude_until_a_person_decides(profile: Profile) -> None:
    rows = _rows(["Health-centre head phone"], ["000-1"])
    column = _propose(profile, rows, {"A": Guess("health_area", 60)})["A"]
    assert (column.field, column.confirmed) == (PERSONAL_DATA, False)


def test_a_column_without_a_header_is_still_shown(profile: Profile) -> None:
    columns = _propose(profile, _rows(["Village"], ["Kalgoa 1", 900]))
    assert (columns["B"].header, columns["B"].field, columns["B"].confirmed) == (None, UNMAPPED, False)
