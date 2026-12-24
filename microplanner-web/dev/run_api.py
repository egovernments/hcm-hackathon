"""Run the microplanner API for frontend development, with the synthetic data of the tests.

The real app reads boundaries, households, outlines and facilities from HCM's tables (schema "hcm" of our
database), and WorldPop and buildings from MP_WORLDPOP_FILE and MP_BUILDINGS_FILE. Here:

* If the schema "hcm" has boundaries for MP_HCM_TENANT_ID / MP_HCM_HIERARCHY_TYPE (load the synthetic
  sample with make_hcm_sample.py, next to this file), the API reads them like the real app: area search
  over HCM's tree, households and outlines loaded by the build, earlier places of sites and the
  "last_site_place" suggestion.
* Otherwise it serves the sample tree in microplanner/tests/fixtures/boundaries.json, without HCM data, as
  before.

WorldPop and buildings are always the invented ones of the tests. Nothing in the backend is changed.

    cd microplanner && uv run python ../microplanner-web/dev/make_hcm_sample.py   # once, optional
    cd microplanner && uv run python ../microplanner-web/dev/run_api.py [port]      # port 8000 by default
"""

from __future__ import annotations

import secrets
import sys

import uvicorn
from pydantic import SecretStr
from sqlalchemy.exc import SQLAlchemyError

from app.adapters.db.session import make_session_factory
from app.adapters.geo import OpenBuildingsFile, RasterGrid
from app.adapters.hcm.boundary import StaticBoundarySource
from app.adapters.hcm.tables import HcmTables
from app.api.main import create_app
from app.core.config import PROJECT_DIR, ConfigurationError, get_settings

FIXTURES = PROJECT_DIR / "tests" / "fixtures"
INVENTED = PROJECT_DIR / "var" / "invented"

sys.path.insert(0, str(PROJECT_DIR / "scripts"))
import invented_points  # noqa: E402  # needs the path above

invented_points.write(INVENTED)

sessions = make_session_factory()


def _hcm_tables() -> HcmTables | None:
    tables = HcmTables(sessions, get_settings())
    try:
        tables.check()
    except (ConfigurationError, SQLAlchemyError) as exc:
        reason = str(exc).splitlines()[0]
        print(f"dev: not reading HCM's tables ({reason}); using boundaries.json", flush=True)
        return None
    print("dev: reading HCM's tables (schema hcm)", flush=True)
    return tables


if get_settings().link_secret is None:  # links of the field work until this server stops
    get_settings().link_secret = SecretStr(secrets.token_urlsafe(32))

hcm = _hcm_tables()

app = create_app(
    sessions,
    boundaries=hcm or StaticBoundarySource(FIXTURES / "boundaries.json"),
    hcm=hcm,
    population_grid=RasterGrid(FIXTURES / "worldpop.asc", 2025),
    roofs=OpenBuildingsFile(INVENTED / invented_points.BUILDINGS, 2023),
)

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8000)
