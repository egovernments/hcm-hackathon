"""What a server that anyone can reach needs: the shared password and the boundary file."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.hcm.boundary import HcmBoundarySource, StaticBoundarySource, build_boundary_source
from app.adapters.llm.fake import FakeLLM
from app.adapters.storage import LocalFileStore
from app.api.access import password_in
from app.api.main import create_app
from app.core.config import ConfigurationError, Settings, get_settings
from tests.api import ME
from tests.conftest import FIXTURES

PASSWORD = "invented-password-1"


@pytest.fixture
def public(
    session_factory: sessionmaker[Session],
    boundaries: StaticBoundarySource,
    file_store: LocalFileStore,
    fake_llm: FakeLLM,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[TestClient]:
    monkeypatch.setattr(get_settings(), "access_password", SecretStr(PASSWORD))
    with TestClient(create_app(session_factory, boundaries, file_store, fake_llm)) as client:
        yield client


# ---------------------------------------------------------------- the shared password
@pytest.mark.parametrize("path", ["/microplans", "/docs", "/openapi.json", "/no-such-page", "/health/"])
def test_nothing_is_open_without_the_password(public: TestClient, path: str) -> None:
    for auth in (None, ("team", "wrong-password-123"), ("team", ""), (PASSWORD, "")):
        response = public.get(path, headers=ME, auth=auth, follow_redirects=False)
        assert response.status_code == 401
        assert response.headers["WWW-Authenticate"].startswith("Basic ")  # the browser asks for it
        assert "password" in response.json()["detail"] and PASSWORD not in response.text


def test_the_password_opens_the_api_with_any_user_name(public: TestClient) -> None:
    for name in ("team", ""):
        assert public.get("/microplans", headers=ME, auth=(name, PASSWORD)).status_code == 200
    assert public.get("/microplans", auth=("team", PASSWORD)).status_code == 422  # still says who it is


def test_health_is_open(public: TestClient) -> None:
    assert public.get("/health").json() == {"status": "ok"}


def test_a_local_server_asks_for_no_password(client: TestClient) -> None:
    assert client.get("/microplans", headers=ME).status_code == 200


@pytest.mark.parametrize("header", [None, "", "Basic", "Basic !!!", "Basic YWJj", "Bearer dDpw", "Basic é"])
def test_broken_headers_hold_no_password(header: str | None) -> None:
    assert password_in(header) is None


def test_a_password_may_contain_a_colon() -> None:
    assert password_in("basic dGVhbTphOmI=") == b"a:b"  # team:a:b


# ---------------------------------------------------------------- settings
def test_a_public_server_does_not_start_without_a_password() -> None:
    with pytest.raises(ConfigurationError, match="MP_ACCESS_PASSWORD"):
        Settings(_env_file=None, env="prod", access_password=None).required_access_password()
    assert Settings(_env_file=None, env="local", access_password=None).required_access_password() is None


def test_a_weak_password_is_refused_and_not_printed() -> None:
    with pytest.raises(ValidationError) as error:
        Settings(_env_file=None, access_password="short-one")
    assert "short-one" not in str(error.value)


# ---------------------------------------------------------------- boundaries from a file
def test_boundaries_come_from_the_file_if_there_is_one() -> None:
    source = build_boundary_source(Settings(_env_file=None, hcm_boundary_file=FIXTURES / "boundaries.json"))
    root = source.node("TST_DIST")
    assert root is not None and root.level == source.levels()[0]
    assert isinstance(
        build_boundary_source(Settings(_env_file=None, hcm_boundary_file=None)), HcmBoundarySource
    )


@pytest.mark.parametrize("content", [None, "not json", "[]", "{}", '{"tree": [{"name": "no code"}]}'])
def test_a_bad_boundary_file_stops_the_start(tmp_path: Path, content: str | None) -> None:
    file = tmp_path / "boundaries.json"
    if content is not None:
        file.write_text(content, encoding="utf-8")
    with pytest.raises(ConfigurationError, match="MP_HCM_BOUNDARY_FILE"):
        build_boundary_source(Settings(_env_file=None, hcm_boundary_file=file))
