import pytest

from app import config, report


@pytest.fixture(autouse=True)
def campaign(monkeypatch):
    monkeypatch.setattr(config, "TENANT", "t")
    monkeypatch.setattr(config, "CAMPAIGN", "c")
    monkeypatch.setattr(
        report, "campaign_info", lambda: {"latest_cycle": 4, "first_date": "2026-04-01", "last_date": "2026-07-24"}
    )
    monkeypatch.setattr(report, "estimate_rows", lambda spec: 10)
    monkeypatch.setattr(report, "find_areas", lambda level, search="": ["Somewhere"])
