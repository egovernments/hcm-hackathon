import pytest

from app import lookups, report


def test_long_id_lists_are_batched(monkeypatch):
    sent = []
    monkeypatch.setattr(lookups.clickhouse, "query", lambda sql, params=None: sent.append(sql) or [])
    lookups.people({str(i) for i in range(lookups.ID_BATCH + 1)}, {})
    assert len(sent) == 2


@pytest.mark.parametrize(
    ("born", "on", "months"),
    [("2024-07-01", "2026-07-01", 24), ("2024-07-02", "2026-07-01", 23), ("", "2026-07-01", None)],
)
def test_age_is_counted_in_whole_months(born, on, months):
    assert lookups.age_months(born, on) == months


def test_area_codes_become_names_and_unknown_codes_stay(monkeypatch):
    monkeypatch.setattr(report, "area_names", lambda codes, params: {"W1": "First ward"})
    rows = [{"ward": "W1"}, {"ward": "W2"}]
    lookups.fill(rows, {"ward": {"lookup": "area_name"}}, {})
    assert rows == [{"ward": "First ward"}, {"ward": "W2"}]
