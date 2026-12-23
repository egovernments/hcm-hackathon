"""Snapshot loader (Stage 1 step 6). Takes RAW source-shaped rows (an in-memory iterable per table), applies the allow-list
transformations (worker pseudonymisation, typed JSON filtering, fail-closed party types, stock-side policy), and upserts them
into src.* by SOURCE primary key inside ONE transaction, then records an aggregate manifest in src.import_batch.

Privacy properties (each unit/integration-tested):
* Raw worker ids exist only in the dicts handed in. They are replaced by pseudonyms BEFORE any byte is sent to the database;
  nothing is logged, written to a file, put in a manifest, or placed in an exception message.
* Reporting is aggregate-only: fixed reason codes and counts, never values.
* The database error text is never surfaced (psql runs with VERBOSITY=sqlstate); only the 5-character SQLSTATE is kept.

There is NO source connection here and no live extraction: rows come from the caller. Nothing in this module connects to HCM.
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import re
import subprocess
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Mapping
from urllib.parse import urlsplit

from . import orphans, stock_policy
from .allowlist import ALLOWLIST_PATH, SOURCE_SCHEMA, Allowlist, Table
from .allowlist import load as load_allowlist
from .build_queries import Scope, ScopeError
from .manifest import TableStats
from .pseudonym import key_fingerprint
from .transform import QuarantineRow, transform_row

log = logging.getLogger("niramaya.loader")

LOADER_ROLE = "anomaly_loader"
KEY_MISMATCH_SQLSTATE = "NK001"
SCOPE_CONFLICT_SQLSTATE = "NK003"
SCOPE_CONFLICT_CODE = "snapshot_scope_conflict"
MAX_TEXT = 1000
# Text is stored only if it can be streamed to psql faithfully. TAB, LF and CR are escaped by copy_field; every OTHER C0 control
# (0x01-0x08, 0x0B, 0x0C, 0x0E-0x1F; NUL is already rejected as bad_type) is unsupported and the row is quarantined with a fixed reason, never altered or stripped.
# U+001A in particular is END-OF-FILE for a Windows text-mode stdin: psql would silently stop reading the COPY stream there.
UNSUPPORTED_CONTROL = re.compile(r"[\x01-\x08\x0b\x0c\x0e-\x1f]")
STDIN_EOF_BYTE = b"\x1a"
ACK_PREFIX = "NMT-COMMITTED "
CHUNK = 400
NOTE_RE = re.compile(r"^[A-Za-z0-9 _.,:;()\-]{0,200}$")


class LoaderError(Exception):
    """Aggregate-only: `code` is a fixed short code (or a SQLSTATE); the message never contains data."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class KeyMismatch(LoaderError):
    pass


class TruncatedExtract(LoaderError):
    pass


class ScopeConflict(LoaderError):
    """A COMPLETE batch with a DIFFERENT scope already exists. Only one active snapshot scope is supported (see extract/snapshot.py)."""


# ----------------------------------------------------------------------------------------------- encoding helpers
def copy_field(v) -> str:
    """One value in PostgreSQL COPY text format."""
    if v is None:
        return "\\N"
    if v is True:
        return "t"
    if v is False:
        return "f"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, dict):
        v = json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return str(v).replace("\\", "\\\\").replace("\t", "\\t").replace("\n", "\\n").replace("\r", "\\r")


def sql_literal(v) -> str:
    """Literal for values the LOADER itself controls (ids, counts, validated tokens); needs standard_conforming_strings=on."""
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    s = str(v)
    if "\x00" in s:
        raise ValueError("NUL in literal")
    return "'" + s.replace("'", "''") + "'"


def ack_line(batch: str) -> str:
    """The one line psql prints AFTER the batch was committed and read back as COMPLETE. Its absence means: not proven committed."""
    return f"{ACK_PREFIX}{batch} COMPLETE"


def guard_stdin_bytes(data: bytes) -> None:
    """Last line of defence for everything sent to psql: the Windows end-of-file byte must never reach it (fail closed)."""
    if STDIN_EOF_BYTE in data:
        raise LoaderError("unsupported_control_character")


def _valid_for_type(ctype: str, v) -> bool:
    if v is None:
        return True
    if ctype == "text":
        return isinstance(v, str) and len(v) <= MAX_TEXT and "\x00" not in v and _utf8_ok(v)
    if ctype == "bigint":
        return isinstance(v, int) and not isinstance(v, bool) and -(2**63) <= v < 2**63
    if ctype == "integer":
        return isinstance(v, int) and not isinstance(v, bool) and -(2**31) <= v < 2**31
    if ctype == "double":
        return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
    if ctype == "boolean":
        return isinstance(v, bool)
    return False


def _utf8_ok(s: str) -> bool:
    try:
        s.encode("utf-8")
        return True
    except UnicodeEncodeError:
        return False


def validate_row(table: Table, row: dict) -> None:
    """Raise QuarantineRow (fixed reason code) if a transformed row cannot be stored faithfully."""
    for c in table.columns:
        v = row.get(c.target)
        if c.type == "text" and isinstance(v, str) and UNSUPPORTED_CONTROL.search(v):
            raise QuarantineRow(f"{table.name}.{c.target}:control_char")      # reason code only, never the value
        if not _valid_for_type(c.type, v):
            raise QuarantineRow(f"{table.name}.{c.target}:bad_type")
    pk = next(c.target for c in table.columns if c.name == table.pk)
    if row.get(pk) in (None, ""):
        raise QuarantineRow(f"{table.name}:pk_missing")


_EXTRACTION_KEY = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
_EXTRACTION_TEXT = re.compile(r"^[A-Za-z0-9 _.,:;()+/\-]{0,120}$")


def clean_extraction(meta: Mapping[str, object] | None) -> dict:
    """Provenance of the extraction (server version, timestamp, isolation...) for the manifest. Only short, plain, aggregate-style
    values are accepted, so nothing that looks like a connection string, host, credential or row content can ride along."""
    if not meta:
        return {}
    if len(meta) > 20:
        raise LoaderError("extraction_invalid")
    out: dict = {}
    for k, v in meta.items():
        ok = isinstance(k, str) and _EXTRACTION_KEY.match(k)
        if isinstance(v, bool) or (isinstance(v, int) and abs(v) < 10**12):
            pass
        elif isinstance(v, str) and _EXTRACTION_TEXT.match(v) and "://" not in v and "@" not in v:
            pass
        elif isinstance(v, (list, tuple)) and len(v) <= 20 and all(isinstance(i, str) and _EXTRACTION_TEXT.match(i) for i in v):
            v = list(v)
        else:
            ok = False
        if not ok:
            raise LoaderError("extraction_invalid")
        out[k] = v
    return out


def allowlist_digest(path: Path | str = ALLOWLIST_PATH) -> str:
    data = Path(path).read_bytes().replace(b"\r\n", b"\n")
    return hashlib.sha256(data).hexdigest()


# ----------------------------------------------------------------------------------------------- transport
class PsqlTransport:
    """Streams a script to one psql process. Credentials come from the environment (PGPASSWORD etc.), never from arguments."""

    def __init__(self, conninfo: str, psql: str = "psql"):
        u = urlsplit(conninfo)
        if u.scheme not in ("postgresql", "postgres") or u.password or "password" in u.query.lower():
            raise LoaderError("conninfo_invalid")
        self.conninfo, self.psql = conninfo, psql
        self.proc: subprocess.Popen | None = None

    def start(self) -> None:
        # The destination psql never needs the HCM source credentials or the pseudonymisation key: do not hand them over.
        env = {k: v for k, v in os.environ.items() if not k.startswith(("SRC_PG", "PSEUDONYM_KEY"))}
        env["PGAPPNAME"] = "niramaya-snapshot-loader"
        self.proc = subprocess.Popen(
            [self.psql, self.conninfo, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
        )

    def send(self, data: bytes) -> None:
        guard_stdin_bytes(data)
        try:
            self.proc.stdin.write(data)
        except (BrokenPipeError, OSError):
            # psql most likely stopped on an error; surface only its SQLSTATE
            _, _, err = self.finish()
            raise LoaderError(_sqlstate(err) if "ERROR" in err else "transport_closed") from None

    def finish(self) -> tuple[int, str, str]:
        try:
            self.proc.stdin.close()
        except OSError:
            pass
        out = self.proc.stdout.read().decode("utf-8", "replace")
        err = self.proc.stderr.read().decode("utf-8", "replace")
        return self.proc.wait(), out, err

    def abort(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait()
        for s in (self.proc.stdin, self.proc.stdout, self.proc.stderr) if self.proc else ():
            try:
                s.close()
            except OSError:
                pass


def _sqlstate(stderr: str) -> str:
    m = re.search(r"ERROR:\s+([0-9A-Z]{5})\b", stderr)
    return m.group(1) if m else "UNKNOWN"


# ----------------------------------------------------------------------------------------------- loader
class Loader:
    def __init__(self, conninfo: str, key: bytes, allow: Allowlist | None = None, role: str = LOADER_ROLE,
                 transport_factory=None):
        if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", role):
            raise LoaderError("role_invalid")
        self._conninfo, self._key, self._role = conninfo, key, role
        self.allow = allow or load_allowlist()
        self._factory = transport_factory or (lambda: PsqlTransport(conninfo))
        self._t = None
        if transport_factory is None:
            PsqlTransport(conninfo)          # validate the connection string early (no embedded password etc.)

    # single egress for every byte that leaves this process towards the database (tests tap this)
    def _send(self, text: str) -> None:
        data = text.encode("utf-8")
        guard_stdin_bytes(data)
        self._t.send(data)

    def _run_once(self, sql: str) -> str:
        t = self._factory()
        t.start()
        try:
            t.send(sql.encode("utf-8"))
            rc, out, err = t.finish()
        except LoaderError:
            t.abort()
            raise
        if rc != 0:
            raise LoaderError(_sqlstate(err))
        return out

    # ------------------------------------------------------------------------------------------- key check
    def _preheader(self) -> str:
        return ("\\set VERBOSITY sqlstate\nSET standard_conforming_strings = on;\nSET client_encoding = 'UTF8';\n"
                "SET client_min_messages = warning;\n")

    def _key_conflict_sql(self, fp: str) -> str:
        return (f"SELECT count(*) FROM src.import_batch WHERE pseudonym_key_fp IS NOT NULL "
                f"AND pseudonym_key_fp <> {sql_literal(fp)} AND status <> 'FAILED'")

    def _scope_conflict_sql(self, scope: Scope) -> str:
        """Rows of COMPLETE batches whose scope differs from `scope` (other project set, other window, or no recorded scope at all:
        fail closed). Failed and still-running batches never count. `max_rows` and `note` are not part of a scope's identity."""
        ids = "ARRAY[" + ",".join(sql_literal(p) for p in sorted(scope.project_ids)) + "]::text[]"
        return ("SELECT 1 FROM src.import_batch WHERE status = 'COMPLETE' AND ("
                "(SELECT array_agg(p ORDER BY p) FROM unnest(scope_project_ids) AS p) IS DISTINCT FROM " + ids +
                f" OR from_ms IS DISTINCT FROM {int(scope.from_ms)} OR to_ms IS DISTINCT FROM {int(scope.to_ms)})")

    def _precheck(self, fp: str, scope: Scope) -> None:
        """ONE read-only query, before any source row is read: 0 = fine, 1 = pseudonymisation key conflict, 2 = scope conflict."""
        key_sql = self._key_conflict_sql(fp).replace("SELECT count(*)", "SELECT 1")
        out = self._run_once(self._preheader() + f"SET ROLE {self._role};\n"
                             f"SELECT CASE WHEN EXISTS ({key_sql}) THEN 1 WHEN EXISTS ({self._scope_conflict_sql(scope)}) THEN 2 ELSE 0 END;\n")
        verdict = out.strip()
        if verdict == "0":
            return
        if verdict == "1":
            raise KeyMismatch("key_fingerprint_mismatch")
        if verdict == "2":
            raise ScopeConflict(SCOPE_CONFLICT_CODE)
        raise LoaderError("precheck_unexpected_result")          # anything else: fail closed, never proceed

    def preflight(self, scope: Scope) -> None:
        """Refuse a mismatched pseudonymisation key or a conflicting snapshot scope BEFORE any source is contacted. Reads nothing
        and writes nothing; `load()` repeats the checks (and again atomically inside its transaction)."""
        if not isinstance(scope, Scope):
            raise LoaderError("scope_required")
        try:
            scope.validate()
        except ScopeError:
            raise LoaderError("scope_invalid") from None
        self._precheck(key_fingerprint(self._key), scope)

    # ------------------------------------------------------------------------------------------- load
    def load(self, tables: Mapping[str, Iterable[dict]], scope: Scope, note: str | None = None,
             source_server_version: str | None = None, extraction: Mapping[str, object] | None = None) -> dict:
        """`scope` is MANDATORY and is the only source of the row cap: there is no separate max_rows argument and no way to
        load without a validated project scope, time window and cap (default 200,000; hard maximum 2,000,000). Anything
        missing or invalid fails closed BEFORE any database contact."""
        if not isinstance(scope, Scope):
            raise LoaderError("scope_required")
        try:
            scope.validate()                      # projects <= 50, window <= 366 days, 1 <= max_rows <= HARD_MAX_ROWS, types
        except ScopeError:
            raise LoaderError("scope_invalid") from None
        max_rows: int = scope.max_rows
        unknown = set(tables) - set(self.allow.tables)
        if unknown:
            raise LoaderError("unknown_table")
        if note is not None and not NOTE_RE.match(note):
            raise LoaderError("note_invalid")
        extraction = clean_extraction(extraction)
        fp = key_fingerprint(self._key)
        self._precheck(fp, scope)                   # refuses a mismatched key or a conflicting scope BEFORE any row is read

        batch = str(uuid.uuid4())
        stats = {n: TableStats(t) for n, t in self.allow.tables.items()}
        self._t = self._factory()
        failure: tuple[type, str] | None = None
        out, completed = "", False
        try:
            self._t.start()
            self._send(self._preheader() + "BEGIN;\n" + f"SET ROLE {self._role};\n"
                       "SELECT pg_advisory_xact_lock(hashtext('niramaya_src_loader'));\n"
                       "DO $$ BEGIN IF EXISTS (" + self._key_conflict_sql(fp).replace("SELECT count(*)", "SELECT 1")
                       + f") THEN RAISE EXCEPTION 'key' USING ERRCODE = '{KEY_MISMATCH_SQLSTATE}'; END IF; END $$;\n"
                       # same guard again, atomically: after the advisory lock, so two concurrent loads cannot both pass it
                       "DO $$ BEGIN IF EXISTS (" + self._scope_conflict_sql(scope)
                       + f") THEN RAISE EXCEPTION 'scope' USING ERRCODE = '{SCOPE_CONFLICT_SQLSTATE}'; END IF; END $$;\n")
            self._send(self._insert_batch_sql(batch, fp, scope, note, source_server_version, max_rows))
            for name, table in self.allow.tables.items():
                self._load_table(batch, table, tables.get(name, ()), stats[name], max_rows)
            self._send(self._final_sql(batch, stats, fp, scope, max_rows, extraction))
            rc, out, err = self._t.finish()
            if rc != 0:
                raise LoaderError(_sqlstate(err))
            # An exit code is NOT proof of commit: a truncated or interrupted script can end with status 0 and no COMMIT. Only the
            # marker printed after COMMIT (and a read-back of the COMPLETE row) proves it.
            if ack_line(batch) not in {l.strip() for l in out.splitlines()}:
                raise LoaderError("commit_unacknowledged")
            completed = True
        except Exception as exc:  # noqa: BLE001
            # Never re-raise or chain the original: it may carry row content (e.g. from the caller's iterator).
            if isinstance(exc, LoaderError):
                failure = (type(exc), exc.code)
            else:
                failure = (LoaderError, "source_or_internal_error")
        finally:
            if not completed:                  # also covers KeyboardInterrupt: never leave psql running
                self._t.abort()
            self._t = None
        if failure is not None:
            cls, code = failure
            if code == KEY_MISMATCH_SQLSTATE:
                raise KeyMismatch("key_fingerprint_mismatch")
            if code == SCOPE_CONFLICT_SQLSTATE:
                raise ScopeConflict(SCOPE_CONFLICT_CODE)
            self._record_failure(batch, fp, scope, code)
            raise cls(code)
        return self._manifest(out)

    # ------------------------------------------------------------------------------------------- SQL pieces
    def _insert_batch_sql(self, batch, fp, scope: Scope, note, server_version, max_rows: int) -> str:
        ids = "ARRAY[" + ",".join(sql_literal(p) for p in scope.project_ids) + "]::text[]"
        return (
            "INSERT INTO src.import_batch (batch_id, status, scope_project_ids, from_ms, to_ms, max_rows, allowlist_version, "
            "allowlist_sha256, pseudonym_key_fp, source_server_version, note) VALUES ("
            f"{sql_literal(batch)}::uuid, 'RUNNING', {ids}, {sql_literal(scope.from_ms)}, "
            f"{sql_literal(scope.to_ms)}, {sql_literal(max_rows)}, {self.allow.version}, "
            f"{sql_literal(allowlist_digest())}, {sql_literal(fp)}, {sql_literal(server_version)}, {sql_literal(note)});\n"
        )

    def _load_table(self, batch: str, table: Table, rows: Iterable[dict], st: TableStats, max_rows: int) -> None:
        tcols = table.target_columns()
        stg = f"_stg_{table.name}"
        self._send(
            f"CREATE TEMP TABLE {stg} (LIKE src.{table.name} INCLUDING DEFAULTS) ON COMMIT DROP;\n"
            f"ALTER TABLE {stg} ADD COLUMN _ord bigserial;\n"
            f"ALTER TABLE {stg} ALTER COLUMN _batch_id SET DEFAULT {sql_literal(batch)}::uuid;\n"
            f"COPY {stg} ({', '.join(tcols)}) FROM STDIN;\n"
        )
        buf: list[str] = []
        for raw in rows:
            st.received += 1
            if st.received > max_rows:                       # the source query fetches max_rows + 1, so one extra row = truncated
                raise TruncatedExtract("truncated_extract")
            try:
                row, rejected = transform_row(table, raw, self._key)
                validate_row(table, row)
            except QuarantineRow as q:
                st.quarantine(q.reason)
                continue
            if table.name == "stock":
                label, selected = stock_policy.classify(raw)
                if not selected:
                    st.exclude(label)
                    continue
                st.select(label)
            st.reject_values(rejected)
            st.accept(row)
            buf.append("\t".join(copy_field(row[c]) for c in tcols) + "\n")
            if len(buf) >= CHUNK:
                self._send("".join(buf))
                buf.clear()
        if buf:
            self._send("".join(buf))
        st.finish()                                          # duplicate stats + checksum are final: free the id set now
        pk = next(c.target for c in table.columns if c.name == table.pk)
        sets = ", ".join(f"{c} = EXCLUDED.{c}" for c in tcols if c != pk) + ", _batch_id = EXCLUDED._batch_id, _imported_at = now()"
        self._send(
            "\\.\n"
            f"WITH up AS (INSERT INTO src.{table.name} ({', '.join(tcols)}, _batch_id) "
            f"SELECT DISTINCT ON ({pk}) {', '.join(tcols)}, _batch_id FROM {stg} ORDER BY {pk}, _ord DESC "
            f"ON CONFLICT ({pk}) DO UPDATE SET {sets} RETURNING (xmax = 0) AS was_insert) "
            "UPDATE src.import_batch SET row_counts = coalesce(row_counts, '{}'::jsonb) || jsonb_build_object("
            f"{sql_literal(table.name)}, jsonb_build_object('inserted', (SELECT count(*) FROM up WHERE was_insert), "
            "'updated', (SELECT count(*) FROM up WHERE NOT was_insert))) "
            f"WHERE batch_id = {sql_literal(batch)}::uuid;\n"
            f"DROP TABLE {stg};\n"
        )
        log.info("table %s received=%d accepted=%d quarantined=%d excluded=%d", table.name, st.received, st.accepted,
                 sum(st.quarantined.values()), sum(st.excluded.values()))

    def _py_manifest(self, batch, stats, fp, scope, max_rows, extraction=None) -> dict:
        tables = {}
        for n, s in stats.items():
            d = s.to_dict()
            if s.quarantined:
                d["quarantine_by_reason"] = dict(sorted(s.quarantined.items()))
            if s.rejected:
                d["rejected_values_by_key"] = dict(sorted(s.rejected.items()))
            if n == "stock":
                d["stock_side_selection"] = {"policy_version": stock_policy.POLICY_VERSION,
                                              "rules": list(stock_policy.POLICY_RULES),
                                              "selected_by_category": dict(sorted(s.selected.items())),
                                              "excluded_by_category": dict(sorted(s.excluded.items()))}
            tables[n] = d
        return {
            "batch_id": batch,
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "allowlist_version": self.allow.version,
            "allowlist_sha256": allowlist_digest(),
            "source_schema": SOURCE_SCHEMA,
            "pseudonym_key_fingerprint": fp,
            "scope": {"project_ids": list(scope.project_ids), "from_ms": scope.from_ms, "to_ms": scope.to_ms},
            "max_rows": max_rows,
            "extraction": extraction or {},
            "tables": tables,
        }

    def _final_sql(self, batch, stats, fp, scope, max_rows, extraction=None) -> str:
        manifest = self._py_manifest(batch, stats, fp, scope, max_rows, extraction)
        rejected = {n: dict(sorted(s.rejected.items())) for n, s in stats.items() if s.rejected}
        quarantine = {n: dict(sorted(s.quarantined.items())) for n, s in stats.items() if s.quarantined}
        self._py = manifest

        def lit(obj) -> str:
            payload = json.dumps(obj, sort_keys=True, separators=(",", ":"))
            tag = "m" + uuid.uuid4().hex
            if f"${tag}$" in payload:                         # explicit check (an assert would vanish under python -O)
                raise LoaderError("quote_tag_collision")
            return f"${tag}${payload}${tag}$::jsonb"

        b = sql_literal(batch)
        return (
            "UPDATE src.import_batch SET status = 'COMPLETE', finished_at = now(), "
            f"manifest = {lit(manifest)}, rejected_counts = {lit(rejected)}, quarantine_counts = {lit(quarantine)}, "
            f"orphan_report = {orphans.orphan_sql(batch)} WHERE batch_id = {b}::uuid;\n"
            f"SELECT row_counts::text FROM src.import_batch WHERE batch_id = {b}::uuid;\n"
            f"SELECT orphan_report::text FROM src.import_batch WHERE batch_id = {b}::uuid;\n"
            "COMMIT;\n"
            f"SELECT '{ACK_PREFIX}' || batch_id::text || ' ' || status FROM src.import_batch "
            f"WHERE batch_id = {b}::uuid AND status = 'COMPLETE';\n"
        )

    def _manifest(self, out: str) -> dict:
        lines = [l for l in out.splitlines() if l.strip() and not l.startswith(ACK_PREFIX)]
        m = dict(self._py)
        m["row_counts"] = json.loads(lines[0]) if lines else {}
        m["orphan_report"] = json.loads(lines[1]) if len(lines) > 1 else {}
        return m

    def _record_failure(self, batch: str, fp: str, scope, code: str) -> None:
        """Best effort, aggregate-only audit row after a rolled-back attempt. Never raises."""
        try:
            code = re.sub(r"[^A-Za-z0-9_]", "", code)[:40]
            self._run_once(
                self._preheader() + f"SET ROLE {self._role};\n"
                "INSERT INTO src.import_batch (batch_id, status, finished_at, pseudonym_key_fp, note) VALUES ("
                f"{sql_literal(batch)}::uuid, 'FAILED', now(), {sql_literal(fp)}, {sql_literal('failed:' + code)});\n")
        except Exception:  # noqa: BLE001 - audit is best effort; the original error is what matters
            log.warning("could not record failed batch")
