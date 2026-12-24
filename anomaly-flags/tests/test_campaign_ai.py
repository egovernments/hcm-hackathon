"""The AI review of a campaign: who may ask, what is sent, and which answers are refused. The Anthropic client is a fake."""
import copy
import json

import pytest
from fastapi.testclient import TestClient

from app import campaign_ai as A
from app import config as C
from app import main
from app import llm_investigator as L
from db_support import login
from helpers import build_main_day
from tests.test_ai_investigation import FakeClient, reply
from tests.test_campaigns import snapshot

DEMO, REAL = f"/api/campaigns/{C.CAMPAIGN_ID}/review", "/api/campaigns/real-1/review"
GOOD = {"attention": "MEDIUM", "summary": {"text": "Some records need a closer look.", "cites": ["F1"]},
        "actions": [{"kind": "Training", "title": "Coach on recording", "how": "Show the steps again.", "why": "This may lower repeats.", "cites": ["F2"]}],
        "checks": [{"text": "Ask how records are entered.", "cites": ["F2"]}]}


@pytest.fixture(scope="module")
def day():
    build_main_day(main)
    c = TestClient(main.app)
    return c, {u: login(c, u) for u in ("S-1", "M-1")}


@pytest.fixture
def ai(day, tmp_path, monkeypatch):
    p = tmp_path / "hcm.json"
    p.write_text(json.dumps(snapshot()), encoding="utf-8")
    monkeypatch.setattr(C, "HCM_SNAPSHOT", str(p))
    monkeypatch.setattr(C, "AI_ENABLED", True)
    monkeypatch.setattr(C, "AI_HCM_TOTALS", False)
    old = main.investigations.llm
    main.campaign_advisor._kept, main.campaign_advisor._last = {}, {}

    def use(answer):
        fake = FakeClient(answer)
        main.investigations.llm = L.LlmInvestigator(fake)
        return fake
    use.call = lambda method, path, who="M-1": getattr(day[0], method)(path, headers=day[1][who])
    use.again = main.campaign_advisor._last.clear
    yield use
    main.investigations.llm = old


def test_the_review_is_shown_kept_and_not_paid_for_twice(ai):
    fake = ai(reply(GOOD))
    assert ai.call("get", DEMO).json() == {"available": True, "reason": None, "review": None}
    r = ai.call("post", DEMO)
    assert r.status_code == 200 and r.json()["review"]["actions"] == GOOD["actions"]
    assert [f["id"] for f in r.json()["review"]["facts"]] == ["F1", "F2"]
    assert ai.call("get", DEMO).json()["review"] == r.json()["review"]
    again = ai.call("post", DEMO)
    assert again.status_code == 429 and int(again.headers["Retry-After"]) > 0 and len(fake.calls) == 1


def test_a_changed_figure_hides_the_old_review(ai):
    ai(reply(GOOD))
    ai.call("post", DEMO)
    f = main.db.one("SELECT id, status FROM flags WHERE status='OPEN' LIMIT 1")
    try:
        main.db.run("UPDATE flags SET status='DISMISSED' WHERE id=?", (f["id"],))
        assert ai.call("get", DEMO).json()["review"] is None
    finally:
        main.db.run("UPDATE flags SET status=? WHERE id=?", (f["status"], f["id"]))


def test_only_the_manager_can_ask(ai, day):
    fake = ai(reply(GOOD))
    for method in ("get", "post"):
        assert ai.call(method, DEMO, "S-1").status_code == 403
        assert getattr(day[0], method)(DEMO).status_code == 401
        assert ai.call(method, "/api/campaigns/nope/review").status_code == 404
    assert fake.calls == []


def test_hcm_totals_are_not_sent_without_their_own_switch(ai, monkeypatch):
    fake = ai(reply(GOOD))
    assert ai.call("get", REAL).json()["reason"] == "ai_not_allowed_for_this_data"
    r = ai.call("post", REAL)
    assert r.status_code == 503 and "HCM" in r.json()["detail"] and fake.calls == []
    monkeypatch.setattr(C, "AI_HCM_TOTALS", True)
    assert ai.call("post", REAL).status_code == 200 and len(fake.calls) == 1
    monkeypatch.setattr(C, "AI_ENABLED", False)             # the second switch alone does nothing
    ai.again()
    assert ai.call("post", REAL).status_code == 503 and len(fake.calls) == 1


def test_only_totals_leave_the_machine(ai, monkeypatch):
    monkeypatch.setattr(C, "AI_HCM_TOTALS", True)
    fake = ai(reply(GOOD))
    ai.call("post", REAL)
    ai.call("post", DEMO)
    real, demo = (c["messages"][0]["content"] for c in fake.calls)
    for text in (real, demo):
        assert set(json.loads(text)) == {"facts", "not_known"}
        for word in ("Worker ", "W-0", "S-1", "real-1", "Real one", C.CAMPAIGN_ID, "SMC 2026", "beneficiary", "B-0"):
            assert word not in text
    assert "20 flags, 12.5 per 1000 deliveries. 7 of 15 workers have it." in real and "No one has reviewed" in real


def changed(path, value):
    d = copy.deepcopy(GOOD)
    o = d
    for k in path[:-1]:
        o = o[k]
    o[path[-1]] = value
    return d


@pytest.mark.parametrize("answer", [
    changed(["summary", "text"], "There are 9999 flags."),
    changed(["summary", "text"], "This clearly needs work."),
    changed(["summary", "text"], ""),
    changed(["summary", "text"], "Long. " * 100),
    changed(["summary", "cites"], []),
    changed(["summary", "cites"], ["F99"]),
    changed(["actions", 0, "how"], "Punish the workers."),
    changed(["actions", 0, "how"], "The records may be fake."),
    changed(["actions", 0, "why"], "This will fix it."),
    changed(["actions", 0, "kind"], "Dismissal"),
    changed(["actions"], []),
    changed(["actions"], GOOD["actions"] * 4),
    changed(["checks"], []),
    changed(["attention"], "HIGH"),             # the demo day has too few flags for that
    changed(["attention"], "CRITICAL"),
    {"attention": "LOW"}, "not json", []])
def test_a_bad_answer_is_never_shown(ai, answer):
    ai(reply(answer))
    r = ai.call("post", DEMO)
    assert r.status_code == 503 and isinstance(r.json()["detail"], str)
    assert ai.call("get", DEMO).json()["review"] is None


def test_a_failed_request_keeps_the_earlier_review(ai):
    ai(reply(GOOD))
    first = ai.call("post", DEMO).json()["review"]
    ai.again()
    ai(RuntimeError("boom"))
    r = ai.call("post", DEMO)
    assert r.status_code == 503 and "boom" not in r.text
    assert ai.call("get", DEMO).json()["review"] == first


def test_the_token_limit_covers_campaign_reviews_too(ai, monkeypatch):
    monkeypatch.setattr(C, "AI_DAILY_TOKENS", C.AI_MAX_TOKENS + 1000)
    fake = ai(reply(GOOD, tin=900, tout=200))
    assert ai.call("post", DEMO).status_code == 200
    ai.again()
    assert ai.call("post", DEMO).status_code == 503 and len(fake.calls) == 1


def test_two_reviews_do_not_run_at_the_same_time(ai):
    fake = ai(reply(GOOD))
    with main.campaign_advisor._running:
        assert ai.call("post", DEMO).status_code == 429
    assert fake.calls == [] and ai.call("post", DEMO).status_code == 200


def test_numbers_may_have_separators_but_must_match():
    pack = {"facts": [{"id": "F1", "statement": "1264 of 2890 workers, 70251 flags."}], "enough": True}
    d = {**GOOD, "actions": [{**GOOD["actions"][0], "cites": ["F1"]}], "checks": [{"text": "Ask the team.", "cites": ["F1"]}]}
    for text in ("1,264 of 2,890 workers.", "70,251 flags.", "1264 workers."):
        assert A.check({**d, "summary": {"text": text, "cites": ["F1"]}}, pack) == []
    assert A.check({**d, "summary": {"text": "1,265 workers.", "cites": ["F1"]}}, pack)


def test_a_round_is_compared_only_with_earlier_rounds(ai):
    base = snapshot()["campaigns"][0]
    named = [("a", "Azt, round 1", "2025-01-01"), ("b", "Azt, round 2", "2025-06-01"), ("c", "Azt, round 3", "2026-01-01")]
    with open(C.HCM_SNAPSHOT, "w", encoding="utf-8") as f:
        json.dump(snapshot(campaigns=[{**base, "id": i, "name": n, "start": s} for i, n, s in named]), f)
    first, second = (A.payload(main.campaign_advisor._pack(c, [])[1]) for c in "ab")
    assert "by round" not in first and "Round" not in first
    assert "Round 1 12.5, Round 2 12.5. This campaign is Round 2." in second and "Round 3" not in second
