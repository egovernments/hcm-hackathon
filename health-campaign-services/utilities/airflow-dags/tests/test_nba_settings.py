"""The Airflow Variable that configures supervisor_next_best_action_daily."""
import pytest
from supervisor_next_best_action.settings import apply


def test_no_variable_leaves_the_environment_as_it_is():
    env = {"MDMS_SCHEMA_CODE": "a"}
    assert apply(None, env) == []
    assert env == {"MDMS_SCHEMA_CODE": "a"}


def test_the_variable_wins_and_the_rest_stays():
    env = {"MDMS_SCHEMA_CODE": "a", "CLICKHOUSE_URL": "http://ch:8123"}
    assert apply({"MDMS_SCHEMA_CODE": "HCM.NBA_RULES", "INSIGHTS_DB_PORT": 5432}, env) == ["INSIGHTS_DB_PORT", "MDMS_SCHEMA_CODE"]
    assert env == {"MDMS_SCHEMA_CODE": "HCM.NBA_RULES", "CLICKHOUSE_URL": "http://ch:8123", "INSIGHTS_DB_PORT": "5432"}


def test_postgres_settings_win_over_the_one_url_of_the_environment():
    env = {"INSIGHTS_DATABASE_URL": "postgresql://other", "INSIGHTS_DB_PASSWORD": "p"}
    apply({"INSIGHTS_DB_HOST": "teamdb"}, env)
    assert env == {"INSIGHTS_DB_HOST": "teamdb", "INSIGHTS_DB_PASSWORD": "p"}
    env = {"INSIGHTS_DATABASE_URL": "postgresql://other"}
    apply({"MDMS_SCHEMA_CODE": "a"}, env)
    assert env["INSIGHTS_DATABASE_URL"] == "postgresql://other"


def test_an_empty_value_does_not_blank_the_environment():
    env = {"MDMS_SCHEMA_CODE": "a"}
    assert apply({"MDMS_SCHEMA_CODE": " ", "CLICKHOUSE_URL": None}, env) == []
    assert env == {"MDMS_SCHEMA_CODE": "a"}


def test_the_variable_can_hold_the_passwords_and_only_their_names_are_returned():
    env = {"CLICKHOUSE_PASSWORD": "old"}
    names = apply({"CLICKHOUSE_PASSWORD": "synthetic-a", "INSIGHTS_DB_PASSWORD": "synthetic-b"}, env)
    assert names == ["CLICKHOUSE_PASSWORD", "INSIGHTS_DB_PASSWORD"]
    assert env == {"CLICKHOUSE_PASSWORD": "synthetic-a", "INSIGHTS_DB_PASSWORD": "synthetic-b"}


@pytest.mark.parametrize("name", ["INSIGHTS_DATABASE_URL", "MDMS_SCHEMA"])
def test_unknown_names_are_refused_without_showing_the_value(name):
    env = {}
    with pytest.raises(ValueError, match=name) as error:
        apply({name: "do-not-print"}, env)
    assert "do-not-print" not in str(error.value)
    assert env == {}


@pytest.mark.parametrize("config", ["text", ["MDMS_SCHEMA_CODE"], 5])
def test_only_a_json_object(config):
    with pytest.raises(TypeError, match="JSON object"):
        apply(config, {})
