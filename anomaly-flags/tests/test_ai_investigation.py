"""The optional AI explanation. No test makes a network request: the Anthropic client is a fake."""
import json
import types

import pytest

from app import config as C
from app import evidence, investigator, llm_investigator as L
from tests.test_investigation_service import api  # noqa: F401  (fixture)

anthropic = pytest.importorskip("anthropic")
httpx = pytest.importorskip("httpx")
REQ = httpx.Request("POST", "https://example.invalid")


class FakeClient:
    def __init__(self, answer):
        self.answer, self.calls, self.options = answer, [], []
        self.messages = types.SimpleNamespace(create=self._create)

    def with_options(self, **kw):
        self.options.append(kw)
        return self

    def _create(self, **kw):
        self.calls.append(kw)
        a = self.answer(kw) if callable(self.answer) else self.answer
        if isinstance(a, Exception):
            raise a
        return a


def reply(data, stop="end_turn", tin=1000, tout=500):
    text = data if isinstance(data, str) else json.dumps(data)
    return types.SimpleNamespace(stop_reason=stop, usage=types.SimpleNamespace(input_tokens=tin, output_tokens=tout),
                                 content=[types.SimpleNamespace(type="thinking", thinking=""), types.SimpleNamespace(type="text", text=text)])


def good(**over):
    return {"summary": {"text": "Several records need a closer look.", "cites": ["F1"]},
            "hypotheses": [{"category": "benign", "label": "Late entry", "text": "The records may have been entered later.",
                            "likelihood": "MEDIUM", "supports": ["F1"], "contradicts": []}],
            "next_checks": [{"check": "Ask the worker", "how": "Call and ask how the records were entered.", "cites": ["F1"]}], **over}


def hyp(**over):
    return good(hypotheses=[{**good()["hypotheses"][0], **over}])


@pytest.fixture()
def ai(api, monkeypatch):  # noqa: F811
    monkeypatch.setattr(C, "AI_ENABLED", True)
    monkeypatch.setattr(C, "AI_DAILY_TOKENS", 200000)

    def use(answer):
        api.fake = FakeClient(answer)
        api.svc.llm = L.LlmInvestigator(api.fake, clock=api.clock)
        return api
    old = api.svc.llm
    api.use = use
    api.fid = api.db.one("SELECT id FROM flags WHERE supervisor_id='S-2' AND rule_id='RATE'")["id"]
    yield api
    api.svc.llm = old


def ask(a, ai=True, user="S-2"):
    a.clock.advance(60)
    r = a.c.post(f"/api/flags/{a.fid}/investigation/regenerate" + ("?ai=true" if ai else ""), headers=a.h[user])
    a.svc.process_pending()
    return r


def row(a):
    return a.db.one("SELECT * FROM investigations WHERE flag_id=? ORDER BY version DESC LIMIT 1", (a.fid,))


def view(a):
    return a.c.get(f"/api/flags/{a.fid}/investigation", headers=a.h["S-2"]).json()


def test_off_by_default_and_only_for_the_exact_value():
    assert C.AI_ENABLED is False
    assert not any(C.strict_flag(v) for v in (None, "", "true", "yes", " 1", "0"))


def test_switched_off_makes_no_request(ai, monkeypatch):
    a = ai.use(reply(good()))
    monkeypatch.setattr(C, "AI_ENABLED", False)
    assert ask(a).status_code == 503 and a.fake.calls == [] and view(a)["ai_available"] is False


def test_a_valid_answer_is_stored_and_labelled(ai):
    a = ai.use(reply(good()))
    before = a.db.one("SELECT status, evidence, severity FROM flags WHERE id=?", (a.fid,))
    assert view(a)["ai_available"] is True
    assert ask(a).status_code == 202
    r = row(a)
    assert (r["status"], r["source"], r["model"], r["tokens"], r["fallback_reason"]) == ("DONE", "llm", C.AI_MODEL, 1500, None)
    shown = view(a)["investigation"]
    assert shown["source"] == "llm" and shown["result"]["summary"]["text"].startswith("Signal to check: ")
    assert shown["result"]["caveats"] == investigator.CAVEATS and shown["result"]["missing_data"]
    assert a.db.one("SELECT status, evidence, severity FROM flags WHERE id=?", (a.fid,)) == before


def test_automatic_and_plain_runs_never_use_ai(ai):
    a = ai.use(reply(good()))
    a.svc.on_flag_created(a.fid)
    a.svc.process_pending()
    ask(a, ai=False)
    assert a.fake.calls == [] and row(a)["source"] == "rules" and row(a)["model"] is None


def test_only_the_minimum_is_sent(ai):
    a = ai.use(reply(good()))
    ask(a)
    [call], [opt] = a.fake.calls, a.fake.options
    sent = json.loads(call["messages"][0]["content"])
    assert set(sent) == {"flag", "facts", "not_known"} and all(set(f) == {"id", "statement"} for f in sent["facts"])
    text = json.dumps(sent)
    people = a.db.all("SELECT name, phone, email FROM users")
    assert not any(str(v) in text for p in people for v in p.values() if v)
    assert not any(k in text for k in ('"lat"', '"lon"', "supervisor", "S-2"))
    assert call["model"] == C.AI_MODEL and opt == {"timeout": C.AI_TIMEOUT_SECONDS, "max_retries": 0}


@pytest.mark.parametrize("data_class", ["real", "foreign", "unmarked", "empty", None])
def test_data_that_is_not_synthetic_is_never_sent(ai, monkeypatch, data_class):
    a = ai.use(reply(good()))
    monkeypatch.setattr(a.svc, "_data_class", lambda: data_class)
    assert view(a)["ai_available"] is False and ask(a).status_code == 503
    a.svc.enqueue(a.fid, manual=True, ai=True)        # even when a job gets past the endpoint
    a.svc.process_pending()
    assert a.fake.calls == [] and row(a)["fallback_reason"] == "ai_not_allowed_for_this_data"


def test_another_team_and_the_manager_cannot_ask(ai):
    a = ai.use(reply(good()))
    assert ask(a, user="S-1").status_code == 404 and ask(a, user="M-1").status_code == 403 and a.fake.calls == []


BAD = {
    "invented number": hyp(text="There may have been 987654 records."),
    "invented worker": hyp(text="Worker W-77 may have shared a phone."),
    "unknown fact": hyp(supports=["F99"]),
    "no citation": hyp(supports=[]),
    "accusation": hyp(text="The worker may have faked the records."),
    "certainty": hyp(text="This clearly shows a possible late entry."),
    "no caution": hyp(text="The records were entered later."),
    "concerning and high": hyp(category="concerning", likelihood="HIGH"),
    "contact details": good(next_checks=[{"check": "Call", "how": "Call +91 98765 43210.", "cites": []}]),
    "no explanations": good(hypotheses=[]),
}


@pytest.mark.parametrize("name", BAD)
def test_an_unsafe_answer_is_thrown_away(ai, name):
    a = ai.use(reply(BAD[name]))
    ask(a)
    r = row(a)
    assert (r["status"], r["source"], r["fallback_reason"], r["tokens"]) == ("DONE", "rules", "ai_rejected", 1500)
    assert len(view(a)["investigation"]["result"]["hypotheses"]) >= 2          # the full rule-based result, not a bare checklist


@pytest.mark.parametrize("answer,code", [
    (reply("not json"), "ai_invalid"), (reply({}), "ai_invalid"), (reply([1]), "ai_invalid"),
    (reply(good(), stop="refusal"), "ai_declined"), (reply(good(), stop="max_tokens"), "ai_too_long"),
    (reply(good(), stop="schema_enforcement_failed"), "ai_invalid"), (reply(hyp(text="may " * 400)), "ai_invalid"),
    (reply(good(hypotheses=good()["hypotheses"] * 9)), "ai_invalid"),
    (anthropic.APITimeoutError(request=REQ), "ai_timeout"), (anthropic.APIConnectionError(request=REQ), "ai_unreachable"),
    (anthropic.RateLimitError("x", response=httpx.Response(429, request=REQ), body=None), "ai_busy"),
    (anthropic.AuthenticationError("x", response=httpx.Response(401, request=REQ), body=None), "ai_credentials"),
    (anthropic.InternalServerError("x", response=httpx.Response(500, request=REQ), body=None), "ai_error"),
    (TypeError("no credentials"), "ai_credentials"), (RuntimeError("bug"), "ai_error"),
])
def test_every_failure_keeps_the_rule_based_result(ai, answer, code):
    a = ai.use(answer)
    ask(a)
    r = row(a)
    assert (r["status"], r["source"], r["fallback_reason"]) == ("DONE", "rules", code)
    assert investigator.validate(json.loads(r["result"]), json.loads(r["pack"])) == []


def test_the_database_is_not_locked_during_the_request(ai):
    import threading
    free = []

    def answer(_):
        def probe():
            free.append(a.db.lock.acquire(timeout=2))
            if free[-1]:
                a.db.lock.release()
        t = threading.Thread(target=probe)
        t.start()
        t.join()
        return reply(good())
    a = ai.use(answer)
    ask(a)
    assert free == [True]


def test_the_daily_limit_stops_requests_and_ends_after_a_day(ai, monkeypatch):
    a = ai.use(reply(good(), tin=5000, tout=5000))
    monkeypatch.setattr(C, "AI_DAILY_TOKENS", C.AI_MAX_TOKENS + 9000)
    assert ask(a).status_code == 202
    assert ask(a).status_code == 503 and len(a.fake.calls) == 1
    a.clock.advance(86401)
    assert ask(a).status_code == 202 and len(a.fake.calls) == 2


def test_a_timeout_is_charged_as_if_it_was_billed(ai):
    a = ai.use(anthropic.APITimeoutError(request=REQ))
    ask(a)
    assert a.svc.llm.used_tokens() == C.AI_MAX_TOKENS


def test_repeated_failures_pause_ai_and_it_comes_back(ai):
    a = ai.use(anthropic.APIConnectionError(request=REQ))
    for _ in range(3):
        assert ask(a).status_code == 202
    a.clock.advance(-59)
    assert ask(a).status_code == 503 and len(a.fake.calls) == 3
    a.clock.advance(C.AI_BREAKER_SECONDS)
    a.fake.answer = reply(good())
    assert ask(a).status_code == 202 and row(a)["source"] == "llm"


def test_a_reset_during_the_request_drops_the_answer(ai):
    a = ai.use(lambda _: (a.svc.clear(), reply(good()))[1])
    n = a.db.one("SELECT COUNT(*) n FROM investigations")["n"]
    ask(a)
    assert a.db.one("SELECT COUNT(*) n FROM investigations")["n"] == n


def test_every_rule_gives_a_pack_that_can_be_sent(api):  # noqa: F811
    for f in api.db.all("SELECT id FROM flags"):
        body = json.loads(L.payload(evidence.build_pack(api.db, f["id"])))
        assert body["facts"] and '"lat"' not in json.dumps(body)
