"""Source TLS: `require` (the organisers' documented mode; encrypted, server NOT authenticated) is the default; `verify-full` is the only
other accepted mode and needs a trusted CA file. Plaintext and every other mode are refused. FABRICATED CA files only; nothing
connects anywhere (the psql used for the subprocess tests is tests/fake_psql.py)."""
import json
import logging
import os
import subprocess
import sys
from pathlib import Path

import pytest

import loader_fixtures as fx
import source_fakes as sf
from extract import build_queries as bq
from extract import loader as ld
from extract import source as src
from extract import source_guard as sg
from extract.pipeline import build_session
from extract.run_snapshot import main as cli_main
from extract.source import PsqlSourceTransport, SourceConfig, SourceError, SourceSession, explain, validate_ca_file

FAKE_PSQL = Path(__file__).resolve().parent / "fake_psql.py"
SCOPE = bq.Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9)
BODY = "ZQXCERTBODY-4471"                                           # a marker inside fabricated files: must never be echoed
BASE = {"SRC_PGHOST": "hcm-source.zqxhost.example", "SRC_PGDATABASE": "zqxdatabase", "SRC_PGUSER": "zqxreader",
        "SRC_PGPASSWORD": "zqx-source-password-5521"}
REQUIRE = dict(BASE)                                              # default mode
VERIFY = {**BASE, "SRC_PGSSLMODE": "verify-full", "SRC_PGSSLROOTCERT": sf.FAKE_CA}
PEM = f"-----BEGIN CERTIFICATE-----\n{BODY}\n-----END CERTIFICATE-----\n"
NOT_A_KEY = "-----BEGIN {0}-----\nZQXKEYBODY\n-----END {0}-----\n".format("PRIVATE " + "KEY")   # split, so secret scanners do not take it for one
DEST = "postgresql://anomaly_loader@127.0.0.1:55433/anomaly"
CLI = ["--project-id", fx.P1, "--from-date", "2025-01-01", "--to-date", "2025-01-08", "--execute"]


def code(fn, *a, **k):
    with pytest.raises(SourceError) as e:
        fn(*a, **k)
    return e.value.code


@pytest.fixture
def ca(tmp_path):
    p = tmp_path / "ca.pem"
    p.write_text(PEM, encoding="ascii")
    return str(p)


# ------------------------------------------------------------------------------------------------ modes
def test_require_is_the_default_and_it_needs_no_ca_file():
    cfg = SourceConfig.from_env(REQUIRE)
    assert cfg.sslmode == "require" == src.DEFAULT_TLS_MODE and cfg.sslrootcert == ""
    assert SourceConfig.from_env({**REQUIRE, "SRC_PGSSLMODE": "require"}).sslmode == "require"
    assert src.TLS_MODES == ("require", "verify-full")


@pytest.mark.parametrize("mode", ["disable", "allow", "prefer", "verify-ca", "", "REQUIRE", "Verify-Full", "none", "require ",
                                  " verify-full", "require;disable", "verify-full\n"])
def test_plaintext_and_every_other_mode_is_refused_whatever_else_is_configured(mode):
    assert code(SourceConfig.from_env, {**VERIFY, "SRC_PGSSLMODE": mode}) == "source_tls_required"
    assert code(SourceConfig.from_env, {**REQUIRE, "SRC_PGSSLMODE": mode}) == "source_tls_required"


def test_there_is_no_override_flag_or_alternative_constructor_for_weaker_modes():
    assert not any(n in src.__dict__ for n in ("ALLOW_INSECURE", "INSECURE", "TLS_OVERRIDE"))
    assert code(build_session, SCOPE, {**REQUIRE, "SRC_PGSSLMODE": "prefer"}) == "source_tls_required"
    assert code(build_session, SCOPE, {**REQUIRE, "SRC_PGSSLMODE": "disable", "SRC_PGSSLROOTCERT": sf.FAKE_CA}) == "source_tls_required"


# ------------------------------------------------------------------------------------------------ require: the CA is not used at all
def test_under_require_a_configured_ca_is_neither_validated_nor_passed_on():
    cfg = SourceConfig.from_env({**REQUIRE, "SRC_PGSSLROOTCERT": "/does/not/exist/anything.pem"})      # not even looked at
    assert cfg.sslmode == "require" and cfg.sslrootcert == ""
    assert "PGSSLROOTCERT" not in cfg.libpq_env() and cfg.libpq_env()["PGSSLMODE"] == "require"
    cfg2 = SourceConfig.from_env({**REQUIRE, "SRC_PGSSLROOTCERT": sf.FAKE_CA})
    assert cfg2.sslrootcert == "" and "PGSSLROOTCERT" not in cfg2.libpq_env()


def launched_env(monkeypatch, cfg):
    """The exact environment the source psql would get, captured at Popen without starting anything."""
    seen = {}

    class P:
        stdin = stdout = stderr = None

        def __init__(self, args, **kw):
            seen["env"], seen["args"] = kw["env"], args
            raise OSError("not started in this test")
    monkeypatch.setattr(subprocess, "Popen", P)
    t = PsqlSourceTransport(cfg, SCOPE.psql_variables(), psql_cmd=("psql",))
    assert code(t.start) == "source_client_unavailable"
    return seen["env"], seen["args"]


def test_the_require_launch_environment_sets_the_mode_and_never_a_root_certificate(monkeypatch):
    for k, v in (("PGSSLMODE", "disable"), ("PGSSLROOTCERT", "/ambient/other-ca.pem"), ("SRC_PGSSLROOTCERT", sf.FAKE_CA),
                 ("PGSSLCERT", "/ambient/client.crt"), ("PGSSLKEY", "/ambient/client.key"), ("PGSSLCRL", "/ambient/crl.pem"),
                 ("PGSERVICE", "ambient"), ("PGPASSFILE", "/ambient/.pgpass"), ("SRC_PGSSLMODE", "verify-full")):
        monkeypatch.setenv(k, v)
    env, args = launched_env(monkeypatch, SourceConfig.from_env({**REQUIRE, "SRC_PGSSLROOTCERT": sf.FAKE_CA}))
    assert env["PGSSLMODE"] == "require" == sg.session_env()["PGSSLMODE"]
    for gone in ("PGSSLROOTCERT", "PGSSLCERT", "PGSSLKEY", "PGSSLCRL", "PGSERVICE", "PGPASSFILE", "SRC_PGSSLMODE", "SRC_PGSSLROOTCERT"):
        assert gone not in env, gone
    assert sf.FAKE_CA not in " ".join(args) and BASE["SRC_PGPASSWORD"] not in " ".join(args)


# ------------------------------------------------------------------------------------------------ verify-full: CA required and validated
def test_verify_full_without_a_ca_setting_fails_closed_with_a_non_sensitive_explanation():
    env = {k: v for k, v in VERIFY.items() if k != "SRC_PGSSLROOTCERT"}
    assert code(SourceConfig.from_env, env) == "source_tls_ca_certificate_missing"
    for blank in ("", "   ", "\t"):
        assert code(SourceConfig.from_env, {**env, "SRC_PGSSLROOTCERT": blank}) == "source_tls_ca_certificate_missing"
    text = explain("source_tls_ca_certificate_missing")
    assert "verified TLS cannot be established" in text and "verify-full" in text and "SRC_PGSSLROOTCERT" in text
    assert not any(s in text for s in (BASE["SRC_PGHOST"], BASE["SRC_PGPASSWORD"], sf.FAKE_CA))


@pytest.mark.parametrize("path", ["relative/ca.pem", "ca.pem", "~/ca.pem", "system", "./ca.pem", "../ca.pem",
                                  "/abs/with\nnewline.pem", "/abs/with\rcr.pem", "/abs/nul\x00byte.pem", " " + "/abs/leading.pem",
                                  "/abs/trailing.pem ", "/" + "a" * 1100])
def test_invalid_ca_path_shapes_are_refused_before_the_filesystem_is_even_consulted(path):
    assert code(SourceConfig.from_env, {**VERIFY, "SRC_PGSSLROOTCERT": path}) == "source_tls_ca_certificate_invalid"


def test_a_path_that_does_not_exist_or_is_not_a_file_is_unreadable(tmp_path):
    assert code(validate_ca_file, str(tmp_path / "nope.pem")) == "source_tls_ca_certificate_unreadable"
    assert code(validate_ca_file, str(tmp_path)) == "source_tls_ca_certificate_unreadable"                 # a directory
    assert code(SourceConfig.from_env, {**VERIFY, "SRC_PGSSLROOTCERT": str(tmp_path / "nope.pem")}) == "source_tls_ca_certificate_unreadable"


@pytest.mark.parametrize("content", [b"", b"just text, not a certificate", b"-----BEGIN CERTIFICATE-----\nno end marker\n",
                                     b"\x00\x01\x02 binary", ("x" * (src.CA_MAX_BYTES + 10)).encode()])
def test_a_file_that_is_not_a_pem_certificate_is_refused(tmp_path, content):
    p = tmp_path / "bad.pem"
    p.write_bytes(content)
    assert code(validate_ca_file, str(p)) == "source_tls_ca_certificate_invalid"


def test_a_certificate_file_over_the_size_limit_is_refused_even_if_it_looks_like_a_certificate(tmp_path):
    p = tmp_path / "huge.pem"
    p.write_text(PEM + "A" * src.CA_MAX_BYTES, encoding="ascii")
    assert code(validate_ca_file, str(p)) == "source_tls_ca_certificate_invalid"
    p.write_text(PEM, encoding="ascii")
    assert validate_ca_file(str(p)) == str(p)                                 # ...while the same certificate alone is fine


def test_an_os_error_while_reading_the_ca_is_reported_by_code_only(tmp_path, monkeypatch):
    p = tmp_path / "ca.pem"
    p.write_text(PEM)
    real_open = open

    def boom(f, *a, **k):
        if str(f) == str(p):
            raise PermissionError(13, f"denied {p} {BODY}")
        return real_open(f, *a, **k)
    monkeypatch.setattr("builtins.open", boom)
    with pytest.raises(SourceError) as e:
        validate_ca_file(str(p))
    assert e.value.code == "source_tls_ca_certificate_unreadable" == str(e.value)
    assert str(p) not in repr(e.value) and BODY not in repr(e.value) and e.value.__cause__ is None


def test_a_private_key_file_is_refused_even_if_it_also_contains_a_certificate(tmp_path):
    p = tmp_path / "bundle.pem"
    p.write_text(PEM + NOT_A_KEY, encoding="ascii")
    assert code(validate_ca_file, str(p)) == "source_tls_ca_certificate_invalid"


@pytest.mark.skipif(os.name == "nt", reason="POSIX permission bits")
def test_an_unreadable_file_is_refused(tmp_path):
    p = tmp_path / "locked.pem"
    p.write_text(PEM)
    p.chmod(0)
    try:
        if os.access(p, os.R_OK):
            pytest.skip("running as a user that ignores permission bits")
        assert code(validate_ca_file, str(p)) == "source_tls_ca_certificate_unreadable"
    finally:
        p.chmod(0o600)


def test_a_valid_configured_ca_path_is_accepted_under_verify_full_and_carried_into_the_libpq_environment(ca):
    cfg = SourceConfig.from_env({**VERIFY, "SRC_PGSSLROOTCERT": ca})
    assert cfg.sslmode == "verify-full" and cfg.sslrootcert == ca
    e = cfg.libpq_env()
    assert e["PGSSLMODE"] == "verify-full" and e["PGSSLROOTCERT"] == ca


def test_the_verify_full_launch_environment_uses_the_configured_ca_whatever_is_ambient(monkeypatch, ca):
    for k, v in (("PGSSLMODE", "disable"), ("PGSSLROOTCERT", "/ambient/other-ca.pem"), ("PGSSLCERT", "/ambient/client.crt"),
                 ("PGSSLKEY", "/ambient/client.key"), ("SRC_PGSSLROOTCERT", "/ambient/src-ca.pem")):
        monkeypatch.setenv(k, v)
    env, args = launched_env(monkeypatch, SourceConfig.from_env({**VERIFY, "SRC_PGSSLROOTCERT": ca}))
    assert env["PGSSLMODE"] == "verify-full" and env["PGSSLROOTCERT"] == ca
    assert "PGSSLCERT" not in env and "PGSSLKEY" not in env and "SRC_PGSSLROOTCERT" not in env
    assert ca not in " ".join(args)


def test_the_ca_file_is_checked_again_immediately_before_a_verify_full_psql_starts(monkeypatch, tmp_path):
    p = tmp_path / "ca.pem"
    p.write_text(PEM)
    cfg = SourceConfig.from_env({**VERIFY, "SRC_PGSSLROOTCERT": str(p)})
    started = []
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: started.append(1))
    p.unlink()                                                       # the file disappears after the configuration was read
    t = PsqlSourceTransport(cfg, SCOPE.psql_variables())
    assert code(t.start) == "source_tls_ca_certificate_unreadable" and started == []
    p.write_text("not a certificate any more")
    assert code(t.start) == "source_tls_ca_certificate_invalid" and started == []


def test_a_hand_built_config_cannot_downgrade_or_skip_the_ca_at_launch(monkeypatch):
    started = []
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: started.append(1))
    for mode in ("disable", "allow", "prefer", "verify-ca", "", "REQUIRE"):
        weak = SourceConfig("h.example", 5432, "d", "u", "p", sslmode=mode)             # bypasses from_env on purpose
        assert code(PsqlSourceTransport(weak, SCOPE.psql_variables()).start) == "source_tls_required"
    no_ca = SourceConfig("h.example", 5432, "d", "u", "p", sslmode="verify-full")        # verify-full without a CA
    assert code(PsqlSourceTransport(no_ca, SCOPE.psql_variables()).start) == "source_tls_ca_certificate_missing"
    assert started == []


# ------------------------------------------------------------------------------------------------ the manifest says what really happened
def session_for(env):
    fake = sf.FakeSource()
    return SourceSession(SCOPE, SourceConfig.from_env(env), transport_factory=sf.factory_for(fake)), fake


def test_the_manifest_distinguishes_encrypted_only_from_verified():
    s, _ = session_for(REQUIRE)
    s.start()
    meta = s.extraction_meta()
    assert meta["tls"] is True and meta["tls_mode"] == "require" and meta["tls_verification"] == "encrypted_only"
    s2, _ = session_for(VERIFY)
    s2.start()
    meta2 = s2.extraction_meta()
    assert meta2["tls_mode"] == "verify-full" and meta2["tls_verification"] == "verified"
    assert src.TLS_VERIFICATION == {"require": "encrypted_only", "verify-full": "verified"}


def test_a_configured_ca_under_require_cannot_make_the_manifest_claim_verified():
    s, _ = session_for({**REQUIRE, "SRC_PGSSLROOTCERT": sf.FAKE_CA})
    s.start()
    assert s.extraction_meta()["tls_verification"] == "encrypted_only"


def test_the_manifest_carries_the_tls_labels_through_the_loader():
    s, _ = session_for(REQUIRE)
    s.start()
    clean = ld.clean_extraction(s.extraction_meta())
    assert clean["tls_verification"] == "encrypted_only" and clean["tls_mode"] == "require"


# ------------------------------------------------------------------------------------------------ real subprocess plumbing
@pytest.fixture
def psql(tmp_path, monkeypatch):
    def configure():
        (tmp_path / "scn.json").write_text(json.dumps({"state": dict(sf.GOOD_STATE), "tables": sf.fixture_lines()}))
        monkeypatch.setenv("FAKE_PSQL_SCENARIO", str(tmp_path / "scn.json"))
        monkeypatch.setenv("FAKE_PSQL_REPORT", str(tmp_path / "report.json"))
    configure.report = lambda: json.loads((tmp_path / "report.json").read_text())
    return configure


def run_real(psql, cfg):
    psql()
    s = SourceSession(SCOPE, cfg, transport_factory=lambda c, v: PsqlSourceTransport(c, v, psql_cmd=(sys.executable, str(FAKE_PSQL))))
    for it in s.tables().values():
        list(it)
    s.close()
    return psql.report()["env"]


def test_the_real_transport_passes_the_mode_and_for_verify_full_only_the_ca_to_the_child(psql, monkeypatch, ca):
    monkeypatch.setenv("PGSSLMODE", "disable")
    monkeypatch.setenv("PGSSLROOTCERT", "/ambient/other.pem")
    monkeypatch.setenv("DEST_PGURL", "postgresql://anomaly_loader@dest.zqxhost.example:5432/anomaly")
    rep = run_real(psql, SourceConfig.from_env(REQUIRE))
    assert rep["PGSSLMODE"] == "require" and "PGSSLROOTCERT" not in rep
    assert "DEST_PGURL" not in rep and "dest.zqxhost" not in json.dumps(rep)               # the destination is not the source's business
    rep2 = run_real(psql, SourceConfig.from_env({**VERIFY, "SRC_PGSSLROOTCERT": ca}))
    assert rep2["PGSSLMODE"] == "verify-full" and rep2["PGSSLROOTCERT"] == ca


# ------------------------------------------------------------------------------------------------ isolation, both directions
def test_source_tls_and_credential_variables_never_reach_the_destination_psql(monkeypatch, ca):
    seen = {}

    class P:
        stdin = stdout = stderr = None

        def __init__(self, args, **kw):
            seen["env"] = kw["env"]
    monkeypatch.setattr(subprocess, "Popen", P)
    for k, v in (("SRC_PGSSLROOTCERT", ca), ("SRC_PGSSLMODE", "verify-full"), ("SRC_PGPASSWORD", BASE["SRC_PGPASSWORD"]),
                 ("SRC_PGHOST", BASE["SRC_PGHOST"]), ("SRC_PGUSER", "zqxreader"), ("PSEUDONYM_KEY", "ab" * 32),
                 ("PGPASSWORD", "destination-own")):
        monkeypatch.setenv(k, v)
    ld.PsqlTransport(DEST).start()
    env = seen["env"]
    assert not [k for k in env if k.startswith(("SRC_PG", "PSEUDONYM_KEY"))]
    assert ca not in env.values() and BASE["SRC_PGHOST"] not in env.values() and BASE["SRC_PGPASSWORD"] not in env.values()
    assert env["PGPASSWORD"] == "destination-own"                              # the destination's own settings are untouched


def test_the_destination_url_and_key_never_reach_the_source_psql(monkeypatch, ca):
    for k, v in (("DEST_PGURL", "postgresql://anomaly_loader@dest.example:5432/anomaly"), ("PSEUDONYM_KEY", "ab" * 32),
                 ("PSEUDONYM_KEY_FILE", "/ambient/key"), ("PGPASSWORD", "destination-own")):
        monkeypatch.setenv(k, v)
    for cfg in (SourceConfig.from_env(REQUIRE), SourceConfig.from_env({**VERIFY, "SRC_PGSSLROOTCERT": ca})):
        env, _ = launched_env(monkeypatch, cfg)
        assert not [k for k in env if k.startswith(("DEST_PG", "PSEUDONYM_KEY", "SRC_PG"))]
        assert env["PGPASSWORD"] == BASE["SRC_PGPASSWORD"] != "destination-own"


# ------------------------------------------------------------------------------------------------ nothing sensitive in output
def test_no_error_log_repr_or_cli_output_contains_the_ca_path_its_content_or_credentials(tmp_path, capsys, caplog):
    caplog.set_level(logging.DEBUG)
    key = tmp_path / "key.pem"
    key.write_text(PEM + NOT_A_KEY)
    secrets = [str(key), BODY, "ZQXKEYBODY", BASE["SRC_PGHOST"], BASE["SRC_PGPASSWORD"], BASE["SRC_PGUSER"]]
    outputs = []
    for env in ({**VERIFY, "SRC_PGSSLROOTCERT": str(key)}, {**VERIFY, "SRC_PGSSLROOTCERT": str(tmp_path / "gone.pem")},
                {**VERIFY, "SRC_PGSSLROOTCERT": "relative.pem"}, {**REQUIRE, "SRC_PGSSLMODE": "prefer"},
                {k: v for k, v in VERIFY.items() if k != "SRC_PGSSLROOTCERT"}):
        with pytest.raises(SourceError) as e:
            SourceConfig.from_env(env)
        outputs += [str(e.value), repr(e.value), e.value.code, repr(e.value.args), str(e.value.__cause__), str(e.value.__context__)]
        assert e.value.__cause__ is None
    for good in (SourceConfig.from_env(REQUIRE), SourceConfig.from_env(VERIFY)):
        outputs += [repr(good), str(good), f"{good}", f"{[good]}"]
    for env in ({**VERIFY, "SRC_PGSSLROOTCERT": str(key)}, {**REQUIRE, "SRC_PGSSLMODE": "prefer"},
                {k: v for k, v in VERIFY.items() if k != "SRC_PGSSLROOTCERT"}):
        rc = cli_main(CLI, env={**env, "PSEUDONYM_KEY": "ab" * 32, "DEST_PGURL": DEST}, loader_factory=lambda e: object())
        assert rc == 2
    cap = capsys.readouterr()
    outputs += [cap.out, cap.err, caplog.text]
    for text in outputs:
        for s in secrets:
            assert s not in text, s
    assert '"REFUSED"' in cap.err and "cannot be established" in cap.err


@pytest.mark.parametrize("env,expected", [
    ({k: v for k, v in VERIFY.items() if k != "SRC_PGSSLROOTCERT"}, "source_tls_ca_certificate_missing"),
    ({**VERIFY, "SRC_PGSSLROOTCERT": "relative.pem"}, "source_tls_ca_certificate_invalid"),
    ({**REQUIRE, "SRC_PGSSLMODE": "prefer"}, "source_tls_required"),
    ({**REQUIRE, "SRC_PGSSLMODE": "disable"}, "source_tls_required"),
])
def test_the_cli_refuses_with_exit_2_and_a_fixed_message_before_any_connection(capsys, env, expected):
    rc = cli_main(CLI, env={**env, "PSEUDONYM_KEY": "ab" * 32, "DEST_PGURL": DEST}, loader_factory=lambda e: object())
    out = json.loads(capsys.readouterr().err)
    assert rc == 2 and out["status"] == "REFUSED" and out["code"] == expected and out["message"] == explain(expected)


def test_every_tls_refusal_code_has_a_fixed_explanation_and_is_classified_as_a_refusal():
    codes = ("source_tls_required", "source_tls_ca_certificate_missing", "source_tls_ca_certificate_unreadable",
             "source_tls_ca_certificate_invalid")
    assert set(src.TLS_EXPLANATIONS) == set(codes)
    assert all("cannot be established" in explain(c) for c in codes)
    assert explain("source_sqlstate_57014") is None
