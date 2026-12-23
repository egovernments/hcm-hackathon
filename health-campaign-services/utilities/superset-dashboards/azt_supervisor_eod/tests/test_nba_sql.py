"""Checks of the next-best-action datasets in nba_sql/ (Superset virtual datasets, no database needed)."""
import re
from pathlib import Path

import pytest

SQL = Path(__file__).parents[1] / "nba_sql"
NAMES = ["nba_actions", "nba_repeats", "nba_rule_feedback"]


def read(name):
    return (SQL / f"{name}.sql").read_text(encoding="utf-8")


def outputs(sql):
    return set(re.findall(r"\bAS (\w+)\s*(?:,|\n|$)", sql.split("\nFROM ")[0]))


@pytest.mark.parametrize("name", NAMES)
def test_reads_only_the_copied_nba_tables_and_gold(name):
    tables = set(re.findall(r"dailydozen_workspace\.(\w+)", read(name)))
    assert tables
    assert all(t.startswith(("stg_nba_", "su_azt_")) for t in tables)


@pytest.mark.parametrize("name", NAMES)
def test_one_statement(name):
    code = re.sub(r"'[^']*'", "''", re.sub(r"--[^\n]*", "", read(name)))   # without comments and strings
    assert ";" not in code


def test_actions_column_is_not_team_so_the_filter_matches_any_team_of_a_card():
    sql = read("nba_actions")
    assert "teams" in outputs(sql) and "team" not in outputs(sql)
    assert "arrayExists(t -> t IN {{ filter_values('team')|where_in }}, r.team_names)" in sql


def test_actions_and_repeats_have_hf_code_for_the_supervisor_rls_rule():
    assert "hf_code" in outputs(read("nba_actions"))
    assert "hf_code" in outputs(read("nba_repeats"))


def test_repeats_one_row_per_team_and_rule():
    sql = read("nba_repeats")
    assert "ARRAY JOIN team_names AS team" in sql
    assert {"team", "times_suggested", "first_suggested", "last_suggested"} <= outputs(sql)


def test_rule_feedback_counts_both_answers():
    sql = read("nba_rule_feedback")
    assert "d.decision = 'ACCEPTED'" in sql and "d.decision = 'REJECTED'" in sql
    assert {"approved_times", "disapproved_times", "last_approved", "last_disapproved"} <= outputs(sql)
