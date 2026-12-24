"""Loader tests that need NO database: a fake transport captures every byte the loader would send to PostgreSQL."""
import json
import logging
import re
from pathlib import Path

import pytest

import loader_fixtures as fx
from extract import allowlist as al
from extract import loader as ld
from extract import orphans, stock_policy
from extract.build_queries import Scope
from extract.manifest import TableStats
from extract.pseudonym import key_fingerprint

KEY = bytes(range(1, 33))
OTHER_KEY = bytes(range(2, 34))
CONN = "postgresql://postgres@127.0.0.1:55434/somedb"
ALLOW = al.load()
SCOPE = Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9)


class Fake:
    """Stands in for psql. `out` is what finish() returns."""
    instances: list = []

    def __init__(self, out="", rc=0, err="", fail_on_send_after=None, ack=True):
        self.out, self.rc, self.err, self.chunks, self.aborted = out, rc, err, [], False
        self.fail_after = fail_on_send_after
        self.ack = ack                                  # a real psql prints the acknowledgement once the script reached it

    def start(self): pass

    def send(self, data):
        if self.fail_after is not None and len(self.chunks) >= self.fail_after:
            raise ld.LoaderError("23505")
        self.chunks.append(data)

    def finish(self):
        out = self.out
        m = re.search(r"WHERE batch_id = '([0-9a-f-]{36})'::uuid AND status = 'COMPLETE';", self.script)
        if self.ack and m and self.rc == 0:
            out += ld.ack_line(m.group(1)) + "\n"
        return self.rc, out, self.err

    def abort(self): self.aborted = True

    @property
    def script(self): return b"".join(self.chunks).decode("utf-8")


def factory(precheck_out="0\n", main_out='{"project":{"inserted":2,"updated":0}}\n{}\n', **kw):
    made = []

    def f():
        t = Fake(out=precheck_out if not made else main_out, **(kw if made else {}))
        made.append(t)
        return t
    f.made = made
    return f


def loader(f, key=KEY):
    return ld.Loader(CONN, key, transport_factory=f)


def all_text(f):
    return "\n".join(t.script for t in f.made)


# --------------------------------------------------------------------------------------------- script content
def test_script_shape_and_role_and_transaction():
    f = factory()
    loader(f).load(fx.rows(), SCOPE)
    pre, main = f.made[0].script, f.made[1].script
    assert "SET ROLE anomaly_loader" in pre and "BEGIN" not in pre          # the key pre-check is a read-only query
    assert main.index("BEGIN;") < main.index("SET ROLE anomaly_loader;") < main.index("COPY _stg_project")
    assert main.index("COMMIT;") < main.index(ld.ACK_PREFIX) and main.rstrip().endswith("AND status = 'COMPLETE';")   # ack read-back AFTER the commit
    assert "COMMIT;" not in main[main.index(ld.ACK_PREFIX):]
    assert main.count("COPY _stg_") == len(ALLOW.tables) and main.count("\n\\.\n") == len(ALLOW.tables)
    assert "pg_advisory_xact_lock" in main and "ON CONFLICT (id) DO UPDATE" in main
    assert "\\set VERBOSITY sqlstate" in main
    assert "\\copy" not in main and "pg_read_file" not in main


def test_no_raw_worker_id_or_personal_value_in_any_byte_sent_to_the_database():
    f = factory()
    loader(f).load(fx.poisoned(), SCOPE)
    text = all_text(f).lower()
    for secret in fx.RAW_SECRETS:
        assert secret.lower() not in text, secret
    assert fx.MARK in text                           # ...but the (non-worker) facility id is legitimately present
    assert "p1_" in text                             # pseudonyms are present
    assert fx.FACILITY.lower() in text


def test_personal_json_values_are_dropped_or_rejected_not_sent():
    f = factory()
    m = loader(f).load(fx.poisoned(), SCOPE)
    t = m["tables"]["project_task"]
    assert t["rejected_values_by_key"] == {"additionaldetails.cycleIndex": 1, "additionaldetails.doseIndex": 1}
    for needle in ("householdHeadName", "uniqueBeneficiaryId", "memberCount", "UBI-ZQX-1", "gender"):
        assert needle not in all_text(f)


def test_manifest_is_aggregate_only_and_free_of_secrets():
    f = factory()
    m = loader(f).load(fx.poisoned(), scope=Scope((fx.P1,), fx.T0, fx.T0 + 10**9))
    blob = json.dumps(m).lower()
    for secret in fx.RAW_SECRETS:
        assert secret.lower() not in blob
    assert m["pseudonym_key_fingerprint"] == key_fingerprint(KEY) and key_fingerprint(KEY) not in KEY.hex()
    assert m["source_schema"] == "kb" and m["allowlist_sha256"] == ld.allowlist_digest()
    assert m["scope"]["project_ids"] == [fx.P1]
    assert KEY.hex() not in blob


# --------------------------------------------------------------------------------------------- counts, checksum, soft delete
def test_manifest_counts_ranges_checksum_and_soft_deletes():
    d = fx.rows()
    d["project_task"][3]["isdeleted"] = True
    f = factory()
    m = loader(f).load(d, SCOPE)
    t = m["tables"]["project_task"]
    assert (t["received"], t["accepted_rows"], t["distinct_ids"], t["soft_deleted_rows"]) == (4, 4, 4, 1)
    assert (t["min_ms"], t["max_ms"], t["time_column"]) == (fx.T0 + 1000, fx.T0 + 4000, "createdtime")
    assert re.fullmatch(r"[0-9a-f]{64}", t["id_checksum_sha256sum"])
    assert m["tables"]["project_target"]["time_column"] is None
    # soft-deleted rows are LOADED (flag preserved), not dropped
    assert "TASK-4" in all_text(f)


def test_checksum_is_order_independent_and_ignores_duplicates():
    t = ALLOW.tables["project_address"]
    rows = fx.rows()["project_address"]
    a, b = TableStats(t), TableStats(t)
    for r in rows:
        a.accept({"id": r["id"]})
    for r in reversed(rows + rows[:1]):
        b.accept({"id": r["id"]})
    assert a.to_dict()["id_checksum_sha256sum"] == b.to_dict()["id_checksum_sha256sum"]
    assert b.to_dict()["duplicate_ids_in_batch"] == 1 and b.to_dict()["distinct_ids"] == 3


# --------------------------------------------------------------------------------------------- quarantine
def test_unknown_party_types_quarantine_the_row_and_report_only_aggregates():
    d = fx.rows()
    d["stock"][0]["sendertype"] = "ZQXNEWTYPE"
    d["stock"][3]["receivertype"] = None
    f = factory()
    m = loader(f).load(d, SCOPE)
    s = m["tables"]["stock"]
    assert s["quarantined_rows"] == 2
    assert s["quarantine_by_reason"] == {"stock.receiver_ref:unknown_party_type": 1, "stock.sender_ref:unknown_party_type": 1}
    assert "zqxnewtype" not in json.dumps(m).lower() and "zqxnewtype" not in all_text(f).lower()
    assert "STK-1" not in all_text(f) and "STK-4" not in all_text(f)          # quarantined rows are not sent


def test_bad_types_and_missing_pk_are_quarantined_by_code():
    d = fx.rows()
    d["project_target"][0]["totalno"] = "five hundred ZQX"
    d["task_resource"][0]["quantity"] = "ZQX-many"
    d["project_task"][0]["id"] = None
    d["project_staff"][0]["startdate"] = True
    d["project_beneficiary"][0]["tenantid"] = "x" * 2000
    d["project_address"][0]["boundary"] = "a\x00b"
    f = factory()
    m = loader(f).load(d, SCOPE)
    q = {n: t.get("quarantine_by_reason") for n, t in m["tables"].items() if t["quarantined_rows"]}
    assert q == {"project_target": {"project_target.totalno:bad_type": 1}, "task_resource": {"task_resource.quantity:bad_type": 1},
                 "project_task": {"project_task:pk_missing": 1}, "project_staff": {"project_staff.startdate:bad_type": 1},
                 "project_beneficiary": {"project_beneficiary.tenantid:bad_type": 1},
                 "project_address": {"project_address.boundary:bad_type": 1}}
    assert "zqx" not in json.dumps(m).lower().replace("zqxfacility", "")


# --------------------------------------------------------------------------------------------- stock side policy
@pytest.mark.parametrize("raw,label,sel", [
    ({"transactiontype": "DISPATCHED", "sendertype": "WAREHOUSE", "receivertype": "STAFF"}, "ISSUE", True),
    ({"transactiontype": "dispatched", "sendertype": " warehouse ", "receivertype": "staff"}, "ISSUE", True),
    ({"transactiontype": "RECEIVED", "transactionreason": "RETURNED", "sendertype": "STAFF", "receivertype": "WAREHOUSE"}, "RETURN", True),
    ({"transactiontype": "RECEIVED", "transactionreason": "RECEIVED", "sendertype": "WAREHOUSE", "receivertype": "STAFF"},
     "RECEIVED/RECEIVED/WAREHOUSE->STAFF", False),
    ({"transactiontype": "DISPATCHED", "sendertype": "STAFF", "receivertype": "WAREHOUSE"}, "DISPATCHED/NONE/STAFF->WAREHOUSE", False),
    ({"transactiontype": "DISPATCHED", "sendertype": "WAREHOUSE", "receivertype": "WAREHOUSE"}, "DISPATCHED/NONE/WAREHOUSE->WAREHOUSE", False),
    ({"transactiontype": "RECEIVED", "transactionreason": "RETURNED", "sendertype": "WAREHOUSE", "receivertype": "STAFF"},
     "RECEIVED/RETURNED/WAREHOUSE->STAFF", False),
    ({"transactiontype": "ZQXFREE TEXT", "transactionreason": "ZQX", "sendertype": "ZQX", "receivertype": None},
     "OTHER/OTHER/OTHER->OTHER", False),
])
def test_stock_side_classification_uses_a_closed_vocabulary(raw, label, sel):
    assert stock_policy.classify(raw) == (label, sel)
    assert "zqx" not in label.lower()


def test_only_one_side_of_each_transfer_is_loaded_and_manifest_records_the_selection():
    f = factory()
    m = loader(f).load(fx.rows(), SCOPE)
    s = m["tables"]["stock"]
    assert (s["received"], s["accepted_rows"], s["excluded_rows"]) == (5, 2, 3)
    sel = s["stock_side_selection"]
    assert sel["policy_version"] == "v1" and sel["selected_by_category"] == {"ISSUE": 1, "RETURN": 1}
    assert sel["excluded_by_category"] == {"DISPATCHED/NONE/STAFF->WAREHOUSE": 1, "DISPATCHED/NONE/WAREHOUSE->WAREHOUSE": 1,
                                           "RECEIVED/RECEIVED/WAREHOUSE->STAFF": 1}
    sent = all_text(f)
    assert "STK-1\t" in sent and "STK-4\t" in sent
    assert all(f"STK-{i}\t" not in sent for i in (2, 3, 5))


# --------------------------------------------------------------------------------------------- key, scope, failure handling
def test_mismatched_key_is_refused_before_any_row_is_read():
    consumed = []

    def rows():
        consumed.append(1)
        yield from fx.rows()["project_address"]
    f = factory(precheck_out="1\n")
    with pytest.raises(ld.KeyMismatch) as e:
        loader(f).load({"project_address": rows()}, SCOPE)
    assert consumed == [] and len(f.made) == 1 and e.value.code == "key_fingerprint_mismatch"
    assert "BEGIN" not in all_text(f)


def test_precheck_compares_against_this_keys_fingerprint_and_ignores_failed_batches():
    f = factory()
    loader(f).load(fx.rows(), SCOPE)
    sql = f.made[0].script
    assert key_fingerprint(KEY) in sql and "status <> 'FAILED'" in sql
    f2 = factory()
    loader(f2, OTHER_KEY).load(fx.rows(), SCOPE)
    assert key_fingerprint(OTHER_KEY) in f2.made[0].script and key_fingerprint(KEY) not in f2.made[0].script


def test_in_database_key_race_guard_maps_to_key_mismatch():
    f = factory(rc=3, err="ERROR:  NK001\n")
    with pytest.raises(ld.KeyMismatch):
        loader(f).load(fx.rows(), SCOPE)


def test_truncation_is_refused_and_recorded_without_data():
    f = factory()
    scope = Scope((fx.P1,), fx.T0, fx.T0 + 10**9, max_rows=3)
    with pytest.raises(ld.TruncatedExtract):
        loader(f).load(fx.rows(), scope=scope)                      # 4 tasks > 3
    assert f.made[1].aborted
    audit = f.made[2].script
    assert "'FAILED'" in audit and "failed:truncated_extract" in audit and "TASK-" not in audit


def test_failure_in_the_row_source_never_leaks_its_message_or_chains_it(caplog):
    caplog.set_level(logging.DEBUG)

    def boom():
        yield fx.rows()["project_address"][0]
        raise ValueError(f"cannot read {fx.WORKER_A} / {fx.PERSON}")
    f = factory()
    with pytest.raises(ld.LoaderError) as e:
        loader(f).load({"project_address": boom()}, SCOPE)
    assert e.value.code == "source_or_internal_error"
    assert fx.MARK not in (str(e.value) + repr(e.value)).lower()
    assert e.value.__cause__ is None and e.value.__context__ is None
    assert f.made[1].aborted and "FAILED" in f.made[2].script and fx.MARK not in f.made[2].script.lower()
    assert fx.MARK not in caplog.text.lower() and "Traceback" not in caplog.text


def test_database_errors_surface_only_the_sqlstate():
    f = factory(rc=3, err='psql:<stdin>:9: ERROR:  22P02: invalid input syntax for type bigint: "ZQXWORKER-ALPHA-7781"\n')
    with pytest.raises(ld.LoaderError) as e:
        loader(f).load(fx.rows(), SCOPE)
    assert e.value.code == "22P02" and fx.MARK not in str(e.value).lower()


def test_connection_string_with_password_or_wrong_scheme_is_refused():
    for bad in ("postgresql://u:" + "pw" + "@127.0.0.1:55434/db", "postgresql://u@h/db?password=" + "x", "mysql://u@h/db", "host=h dbname=d"):
        with pytest.raises(ld.LoaderError):
            ld.Loader(bad, KEY)


def test_invalid_inputs_are_refused():
    f = factory()
    with pytest.raises(ld.LoaderError):
        loader(f).load({"individual": []}, SCOPE)                          # not in the allow-list
    with pytest.raises(ld.LoaderError):
        loader(f).load(fx.rows(), SCOPE, note="x'; DROP TABLE src.project_task; --")
    with pytest.raises(ld.LoaderError):
        ld.Loader(CONN, KEY, role="x; DROP", transport_factory=f)


# --------------------------------------------------------------------------------------------- logs
def test_logs_contain_only_aggregates(caplog):
    caplog.set_level(logging.DEBUG)
    f = factory()
    d = fx.poisoned()
    d["stock"][0]["sendertype"] = "ZQXNEWTYPE"
    loader(f).load(d, SCOPE)
    text = caplog.text.lower()
    assert "table stock received=5" in text
    for secret in fx.RAW_SECRETS + ["zqxnewtype"]:
        assert secret.lower() not in text


def test_loader_modules_never_write_files_print_or_use_temp_files():
    for name in ("loader.py", "manifest.py", "transform.py", "pseudonym.py", "stock_policy.py", "orphans.py"):
        src = (Path(__file__).resolve().parent.parent / "extract" / name).read_text(encoding="utf-8")
        for bad in (r"\bprint\(", r"\bopen\(", r"tempfile", r"\.write_text\(", r"\.write_bytes\(", r"json\.dump\(", r"logging\.basicConfig"):
            if name == "pseudonym.py" and bad == r"\bopen\(":
                continue                                            # reads the key FILE (read-only)
            assert not re.search(bad, src), (name, bad)
    src = (Path(__file__).resolve().parent.parent / "extract" / "loader.py").read_text(encoding="utf-8")
    assert not re.search(r"log\.\w+\([^)]*(raw|row\b|row\[)", src)


# --------------------------------------------------------------------------------------------- encoding + orphans metadata
def test_copy_field_escaping_round_trips_hostile_text():
    def unescape(s):
        return re.sub(r"\\(.)", lambda m: {"t": "\t", "n": "\n", "r": "\r", "\\": "\\"}[m.group(1)], s)
    for v in ["plain", "a\tb", "line1\nline2", "back\\slash", "\\.", "\\N", "'; DROP TABLE x; --", "\r\n", "ünïcode ✓", ""]:
        enc = ld.copy_field(v)
        assert "\t" not in enc and "\n" not in enc and "\r" not in enc
        assert unescape(enc) == v
    assert ld.copy_field(None) == "\\N" and ld.copy_field(True) == "t" and ld.copy_field(False) == "f"
    assert ld.copy_field({"b": 1, "a": "x"}) == '{"a":"x","b":1}'
    assert "\n\\.\n" not in ld.copy_field("x\n\\.\n")


def test_sql_literal_quotes_and_refuses_nul():
    assert ld.sql_literal("it's") == "'it''s'" and ld.sql_literal(None) == "NULL" and ld.sql_literal(5) == "5"
    with pytest.raises(ValueError):
        ld.sql_literal("a\x00b")


def test_orphan_relations_reference_real_allow_listed_columns_and_only_read():
    for r in orphans.RELATIONS:
        child, parent = ALLOW.tables[r.child], ALLOW.tables[r.parent]
        assert r.fk in child.target_columns() and r.pk in parent.target_columns(), r.name
    sql = orphans.orphan_sql("00000000-0000-0000-0000-000000000000")
    assert not re.search(r"\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|CREATE)\b", sql)
    assert "referenceidtype = 'PROJECT'" in sql


def test_orphan_and_row_counts_from_the_database_are_merged_into_the_returned_manifest():
    f = factory(main_out='{"project_address":{"inserted":3,"updated":0}}\n{"x":{"checked":1,"null_reference":0,"orphans":1}}\n')
    m = loader(f).load(fx.rows(), SCOPE)
    assert m["row_counts"]["project_address"]["inserted"] == 3 and m["orphan_report"]["x"]["orphans"] == 1
