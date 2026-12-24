"""The seed script: what it takes from a pack, and what it does to .env."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path
from typing import Any

import pytest
import seed
from dotenv import dotenv_values
from invented_points import buildings
from pydantic import SecretStr

from app.core.config import get_settings
from tests.conftest import FIXTURES

MANIFEST: dict[str, Any] = {
    "name": "Test District",
    "search": "Test District",
    "upload": "upload",
    "hcm": {
        "boundaries": "boundaries.json",
        "outlines": "shapes.geojson",
        "households": "households.csv",
        "registered_on": "2025-06-01",
        "facilities": "facilities.xlsx",
    },
    "worldpop": {"file": "worldpop.asc", "year": 2025},
    "buildings": {"file": "buildings.csv", "year": 2023, "label": "Ours, theirs", "licence": "CC BY 4.0"},
}


def make_pack(folder: Path, **changes: Any) -> Path:
    path = folder / "district.zip"
    with zipfile.ZipFile(path, "w") as pack:
        pack.writestr("seed.json", json.dumps(MANIFEST | changes))
        for name in ("boundaries.json", "shapes.geojson", "worldpop.asc"):
            pack.write(FIXTURES / name, name)
        pack.writestr("buildings.csv", buildings())
        for name in ("households.csv", "facilities.xlsx", "upload/plan.csv"):
            pack.writestr(name, "")
    return path


def test_a_pack_is_unpacked_and_read(tmp_path: Path) -> None:
    pack = seed.open_pack(make_pack(tmp_path), tmp_path / "to")
    folder = tmp_path / "to" / "district"
    assert pack.upload == folder / "upload"
    assert pack.files.boundaries.read_bytes() == (FIXTURES / "boundaries.json").read_bytes()
    assert pack.settings["MP_WORLDPOP_FILE"] == (folder / "worldpop.asc").as_posix()
    assert pack.settings["MP_BUILDINGS_YEAR"] == "2023"
    assert seed.open_pack(folder).settings == pack.settings  # the folder works as well


@pytest.mark.parametrize(
    ("changes", "problem"),
    [
        ({"upload": "nowhere"}, "no nowhere"),
        ({"upload": "../.."}, "no ../.."),  # not outside of the pack
        ({"worldpop": {"file": "worldpop.asc"}}, "worldpop.year"),
        ({"MP_DATABASE_URL": "x"}, "MP_DATABASE_URL"),  # a pack can't change other settings
    ],
)
def test_a_pack_that_cannot_be_used(tmp_path: Path, changes: dict[str, Any], problem: str) -> None:
    with pytest.raises(seed.SeedError, match=problem):
        seed.open_pack(make_pack(tmp_path, **changes), tmp_path / "to")


def test_something_else_than_a_pack(tmp_path: Path) -> None:
    with pytest.raises(seed.SeedError, match="not a folder or a zip file"):
        seed.open_pack(tmp_path / "nothing.zip")


def test_settings_are_added_and_the_rest_of_env_stays(tmp_path: Path) -> None:
    env = tmp_path / ".env"
    env.write_text("# mine\nMP_LLM_PROVIDER=claude\nMP_WORLDPOP_YEAR=2020\n# MP_BUILDINGS_FILE=x\n", "utf-8")
    values = {
        "MP_WORLDPOP_YEAR": "2025",
        "MP_BUILDINGS_FILE": "C:/a folder/b.csv",
        "MP_LABEL": "Ours, $theirs",
    }
    seed.write_settings(values, env)
    once = env.read_text("utf-8")
    assert dotenv_values(env) == {"MP_LLM_PROVIDER": "claude"} | values
    assert once.startswith("# mine\nMP_LLM_PROVIDER=claude\n") and "# MP_BUILDINGS_FILE=x" in once
    seed.write_settings(values, env)
    assert env.read_text("utf-8") == once


def test_a_missing_env_is_made_from_the_example(tmp_path: Path) -> None:
    env = tmp_path / ".env"
    seed.make_env(env)
    assert "MP_DATABASE_URL" in dotenv_values(env)
    env.write_text("MP_LLM_PROVIDER=claude\n", "utf-8")
    seed.make_env(env)
    assert env.read_text("utf-8") == "MP_LLM_PROVIDER=claude\n"


def test_only_a_database_on_this_computer(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "hcm_boundary_file", None)

    for host, allowed in (("127.0.0.1:5433", True), ("db.example.org", False)):
        monkeypatch.setattr(settings, "database_url", SecretStr(f"postgresql+psycopg://u:p@{host}/x"))
        if allowed:
            assert seed.local_database_url().endswith("/x")
        else:
            with pytest.raises(seed.SeedError, match="only for a local database"):
                seed.local_database_url()
    monkeypatch.setattr(settings, "hcm_boundary_file", FIXTURES / "boundaries.json")
    with pytest.raises(seed.SeedError, match="MP_HCM_BOUNDARY_FILE"):
        seed.local_database_url()


def test_a_key_for_the_links_is_made_once(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "link_secret", None)
    first, second = seed.link_secret(), seed.link_secret()
    assert len(first["MP_LINK_SECRET"]) >= 32 and first != second
    monkeypatch.setattr(get_settings(), "link_secret", SecretStr(first["MP_LINK_SECRET"]))
    assert seed.link_secret() == {}
