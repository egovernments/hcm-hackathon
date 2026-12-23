import pytest

from app.settings import ROOT, SettingsError, load_settings, read_defaults

COPY = {
    "DATABASE_TENANTS": '{"t1": "schema_one"}',
    "HCM_URL": "https://<hcm-host>",
    "DATABASE_URL": "postgresql://<database-host>/records",
    "ACCESS_HOME_TENANT": "home",
}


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
    assert load_settings({}).database_tenants == {}
    assert load_settings({}).database_url == ""
    settings = load_settings(COPY)
    assert settings.database_tenants == {"t1": "schema_one"}
    assert settings.access_home_tenant == "home"


@pytest.mark.parametrize("missing", ["HCM_URL", "DATABASE_URL", "ACCESS_HOME_TENANT"])
def test_a_copied_tenant_needs_hcm_to_check_callers(missing):
    with pytest.raises(SettingsError, match="HCM must check callers"):
        load_settings({key: value for key, value in COPY.items() if key != missing})


@pytest.mark.parametrize(
    "env",
    [
        {"DATABASE_TENANTS": "not json"},
        {"DATABASE_TENANTS": '["a"]'},
        {**COPY, "DATABASE_TENANTS": '{"t1": "a; drop table x"}'},
        {"RECORDS_TABLE": "a.b"},
        {"BOUNDARY_SCHEMA": "public; x"},
    ],
)
def test_database_names_must_be_plain(env):
    with pytest.raises(SettingsError, match="DATABASE_TENANTS|database names"):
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


def test_the_task_date_column_is_one_of_a_fixed_few():
    assert load_settings({}).task_date_column == "clientcreatedtime"
    assert load_settings({"TASK_DATE_COLUMN": "actualstartdate"}).task_date_column
    with pytest.raises(SettingsError, match="TASK_DATE_COLUMN"):
        load_settings({"TASK_DATE_COLUMN": "id; drop table x"})


def test_geometry_settings_default_to_the_records_cell_size_and_are_checked():
    settings = load_settings({})
    assert settings.geometry_cell_resolution == settings.records_cell_resolution
    assert settings.geometry_min_coverage == 0.5
    for env in ({"GEOMETRY_MIN_COVERAGE": "1.5"}, {"GEOMETRY_CELL_RESOLUTION": "16"}):
        with pytest.raises(SettingsError, match="GEOMETRY_"):
            load_settings(env)
