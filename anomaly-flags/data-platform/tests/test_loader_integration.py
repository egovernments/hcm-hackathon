"""Loader tests against a DISPOSABLE PostgreSQL (127.0.0.1:55434 only; guarded). Fabricated fixture rows only. The loader
session runs as role anomaly_loader (SET ROLE), so these also prove the loader works with least privilege.
SKIPPED without NIRAMAYA_TEST_PG_URL / NIRAMAYA_TEST_PG_DISPOSABLE=yes. Never run against the persistent database."""
import copy
import json
import logging
import re

import pytest

import loader_fixtures as fx
from extract import loader as ld
from extract.build_queries import Scope
from extract.pseudonym import key_fingerprint, pseudonymize_beneficiary, pseudonymize_worker
from pg_helpers import ENABLED, SKIP_REASON, db, dump_everything, psql, q, target  # noqa: F401 (db is a fixture)

pytestmark = pytest.mark.skipif(not ENABLED, reason=SKIP_REASON)
KEY = bytes(range(1, 33))
OTHER = bytes(range(2, 34))
SCOPE = Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9)


def L(db, key=KEY, **kw):
    return ld.Loader(target(db), key, **kw)


def count(db, table, where="true"):
    return int(q(db, f"SELECT count(*) FROM src.{table} WHERE {where}")[0])


def test_first_load_stores_every_table_under_the_loader_role_and_records_a_complete_batch(db):
    m = L(db).load(fx.rows(), scope=SCOPE, note="fixture load")
    assert {t: count(db, t) for t in ("project", "project_address", "project_target", "project_staff", "project_beneficiary",
                                      "project_task", "task_resource", "stock")} == {
        "project": 2, "project_address": 3, "project_target": 1, "project_staff": 2, "project_beneficiary": 3,
        "project_task": 4, "task_resource": 4, "stock": 2}
    b = q(db, "SELECT status, scope_project_ids::text, from_ms, max_rows, pseudonym_key_fp, finished_at IS NOT NULL, note "
              "FROM src.import_batch")[0].split("|")
    assert b[0] == "COMPLETE" and b[1] == "{PRJ-0001,PRJ-0002}" and int(b[2]) == fx.T0 and b[4] == key_fingerprint(KEY)
    assert b[5] == "t" and b[6] == "fixture load"
    assert json.loads(q(db, "SELECT manifest::text FROM src.import_batch")[0])["batch_id"] == m["batch_id"]
    assert m["row_counts"]["project_task"] == {"inserted": 4, "updated": 0}
    assert count(db, "project_task", f"_batch_id = '{m['batch_id']}'") == 4
    # the engine role can read what the loader wrote, and still cannot write it
    assert q(db, "SELECT count(*) FROM src.project_task", role="anomaly_engine") == ["4"]


def test_repeat_import_is_idempotent_no_duplicates_and_equal_checksums(db):
    m1 = L(db).load(fx.rows(), scope=SCOPE)
    before = q(db, "SELECT id, status, createdby_pseudo FROM src.project_task ORDER BY id")
    m2 = L(db).load(fx.rows(), scope=SCOPE)
    assert m1["batch_id"] != m2["batch_id"]
    for t in ("project", "project_address", "project_task", "task_resource", "stock", "project_beneficiary"):
        assert count(db, t) == m1["tables"][t]["distinct_ids"], t
        assert m1["tables"][t]["id_checksum_sha256sum"] == m2["tables"][t]["id_checksum_sha256sum"]
    assert m2["row_counts"]["project_task"] == {"inserted": 0, "updated": 4}
    assert q(db, "SELECT id, status, createdby_pseudo FROM src.project_task ORDER BY id") == before
    assert count(db, "project_task", f"_batch_id = '{m2['batch_id']}'") == 4        # rows now belong to the latest batch
    assert count(db, "import_batch") == 2 and count(db, "import_batch", "status = 'COMPLETE'") == 2


def test_upsert_updates_changed_rows_keeps_absent_rows_and_adds_new_ones(db):
    L(db).load(fx.rows(), SCOPE)
    d = fx.rows()
    d["project_task"][0]["status"] = "VISITED"
    d["project_task"][0]["details"]["cycleIndex"] = 9
    d["project_task"] = d["project_task"][:2] + [dict(d["project_task"][0], id="TASK-9", createdtime=fx.T0 + 9000)]
    m = L(db).load(d, SCOPE)
    assert m["row_counts"]["project_task"] == {"inserted": 1, "updated": 2}
    assert q(db, "SELECT status, details->>'cycleIndex' FROM src.project_task WHERE id='TASK-1'") == ["VISITED|9"]
    assert q(db, "SELECT status FROM src.project_task WHERE id='TASK-2'") == ["ADMINISTRATION_SUCCESS"]
    assert count(db, "project_task") == 5                       # TASK-3/4 were not in batch 2 and are NOT deleted (additive)
    assert count(db, "project_task", "id = 'TASK-9'") == 1


def test_soft_deleted_rows_are_stored_with_their_flag_and_flag_changes_are_kept(db):
    d = fx.rows()
    d["project_task"][3]["isdeleted"] = True
    m = L(db).load(d, SCOPE)
    assert m["tables"]["project_task"]["soft_deleted_rows"] == 1
    assert q(db, "SELECT id, isdeleted FROM src.project_task WHERE isdeleted") == ["TASK-4|t"]
    d2 = fx.rows()
    d2["project_task"][0]["isdeleted"] = True
    d2["project_task"][3]["isdeleted"] = False
    L(db).load(d2, SCOPE)
    assert q(db, "SELECT id FROM src.project_task WHERE isdeleted ORDER BY id") == ["TASK-1"]
    assert count(db, "project_task") == 4


def test_duplicate_ids_in_one_batch_later_row_wins_and_is_counted(db):
    d = fx.rows()
    d["project_address"] = d["project_address"] + [dict(d["project_address"][0], boundary="B-LATER")]
    m = L(db).load(d, SCOPE)
    assert m["tables"]["project_address"]["duplicate_ids_in_batch"] == 1
    assert count(db, "project_address") == 3
    assert q(db, "SELECT boundary FROM src.project_address WHERE id='PA-1'") == ["B-LATER"]


def test_stock_only_one_side_per_transfer_is_persisted(db):
    m = L(db).load(fx.rows(), SCOPE)
    assert q(db, "SELECT id, transactiontype, sender_ref, receiver_ref FROM src.stock ORDER BY id") == [
        f"STK-1|DISPATCHED|{fx.FACILITY}|{pseudonymize_worker(fx.WORKER_A, KEY)}",
        f"STK-4|RECEIVED|{pseudonymize_worker(fx.WORKER_B, KEY)}|{fx.FACILITY}"]
    s = m["tables"]["stock"]["stock_side_selection"]
    assert s["selected_by_category"] == {"ISSUE": 1, "RETURN": 1} and sum(s["excluded_by_category"].values()) == 3
    assert q(db, "SELECT sum(quantity) FROM src.stock") == ["107"]            # 100 + 7, not double counted


def test_quarantined_rows_are_absent_and_reported_in_aggregate(db):
    d = fx.rows()
    d["stock"][0]["sendertype"] = "ZQXNEWTYPE"
    d["task_resource"][1]["quantity"] = "north"
    m = L(db).load(d, SCOPE)
    assert count(db, "stock", "id = 'STK-1'") == 0 and count(db, "task_resource", "id = 'RES-2'") == 0
    qc = json.loads(q(db, "SELECT quarantine_counts::text FROM src.import_batch")[0])
    assert qc == {"stock": {"stock.sender_ref:unknown_party_type": 1}, "task_resource": {"task_resource.quantity:bad_type": 1}}
    assert m["tables"]["stock"]["quarantined_rows"] == 1
    assert "zqxnewtype" not in dump_everything(db).lower()


def test_personal_json_keys_and_values_never_reach_the_database_and_rejects_are_counted(db):
    m = L(db).load(fx.poisoned(), SCOPE)
    assert json.loads(q(db, "SELECT rejected_counts::text FROM src.import_batch")[0]) == {
        "project_task": {"additionaldetails.cycleIndex": 1, "additionaldetails.doseIndex": 1}}
    keys = set(q(db, "SELECT DISTINCT jsonb_object_keys(details) FROM src.project_task"))
    assert keys <= {"cycleIndex", "doseIndex", "deliveryStrategy", "deliveryType", "taskStatus", "dateOfAdministration",
                    "dateOfDelivery", "dateOfVerification", "reAdministered"}
    assert psql(db, "SELECT details ? 'cycleIndex' FROM src.project_task WHERE id='TASK-2'").stdout.strip() == "f"
    assert m["tables"]["project_task"]["accepted_rows"] == 4


def test_orphans_are_reported_not_dropped_and_no_parent_is_invented(db):
    d = fx.rows()
    d["project_beneficiary"] = d["project_beneficiary"][:1]      # PB-2 / PB-3 parents are missing
    d["project_task"][3]["projectid"] = "PRJ-MISSING"
    d["project_task"][3]["projectbeneficiaryid"] = None
    d["task_resource"][0]["taskid"] = "TASK-GONE"
    m = L(db).load(d, SCOPE)
    o = m["orphan_report"]
    assert o["project_task.projectid->project"] == {"checked": 4, "null_reference": 0, "orphans": 1}
    assert o["project_task.projectbeneficiaryid->project_beneficiary"] == {"checked": 4, "null_reference": 1, "orphans": 2}
    assert o["task_resource.taskid->project_task"] == {"checked": 4, "null_reference": 0, "orphans": 1}
    assert o["project.parent->project"] == {"checked": 2, "null_reference": 1, "orphans": 0}
    assert o["stock.referenceid->project"] == {"checked": 2, "null_reference": 0, "orphans": 0}
    assert count(db, "project_task") == 4 and count(db, "task_resource") == 4        # children kept
    assert count(db, "project_beneficiary") == 1 and count(db, "project", "id = 'PRJ-MISSING'") == 0   # nothing invented
    assert json.loads(q(db, "SELECT orphan_report::text FROM src.import_batch")[0]) == o


def test_mismatched_key_is_refused_and_leaves_no_trace(db):
    L(db).load(fx.rows(), SCOPE)
    snapshot = dump_everything(db)
    batches = count(db, "import_batch")
    consumed = []

    def rows():
        consumed.append(1)
        yield from fx.rows()["project_address"]
    with pytest.raises(ld.KeyMismatch):
        L(db, OTHER).load({"project_address": rows()}, SCOPE)
    assert consumed == [] and count(db, "import_batch") == batches and dump_everything(db) == snapshot
    L(db).load(fx.rows(), SCOPE)                                         # the original key still works


def test_failed_batches_do_not_pin_a_key(db):
    def bad():
        yield fx.rows()["project_address"][0]
        raise RuntimeError("source went away")
    with pytest.raises(ld.LoaderError):
        L(db, OTHER).load({"project_address": bad()}, SCOPE)
    assert count(db, "import_batch", "status = 'FAILED'") == 1
    L(db).load(fx.rows(), SCOPE)                                         # a different key is fine: the failed batch never completed


def test_mid_stream_failure_rolls_everything_back_and_audits_only_a_code(db):
    def boom():
        yield from fx.poisoned()["project_task"][:2]
        raise RuntimeError(f"disk on fire {fx.WORKER_A}")
    d = fx.rows()
    d["project_task"] = boom()
    with pytest.raises(ld.LoaderError) as e:
        L(db).load(d, SCOPE)
    assert e.value.code == "source_or_internal_error"
    assert count(db, "project") == 0 and count(db, "project_task") == 0 and count(db, "project_address") == 0   # atomic
    assert q(db, "SELECT status, note, manifest IS NULL FROM src.import_batch") == ["FAILED|failed:source_or_internal_error|t"]
    assert fx.MARK not in dump_everything(db).lower()


def test_database_error_rolls_back_and_reports_only_sqlstate(db):
    d = fx.rows()
    d["project_task"][0]["details"] = {"cycleIndex": 1}
    # force a database-side failure: break the staging contract by removing a privilege mid-test is not possible here, so use
    # a role without access: the loader role cannot write meta, and a bogus role name must fail with a SQLSTATE only
    with pytest.raises(ld.LoaderError) as e:
        ld.Loader(target(db), KEY, role="no_such_role").load(d, SCOPE)
    assert re.fullmatch(r"[0-9A-Z]{5}", e.value.code) and count(db, "project_task") == 0


def test_truncated_extract_is_refused_and_nothing_is_stored(db):
    with pytest.raises(ld.TruncatedExtract):
        L(db).load(fx.rows(), scope=Scope((fx.P1,), fx.T0, fx.T0 + 10**9, max_rows=3))
    assert count(db, "project_task") == 0 and count(db, "project_address") == 0
    assert q(db, "SELECT status, note FROM src.import_batch") == ["FAILED|failed:truncated_extract"]


def test_hostile_text_values_round_trip_exactly_and_do_not_inject(db):
    d = fx.rows()
    evil = "x'); DROP TABLE src.project_task; --\t\n\\.\n\\N \\ ünï✓\r"
    d["project_address"][0]["boundary"] = evil
    d["project_address"][1]["boundary"] = "\\"
    L(db).load(d, SCOPE)
    assert count(db, "project_task") == 4
    assert q(db, "SELECT length(boundary) FROM src.project_address WHERE id='PA-1'") == [str(len(evil))]
    assert psql(db, "SELECT boundary = E'x\\'); DROP TABLE src.project_task; --\\t\\n\\\\.\\n\\\\N \\\\ ünï✓\\r' "
                    "FROM src.project_address WHERE id='PA-1'").stdout.strip() == "t"


# --------------------------------------------------------------------------------------------------------- privacy
def test_raw_worker_ids_never_reach_the_database_script_logs_manifest_or_exceptions(db, caplog, capsys):
    caplog.set_level(logging.DEBUG)
    sent: list[str] = []

    class Tapped(ld.Loader):
        def _send(self, text):
            sent.append(text)
            super()._send(text)

    d = fx.poisoned()
    d["stock"][0]["sendertype"] = "ZQXNEWTYPE"                      # also exercise quarantine
    m = Tapped(target(db), KEY).load(d, scope=SCOPE)
    persisted = dump_everything(db).lower()
    surfaces = {"database": persisted, "script": "".join(sent).lower(), "logs": caplog.text.lower(),
                "manifest": json.dumps(m).lower(), "stdout/stderr": "".join(capsys.readouterr()).lower()}
    for where, text in surfaces.items():
        for secret in fx.RAW_SECRETS + ["zqxnewtype"]:
            assert secret.lower() not in text, (where, secret)
    # control: the pseudonyms ARE what is stored, and the facility id (not a worker) legitimately is raw
    assert pseudonymize_worker(fx.WORKER_A, KEY) in persisted and fx.FACILITY in dump_everything(db)   # exact case
    assert q(db, "SELECT count(*) FROM src.project_task WHERE createdby_pseudo LIKE 'p1\\_%'") == ["4"]


def test_no_column_of_any_src_table_can_even_hold_a_raw_worker_id(db):
    cols = set(q(db, "SELECT column_name FROM information_schema.columns WHERE table_schema='src'"))
    assert not cols & {"createdby", "clientcreatedby", "staffid", "senderid", "receiverid"}
    rows = q(db, "SELECT table_name||'.'||column_name FROM information_schema.columns WHERE table_schema='src' "
                 "AND (column_name LIKE '%pseudo' OR column_name LIKE '%\\_ref')")
    assert len(rows) >= 8


def test_loader_role_is_what_writes_and_it_cannot_touch_app_or_meta(db):
    L(db).load(fx.rows(), SCOPE)
    assert psql(db, "CREATE TABLE app.probe(i int);", role="anomaly_admin").returncode == 0
    for stmt in ("INSERT INTO app.probe VALUES (1);", "SELECT * FROM meta.schema_migrations;"):
        r = psql(db, stmt, role="anomaly_loader")
        assert r.returncode != 0 and "permission denied" in r.stderr
    r = psql(db, "CREATE TEMP TABLE t(i int);", role="anomaly_engine")
    assert r.returncode != 0 and "permission denied" in r.stderr                   # only the loader got TEMPORARY
    assert psql(db, "CREATE TEMP TABLE t(i int);", role="anomaly_loader").returncode == 0


def test_beneficiary_ids_are_stored_only_as_domain_separated_pseudonyms_and_no_residential_location_exists(db):
    L(db).load(fx.poisoned(), SCOPE)
    stored = q(db, "SELECT beneficiary_pseudo FROM src.project_beneficiary ORDER BY id")
    assert stored == [pseudonymize_beneficiary(b, KEY) for b in fx.BENEFICIARY_IDS]
    assert all(s.startswith("b1_") for s in stored) and len(set(stored)) == 3
    assert pseudonymize_beneficiary(fx.WORKER_A, KEY) != pseudonymize_worker(fx.WORKER_A, KEY)
    cols = set(q(db, "SELECT column_name FROM information_schema.columns WHERE table_schema='src'"))
    assert not cols & {"beneficiaryid", "beneficiaryclientreferenceid", "addressid", "latitude", "longitude", "wardcode"}
    assert q(db, "SELECT count(*) FROM information_schema.tables WHERE table_schema='src' AND table_name='address'") == ["0"]
    persisted = dump_everything(db).lower()
    for secret in (*fx.BENEFICIARY_IDS, *fx.BENEFICIARY_CLIENT_REFS, fx.ADDRESS_ID, *fx.COORDS):
        assert secret.lower() not in persisted, secret


# ------------------------------------------------------------------------------------- one active snapshot scope (NOT YET RUN on PostgreSQL)
OTHER_SCOPE = Scope((fx.P1,), fx.T0, fx.T0 + 10**9)                        # a subset of SCOPE's projects: a different snapshot


def test_the_identical_scope_may_be_loaded_again_in_any_project_order(db):
    m1 = L(db).load(fx.rows(), SCOPE)
    m2 = L(db).load(fx.rows(), Scope(tuple(reversed(SCOPE.project_ids)), SCOPE.from_ms, SCOPE.to_ms, max_rows=5000))
    assert m1["batch_id"] != m2["batch_id"] and count(db, "import_batch", "status = 'COMPLETE'") == 2


def test_a_different_scope_is_refused_while_a_complete_batch_exists_and_nothing_changes(db):
    m1 = L(db).load(fx.rows(), SCOPE)
    before = dump_everything(db)
    with pytest.raises(ld.ScopeConflict) as e:
        L(db).load(fx.rows(), OTHER_SCOPE)
    assert e.value.code == "snapshot_scope_conflict"
    assert dump_everything(db) == before                                       # no batch row, no data change, nothing deleted
    assert count(db, "import_batch") == 1 and count(db, "project_task", f"_batch_id = '{m1['batch_id']}'") == 4


def test_failed_batches_never_block_a_different_scope(db):
    with pytest.raises(ld.TruncatedExtract):
        L(db).load(fx.rows(), scope=Scope(SCOPE.project_ids, SCOPE.from_ms, SCOPE.to_ms, max_rows=3))      # leaves a FAILED audit row
    assert count(db, "import_batch", "status = 'FAILED'") == 1 and count(db, "import_batch", "status = 'COMPLETE'") == 0
    L(db).load(fx.rows(), OTHER_SCOPE)                                          # a different scope is fine: nothing COMPLETE exists
    assert count(db, "import_batch", "status = 'COMPLETE'") == 1
