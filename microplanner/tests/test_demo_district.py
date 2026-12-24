"""The demo of docker-compose.demo.yml: what a visitor finds behind the three links."""

from __future__ import annotations

from collections.abc import Iterator
from typing import cast

import httpx
import pytest
from demo_district import ALPHA, BETA, Demo, load_district, page
from fastapi.testclient import TestClient
from load_hcm_tables import Tenant
from sqlalchemy import Connection
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.llm.fake import FakeLLM
from app.adapters.storage import LocalFileStore
from app.api.main import create_app
from app.core.config import get_settings


@pytest.fixture
def demo(
    session_factory: sessionmaker[Session],
    file_store: LocalFileStore,
    fake_llm: FakeLLM,
    link_secret: None,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[Demo]:
    settings = get_settings()
    monkeypatch.setattr(settings, "hcm_boundary_file", None)
    connection = session_factory.kw["bind"]  # the one of this test: what is loaded here, the app can read
    assert isinstance(connection, Connection)
    tenant = Tenant(settings.hcm_tenant_id, settings.hcm_hierarchy_type, settings.hcm_locale)
    load_district(connection, tenant)
    with TestClient(create_app(session_factory, file_store=file_store, llm=fake_llm)) as client:
        yield Demo(cast(httpx.Client, client))  # it has the same methods, from another package


def test_one_form_is_empty_and_one_has_a_mistake(demo: Demo) -> None:
    plan, token = demo.from_the_field()
    areas = {a["boundary_code"]: a for a in demo.call("GET", f"/microplans/{plan}/collection")["areas"]}
    assert (areas[ALPHA]["state"], areas[BETA]["state"]) == ("link_ready", "submitted")
    assert all(a["person_name"].endswith(" Demo") for a in areas.values())  # nobody takes them for real
    form = demo.call("GET", "/fill", token=token)
    assert (form["health_area"], len(form["villages"]), form["can_edit"]) == ("HA Alpha", 3, True)


def test_the_messy_file_waits(demo: Demo) -> None:
    plan = demo.from_a_file()
    [file] = demo.call("GET", f"/microplans/{plan}/files")
    assert (file["original_name"], file["status"]) == ("messy_microplan.csv", "opened")


def test_a_second_run_changes_no_plan(demo: Demo) -> None:
    before = (demo.from_the_field(), demo.from_a_file())
    assert (demo.from_the_field(), demo.from_a_file()) == before
    assert len(demo.call("GET", "/microplans")) == 2


def test_the_page_has_the_links() -> None:
    text = page("mp_1", "ca_1.1.x", "mp_2")
    assert all(link in text for link in ("/#/fill/ca_1.1.x", "/#/p/mp_1/answers", "/#/p/mp_2/files"))
