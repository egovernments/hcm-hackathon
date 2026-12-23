"""Run the microplanner API for frontend development, with the synthetic data of the tests.

The real app reads boundaries from HCM (MP_HCM_BASE_URL), and WorldPop and buildings from MP_WORLDPOP_FILE and
MP_BUILDINGS_FILE. Without them this serves the sample HCM tree in microplanner/tests/fixtures/boundaries.json,
and the small sample WorldPop grid and buildings file next to it. Nothing in the backend is changed.

    cd microplanner && uv run python ../microplanner-web/dev/run_api.py
"""

from __future__ import annotations

import uvicorn

from app.adapters.geo import OpenBuildingsFile, RasterGrid
from app.adapters.hcm.boundary import StaticBoundarySource
from app.api.main import create_app
from app.core.config import PROJECT_DIR

FIXTURES = PROJECT_DIR / "tests" / "fixtures"

app = create_app(
    boundaries=StaticBoundarySource(FIXTURES / "boundaries.json"),
    population_grid=RasterGrid(FIXTURES / "worldpop.asc", 2025),
    roofs=OpenBuildingsFile(FIXTURES / "buildings.csv", 2023),
)

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
