import pytest

from app.settings import ROOT, SettingsError, load_settings, read_defaults


def test_defaults_name_no_environment():
    settings = load_settings({})
    assert settings.hcm_url == ""
    assert not settings.live
    assert settings.seed_dir == ROOT / "seed"
    assert settings.tree_cache_max_trees > 0


def test_environment_overrides_defaults():
    settings = load_settings({"HCM_URL": "https://<hcm-host>/", "TREE_CACHE_MAX_TREES": "2"})
    assert settings.hcm_url == "https://<hcm-host>"
    assert settings.live
    assert settings.tree_cache_max_trees == 2


def test_unknown_environment_names_are_ignored():
    assert load_settings({"PATH": "/usr/bin"}) == load_settings({})


@pytest.mark.parametrize("value", ["0", "-1", "many"])
def test_limits_must_be_positive_numbers(value):
    with pytest.raises(SettingsError, match="MAX_SUBJECTS"):
        load_settings({"MAX_SUBJECTS": value})


def test_defaults_file_holds_no_secret_looking_names():
    names = read_defaults().keys()
    assert not [n for n in names if any(w in n for w in ("PASSWORD", "TOKEN", "SECRET"))]


def test_records_mode_is_off_until_a_tenant_is_given_a_schema():
    assert load_settings({}).records_schemas == {}
    assert load_settings({}).database_url == ""
    settings = load_settings({"RECORDS_SCHEMAS": '{"t1": "schema_one"}'})
    assert settings.records_schemas == {"t1": "schema_one"}


@pytest.mark.parametrize(
    "env",
    [
        {"RECORDS_SCHEMAS": "not json"},
        {"RECORDS_SCHEMAS": '["a"]'},
        {"RECORDS_SCHEMAS": '{"t1": "a; drop table x"}'},
        {"RECORDS_TABLE": "a.b"},
    ],
)
def test_database_names_must_be_plain(env):
    with pytest.raises(SettingsError, match="RECORDS_"):
        load_settings(env)


def test_the_rounding_step_must_be_several_times_smaller_than_the_cell():
    assert load_settings({"RECORDS_CELL_RESOLUTION": "8", "RECORDS_BIN_DECIMALS": "3"})
    for resolution, decimals in (("8", "2"), ("10", "3"), ("16", "6")):
        with pytest.raises(SettingsError, match="RECORDS_"):
            load_settings({"RECORDS_CELL_RESOLUTION": resolution, "RECORDS_BIN_DECIMALS": decimals})


def test_records_mode_is_switched_off_by_default():
    assert load_settings({}).records_enabled is False
    assert load_settings({"RECORDS_ENABLED": "TRUE"}).records_enabled is True
    with pytest.raises(SettingsError, match="RECORDS_ENABLED"):
        load_settings({"RECORDS_ENABLED": "yes"})
