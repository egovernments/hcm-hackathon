import pytest

from app import report
from tests.helpers import spec


def test_latest_cycle_is_assumed_and_said():
    resolved, notes = report.resolve(spec())
    assert resolved.cycles == [4]
    assert any("cycle 4" in n for n in notes)


def test_dates_cannot_add_up_cycles():
    with pytest.raises(report.ReportError):
        report.resolve(spec(last_days=3))


def test_values_are_parameters_not_sql_text():
    s = spec(
        cycles=[4],
        area_filters=[{"level": "lga", "names": ["x'; DROP TABLE y"]}],
        measure_filters=[{"key": "coverage_pct", "op": "<", "value": 80}],
    )
    sql, params = report.build(s, [["CODE_1"]])
    assert "DROP" not in sql and "CODE_1" not in sql
    assert params["area0"] == ["CODE_1"] and params["m0"] == 80 and params["depth"] == 4


def test_filter_below_grouping_reads_targets_at_the_filter_level():
    s = spec(cycles=[4], area_filters=[{"level": "community", "names": ["a"]}])
    assert report.build(s, [["C"]])[1]["depth"] == 6


def test_preview_sample_has_only_chosen_columns():
    assert set(report.sample_rows(["ward", "coverage_pct"])[0]) == {"ward", "coverage_pct"}


def test_campaigns_are_listed_with_their_names(monkeypatch):
    answers = [
        [{"campaign": "N-1", "latest_cycle": 1, "last_date": "2026-01-01"}],
        [{"campaign": "N-1", "name": "Name"}],
    ]
    monkeypatch.setattr(report.clickhouse, "query", lambda sql, params=None: answers.pop(0))
    assert report.list_campaigns("t")[0]["name"] == "Name"
