"""The campaign totals import: only counts can get into the file, and a failed read never damages what is there."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import campaign_snapshot as cs  # noqa: E402

EXAMPLE = Path(cs.__file__).with_name("campaigns.example.json")
CAMPAIGNS = cs.load_campaigns(EXAMPLE)
ENV = {"SRC_PGHOST": "h", "SRC_PGDATABASE": "d", "SRC_PGUSER": "u", "SRC_PGPASSWORD": "test-only-value", "PGHOST": "wrong",
       "NIRAMAYA_HCM_CAMPAIGN_LIST": str(EXAMPLE)}


@pytest.mark.parametrize("text", ["1|2|3|4|5|6", "1|2|3|4|5|6|7|8", "1|2|a.person|4|5|6|7", "1|2||4|5|6|7", "1|2|3|-4|5|6|7", "1|2|3|9876543210|5|6|7"])
def test_anything_but_seven_small_counts_is_refused(text):
    with pytest.raises(ValueError):
        cs.parse("1|1|1|1|1|1|1\n" + text)


@pytest.mark.parametrize("schema", ["public", "k", "kb;", "KB", "k b"])
def test_only_a_state_schema_name_can_enter_the_query(schema):
    with pytest.raises(ValueError):
        cs.query(schema)


def test_the_query_returns_ranks_and_counts_and_reads_nothing_personal():
    q = cs.query("kb").lower()
    final = q[q.rindex("select dense_rank()"):]
    assert final.count("dense_rank()") == 3 and final.count("md5(") == 3 and final.count(":'salt'") == 3
    for word in ("latitude", "longitude", "address", "phone", "mobile", "givenname", "individual", "household", "insert", "update ", "delete "):
        assert word not in q


def test_the_session_is_read_only_and_the_password_is_not_on_the_command_line(monkeypatch):
    seen = {}

    def run(cmd, **kw):
        seen.update(cmd=cmd, **kw)
        return subprocess.CompletedProcess(cmd, 0, "1|1|1|5|0|0|0\n", "")
    monkeypatch.setattr(cs.subprocess, "run", run)
    assert cs.fetch(CAMPAIGNS[0], ENV) == [[1, 1, 1, 5, 0, 0, 0]]
    assert "default_transaction_read_only=on" in seen["env"]["PGOPTIONS"] and "statement_timeout=" in seen["env"]["PGOPTIONS"]
    assert seen["env"]["PGHOST"] == "h" and seen["env"]["PGSSLMODE"] == "require"
    assert ENV["SRC_PGPASSWORD"] not in " ".join(seen["cmd"]) + seen["input"]


def test_a_failed_query_shows_only_the_error_code(monkeypatch):
    monkeypatch.setattr(cs.subprocess, "run", lambda cmd, **kw: subprocess.CompletedProcess(cmd, 1, "", "ERROR:  57014\nuser u at h"))
    with pytest.raises(RuntimeError, match=r"^query failed: 57014$"):
        cs.fetch(CAMPAIGNS[0], ENV)


def test_a_failed_campaign_is_left_out_and_the_rest_is_kept(tmp_path):
    def fetch(c, env):
        if c == CAMPAIGNS[0]:
            raise RuntimeError("query failed: 57014")
        return [[1, 1, 1, 5, 0, 0, 0]]
    p = tmp_path / "out.json"
    cs.main(str(p), ENV, fetch)
    text = p.read_text(encoding="utf-8")
    assert [c["id"] for c in json.loads(text)["campaigns"]] == [c[0] for c in CAMPAIGNS[1:]]
    assert ENV["SRC_PGPASSWORD"] not in text and CAMPAIGNS[1][4] not in text


def test_nothing_read_keeps_the_old_file(tmp_path):
    p = tmp_path / "out.json"
    p.write_text("old", encoding="utf-8")
    with pytest.raises(SystemExit):
        cs.main(str(p), ENV, lambda c, env: [])
    assert p.read_text(encoding="utf-8") == "old"


def test_a_missing_list_stops_before_hcm_is_contacted(tmp_path):
    def fetch(c, env):
        raise AssertionError("HCM was contacted")
    with pytest.raises(SystemExit, match="no campaign list"):
        cs.main(str(tmp_path / "out.json"), {**ENV, "NIRAMAYA_HCM_CAMPAIGN_LIST": str(tmp_path / "none.json")}, fetch)
    assert not (tmp_path / "out.json").exists()


GOOD = dict(zip(cs.FIELDS, CAMPAIGNS[0]))


@pytest.mark.parametrize("entries", [
    [], {}, ["text"], [{**GOOD, "schema": "kb; drop"}], [{**GOOD, "schema": "public"}], [{**GOOD, "source_name": " "}],
    [{**GOOD, "start": "01-01-2026"}], [{**GOOD, "end": GOOD["start"]}], [{**GOOD, "extra": "x"}], [{"id": "x"}], [GOOD, GOOD]])
def test_a_wrong_list_is_refused_without_showing_its_content(tmp_path, entries):
    p = tmp_path / "list.json"
    p.write_text(json.dumps(entries), encoding="utf-8")
    with pytest.raises(SystemExit) as e:
        cs.load_campaigns(p)
    assert GOOD["source_name"] not in str(e.value) and "drop" not in str(e.value)


def test_a_list_that_is_not_json_is_refused(tmp_path):
    p = tmp_path / "list.json"
    p.write_text("{", encoding="utf-8")
    with pytest.raises(SystemExit, match="not valid JSON"):
        cs.load_campaigns(p)
