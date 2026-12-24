"""Stage 2C regression tests that need NO database (a scripted destination captures every byte the loader would send):
  1. unsupported C0 controls (U+001A above all) are quarantined with a fixed reason and can never reach psql's stdin
  2. a process exit code is not proof of commit: the post-COMMIT acknowledgement is required
  3. `key_fingerprint_mismatch` is a REFUSAL (exit 2): no source connection, no destination write, sanitised output
  4. the documented V004 invocation is atomic (README) -- the database proof is in test_stage2c_real_pg.py
The real-PostgreSQL counterparts (actual psql on Windows) are in test_stage2c_real_pg.py."""
import copy
import io
import json
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

import loader_fixtures as fx
import source_fakes as sf
from extract import allowlist as al
from extract import loader as ld
from extract.run_snapshot import main as cli_main
from extract.source import SourceConfig, SourceSession
from extract.transform import QuarantineRow
from test_loader_unit import ALLOW, CONN, KEY, SCOPE, Fake, all_text, factory, loader
from test_pipeline import ENV as PIPE_ENV
from test_pipeline import SECRETS

ROOT = Path(__file__).resolve().parent.parent
UNSUPPORTED = [chr(c) for c in (*range(0x01, 0x09), 0x0B, 0x0C, *range(0x0E, 0x20))]       # includes U+001A
SUPPORTED_WHITESPACE = ["\t", "\n", "\r", "\r\n", "a\tb\nc\rd"]
# text columns that are stored as-is (not pseudonymised) -> where a control character would travel to psql
PLAIN_TEXT = [(t.name, c.target) for t in ALLOW.tables.values() for c in t.columns
              if c.type == "text" and not c.transform and c.name != t.pk and c.name not in
              {x.type_column for x in t.columns if x.type_column}]


def stored_text_columns():
    return PLAIN_TEXT


# ---------------------------------------------------------------------------------------------- 1. control characters
@pytest.mark.parametrize("ch", UNSUPPORTED, ids=lambda c: f"U+{ord(c):04X}")
def test_every_unsupported_c0_control_is_quarantined_with_a_fixed_reason_and_never_altered(ch):
    t = ALLOW.tables["project_address"]
    row = {"id": "PA-1", "projectid": fx.P1, "boundary": f"a{ch}b", "boundarytype": "VILLAGE"}
    with pytest.raises(QuarantineRow) as e:
        ld.validate_row(t, row)
    assert e.value.reason == "project_address.boundary:control_char" and ch not in e.value.reason
    assert row["boundary"] == f"a{ch}b"                                    # not stripped, replaced or "repaired"


@pytest.mark.parametrize("text", SUPPORTED_WHITESPACE + ["\x7f", "ünï–✓ दिल 🙂", "back\\slash", "\\N", "\\.", "'quote\""])
def test_supported_text_is_accepted_and_survives_copy_encoding(text):
    t = ALLOW.tables["project_address"]
    ld.validate_row(t, {"id": "PA-1", "projectid": fx.P1, "boundary": text, "boundarytype": "VILLAGE"})
    enc = ld.copy_field(text)
    assert "\t" not in enc and "\n" not in enc and "\r" not in enc          # tabs/newlines/CR travel only as COPY escapes
    # the encoding is reversible by PostgreSQL's COPY rules
    dec = re.sub(r"\\(.)", lambda m: {"t": "\t", "n": "\n", "r": "\r", "\\": "\\"}[m.group(1)], enc)
    assert dec == text


def test_nul_keeps_its_existing_reason_code():
    t = ALLOW.tables["project_address"]
    with pytest.raises(QuarantineRow) as e:
        ld.validate_row(t, {"id": "PA-1", "projectid": fx.P1, "boundary": "a\x00b", "boundarytype": "x"})
    assert e.value.reason == "project_address.boundary:bad_type"


def test_json_details_can_never_carry_a_raw_control_byte_to_psql():
    enc = ld.copy_field({"deliveryStrategy": "a\x1ab\x01c"})
    assert "\x1a" not in enc and "\x01" not in enc and "\\u001a" in enc.lower().replace("\\\\", "\\")


@pytest.mark.parametrize("table,col", stored_text_columns(), ids=lambda v: v if isinstance(v, str) else None)
@pytest.mark.parametrize("which", ["first", "last"])
def test_u001a_in_any_stored_text_column_quarantines_that_row_only_and_the_batch_still_commits(table, col, which):
    d = fx.rows()
    idx = 0 if which == "first" else -1
    if table == "stock":                                                    # stock rows are subject to the side policy afterwards
        idx = 0
    d[table][idx][col] = "damaged\x1atext"
    f = factory()
    m = loader(f).load(d, SCOPE)
    script_bytes = all_text(f).encode("utf-8")
    assert b"\x1a" not in script_bytes and b"damaged" not in script_bytes   # the value never left the process, not even partly
    st = m["tables"][table]
    assert st["quarantined_rows"] == 1 and st["quarantine_by_reason"] == {f"{table}.{col}:control_char": 1}
    assert st["accepted_rows"] + st["excluded_rows"] == st["received"] - 1  # every other row is accounted for
    assert f.made[1].script.rstrip().endswith("AND status = 'COMPLETE';")   # and the batch was still committed and acknowledged


def test_the_quarantine_report_contains_a_reason_code_and_a_count_but_no_value():
    d = fx.rows()
    d["project_address"][0]["boundary"] = "ZQX-secret\x1apart"
    f = factory()
    m = loader(f).load(d, SCOPE)
    assert "zqx" not in json.dumps(m).lower() and "zqx-secret" not in all_text(f).lower()


# ---------------------------------------------------------------------------------------------- backstop at the egress
def test_the_egress_refuses_the_windows_end_of_file_byte_whatever_the_validator_decided(monkeypatch):
    monkeypatch.setattr(ld, "validate_row", lambda table, row: None)       # simulate a validator regression
    d = fx.rows()
    d["project_address"][-1]["boundary"] = "x\x1ay"
    f = factory()
    with pytest.raises(ld.LoaderError) as e:
        loader(f).load(d, SCOPE)
    assert e.value.code == "unsupported_control_character"
    main = f.made[1]
    assert main.aborted and b"\x1a" not in b"".join(main.chunks) and "COMMIT;" not in main.script
    assert "failed:unsupported_control_character" in f.made[2].script       # the audit row records the aggregate reason


def test_psql_transport_send_refuses_it_too_and_writes_nothing():
    t = ld.PsqlTransport("postgresql://u@127.0.0.1:1/db")
    sink = io.BytesIO()
    t.proc = SimpleNamespace(stdin=sink)
    with pytest.raises(ld.LoaderError) as e:
        t.send(b"COPY x FROM STDIN;\nab\x1acd\n")
    assert e.value.code == "unsupported_control_character" and sink.getvalue() == b""
    t.send(b"ok\n")
    assert sink.getvalue() == b"ok\n"


# ---------------------------------------------------------------------------------------------- 2. commit acknowledgement
def test_exit_code_zero_without_the_acknowledgement_is_not_a_success():
    made = []

    def f():
        t = Fake(out="0\n" if not made else '{"project":{"inserted":2,"updated":0}}\n{}\n', ack=bool(False))
        made.append(t)
        return t
    with pytest.raises(ld.LoaderError) as e:
        ld.Loader(CONN, KEY, transport_factory=f).load(fx.rows(), SCOPE)
    assert e.value.code == "commit_unacknowledged"
    assert made[1].aborted
    assert "failed:commit_unacknowledged" in made[2].script                # recorded as FAILED (best effort), never as COMPLETE
    assert "COMPLETE" not in made[2].script


def test_an_acknowledgement_for_another_batch_or_with_other_text_does_not_count():
    for bogus in ("NMT-COMMITTED 00000000-0000-0000-0000-000000000000 COMPLETE\n", "NMT-COMMITTED x COMPLETE\n", "COMMITTED\n",
                  "NMT-COMMITTED   RUNNING\n"):
        made = []

        def f():
            t = Fake(out="0\n" if not made else '{"project":{"inserted":2,"updated":0}}\n{}\n' + bogus, ack=False)
            made.append(t)
            return t
        with pytest.raises(ld.LoaderError) as e:
            ld.Loader(CONN, KEY, transport_factory=f).load(fx.rows(), SCOPE)
        assert e.value.code == "commit_unacknowledged", bogus


def test_the_acknowledgement_is_requested_only_after_commit_and_proves_the_row_is_complete():
    f = factory()
    m = loader(f).load(fx.rows(), SCOPE)
    script = f.made[1].script
    tail = script[script.index("COMMIT;"):]
    assert tail.count("SELECT") == 1 and "status = 'COMPLETE'" in tail and ld.ACK_PREFIX in tail
    assert m["batch_id"] in tail and ld.ack_line(m["batch_id"]) not in script      # the marker is OUTPUT of the query, not literal text


def test_the_manifest_is_not_polluted_by_the_acknowledgement_line():
    m = loader(factory()).load(fx.rows(), SCOPE)
    assert m["row_counts"] == {"project": {"inserted": 2, "updated": 0}} and m["orphan_report"] == {}


# ---------------------------------------------------------------------------------------------- 3. key mismatch -> REFUSED
def test_a_key_mismatch_is_a_refusal_exit_2_with_no_source_contact_no_write_and_sanitised_output(capsys):
    src = sf.FakeSource()
    made = []

    def f():
        t = Fake(out="1\n")                                                  # the pre-check answers: key conflict
        made.append(t)
        return t
    rc = cli_main(["--project-id", fx.P1, "--from-date", "2025-01-01", "--to-date", "2025-01-08", "--execute"], env=PIPE_ENV,
                  loader_factory=lambda env: ld.Loader(CONN, KEY, transport_factory=f),
                  session_factory=lambda scope, env, **kw: SourceSession(scope, SourceConfig.from_env(env),
                                                                         transport_factory=sf.factory_for(src)))
    cap = capsys.readouterr()
    assert rc == 2
    assert json.loads(cap.err) == {"status": "REFUSED", "code": "key_fingerprint_mismatch"} and cap.out == ""
    assert not src.started and src.sent == []                                # no source connection of any kind
    assert len(made) == 1                                                    # only the read-only pre-check ran against the destination
    sent = made[0].script
    assert not re.search(r"\b(BEGIN|COPY|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|COMMIT)\b", sent) and "import_batch (" not in sent
    for secret in SECRETS:
        assert secret not in cap.err and secret not in cap.out


def test_other_loader_failures_are_still_failures_not_refusals(capsys):
    def f():
        return Fake(out="0\n", rc=3, err="ERROR:  23505: x")
    rc = cli_main(["--project-id", fx.P1, "--from-date", "2025-01-01", "--to-date", "2025-01-08", "--execute"], env=PIPE_ENV,
                  loader_factory=lambda env: ld.Loader(CONN, KEY, transport_factory=f),
                  session_factory=lambda scope, env, **kw: SourceSession(scope, SourceConfig.from_env(env),
                                                                         transport_factory=sf.factory_for(sf.FakeSource())))
    assert rc == 3 and json.loads(capsys.readouterr().err)["status"] == "FAILED"


# ---------------------------------------------------------------------------------------------- 4. documented invocation
def test_the_runbook_documents_the_single_transaction_invocation_and_no_other_migration_form():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    lines = [l for l in readme.splitlines() if "docker exec -i" in l and "anomaly_admin" in l and "sql/V00" in l]
    assert len(lines) == 1
    cmd = lines[0]
    assert "-v ON_ERROR_STOP=1 --single-transaction -f - <" in cmd           # `-f -` reads stdin; the flag needs -f/-c to take effect
    assert "ledger" in readme.lower() and "only the versions missing" in readme
