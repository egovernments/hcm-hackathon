"""Which campaigns a run of the daily insights DAG picks: each by its own time zone and meeting time.
No Airflow is needed."""
import datetime as dt

import pytest
from supervisor_next_best_action import campaigns


def camp(number, tz="Africa/Lagos", start="2026-12-20", days=5, meeting="18:00", kind="AZT"):
    return (f"/c/{number}.json", {"campaignNumber": number, "tenantId": "t", "timeZone": tz, "startDate": start,
                                  "totalDays": days, "meetingTime": meeting, "campaignType": kind})


def at(hhmm, day="2026-12-22"):
    return dt.datetime.fromisoformat(f"{day}T{hhmm}:00+00:00")


# ---- campaigns.pick: each campaign by its own time zone and meeting time ----------------------------------------

def test_each_campaign_runs_in_the_two_hours_before_its_own_meeting():
    files = [camp("LAGOS", "Africa/Lagos"), camp("NAIROBI", "Africa/Nairobi")]   # UTC+1 and UTC+3, both meet at 18:00
    names = lambda now: [c["campaign_number"] for c in campaigns.pick(files, now)[0]]
    assert names(at("13:00")) == ["NAIROBI"]          # 16:00 in Nairobi, 14:00 in Lagos
    assert names(at("15:30")) == ["LAGOS"]            # 16:30 in Lagos, 18:30 in Nairobi: after its meeting
    assert names(at("12:00")) == []                   # 13:00 and 15:00: too early for both


def test_lead_minutes_is_a_setting():
    files = [camp("LAGOS")]
    assert campaigns.pick(files, at("14:30"), lead_minutes=120)[0] == []                     # 15:30 local
    assert [c["campaign_day"] for c in campaigns.pick(files, at("14:30"), lead_minutes=180)[0]] == [3]


def test_a_saved_day_is_not_run_again_but_a_failed_one_is():
    files = [camp("LAGOS")]
    out, skipped = campaigns.pick(files, at("16:00"), saved=lambda number, day: day == "2026-12-22")
    assert out == [] and "already saved" in skipped[0]
    assert len(campaigns.pick(files, at("16:00"), saved=lambda *a: False)[0]) == 1


def test_days_outside_the_campaign_are_left_out():
    files = [camp("LAGOS", start="2026-12-23")]
    out, skipped = campaigns.pick(files, at("16:00"))
    assert out == [] and "not a campaign day" in skipped[0]


def test_the_day_is_taken_in_the_campaigns_time_zone():
    files = [camp("TONGA", "Pacific/Tongatapu", meeting="08:00")]   # UTC+13: already the 23rd
    out, _ = campaigns.pick(files, at("17:30"))
    assert out[0]["day"] == "2026-12-23" and out[0]["campaign_day"] == 4


def test_a_manual_run_skips_the_window_but_never_reruns_a_saved_day():
    files = [camp("LAGOS"), camp("OTHER")]
    out, _ = campaigns.pick(files, at("03:00"), want="LAGOS")
    assert [c["campaign_number"] for c in out] == ["LAGOS"]
    with pytest.raises(campaigns.Problem, match="already saved"):                 # the first run of a day is the one shown
        campaigns.pick(files, at("03:00"), want="LAGOS", saved=lambda *a: True)
    out, _ = campaigns.pick(files, at("03:00"), day_asked="2026-12-21")
    assert [(c["campaign_number"], c["campaign_day"]) for c in out] == [("LAGOS", 2), ("OTHER", 2)]


def test_spaces_around_a_manual_request_are_ignored():
    files = [camp("LAGOS"), camp("OTHER")]
    out, _ = campaigns.pick(files, at("03:00"), want=" LAGOS ", day_asked=" 2026-12-21")
    assert [(c["campaign_number"], c["day"]) for c in out] == [("LAGOS", "2026-12-21")]
    assert campaigns.pick(files, at("03:00"), want=" ", day_asked=" ")[0] == []   # only spaces: a scheduled run


def test_a_campaign_without_a_time_zone_is_taken_as_utc(monkeypatch):
    path, data = camp("NOZONE")
    del data["timeZone"]
    monkeypatch.delenv("NBA_DEFAULT_TIMEZONE", raising=False)
    assert campaigns.pick([(path, data)], at("16:30"))[0][0]["campaign_number"] == "NOZONE"   # 16:30 UTC
    assert campaigns.pick([(path, data)], at("15:30"))[0] == []                                # 15:30 UTC: too early
    monkeypatch.setenv("NBA_DEFAULT_TIMEZONE", "Africa/Lagos")
    assert campaigns.pick([(path, data)], at("15:30"))[0][0]["campaign_number"] == "NOZONE"   # 16:30 in Lagos


def test_a_campaign_without_a_type_is_left_out_or_refused():
    files = [camp("NOTYPE", kind="")]
    out, skipped = campaigns.pick(files, at("16:00"))
    assert out == [] and "no campaignType" in skipped[0]
    with pytest.raises(campaigns.Problem, match="no campaignType"):
        campaigns.pick(files, at("16:00"), want="NOTYPE")


@pytest.mark.parametrize("want, day, words", [("NOPE", None, "no campaign file"), ("LAGOS", "2026-12-30", "outside")])
def test_a_manual_request_that_cannot_be_met_says_why(want, day, words):
    with pytest.raises(campaigns.Problem, match=words):
        campaigns.pick([camp("LAGOS")], at("16:00"), want=want, day_asked=day)
