import pytest

from app.settings import load_settings
from app.sources import SeedSource

TENANT = "demo"


@pytest.fixture
def settings():
    return load_settings({})


@pytest.fixture
def seed(settings):
    return SeedSource(settings.seed_dir)
