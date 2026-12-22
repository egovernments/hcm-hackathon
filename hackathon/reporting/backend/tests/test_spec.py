import pytest
from pydantic import ValidationError

from tests.helpers import spec


def test_unknown_column_rejected():
    with pytest.raises(ValidationError):
        spec(columns=["ward", "password"])


def test_dimension_cannot_be_a_measure_filter():
    with pytest.raises(ValidationError):
        spec(measure_filters=[{"key": "ward", "op": "=", "value": 1}])


def test_child_columns_only_in_child_list():
    with pytest.raises(ValidationError):
        spec(columns=["child_name"])
    assert spec(dataset="child_list", columns=["child_name"]).columns == ["child_name"]


def test_stock_has_no_period_and_only_its_own_filters():
    with pytest.raises(ValidationError):
        spec(dataset="stock_user", columns=["username"], cycles=[4])
    with pytest.raises(ValidationError):
        spec(
            dataset="stock_user", columns=["username"], measure_filters=[{"key": "coverage_pct", "op": "<", "value": 1}]
        )
    spec(dataset="stock_user", columns=["username"], measure_filters=[{"key": "spaq1_in_hand", "op": "<", "value": 0}])


def test_request_fields_are_bounded():
    for bad in ({"cycles": [999]}, {"title": "x" * 201}, {"sort": [{"key": "ward"}] * 11}):
        with pytest.raises(ValidationError):
            spec(**bad)
