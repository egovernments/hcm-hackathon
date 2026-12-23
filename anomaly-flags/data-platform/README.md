# data-platform: local snapshot database for Use Case 05

Local PostgreSQL platform for Use Case 05: the role/schema design, an allow-listed and pseudonymising snapshot loader, and verified
backup/restore tooling. **No real HCM data has been read or imported**; nothing here connects to the HCM source, and the extraction side
only prints SQL. The Python engine in `../app/` does not use this database yet.

| Step | Status |
|---|---|
| 1. Allow-list and typed JSON filtering (`allowlist.yml`, `extract/allowlist.py`, `extract/jsonfilter.py`) | done, unit-tested |
| 2. Dry-run source guard and query builder (`extract/build_queries.py`, `extract/source_guard.py`, `extract/run_extract.py`) | done, unit-tested; **no execute mode exists** |
| 3. Compose + `.env.example` | exercised on disposable and persistent local containers |
| 4. Role/schema/grant SQL (`sql/V001..V004`) | V001-V003 applied to the persistent local database and checked read-only; **V004 not applied there**; V004 tested on disposable instances |
| 5. persistent container, V001-V003, permission tests | **done** (disposable instance removed) |
| 6. loader, manifest, orphan report (`extract/loader.py`, `sql/V004`) | done; tested on synthetic fixtures only; **V004 is NOT yet applied to the persistent database** |
| backup/restore tooling (`backup/`) | done and drilled; the first backup of the persistent database (schema, ledger and grants only, no data rows) was taken and **restore-tested on a disposable instance** on 2026-12-22 |
| 7. extraction pipeline (`extract/source.py`, `pipeline.py`, `run_snapshot.py`, `snapshot.py`) | implemented and tested with **fabricated data, fake connections and a stand-in psql only**; never run against the HCM source or any PostgreSQL |
| 8+ real-data import, role passwords, V004 on the persistent database | **not started, needs separate approval** |

## Rules that are enforced in code
* Source schema is the constant `kb`; there is no schema option anywhere.
* Only columns in `allowlist.yml` can be selected; no `SELECT *`; forbidden tables/columns/JSON keys are rejected at load.
* `additionaldetails` is read only through the typed key filter (SQL side and Python re-validation). Personal keys
  (`householdHeadName`, `name`, `age`, `gender`, `height`, `uniqueBeneficiaryId`, ...) can never be approved.
* Scope (projects, time window, row cap) is mandatory and travels as psql variables, never spliced into SQL.
* Changing the allow-list requires changing the frozen golden list in `tests/test_allowlist.py` (a deliberate, reviewed edit).

## Worker pseudonymisation
`extract/pseudonym.py`: `p1_` + HMAC-SHA-256(key, `niramaya/worker/v1\0` + lowercase-trimmed id).
* One function for `createdby`, `clientcreatedby`, `project_staff.staffid` and staff-type stock parties. Facility
  (`WAREHOUSE`) parties stay raw. Stock parties **fail closed**: only `STAFF` (pseudonymised) and `WAREHOUSE` (raw) are
  accepted; any other or missing type quarantines the whole row (dropped, never stored) and is reported only as an aggregate
  count by fixed reason code (`transform_batch`), never with the value.
* Key: `PSEUDONYM_KEY` (hex, >= 32 bytes) or `PSEUDONYM_KEY_FILE`, held **outside the repo**, stable across imports. Each
  import batch records `key_fingerprint(key)` (16 hex chars, not reversible); the loader (step 6) must refuse a batch whose
  fingerprint differs from earlier ones. Back the key up separately from the database; losing it breaks continuity.
* Raw worker ids exist only in the in-memory stream between the source `SELECT` and `transform_row`. No raw-id table and no
  raw-id-to-pseudonym mapping is stored in any table.
* **IDs received later from DIGIT APIs** (e.g. the signed-in user's uuid, a supervisor's staff list) must go through
  `pseudonymize_worker(id, key)` with the same key *before* being compared with `src` data or stored. The engine then joins on
  pseudonyms only. Display names for supervisors come from DIGIT at request time and are not persisted.

## Beneficiary pseudonymisation and residential data (stage 2B)
* **Beneficiary identifiers are pseudonymised separately from worker ids.** `project_beneficiary.beneficiaryid` becomes
  `beneficiary_pseudo` = `b1_` + HMAC-SHA-256(key, `niramaya/beneficiary/v1\0` + lowercase-trimmed id). It uses its **own HMAC domain and its
  own prefix**, so the same raw value never gives the same pseudonym as a worker (`p1_`). Only equality is preserved, which is what
  `DUPLICATE_BENEFICIARY` needs: the same person registered twice has the same pseudonym, different people differ. A blank id
  gives `NULL` and is never grouped. The raw id exists only in the in-memory stream; it is not stored anywhere.
  `beneficiaryclientreferenceid` is **not extracted at all** (nothing needs it). The validator refuses an allow-list that lists a
  beneficiary identifier without `pseudonym_beneficiary`, or uses the worker transform on one.
* **Household coordinates and addresses are excluded from the first snapshot:** the `address` table (now a forbidden table), `project_task.addressid`,
  and the `latitude`/`longitude`/`previousLatitude`/`previousLongitude` keys of `additionaldetails` (task GPS fixes are taken at the
  household). The validator rejects any column or JSON key that looks like a coordinate or an address id. Consequence: no geofence
  data is available from this snapshot; adding it back needs an explicit privacy decision.
* Still extracted, deliberately: `project_beneficiary.id` and `project_task.projectbeneficiaryid` (registration record ids used to join
  a task to its beneficiary pseudonym; they are not the person's identifier). Review whether that is acceptable for your data
  sharing agreement.
* **Schema:** V002 (already applied) is unchanged. `V004` adds `beneficiary_pseudo` and drops the raw beneficiary columns, `addressid` and
  `src.address`; it **refuses to run** if any of those still hold rows, so it can never silently destroy data. V004 is still not applied
  to the persistent database; take a fresh backup first.

## Roles and passwords
| Role | Rights |
|---|---|
| `anomaly_admin` (container bootstrap superuser) | owns objects, runs migrations only; never used by the app |
| `anomaly_loader` | read/write `src`; nothing on `app`/`meta`; cannot create objects |
| `anomaly_engine` | read `src`; read/write `app`; cannot modify `src`; nothing on `meta`; cannot create objects |

SQL files contain **no passwords**. Application roles are created without a password (cannot log in). A later, approved
bootstrap step sets them from secrets kept outside the repo, e.g. `psql -v pw="$ANOMALY_ENGINE_PASSWORD" -c "ALTER ROLE anomaly_engine PASSWORD :'pw'"`
(psql quotes the variable). Never put real values in `.env.example`.

## Extraction notes for step 5+
* `psql` does not expand `:'var'` inside `\copy`; run the generated SELECT via `psql -f`/stdin with `COPY (...) TO STDOUT` or a
  client library, with `PGOPTIONS` from `source_guard.session_env()`.
* Fetch `max_rows + 1`; if more arrive the batch is truncated and must be reported, not silently accepted.
* Stock: import one side per transfer (decide DISPATCHED vs RECEIVED/RETURNED rules in the adapter); never both.
* The `stock` scope (`referenceidtype = 'PROJECT'` and `referenceid` = project id) is an **assumption to verify** with an
  aggregate-only query before the first import.
* Never write source rows to disk outside a git-ignored location; `data-platform/data/`, `*.csv`, `*.dump`, `.env` are ignored.

## Backup and restore (documented, not yet exercised; step 8)
Backups go to `BACKUP_DIR` (default `E:\Niramaya\backups`, outside the repo, never C:). Only `app` is precious; `src` can be re-imported.
```
docker exec niramaya-anomaly-db pg_dump -U anomaly_admin -d anomaly -Fc -n app > "$BACKUP_DIR/app_$(date +%Y%m%d_%H%M).dump"
docker exec -i niramaya-anomaly-db pg_restore -U anomaly_admin -d anomaly_restore_check --no-owner < <dump>   # restore drill into a scratch DB first
```
Run a restore drill into a scratch database before relying on a backup.

## Tests
```
cd anomaly-flags/data-platform && python -m pytest tests -q      # static + unit; DB permission tests skip without a disposable server
cd anomaly-flags && python -m pytest tests -q                     # the existing engine suite (unchanged)
```
Database permission tests (`tests/test_privileges_integration.py`) need `NIRAMAYA_TEST_PG_URL`, `NIRAMAYA_TEST_PG_DISPOSABLE=yes`
and `psql`, against a throw-away PostgreSQL 15. Static tests prove what the SQL *says*, not what a server enforces.

## Image pin and digest
Image: `postgres:15.17` (both compose files). After the first pull, record the resolved digest here, then optionally pin
`postgres:15.17@sha256:<digest>`:
```
docker image inspect postgres:15.17 --format '{{index .RepoDigests 0}}'
```
Recorded digest (pulled 2026-12-22): `postgres@sha256:32016c79bea24c14917660106bc23a03341d94b9983aeb41f4130b4f3fbd6dd0`

## Env file (required, outside the repo)
Compose refuses to run without `ANOMALY_ADMIN_PASSWORD` (persistent) / `ANOMALY_TEST_PG_PASSWORD` (disposable), so the env file is
mandatory. Create it yourself at e.g. `E:\Niramaya\secrets\niramaya-anomaly.env` from `.env.example`; never inside the repo,
never pasted into chat. Use different values for the admin and test passwords. Pass it with `--env-file`.

## Disposable test instance (permission tests only)
`docker-compose.test.yml`: project `niramaya-anomaly-test`, container `niramaya-anomaly-test-db`, network `niramaya_anomaly_test_net`,
`127.0.0.1:55434`, data on **tmpfs** (no named or anonymous volume exists, so there is nothing to delete but the container). It
never mounts `niramaya_anomaly_pgdata`. The tests refuse any target other than `127.0.0.1:55434` and explicitly refuse
port 55433 and database `anomaly` (`tests/pg_test_guard.py`, itself unit-tested).

Remove it (touches only the `niramaya-anomaly-test` project; no volume flags are needed or used):
```
docker compose --env-file $ENVFILE -p niramaya-anomaly-test -f data-platform/docker-compose.test.yml down
docker ps -a --format '{{.Names}}'          # niramaya-anomaly-test-db must be gone, niramaya-anomaly-db must remain
docker volume ls --format '{{.Name}}'       # niramaya_anomaly_pgdata must still be listed
```
Fallback if compose cannot find the project: `docker rm -f niramaya-anomaly-test-db` then `docker network rm niramaya_anomaly_test_net`.
**Never** remove volumes in this repo's workflows; the persistent data lives in `niramaya_anomaly_pgdata`.

## Step 5 runbook (NOT executed; each phase needs your go-ahead)
Run from WSL (`wsl -d Ubuntu-Docker`) in `/mnt/e/Niramaya/hcm-hackathon/anomaly-flags`; `ENVFILE=/mnt/e/Niramaya/secrets/niramaya-anomaly.env` (not named `ENV`: `sh` treats `$ENVFILE` as a startup file to source).
1. **Read-only validation:** `sh data-platform/scripts/docker_preflight.sh` (names/ports free, tag exists, `config --quiet` for both compose files, env var required).
2. **Image pull:** `docker pull postgres:15.17`, then record the digest (above).
3. **Persistent container:** `docker compose --env-file $ENVFILE -f data-platform/docker-compose.yml up -d`, then wait for `docker inspect niramaya-anomaly-db --format '{{.State.Health.Status}}'` = `healthy`.
4. **Migrations (as `anomaly_admin` only), in version order, applying only the versions missing from `meta.schema_migrations` (the ledger; V001-V003 are applied, V004 is NOT yet applied to the persistent database and needs its own approval and a fresh backup first). Never re-run an already-applied version: V004 deliberately drops columns that V002 indexes, so V002 cannot be replayed after it. Every migration runs as ONE transaction, so a failure leaves no partial schema change:**
   `PGPASSWORD="$(grep '^ANOMALY_ADMIN_PASSWORD=' $ENVFILE | cut -d= -f2- | tr -d '\r')" docker exec -i -e PGPASSWORD niramaya-anomaly-db psql -U anomaly_admin -d anomaly -X -v ON_ERROR_STOP=1 --single-transaction -f - < data-platform/sql/V00N__*.sql`
   (`--single-transaction` wraps the whole file in BEGIN/COMMIT and only takes effect together with `-f`/`-c`, hence `-f -`, which reads the file from stdin; the migration files contain no BEGIN/COMMIT of their own, and without the flag a mid-way failure leaves a half-migrated schema. Verified on PostgreSQL 15.17 by `tests/test_stage2c_real_pg.py` and `tests/test_real_v004_migration.py`.)
   then read-only checks: `SELECT version FROM meta.schema_migrations ORDER BY 1;` and `scripts/verify_grants.sql` (catalogue functions only).
5. **Disposable instance + permission tests:** `docker compose --env-file $ENVFILE -p niramaya-anomaly-test -f data-platform/docker-compose.test.yml up -d`, wait healthy, run
   `NIRAMAYA_TEST_PG_URL=postgresql://postgres@127.0.0.1:55434/postgres NIRAMAYA_TEST_PG_DISPOSABLE=yes PGPASSWORD=<test password from env file> python -m pytest data-platform/tests/test_privileges_integration.py -q -rs`, then remove it as above.
No test object is ever created in the persistent database. Role passwords for `anomaly_loader`/`anomaly_engine` are a later step.

## Loader (step 6)
`extract/loader.py` takes RAW source-shaped rows per table (an in-memory iterable; **no source connection, no live extraction**) and,
in ONE transaction run as role `anomaly_loader` (via `SET ROLE`), upserts them into `src.*` by source primary key.
* **Transform first:** worker ids are pseudonymised, `details` is re-validated by type, party types fail closed, text/number
  types are checked. A row that cannot be stored faithfully is **quarantined** (dropped, counted by fixed reason code). Nothing
  but the transformed row is ever sent to the database.
* **Upsert:** rows are keyed by the source id; re-importing updates in place (`_batch_id` moves to the newest batch), later
  duplicates inside one batch win, rows absent from a batch are NOT deleted (snapshots are additive). `isdeleted` is stored as-is.
* **Stock side policy v1** (`extract/stock_policy.py`, an assumption to confirm on real data): load only the warehouse's DISPATCHED
  issue (WAREHOUSE->STAFF) and the warehouse's RECEIVED/RETURNED return (STAFF->WAREHOUSE); count (never store) the counterpart
  ends and everything else, by closed-vocabulary label. The selection is recorded in the manifest.
* **Key check:** a batch is refused (before any row is read) if an earlier non-failed batch used a different pseudonym key
  fingerprint; the same check repeats atomically inside the transaction.
* **Scope and cap are mandatory:** `Loader.load(tables, scope)` requires a validated `Scope` (<= 50 projects, <= 366-day window,
  `max_rows` 1..2,000,000, default 200,000). There is no separate `max_rows` argument and no call path without a scope; a missing
  or invalid scope fails closed (`scope_required` / `scope_invalid`) before any database contact.
* **Truncation:** more rows than `max_rows` for any table aborts the batch (rolled back, `FAILED` audit row). The source query
  fetches `max_rows + 1`, so exactly one extra row means "truncated".
* **Failure:** everything rolls back; a best-effort `FAILED` row in `src.import_batch` carries only a code or SQLSTATE. Source
  exceptions are never chained, logged or echoed; database error text is never surfaced (`VERBOSITY=sqlstate`).
* **Manifest** (`src.import_batch.manifest`, plus `row_counts`, `rejected_counts`, `quarantine_counts`, `orphan_report`): per-table
  received/accepted/distinct/duplicate/soft-deleted/quarantined/excluded counts, min/max `createdtime`/`startdate`, an
  order-independent id checksum (sum of SHA-256 of the SOURCE primary keys), rejected JSON values by key NAME, stock selection,
  allow-list version and SHA-256, key fingerprint, scope. Aggregates only.
* **Orphans:** for 10 parent/child relations the database counts `checked`, `null_reference` and `orphans` among this batch's rows.
  Parents are never invented and children never dropped.
* **Facility ids are kept exactly as received** (no case-folding, no trimming) in `sender_ref`/`receiver_ref`, so they match the
  untouched `facilityid` column; worker ids are still normalised before pseudonymisation.
* **Memory:** each table's distinct-id set is released as soon as that table is finished (the manifest keeps only the count,
  duplicate count and order-independent checksum), so peak id memory is one table, not the sum of all tables.
* **Where raw worker ids can exist:** only in the dicts passed to `Loader.load` (memory). Tests search the database, every byte
  sent to psql, logs, stdout/stderr, manifests and exception text for them.
* **V004** adds the manifest columns and grants `TEMPORARY` on the database to `anomaly_loader` only (staging uses temp tables).
  Apply it to the persistent database as `anomaly_admin` only when you approve (the loader cannot run there before that).
* Run the DB tests only against the disposable instance: `tests/test_loader_integration.py` (guarded to 127.0.0.1:55434).

## Backup and restore (`backup/`)
**Status:** the tooling was drilled on throw-away instances with fabricated data (`docker-compose.backup-test.yml`). A first backup of
the persistent local database was then taken (2026-12-22) and restore-tested on a disposable instance. That database held only its
schema, migration ledger V001-V003 and grants, **no data rows**, so no imported data is protected by any backup yet: take a new backup
(and verify it) before and after the first real import. A backup counts as verified only once its restore has been drilled.

**What a backup contains** (`pg_dump -Fc`, run INSIDE the database container so tool and server versions always match):
* IN the archive: schemas `src`, `app`, `meta` (and the empty `public`) with data, sequences, constraints, ownership and ACLs.
* NOT in the archive: roles (cluster objects; their names and attributes, without passwords, are recorded in the manifest) and
  database-level privileges (`CONNECT`/`TEMPORARY`, also in the manifest; the restore tool re-applies them). Role passwords and
  secrets are never backed up; the env files are never read.
* Next to it, `<name>.dump.manifest.json`: file name, UTC time, PostgreSQL version, database, format, size, SHA-256, schemas,
  tool versions, and an aggregate inventory (row COUNTS, sequence positions, structure digests, role flags, privilege summary,
  migration ledger versions). No passwords, connection strings, rows or ids. A failed run leaves only `<name>.dump.failed.json`
  (status and a short error code); never a partial dump.

**Create** (the destination must already exist, be outside every Git working tree, and, on Windows, off the system drive):
```
$env:NIRAMAYA_DOCKER_CMD = "wsl -d Ubuntu-Docker -e docker"        # how to reach docker from this machine
$env:<PASSWORD_VAR> = <value read from the right env file, never typed or printed>
python -m backup.cli backup --container <container> --db <database> --user <role> --dest E:\Niramaya\backups\anomaly --password-env <PASSWORD_VAR>
```
Files are written as hidden `.partial` files, validated (`pg_restore -l`), then published with a hard link that fails if the
name exists, so nothing is ever overwritten. The inventory is taken before and after the dump; if the database changed in
between, the backup is refused (retry). There is no retention or deletion logic.

**Verify** (offline, no database needed): `python -m backup.cli verify --backup <file>.dump` checks manifest structure, size and
SHA-256. Independently: `(Get-FileHash <file>.dump -Algorithm SHA256).Hash.ToLower()` must equal `sha256` in the manifest.

**Restore to a disposable database** (never in place):
```
python -m backup.cli restore --backup <file>.dump --container niramaya-backup-test-db --admin-user postgres --target-db restore_<name> --password-env <PASSWORD_VAR>
```
Refused before any command runs unless the container is a disposable `niramaya-(backup-test|restore-*|scratch-*)-db` and the
database is `restore_*`/`scratch_*`/`niramaya_test_*`; the persistent container, database `anomaly`, port 55433, volume
`niramaya_anomaly_pgdata`, network and compose project are protected by name and, for the container, by `docker inspect --format`
of ports/mounts/networks. Then: manifest + SHA-256, archive header/version (format CUSTOM; same PostgreSQL major as the server;
archive not made by a newer pg_dump), required roles present with identical attributes, target database must NOT exist (nothing is
modified if it does), `CREATE DATABASE ... OWNER <recorded owner> TEMPLATE template0`, database ACL replay, `pg_restore
--exit-on-error --single-transaction` (no `--clean`, no `--create`), and post-restore checks (connection; schemas; migration
ledger; tables, columns, constraints; row counts; sequence positions; ownership; schema/table/database privileges; roles;
no unexpected schemas or databases; pg_restore silent). Any failure drops ONLY the database this run created. Output is check
names and codes only; `pg_restore` stderr is discarded because it can quote object names or row fragments.

**Roles and ownership.** Objects keep their original owners and ACLs, so these roles must already exist in the target cluster with
the SAME attributes before the restore (the tool lists nothing but the fact and refuses otherwise): `anomaly_admin`,
`anomaly_loader`, `anomaly_engine` (create them with the V001 logic; the container bootstrap user `anomaly_admin` is a superuser
with all flags set). Passwords are not part of a backup; set them afterwards from your secret store.

**Future production restore (disaster recovery).** Never restore over the live database. 1) Start a NEW, empty instance with a new
name, volume and port. 2) Create the roles. 3) Restore with this tool into `restore_<date>` and read every check. 4) Only with explicit
approval, promote: stop writers, then `ALTER DATABASE restore_<date> RENAME TO anomaly` on that fresh instance and point the apps to it
(the tool deliberately refuses the name `anomaly`). The bootstrap-role scenario below was rehearsed on a disposable instance with fabricated data; a drill with a real backup of the
persistent database is still outstanding.

**Where to store.** `E:\Niramaya\backups\anomaly` (outside the repository; never C:). Copy to a second, separate protected location
(another disk or an encrypted cloud/off-site store), then re-verify there:
`Copy-Item <file>.dump*, <dest>` followed by `python -m backup.cli verify --backup <dest>\<file>.dump`. Keep the manifest with the dump.
Restrict access (`icacls <dir> /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`), encrypt off-site copies, and treat every backup as
sensitive: once HCM data is imported they hold pseudonymised worker ids and source records. Never commit them (`*.dump` is ignored).

**Avoiding the persistent database by accident.** Restore refuses it by name, port, volume, network and project; the integration
tests only talk to `niramaya-backup-test-db`; no script reads `niramaya-anomaly.env`; the drill instance has its own env file
(`niramaya-backup-test.env`, one variable). `docker compose down` removes containers and networks but keeps named volumes;
`down -v` (or `docker volume rm/prune`) DELETES volumes: never use it on the persistent project, whose data lives in
`niramaya_anomaly_pgdata`. `down` also needs the env file because Compose interpolates the required password variable.

**The drill instance** (own project, container, network, port 55435, tmpfs, no volumes):
```
docker compose --env-file E:\Niramaya\secrets\niramaya-backup-test.env -p niramaya-backup-test -f data-platform/docker-compose.backup-test.yml up -d
docker compose --env-file E:\Niramaya\secrets\niramaya-backup-test.env -p niramaya-backup-test -f data-platform/docker-compose.backup-test.yml down
```
**Tests:** `python -m pytest tests/test_backup_unit.py tests/test_compose_and_hygiene.py -q` (no Docker). Integration (needs the
drill instance): set `NIRAMAYA_BACKUP_TEST_CONTAINER=niramaya-backup-test-db`, `BACKUP_TEST_PG_PASSWORD` (from the drill env file) and
`NIRAMAYA_DOCKER_CMD="wsl -d Ubuntu-Docker -e docker"`, then `python -m pytest tests/test_backup_integration.py -q`.

### Rehearsal with the real bootstrap role configuration (2026-12-22, fabricated data, disposable instance)
`docker-compose.restore-role-test.yml` (project `niramaya-restore-role-test`, container `niramaya-restore-role-test-db`, network
`niramaya_restore_role_test_net`, `127.0.0.1:55436`, tmpfs, no volumes, its own env file `niramaya-restore-role-test.env`) is
bootstrapped like the real container (`POSTGRES_USER=anomaly_admin`), so the administrator has the documented attributes:
SUPERUSER, CREATEDB, CREATEROLE, REPLICATION, BYPASSRLS, LOGIN, no connection limit. The REAL migrations V001-V004 then create
`anomaly_loader` (LOGIN, all privilege flags off, limit 4, search_path=src) and `anomaly_engine` (same, limit 10, search_path=app).
Sequence: apply V001-V004 and fabricate data -> back up with this tool -> destroy and recreate the whole cluster (fresh, tmpfs) ->
recreate the roles by running the real `V001` in a scratch database (then drop it) -> `restore` into `restore_rehearsal_a` ->
compare aggregate hashes with the source, run `scripts/verify_grants.sql` on the restored database, and re-check privileges.
Result: all 19 checks true; hashes, sequence position and ledger (V001-V004) identical; `verify_grants.sql` reported ALL CHECKS
PASSED; the earlier fabricated backup, whose manifest records an administrator WITHOUT the four extra flags, is correctly REFUSED with
`role_attributes_mismatch` (the check was not relaxed). Automated: `tests/test_restore_role_rehearsal.py` (same cluster; set
`NIRAMAYA_RESTORE_ROLE_TEST_CONTAINER`, `RESTORE_ROLE_TEST_PG_PASSWORD`, `NIRAMAYA_DOCKER_CMD`). Not covered: the actual persistent
database's attributes were never queried; they are taken from the migrations and the PostgreSQL bootstrap-superuser rule.

## Extraction pipeline (source -> loader), stage 2
**Status: written and unit-tested against fabricated rows, an in-process fake source and a stand-in `psql` executable. It has NEVER
been run against the HCM source or against any PostgreSQL server.** The parts that only a real server can confirm are listed under
"Not verified yet".

**Flow** (`python -m extract.run_snapshot ...`; dry run unless `--execute`):
1. Load the pseudonymisation key (`PSEUDONYM_KEY` / `PSEUDONYM_KEY_FILE`); absent or invalid = stop. The key is never generated here.
2. `loader.preflight()`: refuse a key whose fingerprint differs from earlier batches, before the source is contacted.
3. `SourceSession.start()`: one psql session, `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, `statement_timeout` 120 s, TLS
   `sslmode=require` (default, as documented by the organisers) or `verify-full`; plaintext and every other mode
   (`disable`/`allow`/`prefer`/`verify-ca`) are refused, with no override and no silent downgrade. The session reports its state and the client checks
   read-only = on, isolation = repeatable read, timeout = 120 s and `pg_stat_ssl` = true BEFORE any extraction query is sent; a
   server-side `DO` block raises if the first two are wrong.
4. `loader.load(session.tables(), scope, ...)`: the loader opens its ONE destination transaction and pulls the source stream table by
   table (allow-list order), pseudonymises, validates, quarantines and upserts. Rows are never collected: one text line at a time from
   psql (bounded queue), chunks of 400 to the destination.
5. `session.close()` in `finally` (success, failure, cancellation): the psql child is ended or killed, pipes and threads released.

**What is extracted.** Only what `allowlist.yml` lists (8 tables, reviewed columns), through the queries `build_queries` generates. Callers
cannot pass SQL, table names or column names; each statement is re-validated against a closed vocabulary just before it is sent. Scope
values travel as psql variables (`:'name'`), never as SQL text. Never extracted: `individual`, `individual_identifier`, household
tables, the `address` table and any coordinates, address ids, names, phone numbers, e-mail addresses, dates of birth, photos,
beneficiary names, the raw beneficiary identifier and the raw `additionaldetails` (only 9 approved keys). Source ids and timestamps are copied exactly.

**Limits** (enforced in `Scope`, the session and the loader): <= 50 projects, <= 366 days, 1..2,000,000 rows per table (default
200,000), each query ends `LIMIT max_rows + 1`; one extra row means truncation and the WHOLE batch is rejected and rolled back.
`project_beneficiary` is project-scoped with no date filter. The stream itself is also capped, so a misbehaving source cannot flood
the loader.

**Privacy.** Raw worker and beneficiary ids exist only inside the rows streamed to the loader (memory). The loader pseudonymises with
HMAC-SHA-256 (`p1_...` for workers, `b1_...` for beneficiaries, separate domains) before any byte is sent to the destination.
Source credentials and TLS settings (`SRC_PG*`) reach only the source psql's environment, never argv, logs, exceptions, manifests or the
destination psql; the destination URL and the key never reach the source psql. Errors are fixed codes or a 5-character SQLSTATE; quarantine and manifests are aggregate counts by fixed reason.

**Batch and re-extraction semantics** (`extract/snapshot.py`). Each extraction is one batch with a unique id, stored on every row it
touches. A failed or interrupted extraction rolls back completely and can leave only a `FAILED` audit row, never selected as active.
Loading is additive: a record absent from a later extraction is NOT deleted or soft-deleted (`isdeleted` is only the source's own
flag); it keeps its old batch id and is therefore stale. **Readers must select `_batch_id = <one explicit COMPLETE batch>`**
(`snapshot.current_rows_sql`; `snapshot.active_batch_sql` finds the newest COMPLETE batch for one exact scope). No reconciliation
policy exists; removing stale rows needs a separate, verified, audited decision.

**Stock is OFF.** `--include-stock` is refused unless `--stock-scope-verified` is also given, and that flag is legitimate only after a
person has checked all of `extract.source.STOCK_VERIFICATION_REQUIRED`: (1) `stock.referenceid`/`referenceidtype` really carry the
project id for the rows needed (this scope was an assumption from aggregate shapes and was never tested on the source); (2) the v1
issue/return side policy in `stock_policy.py` matches how HCM logs both ends of a transfer; (3) STAFF/WAREHOUSE are the only party
types for the chosen projects; (4) stock quantities and `task_resource` quantities share a unit.

**Environment for `--execute`** (never on the command line): `SRC_PGHOST`, `SRC_PGPORT` (optional), `SRC_PGDATABASE`, `SRC_PGUSER`,
`SRC_PGPASSWORD`, `SRC_PGSSLMODE` (optional: `require`, the default, or `verify-full`), `SRC_PGSSLROOTCERT` (only for `verify-full`:
absolute path to the source server's trusted CA certificate, PEM), `PSEUDONYM_KEY` or `PSEUDONYM_KEY_FILE`, `DEST_PGURL` (no password;
`PGPASSWORD` for the destination), keep them outside the repository.

**Source TLS.** Two modes are accepted, nothing else:
* `require` (default; this is what the organisers' own connection instructions use): the connection is **encrypted, but the server is
  not authenticated**, so it does not protect against someone impersonating the database. The manifest records
  `tls_verification: encrypted_only`. `SRC_PGSSLROOTCERT`, if set, is ignored (not validated, not passed to psql), so a CA left in the
  environment can never make a merely encrypted connection look verified.
* `verify-full`: encryption, certificate chain **and** host name. It needs `SRC_PGSSLROOTCERT`, an absolute path to the source
  server's trusted CA (PEM, at most 1 MiB, no private key), checked when the configuration is read and again immediately before psql
  starts. Missing or invalid means a fixed refusal ("verified TLS cannot be established: ...") that never contains the path, host or
  file content. The manifest records `tls_verification: verified`. Use it whenever the CA is available; no CA is generated or guessed.

Plaintext (`disable`/`allow`/`prefer`) and `verify-ca` are refused. No certificate, key or credential belongs in this repository
(`*.pem`, `*.crt`, `*.cer` are git-ignored). If the source sits behind a connection pooler, `pg_stat_ssl` and the `PGOPTIONS` startup
options need checking on the real path, and libpq's `require` may behave like `verify-ca` if a default `root.crt` exists on the machine
running psql (see "Not verified yet").

**One active snapshot scope (current limitation).** `_batch_id` records the last batch that touched a row, not batch membership, so two
COMPLETE batches with overlapping but different scopes could not both be read back correctly. The loader therefore **refuses** a new
batch while a COMPLETE batch with a **different** scope (other project set or other date window) exists: error
`snapshot_scope_conflict`, CLI exit 2 with nothing changed. The check runs in `Loader.preflight(scope)` (before the source is
contacted), again at the start of `Loader.load()` (before any row is read) and a third time inside the load transaction after the
advisory lock (so two concurrent loads cannot both pass). Re-running the **identical** scope (project order and `max_rows` are not part
of the identity) is allowed; failed and still-running batches never count. Nothing is deleted, replaced or purged automatically, and
there is deliberately no override. Supporting more than one scope needs a batch-membership table (a new migration) first; until then,
changing scope means a deliberate, separately approved reset of `src`.

**Not verified yet** (needs an approved disposable-PostgreSQL test, or the real source): the real `psql` interaction (output
flushing, `COPY ... TO STDOUT` text, psql variable interpolation inside COPY, `pg_stat_ssl` visibility for the source account), the
SQL of the source queries on the real schema, and an end-to-end load into PostgreSQL through this pipeline. Known trade-off: the 120 s
statement timeout covers each table's whole COPY, including the time the loader takes to consume it, so a very large table loaded
slowly fails closed (nothing imported) rather than risking a longer-lived source statement.
