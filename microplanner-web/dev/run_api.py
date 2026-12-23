"""Run the microplanner API for frontend development, with the synthetic HCM tree of the tests.

The real app reads boundaries from HCM (MP_HCM_BASE_URL). Without a running HCM this serves the sample tree in
microplanner/tests/fixtures/boundaries.json instead. Nothing in the backend is changed.

    cd microplanner && uv run python ../microplanner-web/dev/run_api.py
"""

from __future__ import annotations

import uvicorn

from app.adapters.hcm.boundary import StaticBoundarySource
from app.api.main import create_app
from app.core.config import PROJECT_DIR

app = create_app(boundaries=StaticBoundarySource(PROJECT_DIR / "tests" / "fixtures" / "boundaries.json"))

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
