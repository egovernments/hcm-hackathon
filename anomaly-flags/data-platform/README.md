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
| 7+ real-data import, role passwords | **not started, needs separate approval** |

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
4. **Migrations (as `anomaly_admin` only), in order V001, V002, V003:**
   `PGPASSWORD="$(grep '^ANOMALY_ADMIN_PASSWORD=' $ENVFILE | cut -d= -f2- | tr -d '\r')" docker exec -i -e PGPASSWORD niramaya-anomaly-db psql -U anomaly_admin -d anomaly -X -v ON_ERROR_STOP=1 < data-platform/sql/V00N__*.sql`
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
