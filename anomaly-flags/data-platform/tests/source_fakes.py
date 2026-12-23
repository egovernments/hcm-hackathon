"""Fabricated stand-ins for the HCM source. NOTHING here connects anywhere and nothing is real HCM data.

`FakeSource`      an in-process SourceTransport that behaves like the psql session the extractor drives (state line, READY, COPY text
                  per table between BEGIN/END markers), lazily, one line per readline(), and records everything it was sent.
`encode_row`      the inverse of extract.source.decode_line: turns a fabricated raw row into PostgreSQL COPY text format.
"""
import json
import re
import tempfile
from pathlib import Path

import loader_fixtures as fx
from extract import allowlist as al
from extract.source import SourceError, column_layout

ALLOW = al.load()
# A FABRICATED stand-in for a CA file: PEM-shaped text whose body is just base64 of "fabricated-test-fixture". It is not a
# certificate, is never used for a TLS handshake (no test connects anywhere) and exists only so path/shape validation can be tested.
_CA_DIR = tempfile.TemporaryDirectory(prefix="niramaya-fake-ca-")
FAKE_CA = str(Path(_CA_DIR.name) / "fabricated-ca.pem")
Path(FAKE_CA).write_text("-----BEGIN CERTIFICATE-----\nZmFicmljYXRlZC10ZXN0LWZpeHR1cmU=\n-----END CERTIFICATE-----\n", encoding="ascii")
GOOD_STATE = {"ro": "on", "iso": "repeatable_read", "timeout": "2min", "ssl": "true", "ver": "15.17_(Debian_15.17-1.pgdg13+1)"}
ESC = {"\\": "\\\\", "\t": "\\t", "\n": "\\n", "\r": "\\r", "\b": "\\b", "\f": "\\f", "\v": "\\v"}


def encode_value(ctype, v):
    if v is None:
        return "\\N"
    if ctype == "boolean":
        return "t" if v else "f"
    if ctype in ("bigint", "integer", "double"):
        return repr(v)
    if ctype == "jsonb":
        return json.dumps(v, separators=(",", ":"), sort_keys=True).replace("\\", "\\\\")
    return "".join(ESC.get(c, c) for c in str(v))


def encode_table_row(t, row):
    return "\t".join(encode_value(ctype, row.get(key)) for key, ctype in column_layout(t))


def encode_row(table_name, row):
    return encode_table_row(ALLOW.tables[table_name], row)


def fixture_lines(rows=None):
    rows = rows if rows is not None else fx.rows()
    return {name: [encode_row(name, r) for r in rs] for name, rs in rows.items()}


class FakeSource:
    """Emulates the psql child. Configure failures through the keyword arguments; inspect `.sent`, `.served`, `.closed` afterwards."""

    instances = []

    def __init__(self, lines=None, state=None, fail_in=None, eof_code=None, start_error=None, raise_in=None, sqlstate=None):
        self.lines = lines if lines is not None else fixture_lines()
        self.state = dict(GOOD_STATE, **(state or {}))
        self.fail_in = fail_in                  # (table, n): after n data lines the stream ends abruptly (psql died)
        self.sqlstate = sqlstate                # reported by error_code() when the stream ended abruptly
        self.start_error = start_error
        self.raise_in = raise_in                # (table, n): readline raises SourceError("source_timeout") after n data lines
        self.sent, self.closed, self.started, self.served = [], False, False, 0
        self.variables = {}
        self.polite_close = False
        self._out = []                          # items: str, or iterator of str (lazy)
        self._cur = None
        self._ended = False
        self._token = None
        FakeSource.instances.append(self)

    # -- SourceTransport
    def start(self):
        if self.start_error:
            raise SourceError(self.start_error)
        self.started = True

    def send(self, text):
        self.sent.append(text)
        m = re.match(r"SELECT 'NMT-([0-9a-f]{32}) STATE ", text)
        if m:
            self._token = m.group(1)
            s = self.state
            self._out.append(f"NMT-{self._token} STATE ro={s['ro']} iso={s['iso']} timeout={s['timeout']} ssl={s['ssl']} ver={s['ver']}")
        elif text.startswith("\\echo "):
            self._out.append(text[len("\\echo "):])
        elif text.startswith("COPY ("):
            table = re.search(r"FROM kb\.(\w+) AS x", text).group(1)
            self._out.append(self._table_lines(table))
        elif text == "ROLLBACK;" or text == "\\q":
            self.polite_close = True

    def _table_lines(self, table):
        for i, line in enumerate(self.lines.get(table, [])):
            if self.fail_in == (table, i):
                self._ended = True
                return
            if self.raise_in == (table, i):
                raise SourceError("source_timeout")
            yield line

    def readline(self, timeout):
        if self._ended:                          # psql died: nothing more is ever printed, not even queued markers
            return None
        while True:
            if self._cur is None:
                if not self._out:
                    return None
                item = self._out.pop(0)
                if isinstance(item, str):
                    self.served += 1
                    return item
                self._cur = item
            try:
                line = next(self._cur)
                self.served += 1
                return line
            except StopIteration:
                self._cur = None
                if self._ended:
                    return None

    def error_code(self):
        return self.sqlstate

    def close(self):
        self.closed = True


def factory_for(src: FakeSource):
    """transport_factory for SourceSession: records the scope variables the session would hand to psql."""
    def make(cfg, variables):
        src.variables = dict(variables)
        return src
    return make
