"""start.sh: the admin password file it writes, and that it always hands over to Airflow.

No Airflow needed: a stand-in `airflow` command on PATH records how it was called.
"""

import json
import os
import subprocess
from pathlib import Path

import pytest

START = Path(__file__).resolve().parents[1] / "start.sh"
PASSWORDS = "simple_auth_manager_passwords.json.generated"


@pytest.fixture
def home(tmp_path):
    """An empty AIRFLOW_HOME and a PATH whose `airflow` writes its arguments there."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fake = bin_dir / "airflow"
    fake.write_text('#!/bin/sh\necho "$@" > "$AIRFLOW_HOME/airflow-args"\nexit "${FAKE_AIRFLOW_EXIT:-0}"\n')
    fake.chmod(0o755)
    airflow_home = tmp_path / "airflow_home"
    airflow_home.mkdir()
    return airflow_home


def start(home, **env):
    """Run start.sh with only PATH (stand-in first), AIRFLOW_HOME and the given variables."""
    bin_dir = home.parent / "bin"
    full = {"PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}", "AIRFLOW_HOME": str(home), **env}
    return subprocess.run(["bash", str(START)], env=full, capture_output=True, text=True, timeout=30)


def test_a_set_password_is_written_for_admin_and_readable_only_by_the_owner(home):
    password = 'S3cret "quoted" \\ and é'
    run = start(home, AIRFLOW_ADMIN_PASSWORD=password)
    assert run.returncode == 0, run.stderr
    file = home / PASSWORDS
    assert json.loads(file.read_text()) == {"admin": password}
    assert file.stat().st_mode & 0o777 == 0o600


def test_the_password_is_never_printed(home):
    run = start(home, AIRFLOW_ADMIN_PASSWORD="not-for-the-log")
    assert "not-for-the-log" not in run.stdout + run.stderr


@pytest.mark.parametrize("env", [{}, {"AIRFLOW_ADMIN_PASSWORD": ""}], ids=["unset", "empty"])
def test_without_a_password_no_file_is_written(home, env):
    run = start(home, **env)
    assert run.returncode == 0, run.stderr
    assert not (home / PASSWORDS).exists()


def test_a_new_password_replaces_the_old_one(home):
    (home / PASSWORDS).write_text(json.dumps({"admin": "old"}))
    start(home, AIRFLOW_ADMIN_PASSWORD="new")
    assert json.loads((home / PASSWORDS).read_text()) == {"admin": "new"}


@pytest.mark.parametrize("env", [{}, {"AIRFLOW_ADMIN_PASSWORD": "pw"}], ids=["without-password", "with-password"])
def test_airflow_standalone_is_always_started(home, env):
    start(home, **env)
    assert (home / "airflow-args").read_text().strip() == "standalone"


def test_airflow_exit_code_is_passed_on(home):
    assert start(home, FAKE_AIRFLOW_EXIT="3").returncode == 3
