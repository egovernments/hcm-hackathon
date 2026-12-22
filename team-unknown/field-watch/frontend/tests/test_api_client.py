"""The engine is mocked at the HTTP layer. All records here are made up."""
import json

import pytest
import requests

from api_client import ApiError, EngineClient, StaleFlag, parse_time, safe_evidence

TOKEN = "made-up-test-value"


class FakeEngine(requests.adapters.BaseAdapter):
    def __init__(self):
        super().__init__()
        self.sent = []
        self.answers = {"/health": [(200, {"status": "UP", "data": "ready"})]}

    def send(self, request, **kwargs):
        self.sent.append(request)
        queue = self.answers[request.path_url.split("?")[0]]
        answer = queue.pop(0) if len(queue) > 1 else queue[0]
        if isinstance(answer, Exception):
            raise answer
        response = requests.Response()
        response.status_code, body = answer
        response._content = body if isinstance(body, bytes) else json.dumps(body).encode()
        response.request, response.url = request, request.url
        return response

    def close(self):
        pass


@pytest.fixture
def engine():
    return FakeEngine()


def connect(engine, token=TOKEN):
    session = requests.Session()
    session.mount("http://", engine)
    return EngineClient("http://engine.test/", token, session)


def item(flag_id, severity, event_at):
    return {"id": flag_id, "severity": severity, "event_at": event_at}


def test_env_defaults():
    assert EngineClient.from_env({})._base_url == "http://localhost:8080"
    assert EngineClient.from_env({"FIELDWATCH_API_URL": "http://x/"})._base_url == "http://x"


def test_token_goes_to_api_calls_but_not_to_health(engine):
    engine.answers["/api/flags/summary"] = [(200, {"open": 1})]
    assert connect(engine).summary() == {"open": 1}
    assert [r.path_url for r in engine.sent] == ["/health", "/api/flags/summary"]
    assert "Authorization" not in engine.sent[0].headers
    assert engine.sent[1].headers["Authorization"] == "Bearer " + TOKEN


@pytest.mark.parametrize("answer", [(404, {"error": "Not Found"}), (200, {"hello": 1}), (302, b""), (200, b"<html>")])
def test_token_is_not_sent_to_another_service(engine, answer):
    engine.answers["/health"] = [answer]
    with pytest.raises(ApiError):
        connect(engine).summary()
    assert [r.path_url for r in engine.sent] == ["/health"]


@pytest.mark.parametrize("token", ["", "two\nlines", "caf\u00e9"])
def test_bad_token_is_refused_without_repeating_it(engine, token):
    with pytest.raises(ApiError) as e:
        connect(engine, token).summary()
    assert "FIELDWATCH_ACCESS_TOKEN" in str(e.value)
    assert not token or token not in str(e.value)
    assert engine.sent == []


def test_list_reads_every_page_and_sorts(engine):
    engine.answers["/api/flags"] = [
        (200, {"items": [item(1, "low", "2030-01-01T09:00:00Z"), item(2, "high", "2030-01-01T08:00:00Z")], "total": 4, "next_cursor": "2"}),
        (200, {"items": [item(3, "high", "2030-01-01T08:00:00.5Z"), item(4, "medium", None)], "total": 4, "next_cursor": None})]
    items, total = connect(engine).flags(["NEW", "IN_REVIEW"], "d1/b1")
    assert [i["id"] for i in items] == [3, 2, 4, 1] and total == 4
    assert engine.sent[1].path_url == "/api/flags?limit=200&status=NEW%2CIN_REVIEW&area=d1%2Fb1%2F"
    assert "cursor=2" in engine.sent[2].path_url


def test_no_filters_sends_none(engine):
    engine.answers["/api/flags"] = [(200, {"items": [], "total": 0, "next_cursor": None})]
    assert connect(engine).flags() == ([], 0)
    assert engine.sent[1].path_url == "/api/flags?limit=200"


@pytest.mark.parametrize("fields", [
    {}, {"context": {"finding": "x"}}, {"context": {"action_type": "CALL"}}, {"context": {"outcome": "x"}},
    {"reason_code": "OTHER", "note": "x"}])
def test_transition_body(engine, fields):
    engine.answers["/api/flags/7/transition"] = [(200, {"id": 7})]
    connect(engine).transition(7, "MOVE", 3, **fields)
    assert engine.sent[1].method == "POST"
    assert json.loads(engine.sent[1].body) == dict(fields, action="MOVE", row_version=3)


def test_stale_version(engine):
    engine.answers["/api/flags/7/transition"] = [(409, {"code": "CHANGED", "message": "Someone else changed this flag. Reload it.", "fields": []})]
    with pytest.raises(StaleFlag, match="Someone else changed"):
        connect(engine).transition(7, "START_REVIEW", 1)


def test_error_body_becomes_a_plain_message(engine):
    engine.answers["/api/flags/7"] = [(422, {"code": "MISSING_FIELD", "message": "Fill in the missing fields first.", "fields": ["context.finding", "note"]})]
    with pytest.raises(ApiError) as e:
        connect(engine).flag(7)
    assert str(e.value) == "Fill in the missing fields first. Check: finding, note."


def test_error_without_a_readable_body(engine):
    engine.answers["/api/flags/7"] = [(502, b"<html>bad gateway</html>")]
    with pytest.raises(ApiError, match=r"HTTP 502") as e:
        connect(engine).flag(7)
    assert "html" not in str(e.value)


def test_network_failure_hides_details_and_warns_about_unsaved_changes(engine):
    engine.answers["/api/flags/7/transition"] = [requests.ConnectionError(TOKEN)]
    with pytest.raises(ApiError, match="may or may not be saved") as e:
        connect(engine).transition(7, "START_REVIEW", 1)
    assert TOKEN not in str(e.value)
    assert len(engine.sent) == 2  # a change is never retried


def test_private_evidence_is_held_back():
    shown, hidden = safe_evidence({"deliveries": 21, "window_start": "x", "worker_name": "a", "gpsLat": 1, "child_age": 2, "rows": [{}]})
    assert shown == {"deliveries": 21, "window_start": "x"} and hidden == 4
    assert safe_evidence(None) == ({}, 0)


def test_java_times():
    assert parse_time("2030-01-01T00:00:00.123456789Z").microsecond == 123456
    assert parse_time(None) is None
