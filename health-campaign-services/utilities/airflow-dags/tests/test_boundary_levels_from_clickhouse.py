"""boundary_levels_from_clickhouse: the stand-in for the boundary-service lookup that silver uses when
BOUNDARY_LEVELS_FROM_CLICKHOUSE is set. Same contract as egov_api_utils.resolve_boundary_levels."""
import pytest
from hcm_analytics_fakes import Result, load_dag_module


class LevelsTable:
    """analytics.lkp_boundary_levels with two complete chains."""

    ROWS = {"IN_X_01": ["IN", "IN_X", "IN_X_01"] + [""] * 6, "IN_X_02": ["IN", "IN_X", "IN_X_02"] + [""] * 6}

    def __init__(self):
        self.calls = []

    def query(self, sql, parameters=None):
        self.calls.append(parameters)
        return Result([(code, *self.ROWS[code]) for code in parameters["codes"] if code in self.ROWS])


@pytest.fixture
def lookup(monkeypatch):
    table = LevelsTable()
    mod = load_dag_module(monkeypatch, "boundary_levels_from_clickhouse", client=table)
    mod._cache.clear()
    return mod, table


def test_known_codes_get_their_levels_and_the_hierarchy(lookup):
    mod, _ = lookup
    got = mod.resolve_boundary_levels({("kb", "ADMIN"): {"IN_X_01"}})
    levels = got[("kb", "ADMIN", "IN_X_01")]
    assert (levels["level_one_code"], levels["level_three_code"], levels["level_four_code"]) == ("IN", "IN_X_01", "")
    assert levels["hierarchy_type"] == "ADMIN"


def test_unknown_codes_are_left_out(lookup):
    mod, _ = lookup
    assert mod.resolve_boundary_levels({("kb", "ADMIN"): {"NOPE"}}) == {}


def test_each_code_is_asked_once(lookup):
    mod, table = lookup
    mod.resolve_boundary_levels({("kb", "ADMIN"): {"IN_X_01", "NOPE"}})
    mod.resolve_boundary_levels({("kb", "ADMIN"): {"IN_X_01", "NOPE", "IN_X_02"}})
    assert [sorted(c["codes"]) for c in table.calls] == [["IN_X_01", "NOPE"], ["IN_X_02"]]
    assert table.calls[0]["t"] == "kb" and table.calls[0]["h"] == "ADMIN"


def test_nothing_is_asked_when_every_code_is_cached(lookup):
    mod, table = lookup
    mod.resolve_boundary_levels({("kb", "ADMIN"): {"IN_X_01"}})
    mod.resolve_boundary_levels({("kb", "ADMIN"): {"IN_X_01"}})
    assert len(table.calls) == 1
