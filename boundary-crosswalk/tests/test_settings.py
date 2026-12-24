import pytest

from app.settings import DEPLOY_FILE, ROOT, SettingsError, load_settings, read_defaults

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


def test_a_deploy_file_overrides_the_defaults_and_the_environment_overrides_it(tmp_path):
    deploy = tmp_path / "deploy.env"
    deploy.write_text("# one deployment\nRECORDS_ENABLED=true\nMAX_SUBJECTS=7\n")
    assert load_settings({}, deploy).records_enabled is True
    assert load_settings({}, deploy).max_subjects == 7
    assert load_settings({"MAX_SUBJECTS": "3"}, deploy).max_subjects == 3
    assert load_settings({}).records_enabled is False  # nothing is read unless it is named
    assert load_settings({}, tmp_path / "absent.env") == load_settings({})


def test_a_deploy_file_with_a_setting_that_does_not_exist_is_refused(tmp_path):
    deploy = tmp_path / "deploy.env"
    deploy.write_text("RECORDS_ENABLD=true\n")
    with pytest.raises(SettingsError, match="deploy.env names unknown settings: RECORDS_ENABLD"):
        load_settings({}, deploy)


def test_the_deploy_file_is_ignored_by_git_and_its_example_holds_only_placeholders():
    assert DEPLOY_FILE == ROOT / "deploy.env"
    assert "deploy.env" in (ROOT / ".gitignore").read_text().split()
    example = read_defaults(ROOT / "deploy.env.example")
    assert set(example) <= set(read_defaults())
    assert example["DATABASE_TENANTS"] == '{"<tenant>": "<schema>"}'
    assert example["ACCESS_HOME_TENANT"].startswith("<") and "HCM_URL" not in example


def test_the_image_makes_its_settings_files_readable_to_the_user_it_runs_as():
    """A deploy.env written with an owner-only mode kept that mode in the image, and the
    service, which does not run as root, could not start."""
    steps = (ROOT / "Dockerfile").read_text().splitlines()
    copy = next(i for i, line in enumerate(steps) if line.startswith("COPY defaults.env"))
    readable = next(
        i for i, line in enumerate(steps) if line.startswith("RUN chmod 644 /srv/*.env")
    )
    runs_as = next(i for i, line in enumerate(steps) if line.startswith("USER "))
    assert copy < readable < runs_as
