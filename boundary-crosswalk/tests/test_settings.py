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
