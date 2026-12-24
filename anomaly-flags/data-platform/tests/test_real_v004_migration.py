"""Migration V004 against REAL PostgreSQL 15.17 (disposable destination instance 127.0.0.1:55434 only), applied exactly as the runbook
should: `psql -v ON_ERROR_STOP=1 --single-transaction` as anomaly_admin. Empty database, populated OLD-schema database (V001-V003 only,
holding rows in the objects V004 drops), rollback and re-run behaviour, and the resulting schema and privileges. The persistent database
is never touched (guarded by pg_test_guard). SKIPPED without the disposable instance."""
import hashlib
import subprocess
import uuid

import pytest

import loader_fixtures as fx
from extract import allowlist as al
from extract import loader as ld
from extract.build_queries import Scope
from pg_helpers import ENABLED, MIGRATIONS, SKIP_REASON, SQL, dump_everything, psql, q, target

pytestmark = pytest.mark.skipif(not ENABLED, reason=SKIP_REASON)
V = {p.name[:4]: p for p in MIGRATIONS}
REFUSAL = "V004 will not drop beneficiary/address objects that already hold rows"


def apply(db, path, role="anomaly_admin", single=True):
    args = ["psql", target(db), "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t"]
    if single:
        args.append("--single-transaction")
    args += ["-c", f"SET ROLE {role};", "-f", str(path)]
    return subprocess.run(args, capture_output=True, text=True, encoding="utf-8")


def make_db(upto):
    name = "niramaya_test_" + uuid.uuid4().hex[:8]
    assert psql("postgres", f"CREATE DATABASE {name};").returncode == 0
    assert psql(name, "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anomaly_admin') THEN "
                      "CREATE ROLE anomaly_admin SUPERUSER; END IF; END $$;").returncode == 0
    for v in ("V001", "V002", "V003", "V004")[:upto]:
        r = apply(name, V[v])
        assert r.returncode == 0, (v, r.stderr[:300])
    return name


@pytest.fixture
def made():
    names = []

    def mk(upto):
        names.append(make_db(upto))
        return names[-1]
    yield mk
    for n in names:
        psql("postgres", f"DROP DATABASE IF EXISTS {n};")


def fingerprint(db):
    """Everything V004 can change, as one comparable string: columns, indexes, tables, ledger, row counts, key grants."""
    parts = q(db, "SELECT table_schema||'.'||table_name||'.'||column_name||':'||data_type FROM information_schema.columns "
                  "WHERE table_schema IN ('src','app','meta') ORDER BY 1")
    parts += q(db, "SELECT schemaname||'.'||indexname||'='||indexdef FROM pg_indexes WHERE schemaname IN ('src','app','meta') ORDER BY 1")
    parts += q(db, "SELECT 'ledger:'||version FROM meta.schema_migrations ORDER BY 1")
    parts += q(db, "SELECT 'temp-loader:'||has_database_privilege('anomaly_loader', current_database(), 'TEMPORARY')")
    for t in q(db, "SELECT table_name FROM information_schema.tables WHERE table_schema='src' AND table_type='BASE TABLE' ORDER BY 1"):
        parts += q(db, f"SELECT 'rows:{t}='||count(*) FROM src.{t}")
    return "\n".join(parts)


BATCH = str(uuid.uuid4())
OLD_ROWS = {
    "address": f"INSERT INTO src.import_batch(batch_id) VALUES ('{BATCH}'); INSERT INTO src.address(id,_batch_id) VALUES ('A-1','{BATCH}');",
    "beneficiary": f"INSERT INTO src.import_batch(batch_id) VALUES ('{BATCH}'); "
                   f"INSERT INTO src.project_beneficiary(id,beneficiaryid,_batch_id) VALUES ('PB-1','RAW-BENEFICIARY-1','{BATCH}');",
    "task_addressid": f"INSERT INTO src.import_batch(batch_id) VALUES ('{BATCH}'); "
                      f"INSERT INTO src.project_task(id,addressid,_batch_id) VALUES ('T-1','RAW-ADDR-1','{BATCH}');",
}


def populate(db, sql):
    r = psql(db, sql, role="anomaly_admin")
    assert r.returncode == 0, r.stderr[:300]


# ------------------------------------------------------------------------------------------- empty database
def test_v004_on_an_empty_v001_to_v003_database_produces_the_expected_schema_and_ledger(made):
    db = made(3)
    old = fingerprint(db)
    assert "src.project_beneficiary.beneficiaryid:text" in old and "src.address.id:text" in old        # the old schema really is old
    r = apply(db, V["V004"])
    assert r.returncode == 0, r.stderr
    cols = set(q(db, "SELECT table_name||'.'||column_name FROM information_schema.columns WHERE table_schema='src'"))
    assert "project_beneficiary.beneficiary_pseudo" in cols and "import_batch.manifest" in cols and "import_batch.quarantine_counts" in cols
    assert not {"project_beneficiary.beneficiaryid", "project_beneficiary.beneficiaryclientreferenceid", "project_task.addressid"} & cols
    assert q(db, "SELECT to_regclass('src.address')") == []
    assert q(db, "SELECT data_type FROM information_schema.columns WHERE table_schema='src' AND table_name='import_batch' "
                 "AND column_name IN ('manifest','quarantine_counts')") == ["jsonb", "jsonb"]
    assert "CREATE INDEX ix_project_beneficiary_pseudo ON src.project_beneficiary USING btree (beneficiary_pseudo)" in \
        q(db, "SELECT indexdef FROM pg_indexes WHERE indexname='ix_project_beneficiary_pseudo'")[0]
    assert q(db, "SELECT version FROM meta.schema_migrations ORDER BY 1") == ["V001", "V002", "V003", "V004"]
    # every allow-listed table in the database has exactly the allow-list's columns (+ the two internal ones), nothing else
    allow = al.load()
    for name, t in allow.tables.items():
        want = {c.target for c in t.columns} | {j.target for j in t.json} | {"_batch_id", "_imported_at"}
        have = set(q(db, f"SELECT column_name FROM information_schema.columns WHERE table_schema='src' AND table_name='{name}'"))
        assert have == want, (name, have ^ want)


def test_v004_privileges_the_loader_writes_src_the_engine_reads_it_nobody_else_gets_anything(made):
    db = made(4)
    p = lambda role, obj, priv: q(db, f"SELECT has_table_privilege('{role}', '{obj}', '{priv}')")[0]      # noqa: E731
    for obj in ("src.project_beneficiary", "src.import_batch", "src.project_task"):
        assert [p("anomaly_loader", obj, x) for x in ("SELECT", "INSERT", "UPDATE")] == ["t", "t", "t"], obj
        assert [p("anomaly_engine", obj, x) for x in ("SELECT", "INSERT", "UPDATE", "DELETE")] == ["t", "f", "f", "f"], obj
    assert q(db, "SELECT has_column_privilege('anomaly_loader','src.project_beneficiary','beneficiary_pseudo','INSERT')") == ["t"]
    assert q(db, "SELECT has_column_privilege('anomaly_engine','src.import_batch','manifest','SELECT')") == ["t"]
    assert q(db, "SELECT has_database_privilege('anomaly_loader', current_database(), 'TEMPORARY'), "
                 "has_database_privilege('anomaly_engine', current_database(), 'TEMPORARY')") == ["t|f"]
    assert q(db, "SELECT count(*) FROM pg_class c, aclexplode(c.relacl) a WHERE c.relnamespace IN ('src'::regnamespace,'meta'::regnamespace,"
                 "'app'::regnamespace) AND a.grantee = 0") == ["0"]                                     # nothing granted to PUBLIC
    for role in ("anomaly_loader", "anomaly_engine"):
        assert q(db, f"SELECT has_schema_privilege('{role}','meta','USAGE')") == ["f"]
    assert q(db, "SELECT has_schema_privilege('anomaly_loader','app','USAGE')") == ["f"]


# ------------------------------------------------------------------------------------------- populated OLD-schema database
@pytest.mark.parametrize("kind", sorted(OLD_ROWS))
def test_v004_refuses_a_populated_old_schema_database_and_changes_nothing(made, kind):
    db = made(3)
    populate(db, OLD_ROWS[kind])
    before = fingerprint(db)
    r = apply(db, V["V004"])
    assert r.returncode == 3 and REFUSAL in r.stderr, (r.returncode, r.stderr[:300])
    assert fingerprint(db) == before                                  # the single transaction took even the ADD COLUMNs back
    assert "manifest" not in "\n".join(q(db, "SELECT column_name FROM information_schema.columns WHERE table_name='import_batch'"))
    assert "V004" not in q(db, "SELECT version FROM meta.schema_migrations")
    held = {"address": "SELECT count(*) FROM src.address", "beneficiary": "SELECT count(*) FROM src.project_beneficiary WHERE beneficiaryid='RAW-BENEFICIARY-1'",
            "task_addressid": "SELECT count(*) FROM src.project_task WHERE addressid='RAW-ADDR-1'"}[kind]
    assert q(db, held) == ["1"]                                       # the data is still there, intact


def test_v004_on_an_old_schema_database_whose_affected_tables_are_empty_succeeds_and_keeps_other_data(made):
    db = made(3)
    populate(db, f"INSERT INTO src.import_batch(batch_id) VALUES ('{BATCH}'); INSERT INTO src.project(id,_batch_id) VALUES ('P-1','{BATCH}'); "
                 f"INSERT INTO src.task_resource(id,taskid,_batch_id) VALUES ('R-1','T-1','{BATCH}');")
    r = apply(db, V["V004"])
    assert r.returncode == 0, r.stderr
    assert q(db, "SELECT id FROM src.project") == ["P-1"] and q(db, "SELECT id FROM src.task_resource") == ["R-1"]
    assert q(db, "SELECT count(*) FROM src.import_batch") == ["1"]


# ------------------------------------------------------------------------------------------- re-run, rollback
def test_v004_rerun_on_a_migrated_and_populated_database_is_a_no_op_and_loses_nothing(made):
    db = made(4)
    ld.Loader(target(db), bytes(range(1, 33))).load(fx.rows(), scope=Scope((fx.P1, fx.P2), fx.T0, fx.T0 + 10**9))
    before, dump = fingerprint(db), hashlib.sha256(dump_everything(db).encode()).hexdigest()
    for _ in range(2):
        r = apply(db, V["V004"])
        assert r.returncode == 0, r.stderr
    assert fingerprint(db) == before
    assert hashlib.sha256(dump_everything(db).encode()).hexdigest() == dump
    assert q(db, "SELECT count(*) FROM meta.schema_migrations WHERE version='V004'") == ["1"]


def failing_copy(tmp_path, after):
    text = V["V004"].read_text(encoding="utf-8")
    assert after in text
    p = tmp_path / "V004_fail.sql"
    p.write_text(text.replace(after, after + "\nSELECT 1/0;", 1), encoding="utf-8")
    return p


@pytest.mark.parametrize("after", ["ALTER TABLE src.project_task DROP COLUMN IF EXISTS addressid;",    # midway: after the drops
                                   "DROP TABLE IF EXISTS src.address;",
                                   "ON CONFLICT (version) DO NOTHING;"])                              # at the very end, after the ledger row
def test_a_failure_anywhere_in_v004_rolls_the_whole_migration_back_and_a_rerun_then_succeeds(made, tmp_path, after):
    db = made(3)
    before = fingerprint(db)
    r = apply(db, failing_copy(tmp_path, after))
    assert r.returncode == 3 and "division by zero" in r.stderr
    assert fingerprint(db) == before
    r = apply(db, V["V004"])                                          # and the real migration then goes through
    assert r.returncode == 0, r.stderr
    assert q(db, "SELECT version FROM meta.schema_migrations ORDER BY 1")[-1] == "V004"


def test_without_the_single_transaction_flag_a_midway_failure_would_leave_a_half_migrated_schema(made, tmp_path):
    """Why the runbook must say --single-transaction: V004 contains no BEGIN/COMMIT of its own."""
    db = made(3)
    before = fingerprint(db)
    r = apply(db, failing_copy(tmp_path, "DROP TABLE IF EXISTS src.address;"), single=False)
    assert r.returncode == 3
    assert fingerprint(db) != before                                   # columns were already dropped/added: a partial migration
    assert "V004" not in q(db, "SELECT version FROM meta.schema_migrations")


def test_v004_refuses_to_run_as_any_role_but_anomaly_admin(made):
    db = made(3)
    before = fingerprint(db)
    for role in ("anomaly_loader", "anomaly_engine"):
        r = apply(db, V["V004"], role=role)
        assert r.returncode == 3 and "migrations must run as anomaly_admin" in r.stderr
    assert fingerprint(db) == before
