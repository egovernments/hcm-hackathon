from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from microplanner.adapters.hcm.boundary import StaticBoundarySource
from microplanner.adapters.llm.fake import FakeLLM
from microplanner.pipeline.builder import build_graph
from microplanner.pipeline.deps import Deps

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def fake_llm() -> FakeLLM:
    return FakeLLM()


@pytest.fixture
def deps(fake_llm: FakeLLM) -> Deps:
    return Deps(llm=fake_llm, boundaries=StaticBoundarySource(FIXTURES / "boundaries.json"))


@pytest.fixture
def graph(deps: Deps) -> Any:
    return build_graph(deps)


@pytest.fixture
def initial_state() -> dict[str, Any]:
    return {
        "plan_id": "P-test",
        "plan_name": "Test LLIN plan",
        "tenant_id": "kb",
        "campaign_type": "llin_mass_campaign",
        "scope_boundary_code": "TST_DIST",
        "files": [
            {
                "file_id": "F1",
                "filename": "messy_microplan.csv",
                "path": str(FIXTURES / "messy_microplan.csv"),
                "sha256": "",
            }
        ],
        "issues": [],
        "events": [],
    }
