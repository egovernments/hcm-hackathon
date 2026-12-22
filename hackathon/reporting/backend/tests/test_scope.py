import pytest

from app import report, scope


def test_scope_defaults_validates_and_overrides():
    assert scope.use(None, None) == ("t", "c")
    assert scope.use("so", "ABC-1") == ("so", "ABC-1")
    assert report._base_params()["campaign"] == "ABC-1"
    with pytest.raises(ValueError):
        scope.use("so", None)
    with pytest.raises(ValueError):
        scope.use("so", "x' OR 1=1")


def test_listing_campaigns_needs_a_clean_tenant():
    assert scope.tenant_only(" so ") == "so"
    with pytest.raises(ValueError):
        scope.tenant_only("so'; --")
