import json
import logging

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import load_settings
from app.signin import AttemptLimit, SignIn, caller_address

USER, PASSWORD, TOKEN = "planner.one", "pass-9Q-do-not-echo", "tok-4f1c-do-not-echo"
LIVE = {"HCM_URL": "https://<hcm-host>", "SIGNIN_ENABLED": "true", "SIGNIN_PROXY_HOPS": "1"}
BODY = {"username": USER, "password": PASSWORD, "tenantId": "home"}
PROFILE = {
    "name": "Planner One",
    "tenantId": "home",
    "mobileNumber": "9999999999",
    "emailId": "planner@nowhere",
    "uuid": "u-123",
    "roles": [
        {"code": "DISTRIBUTOR", "name": "Distributor"},
        {"code": "SUPERUSER", "name": "Admin"},
    ],
}


class Hcm:
    """HCM's token endpoint as a stand-in: one password is right, everything is recorded."""

    def __init__(self):
        self.calls = []
        self.status = None

    def __call__(self, request):
        form = dict(pair.split("=", 1) for pair in request.content.decode().split("&"))
        self.calls.append(
            {
                "path": request.url.path,
                "host": request.url.host,
                "form": form,
                "auth": request.headers["authorization"],
            }
        )
        if self.status:
            return httpx.Response(self.status, text=f"error for {USER} with {PASSWORD}")
        if form["password"] != PASSWORD:
            return httpx.Response(
                400, json={"error_description": f"Invalid login credentials for {USER}"}
            )
        answer = {
            "access_token": TOKEN,
            "refresh_token": "refresh-do-not-return",
            "expires_in": 3600,
            "UserRequest": PROFILE,
        }
        return httpx.Response(200, json=answer)


def app(env=LIVE, clock=None):
    settings = load_settings(env)
    hcm = Hcm()
    client = httpx.Client(
        base_url=settings.hcm_url or "https://<hcm-host>", transport=httpx.MockTransport(hcm)
    )
    sign_in = SignIn(settings, client, clock) if clock else SignIn(settings, client)
    return TestClient(create_app(settings, sign_in=sign_in)), hcm, settings


def post(client, body=BODY, **headers):
    return client.post("/signin", json=body, headers=headers)


def test_a_sign_in_returns_the_token_its_lifetime_and_the_users_name_roles_and_tenant_only():
    client, hcm, settings = app()
    answer = post(client)
    assert answer.status_code == 200
    assert answer.json() == {
        "token": TOKEN,
        "expiresInSeconds": 3600,
        "user": {"name": "Planner One", "tenantId": "home", "roles": ["DISTRIBUTOR", "SUPERUSER"]},
    }
    for hidden in ("refresh", "9999999999", "planner@nowhere", "u-123", PASSWORD):
        assert hidden not in answer.text
    assert answer.headers["cache-control"] == "no-store"


def test_it_forwards_only_to_the_token_endpoint_of_the_hcm_in_settings():
    client, hcm, settings = app()
    post(client, {**BODY, "url": "https://elsewhere", "hcmUrl": "https://elsewhere", "path": "/x"})
    (call,) = hcm.calls
    assert call["path"] == settings.hcm_signin_path and "elsewhere" not in json.dumps(call)
    assert call["form"]["grant_type"] == "password" and call["form"]["tenantId"] == "home"
    assert call["form"]["userType"] == settings.hcm_user_type
    assert call["auth"].startswith("Basic ")


def test_it_is_off_unless_the_setting_turns_it_on_and_needs_hcm():
    for env in ({"HCM_URL": "https://<hcm-host>"}, {"SIGNIN_ENABLED": "true"}, {}):
        client, hcm, _ = app(env)
        answer = post(client)
        assert answer.status_code == 404 and answer.json()["error"]["code"] == "SIGN_IN_OFF"
        assert hcm.calls == []
    assert load_settings({}).signin_enabled is False


def test_a_refused_sign_in_gets_our_own_words_never_hcms(caplog):
    client, hcm, _ = app()
    with caplog.at_level(logging.DEBUG):
        wrong = post(client, {**BODY, "password": "wrong-guess-1"})
        hcm.status = 500
        broken = post(client)
    assert wrong.status_code == 401 and wrong.json()["error"]["code"] == "SIGN_IN_REFUSED"
    assert broken.status_code == 502
    for answer in (wrong, broken):
        for leaked in (USER, PASSWORD, "wrong-guess-1", "Invalid login", TOKEN):
            assert leaked not in answer.text
    for leaked in (USER, PASSWORD, "wrong-guess-1", TOKEN):
        assert leaked not in caplog.text


def test_nothing_about_a_sign_in_is_logged_or_echoed_when_it_succeeds_or_is_rejected(caplog):
    client, _, _ = app()
    with caplog.at_level(logging.DEBUG):
        post(client)
        rejected = post(client, {"username": USER, "password": PASSWORD})  # no tenant
        long = post(client, {**BODY, "password": PASSWORD * 40})
    assert rejected.status_code == 422 and long.status_code == 422
    for leaked in (USER, PASSWORD, TOKEN):
        assert leaked not in caplog.text
        assert leaked not in rejected.text and leaked not in long.text


def test_attempts_are_limited_per_username_whatever_address_they_come_from():
    now = [0.0]
    client, hcm, settings = app(clock=lambda: now[0])
    most = settings.signin_attempts_per_user
    for attempt in range(most):
        answer = post(
            client,
            {**BODY, "password": f"guess-{attempt}"},
            **{"x-forwarded-for": f"10.0.0.{attempt}"},
        )
        assert answer.status_code == 401
    blocked = post(client, **{"x-forwarded-for": "10.9.9.9"})  # the right password, a new address
    assert blocked.status_code == 429 and blocked.json()["error"]["code"] == "TOO_MANY_ATTEMPTS"
    assert len(hcm.calls) == most and TOKEN not in blocked.text
    assert (
        post(client, {**BODY, "username": "PLANNER.ONE"}).status_code == 429
    )  # case does not help
    assert post(client, {**BODY, "username": "someone.else"}).status_code == 200
    now[0] = settings.signin_window_seconds + 1
    assert post(client).status_code == 200


def test_attempts_are_limited_per_address_across_usernames():
    client, hcm, settings = app({**LIVE, "SIGNIN_ATTEMPTS_PER_ADDRESS": "3"})
    statuses = [
        post(
            client, {**BODY, "username": f"user-{n}"}, **{"x-forwarded-for": "10.1.1.1"}
        ).status_code
        for n in range(5)
    ]
    assert statuses == [200, 200, 200, 429, 429] and len(hcm.calls) == 3


def test_the_limit_counts_every_attempt_and_forgets_after_the_window():
    now = [0.0]
    limit = AttemptLimit(2, 10, lambda: now[0])
    assert [limit.allow("a"), limit.allow("a"), limit.allow("a"), limit.allow("b")] == [
        True,
        True,
        False,
        True,
    ]
    now[0] = 5
    assert limit.allow("a") is False  # still inside the window, and it counted
    now[0] = 30
    assert limit.allow("a") is True


@pytest.mark.parametrize(
    "headers,status,code",
    [
        ({"origin": "https://another.site"}, 403, "OTHER_ORIGIN"),
        ({"sec-fetch-site": "cross-site"}, 403, "OTHER_ORIGIN"),
        ({"origin": "http://testserver", "sec-fetch-site": "same-origin"}, 200, None),
        ({}, 200, None),
    ],
)
def test_a_sign_in_is_accepted_only_from_the_services_own_page(headers, status, code):
    client, hcm, _ = app()
    answer = post(client, **headers)
    assert answer.status_code == status
    if code:
        assert answer.json()["error"]["code"] == code and hcm.calls == []


def test_a_sign_in_must_be_json():
    client, hcm, _ = app()
    form = client.post("/signin", data=BODY)
    assert form.status_code in (415, 422) and hcm.calls == []
    assert PASSWORD not in form.text


def test_the_callers_address_is_the_one_a_trusted_proxy_added_not_one_the_caller_sent():
    assert caller_address("10.0.0.9", "1.1.1.1, 2.2.2.2", 0) == "10.0.0.9"  # header ignored
    assert caller_address("10.0.0.9", "1.1.1.1, 2.2.2.2", 1) == "2.2.2.2"  # the proxy's entry
    assert caller_address("10.0.0.9", "forged, 1.1.1.1, 2.2.2.2", 2) == "1.1.1.1"
    assert caller_address("10.0.0.9", "", 1) == "10.0.0.9"
    assert caller_address(None, "", 0) == "unknown"


def test_a_forged_forwarded_header_does_not_get_round_the_address_limit():
    client, hcm, _ = app({**LIVE, "SIGNIN_ATTEMPTS_PER_ADDRESS": "2"})
    statuses = [
        post(
            client,
            {**BODY, "username": f"user-{n}"},
            **{"x-forwarded-for": f"forged-{n}, 10.1.1.1"},
        ).status_code
        for n in range(4)
    ]
    assert statuses == [200, 200, 429, 429]
    unproxied, hcm, _ = app({**LIVE, "SIGNIN_PROXY_HOPS": "0", "SIGNIN_ATTEMPTS_PER_ADDRESS": "2"})
    statuses = [
        post(
            unproxied, {**BODY, "username": f"user-{n}"}, **{"x-forwarded-for": f"forged-{n}"}
        ).status_code
        for n in range(4)
    ]
    assert statuses == [200, 200, 429, 429]  # with no proxy the header is not believed at all


def test_all_attempts_together_are_capped_as_a_backstop():
    client, hcm, _ = app({**LIVE, "SIGNIN_ATTEMPTS_TOTAL": "3"})
    statuses = [
        post(
            client, {**BODY, "username": f"user-{n}"}, **{"x-forwarded-for": f"10.2.2.{n}"}
        ).status_code
        for n in range(5)
    ]
    assert statuses == [200, 200, 200, 429, 429] and len(hcm.calls) == 3


def test_a_full_store_refuses_new_keys_rather_than_forgetting_a_locked_one():
    now = [0.0]
    limit = AttemptLimit(1, 10, lambda: now[0], most_keys=3)
    assert limit.allow("locked") is True and limit.allow("locked") is False
    assert [limit.allow("b"), limit.allow("c")] == [True, True]
    assert limit.allow("d") is False  # full, and nothing has expired: refused, not evicted
    assert limit.allow("locked") is False  # still remembered
    now[0] = 11
    assert limit.allow("d") is True  # expired keys were cleared to make room
    assert limit.allow("locked") is True


def test_an_attempt_stopped_by_the_address_limit_does_not_count_against_the_username():
    client, hcm, settings = app({**LIVE, "SIGNIN_ATTEMPTS_PER_ADDRESS": "1"})
    assert (
        post(client, {**BODY, "username": "someone"}, **{"x-forwarded-for": "10.3.3.3"}).status_code
        == 200
    )
    for _ in range(
        settings.signin_attempts_per_user + 2
    ):  # blocked by address before the name is counted
        assert post(client, **{"x-forwarded-for": "10.3.3.3"}).status_code == 429
    assert post(client, **{"x-forwarded-for": "10.4.4.4"}).status_code == 200


def test_a_blocked_caller_cannot_use_up_the_limit_shared_by_everyone():
    client, hcm, settings = app(
        {**LIVE, "SIGNIN_ATTEMPTS_PER_ADDRESS": "2", "SIGNIN_ATTEMPTS_TOTAL": "4"}
    )
    for attempt in range(30):  # one address hammering: only its first two attempts count overall
        post(client, {**BODY, "username": f"user-{attempt}"}, **{"x-forwarded-for": "10.5.5.5"})
    assert len(hcm.calls) == 2
    others = [
        post(
            client, {**BODY, "username": f"other-{n}"}, **{"x-forwarded-for": f"10.6.6.{n}"}
        ).status_code
        for n in range(3)
    ]
    assert others == [200, 200, 429]  # two of the four overall were left for everyone else


def test_the_shared_limit_does_not_count_the_attempts_it_refuses():
    now = [0.0]
    limit = AttemptLimit(2, 10, lambda: now[0], count_refused=False)
    assert [limit.allow("all"), limit.allow("all"), limit.allow("all")] == [True, True, False]
    now[0] = 9
    assert limit.allow("all") is False  # refused, and not recorded
    now[0] = 11
    assert (
        limit.allow("all") is True
    )  # the two real attempts have expired; the refusals never counted


def test_a_second_forwarded_header_line_cannot_stand_in_for_the_proxys_entry():
    client, hcm, _ = app({**LIVE, "SIGNIN_ATTEMPTS_PER_ADDRESS": "2"})
    statuses = []
    for n in range(4):
        request = client.build_request(
            "POST",
            "/signin",
            json={**BODY, "username": f"user-{n}"},
            headers=[("x-forwarded-for", "10.7.7.7"), ("x-forwarded-for", f"forged-{n}")],
        )
        # the proxy's entry is the last one, on whichever line: here the caller put theirs last
        statuses.append(client.send(request).status_code)
    assert statuses == [200, 200, 200, 200]  # four different last entries: four addresses
    statuses = []
    for n in range(4):
        request = client.build_request(
            "POST",
            "/signin",
            json={**BODY, "username": f"again-{n}"},
            headers=[("x-forwarded-for", f"forged-{n}"), ("x-forwarded-for", "10.8.8.8")],
        )
        statuses.append(client.send(request).status_code)
    assert statuses == [200, 200, 429, 429]  # the same last entry on a second line is one address
