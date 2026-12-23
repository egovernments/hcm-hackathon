"""A stand-in for the `psql` executable, used ONLY by tests of extract.source.PsqlSourceTransport. It speaks the extractor's
statement vocabulary and prints fabricated output from a JSON scenario file (FAKE_PSQL_SCENARIO). It connects to nothing.
It also writes a report (FAKE_PSQL_REPORT) of its argv and of the PG*/SRC_PG*/key environment (passwords replaced by '<set>')."""
import json
import os
import re
import sys
import time

scn = json.load(open(os.environ["FAKE_PSQL_SCENARIO"], encoding="utf-8"))
SAFE = {"PGSSLMODE", "PGSSLROOTCERT", "PGOPTIONS", "PGAPPNAME", "PGCONNECT_TIMEOUT", "PGHOST", "PGPORT", "PGDATABASE", "PGUSER"}
if os.environ.get("FAKE_PSQL_REPORT"):
    env = {k: (v if k in SAFE else "<set>") for k, v in os.environ.items() if k.startswith(("PG", "SRC_PG", "PSEUDONYM_KEY"))}
    json.dump({"argv": sys.argv[1:], "env": env}, open(os.environ["FAKE_PSQL_REPORT"], "w", encoding="utf-8"))


def out(text):
    sys.stdout.buffer.write(text.encode("utf-8") + scn.get("eol", "\n").encode())
    sys.stdout.buffer.flush()


buf = []
for raw in sys.stdin.buffer:
    line = raw.decode("utf-8").rstrip("\r\n")
    buf.append(line)
    stmt = "\n".join(buf)
    if stmt.startswith("COPY (") and not stmt.rstrip().endswith("TO STDOUT WITH (FORMAT text);"):
        continue
    buf = []
    m = re.match(r"SELECT 'NMT-([0-9a-f]{32}) STATE ", stmt)
    if m:
        s = scn["state"]
        out(f"NMT-{m.group(1)} STATE ro={s['ro']} iso={s['iso']} timeout={s['timeout']} ssl={s['ssl']} ver={s['ver']}")
    elif stmt.startswith("\\echo "):
        out(stmt[len("\\echo "):])
    elif stmt.startswith("COPY ("):
        table = re.search(r"FROM kb\.(\w+) AS x", stmt).group(1)
        if scn.get("hang_in") == table:
            time.sleep(600)
        for i, ln in enumerate(scn["tables"].get(table, [])):
            if scn.get("die_in") == [table, i]:
                sys.stderr.write("psql: ERROR:  57014: canceling statement due to statement timeout\nDETAIL: secret-row-fragment\n")
                sys.stderr.flush()
                sys.exit(3)
            out(ln)
    elif stmt == "\\q":
        sys.exit(0)
