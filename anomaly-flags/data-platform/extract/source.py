"""Read-only, snapshot-consistent, streaming extraction from the HCM source database.

One extraction = ONE psql session = ONE `REPEATABLE READ READ ONLY` transaction (a consistent snapshot across every table), with a
120 s statement timeout, TLS required and verified, and the read-only/isolation state proven BEFORE any extraction query is sent.
Rows are streamed table by table, one line at a time, and handed to the loader; nothing is ever collected in memory.

What a caller can and cannot do
* It cannot supply SQL, table names or column names. The only queries are the ones `build_queries` derives from the reviewed
  allow-list, wrapped in a fixed COPY template; every statement is re-validated against a closed vocabulary before it is sent
  (`source_guard.validate_script_statement`).
* Scope values reach the server as psql variables (`-v`, quoted by psql as `:'name'`), never as SQL text.
* Credentials come from SRC_* environment variables, are handed to the psql child through its environment only (never argv), and
  never appear in exceptions, logs or `repr()`: failures carry fixed codes or a 5-character SQLSTATE and nothing else.

This module does not decide what is imported (the allow-list does), how worker ids are protected (the loader pseudonymises every
row before anything is stored) or whether a batch is accepted (the loader's single transaction does).
"""
from __future__ import annotations

import logging
import os
import queue
import re
import secrets
import subprocess
import threading
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Callable, Iterator, Mapping, Protocol

from .allowlist import Allowlist, Table
from .allowlist import load as load_allowlist
from .build_queries import Scope, ScopeError
from .source_guard import (GuardError, STATEMENT_TIMEOUT_S, closing, preamble, session_env, table_statements,
                           validate_script_statement)

log = logging.getLogger("niramaya.source")

# Source connection modes. `require` is the mode the organisers document for their PostgreSQL instance: the link is ENCRYPTED but the
# server is not authenticated. `verify-full` additionally checks the certificate chain and host name and needs a trusted CA file.
# Plaintext and every other libpq mode (disable/allow/prefer/verify-ca) are refused; there is no override.
TLS_MODES = ("require", "verify-full")
DEFAULT_TLS_MODE = "require"
TLS_VERIFICATION = {"require": "encrypted_only", "verify-full": "verified"}      # what the manifest records, honestly
CA_MAX_BYTES = 1 << 20
_PEM_BEGIN, _PEM_END = b"-----BEGIN CERTIFICATE-----", b"-----END CERTIFICATE-----"
HANDSHAKE_TIMEOUT_S = 60.0
LINE_TIMEOUT_S = float(STATEMENT_TIMEOUT_S + 60)          # the server enforces 120 s per statement; this only catches a dead pipe
QUEUE_MAX = 2000                                           # lines buffered between psql and the loader (back-pressure beyond this)
STDERR_CAP = 1 << 16

# Stock is NOT extracted unless a human has verified the open questions below and says so explicitly (see run_snapshot --help).
STOCK_VERIFICATION_REQUIRED = (
    "stock.referenceid / referenceidtype really carry the project id for the rows we need (scope assumption, never checked)",
    "the issue/return side policy in stock_policy.py (v1) matches how HCM logs both ends of a transfer",
    "party types STAFF/WAREHOUSE are the complete set for the chosen projects",
    "quantities are in the same unit as task_resource quantities (product-variant unit mapping)",
)


class SourceError(Exception):
    """A fixed code (e.g. `source_not_read_only`, `source_sqlstate_57014`). Never carries a host, credential, query or row value."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code

    def __str__(self) -> str:
        return self.code


# ------------------------------------------------------------------------------------------------------ configuration
TLS_EXPLANATIONS = {
    "source_tls_required": "TLS cannot be established: the source connection must use sslmode=require (default) or verify-full "
                           "(plaintext and every other mode are refused; there is no override)",
    "source_tls_ca_certificate_missing": "verified TLS cannot be established: sslmode=verify-full needs SRC_PGSSLROOTCERT (path to the "
                                         "trusted CA certificate of the source server), which is not set",
    "source_tls_ca_certificate_unreadable": "verified TLS cannot be established: SRC_PGSSLROOTCERT does not point to a readable file",
    "source_tls_ca_certificate_invalid": "verified TLS cannot be established: SRC_PGSSLROOTCERT must be an absolute path to a "
                                         "PEM CA certificate (no private key, at most 1 MiB)",
}


def explain(code: str) -> str | None:
    """A fixed, non-sensitive sentence for the TLS refusal codes (never the path, host or file content)."""
    return TLS_EXPLANATIONS.get(code)


def validate_ca_file(path: str) -> str:
    """Fail closed unless `path` is an absolute path to a readable PEM CA certificate. Returns the path. Nothing about the path
    or the file content is ever put into an error. Called when the configuration is read AND again immediately before psql starts."""
    if not isinstance(path, str) or not path.strip():
        raise SourceError("source_tls_ca_certificate_missing")
    if len(path) > 1024 or any(c in path for c in "\x00\r\n") or path != path.strip() or not os.path.isabs(path):
        raise SourceError("source_tls_ca_certificate_invalid")
    try:
        if not os.path.isfile(path):
            raise SourceError("source_tls_ca_certificate_unreadable")
        with open(path, "rb") as fh:
            data = fh.read(CA_MAX_BYTES + 1)
    except OSError:
        raise SourceError("source_tls_ca_certificate_unreadable") from None
    if not data or len(data) > CA_MAX_BYTES or _PEM_BEGIN not in data or _PEM_END not in data or b"PRIVATE KEY" in data:
        raise SourceError("source_tls_ca_certificate_invalid")        # empty, huge, not a certificate, or a key file by mistake
    return path


_HOST = re.compile(r"^[A-Za-z0-9]([A-Za-z0-9._-]{0,253}[A-Za-z0-9])?$")
_IDENT = re.compile(r"^[A-Za-z0-9_.-]{1,63}$")


@dataclass(frozen=True)
class SourceConfig:
    host: str = field(repr=False)
    port: int = field(repr=False)
    dbname: str = field(repr=False)
    user: str = field(repr=False)
    password: str = field(repr=False)
    sslmode: str = DEFAULT_TLS_MODE
    sslrootcert: str = field(default="", repr=False)        # only ever non-empty for verify-full

    def __repr__(self) -> str:          # a config must never end up in a log line or traceback with its values
        return "SourceConfig(<redacted>)"

    __str__ = __repr__

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "SourceConfig":
        env = os.environ if env is None else env

        def need(name: str, rx: re.Pattern) -> str:
            v = env.get(name, "")
            if not v or not rx.match(v):
                raise SourceError("source_config_invalid")           # the variable NAME is not echoed either
            return v
        host, dbname, user = need("SRC_PGHOST", _HOST), need("SRC_PGDATABASE", _IDENT), need("SRC_PGUSER", _IDENT)
        raw_port = env.get("SRC_PGPORT", "5432")
        if not raw_port.isdigit() or not (1 <= int(raw_port) <= 65535):
            raise SourceError("source_config_invalid")
        password = env.get("SRC_PGPASSWORD", "")
        if not password or len(password) > 256 or any(c in password for c in "\x00\r\n"):
            raise SourceError("source_config_invalid")
        sslmode = env.get("SRC_PGSSLMODE", DEFAULT_TLS_MODE)
        if sslmode not in TLS_MODES:
            raise SourceError("source_tls_required")                 # disable/allow/prefer/verify-ca/anything else: refused, no downgrade
        # The CA file belongs to verify-full ONLY. Under `require` SRC_PGSSLROOTCERT is neither validated nor passed on, so a CA
        # configured by mistake cannot make a merely encrypted connection look verified (the manifest says encrypted_only).
        sslrootcert = validate_ca_file(env.get("SRC_PGSSLROOTCERT", "")) if sslmode == "verify-full" else ""
        return cls(host, int(raw_port), dbname, user, password, sslmode=sslmode, sslrootcert=sslrootcert)

    def libpq_env(self) -> dict[str, str]:
        e = {"PGHOST": self.host, "PGPORT": str(self.port), "PGDATABASE": self.dbname, "PGUSER": self.user,
             "PGPASSWORD": self.password, "PGSSLMODE": self.sslmode}
        if self.sslmode == "verify-full":
            e["PGSSLROOTCERT"] = self.sslrootcert
        return e


# ------------------------------------------------------------------------------------------------------ transports
class SourceTransport(Protocol):
    def start(self) -> None: ...
    def send(self, text: str) -> None: ...
    def readline(self, timeout: float) -> str | None: ...      # one line without its terminator; None at end of output
    def error_code(self) -> str | None: ...                    # SQLSTATE of the failure that ended the session, if any
    def close(self) -> None: ...


def _sqlstate(stderr: str) -> str | None:
    m = re.search(r"ERROR:\s+([0-9A-Z]{5})\b", stderr)
    return m.group(1) if m else None


class PsqlSourceTransport:
    """The real transport: a psql child process. stdout is drained by a reader thread into a bounded queue (back-pressure and
    timeouts), stderr is captured only to extract an SQLSTATE and is otherwise discarded (it can quote object names)."""

    def __init__(self, config: SourceConfig, variables: Mapping[str, str], psql_cmd: tuple[str, ...] = ("psql",)):
        self._cfg, self._vars, self._cmd = config, dict(variables), tuple(psql_cmd)
        self._proc: subprocess.Popen | None = None
        self._q: queue.Queue = queue.Queue(maxsize=QUEUE_MAX)
        self._err: list[bytes] = []
        self._threads: list[threading.Thread] = []
        self._closed = threading.Event()

    def _environment(self) -> dict[str, str]:
        # start from the ambient environment WITHOUT any PG*/SRC_PG*/key variables, then add exactly what the session needs
        env = {k: v for k, v in os.environ.items() if not k.startswith(("PG", "SRC_PG", "DEST_PG", "PSEUDONYM_KEY"))}
        env.update(self._cfg.libpq_env())
        env.update(session_env())
        env["PGSSLMODE"] = self._cfg.sslmode                      # exactly the configured mode, whatever session_env() says
        return env

    def start(self) -> None:
        if self._cfg.sslmode not in TLS_MODES:                    # a hand-built config cannot downgrade either
            raise SourceError("source_tls_required")
        if self._cfg.sslmode == "verify-full":
            validate_ca_file(self._cfg.sslrootcert)               # the file may have gone since the config was read: fail closed
        args = [*self._cmd, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"]
        for k, v in self._vars.items():
            args += ["-v", f"{k}={v}"]
        try:
            self._proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                          env=self._environment())
        except OSError:
            raise SourceError("source_client_unavailable") from None
        for target in (self._pump_stdout, self._pump_stderr):
            t = threading.Thread(target=target, daemon=True)
            t.start()
            self._threads.append(t)

    def _pump_stdout(self) -> None:
        try:
            for raw in iter(self._proc.stdout.readline, b""):
                while not self._closed.is_set():
                    try:
                        self._q.put(raw, timeout=0.2)
                        break
                    except queue.Full:
                        continue
                if self._closed.is_set():
                    return
        except (OSError, ValueError):
            pass
        finally:
            try:
                self._q.put(None, timeout=1)                  # end-of-output marker (best effort when closing)
            except queue.Full:
                pass

    def _pump_stderr(self) -> None:
        size = 0
        try:
            for chunk in iter(lambda: self._proc.stderr.read(4096), b""):
                if size < STDERR_CAP:
                    self._err.append(chunk)
                size += len(chunk)
        except (OSError, ValueError):
            pass

    def send(self, text: str) -> None:
        try:
            self._proc.stdin.write(text.encode("utf-8") + b"\n")
            self._proc.stdin.flush()
        except (BrokenPipeError, OSError, ValueError):
            raise SourceError("source_transport_closed") from None

    def readline(self, timeout: float) -> str | None:
        try:
            raw = self._q.get(timeout=timeout)
        except queue.Empty:
            raise SourceError("source_timeout") from None
        if raw is None:
            try:
                self._q.put_nowait(None)                       # keep reporting end-of-output
            except queue.Full:
                pass
            return None
        try:
            line = raw.decode("utf-8", "strict") if isinstance(raw, bytes) else raw
        except UnicodeDecodeError:
            raise SourceError("source_bad_encoding") from None
        return line[:-2] if line.endswith("\r\n") else line[:-1] if line.endswith("\n") else line

    def error_code(self) -> str | None:
        if self._proc is not None:
            try:
                self._proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                return None
        for t in self._threads:
            t.join(timeout=1)
        return _sqlstate(b"".join(self._err).decode("utf-8", "replace"))

    def close(self) -> None:
        self._closed.set()
        p = self._proc
        if p is not None:
            if p.poll() is None:
                try:
                    p.kill()
                except OSError:
                    pass
            for s in (p.stdin, p.stdout, p.stderr):
                try:
                    s.close()
                except (OSError, ValueError):
                    pass
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
        for t in self._threads:
            t.join(timeout=2)


# ------------------------------------------------------------------------------------------------------ row decoding
_ESCAPES = {"b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t", "v": "\v", "\\": "\\"}


def _unescape(field_text: str, table: str, col: str) -> str | None:
    if field_text == "\\N":
        return None
    if "\\" not in field_text:
        return field_text
    out, i = [], 0
    while i < len(field_text):
        c = field_text[i]
        if c != "\\":
            out.append(c)
            i += 1
            continue
        if i + 1 >= len(field_text) or field_text[i + 1] not in _ESCAPES:
            raise SourceError(f"source_bad_value:{table}.{col}")
        out.append(_ESCAPES[field_text[i + 1]])
        i += 2
    return "".join(out)


def _convert(ctype: str, text: str | None, table: str, col: str):
    if text is None:
        return None
    try:
        if ctype == "text":
            return text
        if ctype in ("bigint", "integer"):
            return int(text)
        if ctype == "double":
            return float(text)
        if ctype == "boolean":
            if text in ("t", "f"):
                return text == "t"
            raise ValueError
        if ctype == "jsonb":
            import json
            v = json.loads(text)
            if not isinstance(v, dict):
                raise ValueError
            return v
    except (ValueError, TypeError):
        raise SourceError(f"source_bad_value:{table}.{col}") from None
    raise SourceError(f"source_bad_value:{table}.{col}")


def column_layout(table: Table) -> list[tuple[str, str]]:
    """(key in the raw row, type) in the exact order of the SELECT list: plain columns by SOURCE name, JSON filters by target alias."""
    return [(c.name, c.type) for c in table.columns] + [(j.target, "jsonb") for j in table.json]


def decode_line(table: Table, line: str) -> dict:
    layout = column_layout(table)
    parts = line.split("\t")
    if len(parts) != len(layout):
        raise SourceError(f"source_bad_row_shape:{table.name}")
    return {key: _convert(ctype, _unescape(p, table.name, key), table.name, key) for (key, ctype), p in zip(layout, parts)}


# ------------------------------------------------------------------------------------------------------ the session
TransportFactory = Callable[[SourceConfig, Mapping[str, str]], SourceTransport]


def _default_transport(cfg: SourceConfig, variables: Mapping[str, str]) -> SourceTransport:
    return PsqlSourceTransport(cfg, variables)


class SourceSession:
    """A lazily started extraction session. Use as a context manager, or call close() in a finally block."""

    def __init__(self, scope: Scope, config: SourceConfig | None = None, *, transport_factory: TransportFactory | None = None,
                 allow: Allowlist | None = None, include_stock: bool = False, stock_scope_verified: bool = False,
                 clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc)):
        if not isinstance(scope, Scope):
            raise SourceError("scope_required")
        try:
            scope.validate()                                     # <= 50 projects, <= 366 days, 1 <= max_rows <= 2,000,000
        except ScopeError:
            raise SourceError("scope_invalid") from None
        if include_stock and not stock_scope_verified:
            raise SourceError("stock_extraction_disabled")        # see STOCK_VERIFICATION_REQUIRED
        self.scope, self._cfg, self._clock = scope, config, clock
        self._factory = transport_factory or _default_transport
        self.allow = allow or load_allowlist()
        self.include_stock = include_stock
        self.table_names = [n for n in self.allow.tables if n != "stock" or include_stock]   # allow-list order == loader order
        self._t: SourceTransport | None = None
        self._marker = secrets.token_hex(16)
        self._next = 0
        self._closed = False
        self.failure_code: str | None = None
        self.server_version: str | None = None
        self.extracted_at: str | None = None
        self.state: dict[str, str] = {}

    # -- lifecycle
    def __enter__(self) -> "SourceSession":
        return self

    def __exit__(self, *exc) -> bool:
        self.close()
        return False

    def close(self) -> None:
        """Idempotent. Always called on success, failure and cancellation. After a fully consumed, healthy extraction it ends the
        read-only transaction politely; in every other case the psql child is simply killed (the server then rolls back). Pipes and
        threads are always released."""
        was_closed, self._closed = self._closed, True
        t, self._t = self._t, None
        if t is None or was_closed:
            return
        try:
            if self.failure_code is None and self._next == len(self.table_names):
                for stmt in closing():
                    validate_script_statement(stmt, self.allow, self._marker)
                    t.send(stmt)
        except Exception:  # noqa: BLE001 - best effort; the kill below is what guarantees cleanup
            pass
        finally:
            t.close()

    def _fail(self, code: str) -> SourceError:
        self.failure_code = self.failure_code or code
        log.error("source extraction failed code=%s", code)
        return SourceError(code)

    def _send(self, stmt: str) -> None:
        try:
            validate_script_statement(stmt, self.allow, self._marker)       # closed vocabulary, checked right before sending
        except GuardError:
            raise self._fail("source_statement_refused") from None
        try:
            self._t.send(stmt)
        except SourceError as e:
            raise self._fail(self._end_code() or e.code) from None

    def _end_code(self) -> str | None:
        sqlstate = self._t.error_code() if self._t is not None else None
        return f"source_sqlstate_{sqlstate}" if sqlstate else None

    def _read(self, timeout: float) -> str:
        try:
            line = self._t.readline(timeout)
        except SourceError as e:
            raise self._fail(e.code) from None
        if line is None:
            raise self._fail(self._end_code() or "source_stream_incomplete")
        return line

    # -- handshake: verify TLS, snapshot isolation, read-only and the timeout BEFORE any extraction query is sent
    def start(self) -> None:
        if self._closed:
            raise SourceError("source_session_closed")
        if self._t is not None:
            return
        if self._cfg is None:
            raise SourceError("source_config_invalid")
        try:
            self._t = self._factory(self._cfg, self.scope.psql_variables())
            self._t.start()
            for stmt in preamble(self._marker):
                self._send(stmt)
            state_prefix, ready = f"NMT-{self._marker} STATE ", f"NMT-{self._marker} READY"
            fields: dict[str, str] | None = None
            while True:
                line = self._read(HANDSHAKE_TIMEOUT_S)
                if line.startswith(state_prefix):
                    fields = dict(p.split("=", 1) for p in line[len(state_prefix):].split(" ") if "=" in p)
                elif line == ready:
                    break
            self._verify(fields or {})
        except BaseException:
            self.close()
            raise
        self.extracted_at = self._clock().astimezone(timezone.utc).isoformat(timespec="seconds")

    def _verify(self, f: dict[str, str]) -> None:
        if f.get("ro") != "on":
            raise self._fail("source_not_read_only")
        if f.get("iso") != "repeatable_read":                 # the state line encodes spaces as underscores
            raise self._fail("source_not_snapshot_isolated")
        if f.get("timeout") not in (f"{STATEMENT_TIMEOUT_S // 60}min", f"{STATEMENT_TIMEOUT_S}s"):
            raise self._fail("source_timeout_not_set")
        if f.get("ssl") != "true":
            raise self._fail("source_tls_not_in_use")
        ver = f.get("ver", "")
        self.server_version = ver.replace("_", " ")[:60] if re.match(r"^[0-9A-Za-z_.()+-]{1,60}$", ver) else None
        self.state = {"read_only": "on", "isolation": "repeatable read", "tls": "true"}

    # -- streaming
    def tables(self) -> dict[str, Iterator[dict]]:
        """One lazy iterator per enabled table, in allow-list order. They MUST be consumed in that order (the loader does):
        all of them share one stream. Out-of-order use fails closed."""
        return {name: self._rows(i, name) for i, name in enumerate(self.table_names)}

    def _rows(self, index: int, name: str) -> Iterator[dict]:
        self.start()
        if self._next != index:
            raise self._fail("source_out_of_order")
        self._next += 1
        table = self.allow.tables[name]
        begin, copy, end = table_statements(self.allow, name, self._marker)
        begin_line, end_line = f"NMT-{self._marker} BEGIN {name}", f"NMT-{self._marker} END {name}"
        limit = self.scope.max_rows + 1                          # the query asks for max_rows + 1; one extra row = truncation
        n = 0
        try:
            self._send(begin)
            self._send(copy)
            self._send(end)
            first = self._read(LINE_TIMEOUT_S)
            if first != begin_line:
                raise self._fail("source_protocol_error")
            while True:
                line = self._read(LINE_TIMEOUT_S)
                if line == end_line:
                    break
                n += 1
                if n > limit:                                    # a misbehaving stream cannot flood the loader or memory
                    raise self._fail("source_row_limit_violated")
                try:
                    yield decode_line(table, line)
                except SourceError as e:
                    raise self._fail(e.code) from None
        finally:
            log.info("source table %s streamed rows=%d", name, n)         # a count only, never a row

    def extraction_meta(self) -> dict:
        """Aggregate provenance for the manifest (plain values only)."""
        return {"extracted_at": self.extracted_at or "", "source_server_version": self.server_version or "unknown",
                "isolation": self.state.get("isolation", ""), "read_only": True, "tls": True,
                "statement_timeout_s": STATEMENT_TIMEOUT_S, "tls_verification": TLS_VERIFICATION.get(getattr(self._cfg, "sslmode", None), "unknown"), "tls_mode": getattr(self._cfg, "sslmode", "unknown"), "stock_extraction": "enabled_verified" if self.include_stock else "disabled",
                "tables_extracted": list(self.table_names)}
