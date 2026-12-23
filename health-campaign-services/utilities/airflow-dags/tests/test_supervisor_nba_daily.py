"""Which engine the daily job starts, for which day. Airflow itself is replaced by small stand-ins, so this needs no Airflow."""
import datetime as dt
import importlib
import sys
from types import ModuleType
from types import SimpleNamespace as NS
from zoneinfo import ZoneInfo

import pytest


@pytest.fixture
def job(monkeypatch):
    """Loads the DAG file with the given settings and returns (names of its tasks, commands it started)."""
    def load(params=None, run_after="2026-02-14T12:00:00+00:00", **env):
        tasks, commands = [], []

        def task(f):
            return lambda: tasks.append(f.__name__) or f()
        context = {"params": {"campaign_day": None, **(params or {})}, "dag_run": NS(run_after=dt.datetime.fromisoformat(run_after))}
        sdk = ModuleType("airflow.sdk")
        sdk.Param, sdk.task, sdk.get_current_context = (lambda *a, **k: a[0]), task, lambda: context
        sdk.dag = lambda **k: lambda f: lambda: f()
        errors = ModuleType("airflow.sdk.exceptions")
        errors.AirflowFailException = errors.AirflowSkipException = type("Stop", (Exception,), {})
        pendulum = ModuleType("pendulum")
        pendulum.datetime, pendulum.timezone = (lambda *a, tz: dt.datetime(*a, tzinfo=ZoneInfo(tz))), ZoneInfo
        for name, module in {"airflow": ModuleType("airflow"), "airflow.sdk": sdk, "airflow.sdk.exceptions": errors, "pendulum": pendulum}.items():
            monkeypatch.setitem(sys.modules, name, module)
        for k in ("NBA_ENGINE", "NBA_REPLAY_DAY", "NBA_ENGINE_ARGS", "NBA_SINK"):
            monkeypatch.delenv(k, raising=False)
        for k, v in env.items():
            monkeypatch.setenv(k, v)
        monkeypatch.setattr("subprocess.run", lambda command, **k: commands.append((command, k)))
        sys.modules.pop("supervisor_nba_daily", None)
        importlib.import_module("supervisor_nba_daily")
        return tasks, commands
    yield load
    sys.modules.pop("supervisor_nba_daily", None)


OURS = {"NBA_ENGINE": "recommendation-engine", "NBA_ENGINE_PYTHON": "/venv/python", "NBA_ENGINE_DIR": "/nba"}


def test_the_engine_runs_as_one_step_in_its_own_python(job):
    tasks, commands = job(**OURS, NBA_ENGINE_ARGS='--rules "my rules.json"')
    assert tasks == ["run_recommendation_engine"]
    assert commands == [(["/venv/python", "-m", "engine.run", "--from", "2026-02-14", "--to", "2026-02-14", "--rules", "my rules.json"], {"cwd": "/nba", "check": True})]


@pytest.mark.parametrize("params,env,after,day", [
    ({"campaign_day": "2026-01-05"}, {"NBA_REPLAY_DAY": "2026-01-01"}, "2026-02-14T12:00:00+00:00", "2026-01-05"),      # asked for by hand
    ({}, {"NBA_REPLAY_DAY": "2026-01-01"}, "2026-02-14T12:00:00+00:00", "2026-01-01"),
    ({}, {}, "2026-02-14T19:00:00+00:00", "2026-02-15")])                                                              # after midnight in India
def test_which_day_is_made(job, params, env, after, day):
    assert job(params, after, **OURS, **env)[1][0][0][4] == day


def test_a_wrong_engine_name_is_an_error_and_not_a_silent_default(job):
    with pytest.raises(ValueError, match="NBA_ENGINE"):
        job(NBA_ENGINE="recommendation_engine")
