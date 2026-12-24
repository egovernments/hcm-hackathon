"""Set up this computer with all demo data, in one step. Safe to run again.

    uv run python scripts/seed.py kimpangu_seed.zip

Starts the local database, creates our tables, loads the copy of HCM's tables with invented staff
(demo_staff.py), and writes the WorldPop and buildings files of the pack into .env (created from .env.example
if it is missing; other lines stay as they are). Microplans you already have stay. Only for a database on this
computer.

The pack is a zip file or a folder with a "seed.json" that says what is in it. It has HCM-like data, so it is
shared outside this repository: ask the team for it. Without one, microplanner-web/dev/make_hcm_sample.py
loads a small invented district.
"""

from __future__ import annotations

import argparse
import secrets
import shutil
import subprocess
import sys
import zipfile
from collections.abc import Mapping
from datetime import date
from pathlib import Path

from demo_staff import add_demo_staff
from load_hcm_tables import Files, Tenant, load
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url

from app.adapters.db import migrate
from app.core.config import PROJECT_DIR, ConfigurationError, get_settings

MANIFEST = "seed.json"
UNPACKED = PROJECT_DIR / "var" / "seed"  # not in Git
ENV_FILE = PROJECT_DIR / ".env"
LOCAL = {"localhost", "127.0.0.1", "::1"}


class SeedError(ValueError):
    """The pack or this computer can't be used as it is. The message says what to do."""


class _Part(BaseModel):
    model_config = ConfigDict(extra="forbid")


class HcmFiles(_Part):
    boundaries: str
    outlines: str
    households: str
    registered_on: date
    facilities: str


class WorldPop(_Part):
    file: str
    year: int


class Buildings(WorldPop):
    label: str
    licence: str


class Manifest(_Part):
    """What seed.json says. Every file is named from the folder it is in."""

    name: str
    search: str = Field(description="what to type to find the area")
    upload: str = Field(description="the folder with the files a user uploads")
    hcm: HcmFiles
    worldpop: WorldPop
    buildings: Buildings


class Pack:
    def __init__(self, folder: Path) -> None:
        self.folder = folder.resolve()
        try:
            self.manifest = Manifest.model_validate_json(self.path(MANIFEST).read_bytes())
        except ValidationError as exc:
            where = ", ".join(".".join(map(str, e["loc"])) or "not JSON" for e in exc.errors())
            raise SeedError(f"{MANIFEST} can't be used: {where}") from exc
        self.upload = self.path(self.manifest.upload)
        hcm = self.manifest.hcm
        self.files = Files(
            self.path(hcm.boundaries),
            outlines=self.path(hcm.outlines),
            households=self.path(hcm.households),
            registered_on=hcm.registered_on,
            facilities=self.path(hcm.facilities),
        )
        worldpop, buildings = self.manifest.worldpop, self.manifest.buildings
        self.settings = {
            "MP_WORLDPOP_FILE": self.path(worldpop.file).as_posix(),
            "MP_WORLDPOP_YEAR": str(worldpop.year),
            "MP_BUILDINGS_FILE": self.path(buildings.file).as_posix(),
            "MP_BUILDINGS_YEAR": str(buildings.year),
            "MP_BUILDINGS_LABEL": buildings.label,
            "MP_BUILDINGS_LICENCE": buildings.licence,
        }

    def path(self, name: str) -> Path:
        path = (self.folder / name).resolve()
        if not path.is_relative_to(self.folder) or not path.exists():
            raise SeedError(f"the pack has no {name}")
        return path


def open_pack(source: Path, unpacked: Path = UNPACKED) -> Pack:
    if source.is_dir():
        return Pack(source)
    if not zipfile.is_zipfile(source):
        raise SeedError(f"{source} is not a folder or a zip file")
    folder = unpacked / source.stem
    with zipfile.ZipFile(source) as pack:
        pack.extractall(folder)  # keeps every file inside the folder, whatever its name says
    return Pack(folder)


def with_settings(env: str, values: Mapping[str, str]) -> str:
    """``env`` with these settings. A setting that is there gets the new value; the rest stays as it is."""
    todo = dict(values)
    lines = []
    for line in env.splitlines():
        name = line.partition("=")[0].strip()
        if name not in values:
            lines.append(line)
        elif name in todo:  # a second line of the same setting would win over the first: it goes
            lines.append(_setting(name, todo.pop(name)))
    if todo:
        lines += ["", "# Demo data, written by scripts/seed.py", *(_setting(n, v) for n, v in todo.items())]
    return "\n".join(lines) + "\n"


def _setting(name: str, value: str) -> str:
    if any(c in value for c in "'\n\r"):
        raise SeedError(f"{name} can't have quotes or line breaks")
    return f"{name}='{value}'"  # single quotes: nothing in it is replaced


def make_env(env_file: Path = ENV_FILE) -> None:
    if not env_file.exists():
        shutil.copyfile(PROJECT_DIR / ".env.example", env_file)


def link_secret() -> dict[str, str]:
    """The key for the links of the field (Ch 14). One that is there stays: a new one would end every link."""
    return {} if get_settings().link_secret else {"MP_LINK_SECRET": secrets.token_urlsafe(32)}


def write_settings(values: Mapping[str, str], env_file: Path = ENV_FILE) -> None:
    env_file.write_text(with_settings(env_file.read_text(encoding="utf-8"), values), encoding="utf-8")


def local_database_url() -> str:
    settings = get_settings()
    if settings.hcm_boundary_file is not None:
        raise SeedError("take MP_HCM_BOUNDARY_FILE out of .env: with it the app does not read HCM's tables")
    url = settings.require_database_url()
    if make_url(url).host not in LOCAL:
        raise SeedError("MP_DATABASE_URL is not on this computer; demo data is only for a local database")
    return url


def start_database(url: str) -> None:
    try:
        migrate.wait_until_ready(url, seconds=0)
        return  # it runs already, in Docker or not
    except ConfigurationError:
        pass
    try:
        subprocess.run(["docker", "compose", "up", "-d", "db"], cwd=PROJECT_DIR, check=True)  # noqa: S607
    except (OSError, subprocess.CalledProcessError) as exc:
        raise SeedError("the database can't be started. Is Docker Desktop running?") from exc
    migrate.wait_until_ready(url)


def seed(pack: Pack, url: str) -> dict[str, int]:
    """Our tables and the copy of HCM's, with invented staff. Returns the rows of each of HCM's tables."""
    settings = get_settings()
    tenant = Tenant(settings.hcm_tenant_id, settings.hcm_hierarchy_type, settings.hcm_locale)
    migrate.upgrade(url)
    engine = create_engine(url)
    try:
        with engine.begin() as connection:
            rows = load(connection, tenant, pack.files, replace=True)
            return rows | {"invented_staff": add_demo_staff(connection, tenant)}
    finally:
        engine.dispose()


def main() -> None:
    options = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    options.add_argument("pack", type=Path, help="kimpangu_seed.zip, or the folder it was unpacked to")
    given = options.parse_args()
    try:
        pack = open_pack(given.pack)
        make_env()
        url = local_database_url()
        start_database(url)
        rows = seed(pack, url)
        write_settings(pack.settings | link_secret())
    except (ValueError, OSError, KeyError, TypeError, ConfigurationError) as exc:
        sys.exit(f"Not finished: {exc}")
    print(f"\nReady: {pack.manifest.name}")
    print("  " + ", ".join(f"{n:,} {table.replace('_', ' ')}" for table, n in rows.items()))
    print(
        f"""
Start the backend, in this folder:
  uv run uvicorn app.api.main:app --port 8000
Start the screens, in another terminal:
  cd ../microplanner-web
  npm ci
  npm run dev
Open http://localhost:5173, make a new microplan and search for "{pack.manifest.search}".
Files to upload: {pack.upload}"""
    )


if __name__ == "__main__":
    main()
