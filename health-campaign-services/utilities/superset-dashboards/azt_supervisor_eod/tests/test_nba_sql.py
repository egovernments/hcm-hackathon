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


@pytest.mark.parametrize("name", NAMES)
def test_only_the_dashboards_campaign(name):
    assert "campaign_number = 'CMP-2026-02-12-999001'" in read(name)


@pytest.mark.parametrize("name", ["nba_actions", "nba_repeats"])
def test_only_round_3_like_the_other_datasets(name):
    assert "d.cycle_no = 3" in read(name)


def test_actions_one_row_per_card_and_the_team_filter_matches_any_of_its_teams():
    # a card can name several teams ("TM-a, TM-b"); the column is teams, not team, so Superset does not add team = <value>
    sql = read("nba_actions")
    assert "teams" in outputs(sql) and "team" not in outputs(sql)
    assert "r.team_names AS teams" in sql and "arrayJoin" not in sql
    assert ("arrayExists(x -> x IN {{ filter_values('team')|where_in }}, splitByString(', ', r.team_names))") in sql
    assert "r.team_names != ''" in sql


def test_actions_show_area_names_not_codes():
    sql = read("nba_actions")
    assert "su_azt_names" in sql and "extractAll(r.detail" in sql
    assert "arrayReverseSort(x -> length(x)" in sql     # a community code first, so its facility's code does not cut it


def test_actions_and_repeats_have_hf_code_for_the_supervisor_rls_rule():
    assert "hf_code" in outputs(read("nba_actions"))
    assert "hf_code" in outputs(read("nba_repeats"))


def test_repeats_one_row_per_team_and_rule_counted_up_to_the_picked_day():
    sql = read("nba_repeats")
    assert "arrayJoin(splitByString(', ', team_names)) AS team" in sql and "team_names != ''" in sql
    assert {"team", "rule", "rule_name", "severity", "times_suggested", "first_suggested", "last_suggested"} <= outputs(sql)
    assert "d.campaign_day <= a.campaign_day" in sql
    assert "WHERE day_label IN {{ filter_values('day_label')|where_in }}" in sql
    assert "day_label" not in outputs(sql)   # the filter must not also add day_label IN (...): rows would repeat per day


@pytest.mark.parametrize("name", ["nba_repeats", "nba_rule_feedback"])
def test_rules_come_from_the_latest_successful_run_not_a_fixed_list(name):
    sql = read(name)
    assert "stg_nba_run" in sql and "argMax(rules, finished_at)" in sql and "status = 'success'" in sql
    assert "'{{threshold}}'" not in sql and "'{threshold}'" in sql      # thresholds are filled into the titles
    assert not re.search(r"'R0[1-9]'", sql)


def test_rule_feedback_counts_both_answers():
    sql = read("nba_rule_feedback")
    assert "d.decision = 'ACCEPTED'" in sql and "d.decision = 'REJECTED'" in sql
    assert {"approved_times", "disapproved_times", "last_approved", "last_disapproved"} <= outputs(sql)
