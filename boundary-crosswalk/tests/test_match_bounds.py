"""What one /match request may hold in memory and how much work it may do."""

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.errors import CrosswalkError
from app.geometry import cells_of, read_shape
from app.settings import SettingsError, load_settings
from app.similarity import Budget, Held, TooMuch, _place, picture, score_pairs
from tests.test_match import ASK, SEED, match, square


def places(prefix, count, shift=0.0, side=0.016):
    """A row of squares side by side, each moved east by a share of its side."""
    return [
        _place(f"{prefix}{n}", read_shape(square(10 + (n + shift) * side, 2, side), 5000))
        for n in range(count)
    ]


def test_a_scored_pair_keeps_counts_and_never_its_cells():
    settings = load_settings({})
    first, second = places("A", 3), places("B", 3, shift=0.05)
    found = score_pairs(first, second, settings)
    assert len(found) == 5  # each with its partner, and two with the strip of a neighbour
    for pair in found:
        # A set here is thousands of cells for every pair of a request, held to its end.
        assert all(isinstance(v, str | int | float) for v in vars(pair).values()), vars(pair)
        a, b = (
            cells_of(side[int(code[1])].shape, pair.resolution, settings.geometry_max_cells).cells
            for side, code in ((first, pair.first), (second, pair.second))
        )
        assert (pair.in_both, pair.in_either) == (len(a & b), len(a | b))
        assert pair.describe()["cellsInBoth"] == len(a & b)


def test_cells_are_held_up_to_a_total_and_made_again_when_dropped():
    made = []

    def make(place, resolution):
        made.append(place.code)
        return frozenset(f"{place.code}-{n}" for n in range(10))

    held, (a, b, c) = Held(25, make), places("P", 3)
    for place in (a, b, a, c):  # a was used after b, so b is the one dropped for c
        assert len(held.get(place, 9)) == 10 and held.total <= 25
    held.get(a, 9)
    assert made == ["P0", "P1", "P2"]
    held.get(b, 9)
    assert made == ["P0", "P1", "P2", "P1"] and held.total == 20
    assert len(Held(1, make).get(a, 9)) == 10  # one place larger than the total is still served


def test_holding_almost_nothing_gives_the_same_answer():
    assert match({"MATCH_CELLS_HELD": "1"}, includeMatrix=True) == match(includeMatrix=True)
    few, plenty = (load_settings({"MATCH_CELLS_HELD": n}) for n in ("1", "200000"))
    first, second = places("A", 6), places("B", 6, shift=0.1)
    assert score_pairs(first, second, few) == score_pairs(first, second, plenty)


def test_the_picture_is_drawn_from_the_shapes_alone():
    settings = load_settings({})
    (a,), (b,) = places("A", 1), places("B", 1, shift=0.5)
    (pair,) = score_pairs(
        [a], [b], load_settings({"MATCH_SAME_FROM": "0.51", "MATCH_REVIEW_FROM": "0.3"})
    )
    rows = picture(pair, (a, b), settings)
    assert len(rows) == 16 and {len(row) for row in rows} == {24}  # 1.5 squares wide, 1 high
    for row in rows:  # west to east: only the first, both, only the second
        assert row == "1" * row.count("1") + "3" * row.count("3") + "2" * row.count("2")
        assert all(7 <= row.count(mark) <= 9 for mark in "132")


def test_too_many_pairs_are_refused_before_any_grid_is_made(monkeypatch):
    monkeypatch.setattr("app.similarity.cells_of", lambda *_: pytest.fail("a grid was made"))
    first, second = places("A", 4), places("B", 4, shift=0.05)
    with pytest.raises(TooMuch, match="more than 3 pairs"):
        score_pairs(first, second, load_settings({"MATCH_MAX_PAIRS": "3"}))


def test_pairs_ruled_out_by_size_or_position_do_not_count():
    first, second = places("A", 4), places("B", 4, shift=0.05)
    far = [_place(f"F{n}", read_shape(square(40 + n, 40), 5000)) for n in range(50)]
    # Each square meets its partner and the one before it: 7 pairs, and none of the far ones.
    assert len(score_pairs(first, second + far, load_settings({"MATCH_MAX_PAIRS": "7"}))) == 7
    with pytest.raises(TooMuch):
        score_pairs(first, second + far, load_settings({"MATCH_MAX_PAIRS": "6"}))


def test_running_out_of_time_refuses_and_returns_nothing():
    settings, ticks = load_settings({"MATCH_TIMEOUT_SECONDS": "10"}), iter(range(0, 1000, 3))
    first, second = places("A", 4), places("B", 4, shift=0.05)
    with pytest.raises(TooMuch, match="more than 10 seconds"):
        score_pairs(first, second, settings, Budget(settings, lambda: next(ticks)))
    steady = Budget(settings, lambda: 0)
    assert len(score_pairs(first, second, settings, steady)) == 7


@pytest.mark.parametrize(
    ("env", "words"),
    [
        ({"MATCH_MAX_PAIRS": "2"}, "more than 2 pairs of places"),
        ({"MATCH_TIMEOUT_SECONDS": "0.000000001"}, "takes more than 1e-09 seconds"),
    ],
)
def test_over_a_bound_the_caller_is_told_to_narrow_the_request(env, words):
    with pytest.raises(CrosswalkError) as error:
        match(env)
    assert error.value.status == 422 and words in error.value.message
    assert error.value.message.endswith("name a node in `within`")
    with TestClient(main.create_app(load_settings({**SEED, **env}))) as client:
        answer = client.post("/match", json=ASK)
    assert answer.status_code == 422 and "matches" not in answer.json()
    narrowed = {"hierarchyType": "ADMIN", "within": "A01"}
    assert len(match({"MATCH_MAX_PAIRS": "2"}, first=narrowed)["matches"]) == 1


def test_the_time_allowed_also_covers_the_pictures(monkeypatch):
    now, drawn = [0], []

    def slow_picture(*args):
        drawn.append(args[0].first)
        now[0] = 99  # the first picture uses up the time
        return picture(*args)

    monkeypatch.setattr("app.matching.Budget", lambda settings: Budget(settings, lambda: now[0]))
    monkeypatch.setattr("app.matching.picture", slow_picture)
    with pytest.raises(CrosswalkError) as error:
        match(includeMatrix=True)
    assert error.value.status == 422 and "seconds" in error.value.message and len(drawn) == 1


@pytest.mark.parametrize("key", ["MATCH_MAX_PAIRS", "MATCH_TIMEOUT_SECONDS", "MATCH_CELLS_HELD"])
def test_a_bound_of_nothing_is_refused_at_start(key):
    with pytest.raises(SettingsError):
        load_settings({key: "0"})
