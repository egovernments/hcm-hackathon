import pytest

from app import lists
from tests.helpers import spec


@pytest.mark.parametrize("name", list(lists.REPORT_MAP))
def test_every_mapped_report_builds_a_query_for_all_its_columns(name):
    source = lists.REPORT_MAP[name]
    s = spec(dataset=name, columns=list(source["columns"]))
    sql, params = lists.ListReport(name).build(s, [], 10)
    assert "{where}" not in sql and params["campaign"]
    assert all("sql" in c or "lookup" in c for c in source["columns"].values())
    assert {j for c in source["columns"].values() if (j := c.get("join"))} <= set(source.get("joins", {}))


def test_the_map_has_no_names_yaml_turns_into_booleans():
    def walk(node):
        if isinstance(node, dict):
            assert all(isinstance(key, str) for key in node), list(node)
            for value in node.values():
                walk(value)

    walk(lists.REPORT_MAP)
