"""mdms/load_rules.py: first start, second start, and a schema that does not fit."""
import copy
import runpy

import pytest

from engine import mdms


@pytest.fixture
def load(monkeypatch, capsys):
    kept = {"schema": None, "records": []}

    def post(url, body, headers=None):
        if url.endswith("/schema/v1/_search"):
            return {"SchemaDefinitions": [kept["schema"]] if kept["schema"] else []}
        if url.endswith("/schema/v1/_create"):
            kept["schema"] = copy.deepcopy(body["SchemaDefinition"])
        elif url.endswith("/v2/_search"):
            return {"mdms": kept["records"]}
        else:
            kept["records"] = [body["Mdms"]]
        return {}
    monkeypatch.setattr(mdms, "post", post); monkeypatch.setattr("sys.argv", ["load_rules.py"]); monkeypatch.setenv("MDMS_URL", "http://mdms")

    def run():
        runpy.run_path("mdms/load_rules.py", run_name="__main__")
        return capsys.readouterr().out
    return run, kept


def test_schema_and_rules_are_created_once(load):
    run, kept = load
    assert "schema HCM.NBA_RULES created" in (first := run()) and first.rstrip().endswith("created")
    assert [r["data"]["code"] for r in kept["records"]] == ["AZT.DEFAULT"]
    assert run().rstrip().endswith("no change")


def test_another_schema_in_mdms_stops_the_loading(load):
    run, kept = load
    run()
    kept["schema"]["definition"]["required"] = ["somethingElse"]; kept["records"] = []
    with pytest.raises(SystemExit, match="different"):
        run()
    assert kept["records"] == []
