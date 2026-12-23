"""Backup/restore tests that need NO Docker and NO database (scripted FakeRunner, fabricated data)."""
import json
import logging
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import pytest

import backup_fakes as bf
from backup import archive, inventory, manifest, safety
from backup.backup import BackupFailed, create_backup
from backup.cli import main as cli_main
from backup.restore import RestoreFailed, acl_statements, restore_backup
from backup.runner import DockerRunner
from backup.safety import Refused

NOW = datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc)
SECRET_MARK = "zqx-secret-marker-4471"


@pytest.fixture
def dest(tmp_path):
    d = tmp_path / "backups"
    d.mkdir()
    return d


def make(dest, runner=None, **kw):
    kw.setdefault("allow_system_drive", True)          # pytest tmp dirs live on the system drive; that rule is tested separately
    kw.setdefault("repo_root", Path("Z:/none-existing-repo"))
    return create_backup(runner or bf.FakeRunner(), "fixture_db", dest, now=NOW, **kw)


def codes(fn, *a, **k):
    with pytest.raises((Refused, BackupFailed, RestoreFailed)) as e:
        fn(*a, **k)
    return e.value.code


# ------------------------------------------------------------------------------------------ destination safety (H)
def test_destination_must_exist_be_absolute_directory_and_is_never_created(tmp_path):
    for bad, code in ((None, "destination_missing"), ("", "destination_missing"), ("relative/dir", "destination_not_absolute"),
                      (tmp_path / "nope", "destination_does_not_exist")):
        assert codes(safety.check_destination, bad, None, True) == code
    f = tmp_path / "afile"
    f.write_text("x")
    assert codes(safety.check_destination, f, None, True) == "destination_not_a_directory"
    assert not (tmp_path / "nope").exists()


def test_destination_inside_repository_or_any_git_tree_is_refused(tmp_path):
    repo = tmp_path / "repo"
    (repo / ".git").mkdir(parents=True)
    inner = repo / "data" / "backups"
    inner.mkdir(parents=True)
    assert codes(safety.check_destination, inner, repo, True) == "destination_inside_repository"
    other = tmp_path / "othertree"
    (other / ".git").mkdir(parents=True)
    sub = other / "x"
    sub.mkdir()
    assert codes(safety.check_destination, sub, repo, True) == "destination_inside_git_working_tree"
    ok = tmp_path / "outside"
    ok.mkdir()
    assert safety.check_destination(ok, repo, True) == ok.resolve()


def test_real_repository_root_is_found_and_protects_this_checkout():
    root = safety.find_repo_root()
    assert root is not None and (root / ".git").exists()
    here = Path(__file__).resolve().parent
    assert codes(safety.check_destination, here, None, True) == "destination_inside_repository"


@pytest.mark.skipif(os.name != "nt", reason="system-drive rule is Windows-specific")
def test_system_drive_destination_is_refused_unless_explicitly_allowed(dest):
    sysdrive = os.environ.get("SystemDrive", "C:").upper()
    if dest.resolve().drive.upper() != sysdrive:
        pytest.skip("temp dir is not on the system drive")
    assert codes(safety.check_destination, dest, Path("Z:/x"), False) == "destination_on_system_drive"
    assert safety.check_destination(dest, Path("Z:/x"), True) == dest.resolve()


def test_unwritable_destination_fails_safely(dest, monkeypatch):
    real_open = open

    def deny(path, mode="r", *a, **k):
        if ".write_probe_" in str(path):
            raise PermissionError("denied")
        return real_open(path, mode, *a, **k)
    monkeypatch.setattr("builtins.open", deny)
    assert codes(safety.check_destination, dest, None, True) == "destination_not_writable"


def test_symlink_into_repository_is_resolved_and_refused(tmp_path):
    repo = tmp_path / "repo"
    (repo / ".git").mkdir(parents=True)
    (repo / "in").mkdir()
    link = tmp_path / "link"
    try:
        link.symlink_to(repo / "in", target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("symlinks not permitted here")
    assert codes(safety.check_destination, link, repo, True) == "destination_inside_repository"


# ------------------------------------------------------------------------------------------ protected targets
@pytest.mark.parametrize("container,db,code", [
    ("niramaya-anomaly-db", "restore_x", "target_is_protected_container"),
    ("niramaya-backup-test-db", "anomaly", "target_is_protected_database"),
    ("niramaya-anomaly-test-db", "restore_x", "target_container_not_disposable"),
    ("some-other-project-db", "restore_x", "target_container_not_disposable"),
    ("niramaya-backup-test-db", "postgres", "target_database_not_disposable"),
    ("niramaya-backup-test-db", "anomaly_copy", "target_database_not_disposable"),
    ("niramaya-backup-test-db", "Restore_X", "database_name_invalid"),
    ("niramaya-backup-test-db", 'restore_x"; drop', "database_name_invalid"),
    ("niramaya-backup-test-db; rm -rf /", "restore_x", "container_name_invalid"),
])
def test_restore_refuses_non_disposable_targets_before_running_anything(container, db, code):
    assert codes(safety.check_restore_target, container, db, "postgres", None) == code


def test_restore_refusal_happens_before_any_docker_or_database_call(dest):
    make(dest)
    dump = next(dest.glob("*.dump"))
    fake = bf.FakeRunner()
    fake.container = "niramaya-anomaly-db"
    assert codes(restore_backup, fake, dump, "restore_x") == "target_is_protected_container"
    assert fake.calls == []
    fake2 = bf.FakeRunner()
    assert codes(restore_backup, fake2, dump, "anomaly") == "target_is_protected_database"
    assert fake2.calls == []


@pytest.mark.parametrize("facts,code", [
    ({"ports": [55433]}, "target_publishes_protected_port"),
    ({"volumes": ["niramaya_anomaly_pgdata"]}, "target_mounts_protected_volume"),
    ({"networks": ["niramaya_anomaly_net"]}, "target_on_protected_network"),
    ({"project": "niramaya-anomaly"}, "target_in_protected_project"),
    ({"running": False}, "target_container_not_running"),
])
def test_target_container_facts_are_checked(facts, code, dest):
    make(dest)
    base = bf.FakeRunner().facts
    r = bf.FakeRunner(facts={**base, **facts})
    assert codes(restore_backup, r, next(dest.glob("*.dump")), "restore_ok") == code
    assert not any(c.startswith("sql:postgres:CREATE") or c.startswith("restore") for c in r.calls)


# ------------------------------------------------------------------------------------------ backup success (A/B)
def test_backup_writes_dump_and_manifest_atomically_with_safe_metadata(dest):
    res = make(dest)
    names = sorted(p.name for p in dest.iterdir())
    assert names == ["fixture_db_20261222T100000Z.dump", "fixture_db_20261222T100000Z.dump.manifest.json"]   # no partial left
    m = json.loads(Path(res["manifest"]).read_text())
    assert m["status"] == "SUCCESS" and m["database_name"] == "fixture_db" and m["postgres_version"] == "15.17"
    assert m["backup_timestamp_utc"] == "2026-12-22T10:00:00+00:00" and m["included_schemas"] == ["app", "meta", "public", "src"]
    assert m["sha256"] == manifest.sha256_file(Path(res["backup"]))[0] and m["size_bytes"] == Path(res["backup"]).stat().st_size
    assert "pg_dump" in m["backup_tool_version"] and m["toc_entries"] == 41 and m["backup_format"].startswith("custom")
    assert set(manifest.REQUIRED) <= set(m)
    manifest.load(Path(res["backup"]))                       # verifies cleanly


def test_manifest_contains_no_secret_like_text_and_only_counts(dest):
    res = make(dest)
    text = Path(res["manifest"]).read_text()
    assert not re.search(r"postgres(ql)?://|password\s*[=:]|PGPASSWORD", text, re.I)
    assert "p1_" not in text
    assert all(isinstance(v, int) for v in json.loads(text)["inventory"]["tables"].values())


def test_minimal_database_with_no_application_tables_is_a_valid_backup(dest):
    inv = bf.sample_inventory()
    for k in ("tables", "table_owners", "columns", "constraints", "sequences", "table_privileges"):
        inv[k] = {}
    inv["migrations"] = ["V001", "V002", "V003"]
    res = make(dest, bf.FakeRunner(inv=inv))
    assert manifest.load(Path(res["backup"]))["inventory"]["tables"] == {}
    assert restore_backup(bf.FakeRunner(inv=inv), res["backup"], "restore_min")["status"] == "SUCCESS"


def test_database_without_ledger_table_is_recorded_as_null_not_an_error(dest):
    inv = bf.sample_inventory()
    inv["migrations"] = None
    assert manifest.load(Path(make(dest, bf.FakeRunner(inv=inv))["backup"]))["inventory"]["migrations"] is None


# ------------------------------------------------------------------------------------------ overwrite + failure (G/I)
def test_existing_backup_name_is_never_overwritten(dest):
    first = make(dest)
    before = {p.name: p.read_bytes() for p in dest.iterdir()}
    assert codes(make, dest) == "backup_already_exists"
    assert {p.name: p.read_bytes() for p in dest.iterdir()} == before
    assert Path(first["backup"]).exists()
    (dest / "fixture_db_20261222T100000Z.dump.manifest.json").unlink()
    assert codes(make, dest) == "backup_already_exists"                 # the dump alone also blocks reuse of the name


@pytest.mark.parametrize("kw,code", [
    (dict(dump_rc=1), "pg_dump_failed"), (dict(toc_rc=1), "archive_unreadable"),
    (dict(toc=bf.TOC_OK.replace("CUSTOM", "PLAIN")), "archive_not_custom_format"),
    (dict(toc=bf.TOC_OK.replace("15.17 (Debian 15.17-1.pgdg13+1)", "16.1")), "archive_postgres_major_mismatch"),
])
def test_failed_backup_leaves_no_dump_no_manifest_no_partial_and_only_a_failure_marker(dest, kw, code):
    assert codes(make, dest, bf.FakeRunner(**kw)) == code
    left = sorted(p.name for p in dest.iterdir())
    assert left == ["fixture_db_20261222T100000Z.dump.failed.json"]
    marker = json.loads((dest / left[0]).read_text())
    assert marker["status"] == "FAILED" and marker["error_code"] == code and "sha256" not in marker


def test_changed_database_during_backup_is_refused(dest):
    changed = bf.sample_inventory()
    changed["tables"]["src.t"] = 99
    assert codes(make, dest, bf.FakeRunner(inv_after_dump=changed)) == "database_changed_during_backup"
    assert not list(dest.glob("*.dump"))


def test_backup_of_the_wrong_database_without_expected_schemas_is_refused(dest):
    inv = bf.sample_inventory()
    inv["schemas"] = ["public"]
    assert codes(make, dest, bf.FakeRunner(inv=inv)) == "expected_schemas_missing"


def test_interrupt_during_backup_cleans_partial_files(dest):
    class Boom(bf.FakeRunner):
        def dump_to(self, db, fileobj):
            fileobj.write(b"partial")
            raise KeyboardInterrupt
    with pytest.raises(KeyboardInterrupt):
        make(dest, Boom())
    assert not list(dest.glob("*.partial")) and not list(dest.glob("*.dump"))


def test_invalid_database_name_is_refused(dest):
    for bad in ("Anomaly", 'x"; drop', "", "a" * 64, "1abc"):
        assert codes(create_backup, bf.FakeRunner(), bad, dest, allow_system_drive=True) == "database_name_invalid"


# ------------------------------------------------------------------------------------------ manifest + checksum (C/F)
def good(dest):
    return Path(make(dest)["backup"])


def test_missing_manifest_blocks_restore_before_any_database_call(dest):
    dump = good(dest)
    manifest.manifest_path_for(dump).unlink()
    r = bf.FakeRunner()
    assert codes(restore_backup, r, dump, "restore_x") == "manifest_missing" and r.calls == []


def test_corrupted_backup_fails_checksum_and_size_checks(dest):
    dump = good(dest)
    data = bytearray(dump.read_bytes())
    data[10] ^= 0xFF
    dump.write_bytes(bytes(data))
    r = bf.FakeRunner()
    assert codes(restore_backup, r, dump, "restore_x") == "checksum_mismatch" and r.calls == []
    dump.write_bytes(bytes(data) + b"x")
    assert codes(restore_backup, r, dump, "restore_x") == "size_mismatch"


@pytest.mark.parametrize("mutate,code", [
    (lambda m: m.pop("sha256"), "manifest_missing_field"), (lambda m: m.update(sha256="xyz"), "manifest_bad_checksum_format"),
    (lambda m: m.update(size_bytes="9"), "manifest_bad_field_type"), (lambda m: m.update(status="FAILED"), "manifest_not_successful"),
    (lambda m: m.update(manifest_version=2), "manifest_version_unsupported"),
    (lambda m: m.update(backup_filename="other.dump"), "manifest_filename_mismatch"),
    (lambda m: m.update(backup_filename="../x.dump"), "manifest_bad_filename"),
    (lambda m: m.update(backup_timestamp_utc="yesterday"), "manifest_bad_timestamp"),
    (lambda m: m.update(note="postgresql://u:" + "pw" + "@h/db"), "manifest_contains_secret_like_text"),
    (lambda m: m.update(note="PGPASSWORD set"), "manifest_contains_secret_like_text"),
    (lambda m: m.update(size_bytes=0), "manifest_bad_values"),
])
def test_manifest_validation_rejects_each_defect(dest, mutate, code):
    dump = good(dest)
    mp = manifest.manifest_path_for(dump)
    m = json.loads(mp.read_text())
    mutate(m)
    mp.write_text(json.dumps(m))
    assert codes(manifest.load, dump) == code


def test_unparseable_or_non_object_manifest_is_refused(dest):
    dump = good(dest)
    mp = manifest.manifest_path_for(dump)
    for text, code in (("{not json", "manifest_unreadable"), ("[1,2]", "manifest_not_an_object")):
        mp.write_text(text)
        assert codes(manifest.load, dump) == code


# ------------------------------------------------------------------------------------------ archive validation (E)
def test_archive_header_parsing_and_version_rules():
    h = archive.parse_header(bf.TOC_OK)
    assert h["format"] == "CUSTOM" and h["toc entries"] == "41"
    assert archive.validate(h, 15, 15) == 41
    assert codes(archive.validate, {**h, "format": "TAR"}, 15) == "archive_not_custom_format"
    assert codes(archive.validate, {**h, "dumped from database version": "14.9"}, 15) == "archive_postgres_major_mismatch"
    assert codes(archive.validate, {**h, "dumped by pg_dump version": "16.1"}, 15) == "archive_made_by_newer_pg_dump"
    assert codes(archive.validate, h, 15, 14) == "manifest_archive_version_mismatch"
    assert codes(archive.validate, {k: v for k, v in h.items() if k != "toc entries"}, 15) == "archive_header_incomplete"
    assert codes(archive.validate, {}, 15) == "archive_not_custom_format"
    assert archive.parse_header("garbage that is not a header") == {}


def test_restore_refuses_an_invalid_archive_and_a_wrong_server_version(dest):
    dump = good(dest)
    runners = [bf.FakeRunner(toc_rc=1), bf.FakeRunner(toc="not an archive"), bf.FakeRunner(server_num=140009)]
    assert codes(restore_backup, runners[0], dump, "restore_x") == "archive_invalid"
    assert codes(restore_backup, runners[1], dump, "restore_x") == "archive_not_custom_format"
    assert codes(restore_backup, runners[2], dump, "restore_x") == "archive_postgres_major_mismatch"
    r = bf.FakeRunner(server_num=160001, toc=bf.TOC_OK.replace("15.17 (Debian 15.17-1.pgdg13+1)", "16.1"))
    assert codes(restore_backup, r, dump, "restore_x") == "manifest_archive_version_mismatch"
    for r in runners + [r]:
        assert not any(c.startswith(("sql:postgres:CREATE", "restore")) for c in r.calls)


# ------------------------------------------------------------------------------------------ restore flow (D, I)
def test_successful_restore_runs_every_post_restore_check(dest):
    dump = good(dest)
    r = bf.FakeRunner()
    res = restore_backup(r, dump, "restore_drill_1")
    assert res["status"] == "SUCCESS" and all(res["checks"].values())
    assert {"pg_restore_reported_no_errors", "connection_ok", "schemas", "migration_ledger", "table_row_counts", "sequence_state",
            "table_privileges", "schema_privileges", "database_privileges", "roles", "table_ownership", "constraints",
            "no_unexpected_schemas", "no_unexpected_databases", "expected_schemas_present"} <= set(res["checks"])
    assert r.created == {"restore_drill_1"} and r.dropped == []


def test_existing_target_database_is_refused_and_nothing_is_created_or_dropped(dest):
    dump = good(dest)
    r = bf.FakeRunner(existing_dbs=["restore_taken"])
    assert codes(restore_backup, r, dump, "restore_taken") == "target_database_exists"
    assert not any(c.startswith(("sql:postgres:CREATE", "sql:postgres:DROP", "restore")) for c in r.calls) and r.dropped == []


def test_missing_or_different_roles_refuse_before_creating_anything(dest):
    dump = good(dest)
    r = bf.FakeRunner(roles=[x for x in bf.ROLES if x["name"] != "anomaly_engine"])
    assert codes(restore_backup, r, dump, "restore_x") == "required_roles_missing" and not r.created
    changed = [dict(x, conn_limit=99) if x["name"] == "anomaly_loader" else x for x in bf.ROLES]
    assert codes(restore_backup, bf.FakeRunner(roles=changed), dump, "restore_x") == "role_attributes_mismatch"


def test_pg_restore_failure_drops_only_the_database_this_run_created(dest):
    dump = good(dest)
    r = bf.FakeRunner(restore=(1, 5))
    assert codes(restore_backup, r, dump, "restore_x") == "pg_restore_failed"
    assert r.dropped == ["restore_x"] and r.created == set()
    r2 = bf.FakeRunner(restore=(0, 2))                         # exit 0 but stderr noise still counts as "not clean"
    assert codes(restore_backup, r2, dump, "restore_y") == "pg_restore_failed"


@pytest.mark.parametrize("field,check", [("tables", "table_row_counts"), ("sequences", "sequence_state"),
                                         ("table_privileges", "table_privileges"), ("migrations", "migration_ledger"),
                                         ("schemas", "schemas"), ("roles", "roles"), ("table_owners", "table_ownership")])
def test_post_restore_verification_catches_each_kind_of_divergence_and_cleans_up(dest, field, check):
    dump = good(dest)
    bad = bf.sample_inventory()
    v = bad[field]
    if isinstance(v, dict):
        bad[field] = {**v, "extra.key": 1}
    elif field == "roles":
        bad[field] = v[:-1]
    else:
        bad[field] = v + (["V999"] if field == "migrations" else ["extra"])
    r = bf.FakeRunner(inv_after_restore=bad)
    with pytest.raises(RestoreFailed) as e:
        restore_backup(r, dump, "restore_x")
    assert e.value.code == "post_restore_verification_failed" and e.value.checks[check] is False
    assert r.dropped == ["restore_x"]


def test_unexpected_schema_or_database_after_restore_fails_verification(dest):
    dump = good(dest)
    bad = bf.sample_inventory()
    bad["schemas"] = sorted(bad["schemas"] + ["stray"])
    with pytest.raises(RestoreFailed) as e:
        restore_backup(bf.FakeRunner(inv_after_restore=bad), dump, "restore_x")
    assert e.value.checks["no_unexpected_schemas"] is False

    class Extra(bf.FakeRunner):
        def sql(self, db, sql):
            out = super().sql(db, sql)
            if sql == inventory.DATABASES_SQL and "restore_x" in self.created:
                return json.dumps(json.loads(out) + ["surprise_db"])
            return out
    with pytest.raises(RestoreFailed) as e2:
        restore_backup(Extra(), dump, "restore_x")
    assert e2.value.checks["no_unexpected_databases"] is False


def test_acl_replay_statements_follow_the_recorded_inventory_exactly():
    inv = bf.sample_inventory()
    assert acl_statements("restore_x", inv) == [
        'REVOKE ALL ON DATABASE "restore_x" FROM PUBLIC', 'GRANT CONNECT ON DATABASE "restore_x" TO "anomaly_engine"',
        'GRANT CONNECT, TEMPORARY ON DATABASE "restore_x" TO "anomaly_loader"']
    inv["public_database_privileges"] = "DEFAULT"
    assert not any("PUBLIC" in s for s in acl_statements("restore_x", inv))
    inv["public_database_privileges"] = "CONNECT,TEMPORARY"
    assert 'GRANT TEMPORARY ON DATABASE "restore_x" TO PUBLIC' in acl_statements("restore_x", inv)
    inv["database_privileges"] = {"anomaly_engine": "z"}
    assert codes(acl_statements, "restore_x", inv) == "acl_privilege_unknown"
    inv["database_privileges"] = {'bad"role': "c"}
    assert codes(acl_statements, "restore_x", inv) == "identifier_invalid"


# ------------------------------------------------------------------------------------------ logging + command safety (I)
def test_logs_and_errors_never_contain_secrets_or_tool_output(dest, caplog, monkeypatch):
    caplog.set_level(logging.DEBUG)
    monkeypatch.setenv("BACKUP_TEST_PG_PASSWORD", SECRET_MARK)
    dump = good(dest)
    with pytest.raises(RestoreFailed) as e:
        restore_backup(bf.FakeRunner(restore=(1, 9)), dump, "restore_x")
    blob = caplog.text + str(e.value) + repr(e.value.checks)
    assert SECRET_MARK not in blob and "PGPASSWORD" not in blob and "postgres://" not in blob.lower()


def test_cli_exit_codes_and_machine_readable_output_without_tracebacks(dest, capsys):
    dump = good(dest)
    assert cli_main(["verify", "--backup", str(dump)]) == 0
    assert json.loads(capsys.readouterr().out)["status"] == "VERIFIED"
    assert cli_main(["restore", "--backup", str(dump), "--container", "niramaya-anomaly-db", "--admin-user", "postgres",
                     "--target-db", "restore_x"]) == 2
    assert json.loads(capsys.readouterr().err) == {"status": "REFUSED", "code": "target_is_protected_container"}
    assert cli_main(["restore", "--backup", str(dump), "--container", "niramaya-backup-test-db", "--admin-user", "postgres",
                     "--target-db", "anomaly"]) == 2
    capsys.readouterr()
    manifest.manifest_path_for(dump).unlink()
    assert cli_main(["verify", "--backup", str(dump)]) == 2
    assert json.loads(capsys.readouterr().err)["code"] == "manifest_missing"
    assert cli_main(["backup", "--container", "c", "--db", "d", "--user", "u", "--dest", "relative"]) == 2
    assert "Traceback" not in capsys.readouterr().err


class _Stream:
    def read(self, n=-1):
        return b""

    def close(self):
        pass


class _Popen:
    calls: list = []

    def __init__(self, cmd, **kw):
        _Popen.calls.append((cmd, kw))
        self.stdout, self.stderr, self.stdin, self.returncode = _Stream(), _Stream(), None, 0

    def communicate(self, data=None):
        return b"", b""

    def wait(self):
        return 0


def test_docker_commands_forward_the_password_by_name_only_and_never_use_destructive_flags(monkeypatch, tmp_path):
    _Popen.calls = []
    monkeypatch.setattr(subprocess, "Popen", _Popen)
    monkeypatch.setenv("BACKUP_TEST_PG_PASSWORD", SECRET_MARK)
    monkeypatch.setenv("NIRAMAYA_DOCKER_CMD", "wsl -d Ubuntu-Docker -e docker")
    r = DockerRunner("niramaya-backup-test-db", "postgres", "BACKUP_TEST_PG_PASSWORD")
    f = tmp_path / "x.dump"
    f.write_bytes(b"x")
    r.restore_from("restore_x", f)
    r.toc(f)
    with open(tmp_path / "out", "wb") as out:
        r.dump_to("fixture_db", out)
    r.sql("postgres", "SELECT 1")
    assert len(_Popen.calls) == 4
    for cmd, kw in _Popen.calls:
        assert cmd[:6] == ["wsl", "-d", "Ubuntu-Docker", "-e", "docker", "exec"]
        assert SECRET_MARK not in " ".join(cmd) and "PGPASSWORD" in cmd
        assert kw["env"]["PGPASSWORD"] == SECRET_MARK and "PGPASSWORD" in kw["env"]["WSLENV"].split(":")
    restore_cmd = _Popen.calls[0][0]
    assert "--exit-on-error" in restore_cmd and "--single-transaction" in restore_cmd
    flat = " ".join(" ".join(c) for c, _ in _Popen.calls)
    assert not re.search(r"--clean|--create|--no-owner|--no-acl", flat)


def test_runner_refuses_when_the_named_password_variable_is_not_set(monkeypatch):
    monkeypatch.delenv("BACKUP_TEST_PG_PASSWORD", raising=False)
    r = DockerRunner("niramaya-backup-test-db", "postgres", "BACKUP_TEST_PG_PASSWORD", docker_cmd="docker")
    assert codes(r.sql, "postgres", "SELECT 1") == "password_env_not_set"


def test_inspect_uses_only_a_narrow_format_template(monkeypatch):
    seen = []

    class P:
        returncode = 0

        def __init__(self, cmd, **kw):
            seen.append(cmd)

        def communicate(self):
            return b'true|{"5432/tcp":[{"HostIp":"127.0.0.1","HostPort":"55435"}]}||net |proj|/niramaya-backup-test-db\n', b""
    monkeypatch.setattr(subprocess, "Popen", P)
    facts = DockerRunner("niramaya-backup-test-db", "postgres", docker_cmd="docker").inspect_target()
    assert facts == {"running": True, "ports": [55435], "volumes": [], "networks": ["net"], "project": "proj",
                     "name": "niramaya-backup-test-db"}
    assert seen[0][:3] == ["docker", "container", "inspect"] and "--format" in seen[0]


def test_backup_package_source_has_no_destructive_restore_options_and_no_protected_connection_details():
    pkg = Path(__file__).resolve().parent.parent / "backup"
    text = {f.name: f.read_text(encoding="utf-8") for f in pkg.glob("*.py")}
    allsrc = "\n".join(text.values())
    assert "--clean" not in allsrc and "--create" not in allsrc
    assert len(re.findall(r"DROP DATABASE", allsrc)) == 1 and "DROP DATABASE" in text["restore.py"]
    for name, src in text.items():
        if name != "safety.py":
            assert "55433" not in src and "niramaya_anomaly_pgdata" not in src and "niramaya-anomaly-db" not in src, name
    assert not re.search(r"niramaya-anomaly\.env|secrets[\\/]", allsrc, re.I)
    for bad in (r"\bprint\(.*(password|PGPASSWORD)", r"os\.environ\[[^]]*PASSWORD"):
        assert not re.search(bad, allsrc, re.I)
