import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "dags"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from stub_service import StubService  # noqa: E402


@pytest.fixture
def stub():
    with StubService() as service:
        yield service
