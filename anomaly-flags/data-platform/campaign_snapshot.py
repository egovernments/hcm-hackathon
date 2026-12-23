"""Campaign totals from the read-only HCM database, for the campaign view. Counts only; run by hand.

    SRC_PGHOST=... SRC_PGUSER=... SRC_PGPASSWORD=... SRC_PGDATABASE=... python data-platform/campaign_snapshot.py data/hcm_campaigns.json

Which campaigns to read is in a JSON file outside Git (NIRAMAYA_HCM_CAMPAIGN_LIST, default data/hcm_campaign_list.json), because the
names and schemas belong to HCM. campaigns.example.json shows the format with an invented campaign.

What leaves the source is one row per worker and team: how many deliveries, and how many times each of three rules was met. Worker and
area ids are replaced INSIDE the query by running numbers in an order that depends on a random value made for this run and never
stored, so a number cannot be traced back. No name, contact, child, household, address, position or raw id is selected. The session is
read only, with a time limit per query, one query at a time.

The rules are the engine's own, with its standard limits: outside 07:00-19:00, 8 or more in one minute, and one child recorded twice
(same campaign round, cycle and dose). The other four are not computed: their data is missing or was left out for privacy.
"""
import datetime as dt
import json
import os
import re
import secrets
import subprocess
import sys

DAY_START, DAY_END, MAX_PER_MINUTE, TIMEOUT_S = 7, 19, 8, 240
RULES = ["ODD_HOURS", "RATE", "DUPLICATE_BENEFICIARY"]
FIELDS = ("id", "name", "type", "schema", "source_name", "start", "end")        # of one campaign in the list; dates are local, end excluded
DEFAULT_LIST = "data/hcm_campaign_list.json"                                    # data/ is never committed

SQL = """
WITH p AS (SELECT p.id, split_part(p.projecthierarchy,'.',3) district FROM {s}.project p
           JOIN {s}.project r ON r.id=split_part(p.projecthierarchy,'.',1) WHERE r.name=:'campaign'),
t AS MATERIALIZED (SELECT p.id team, p.district, x.clientcreatedby w, x.clientcreatedtime c, x.projectbeneficiaryclientreferenceid b,
    (SELECT string_agg(f->>'value','/' ORDER BY f->>'key') FROM jsonb_array_elements(
       CASE WHEN jsonb_typeof(x.additionaldetails->'fields')='array' THEN x.additionaldetails->'fields' ELSE '[]' END) f
     WHERE f->>'key' IN ('cycleIndex','doseIndex')) dose
  FROM {s}.project_task x JOIN p ON p.id=x.projectid
  WHERE x.status IN ('ADMINISTRATION_SUCCESS','DELIVERED') AND x.isdeleted IS NOT TRUE AND x.clientcreatedby IS NOT NULL
    AND x.clientcreatedtime >= extract(epoch FROM (:'start'||' 00:00+05:30')::timestamptz)*1000
    AND x.clientcreatedtime <  extract(epoch FROM (:'end'||' 00:00+05:30')::timestamptz)*1000),
base AS (SELECT district, team, w, count(*) n,
           count(DISTINCT (c+19800000)/86400000) FILTER (WHERE (c+19800000)%86400000 < {lo} OR (c+19800000)%86400000 >= {hi}) odd
         FROM t GROUP BY 1,2,3),
rate AS (SELECT team, w, count(DISTINCT first/1800000) n FROM
           (SELECT team, w, min(c) first FROM t GROUP BY team, w, c/60000 HAVING count(*) >= {per_minute}) m GROUP BY 1,2),
dup AS (SELECT team, w, count(*) n FROM
          (SELECT (array_agg(team ORDER BY c DESC))[1] team, (array_agg(w ORDER BY c DESC))[1] w
           FROM (SELECT DISTINCT b, dose, team, w, c FROM t WHERE b <> '') u GROUP BY b, dose HAVING count(*) > 1) g GROUP BY 1,2)
SELECT dense_rank() OVER (ORDER BY md5(district||:'salt')), dense_rank() OVER (ORDER BY md5(team||:'salt')),
       dense_rank() OVER (ORDER BY md5(w||:'salt')), base.n, odd, coalesce(rate.n,0), coalesce(dup.n,0)
FROM base LEFT JOIN rate USING (team, w) LEFT JOIN dup USING (team, w) ORDER BY 1,2,3;
"""


def load_campaigns(path):
    """The campaigns to read, each a tuple in the order of FIELDS. A missing file or a wrong entry stops the run before HCM is contacted.
    Messages give the entry's position, never its content."""
    try:
        with open(path, encoding="utf-8") as f:
            entries = json.load(f)
    except FileNotFoundError:
        raise SystemExit(f"no campaign list at {path}: copy data-platform/campaigns.example.json there and fill it in") from None
    except ValueError:
        raise SystemExit("the campaign list is not valid JSON") from None
    if not isinstance(entries, list) or not entries:
        raise SystemExit("the campaign list must be a JSON list with at least one campaign")
    for i, e in enumerate(entries, 1):
        if not isinstance(e, dict) or set(e) != set(FIELDS) or not all(isinstance(v, str) and v.strip() for v in e.values()):
            raise SystemExit(f"campaign {i} of the list must have exactly these text fields: {', '.join(FIELDS)}")
        if not re.fullmatch(r"[a-z]{2}", e["schema"]):
            raise SystemExit(f"campaign {i} of the list has an unexpected schema name")
        try:
            in_order = dt.date.fromisoformat(e["start"]) < dt.date.fromisoformat(e["end"])
        except ValueError:
            in_order = False
        if not in_order:
            raise SystemExit(f"campaign {i} of the list needs a start date before its end date, as YYYY-MM-DD")
    if len({e["id"] for e in entries}) != len(entries):
        raise SystemExit("two campaigns of the list have the same id")
    return [tuple(e[k] for k in FIELDS) for e in entries]


def query(schema):
    if not re.fullmatch(r"[a-z]{2}", schema):
        raise ValueError("unexpected schema name")
    return SQL.format(s=schema, lo=DAY_START * 3600000, hi=DAY_END * 3600000, per_minute=MAX_PER_MINUTE)


def parse(text):
    """The rows, refusing anything that is not seven plain numbers: an id or a name can never get into the file."""
    rows = []
    for line in filter(None, text.splitlines()):
        cells = line.split("|")
        if len(cells) != 7 or not all(re.fullmatch(r"\d{1,9}", c) for c in cells):
            raise ValueError("the source returned something other than counts")
        rows.append([int(c) for c in cells])
    return rows


def fetch(campaign, env):
    _, _, _, schema, name, start, end = campaign
    source = {**{k: v for k, v in env.items() if not k.startswith("PG") and k != "SRC_PGPASSWORD"},
              "PGHOST": env["SRC_PGHOST"], "PGPORT": env.get("SRC_PGPORT", "5432"), "PGDATABASE": env["SRC_PGDATABASE"],
              "PGUSER": env["SRC_PGUSER"], "PGPASSWORD": env["SRC_PGPASSWORD"], "PGSSLMODE": "require", "PGCONNECT_TIMEOUT": "15",
              "PGOPTIONS": f"-c default_transaction_read_only=on -c statement_timeout={TIMEOUT_S * 1000}"}
    r = subprocess.run(["psql", "-X", "-w", "-qAt", "-F", "|", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate", "-v", f"campaign={name}",
                        "-v", f"start={start}", "-v", f"end={end}", "-v", f"salt={secrets.token_hex(16)}", "-f", "-"],
                       input=query(schema), env=source, capture_output=True, text=True, timeout=TIMEOUT_S + 30)
    if r.returncode:
        raise RuntimeError("query failed: " + (re.search(r"ERROR:\s+(\w{5})", r.stderr) or [None, "no connection"])[1])
    return parse(r.stdout)


def main(path, env=os.environ, fetch=fetch):
    out = []
    for c in load_campaigns(env.get("NIRAMAYA_HCM_CAMPAIGN_LIST", DEFAULT_LIST)):
        try:
            rows = fetch(c, env)
        except (RuntimeError, ValueError, subprocess.TimeoutExpired) as e:
            print(f"{c[1]}: left out ({e if isinstance(e, (RuntimeError, ValueError)) else 'time limit'})", flush=True)
            continue
        if rows:
            out.append({"id": c[0], "name": c[1], "type": c[2], "start": c[5], "end": c[6], "rows": rows})
        print(f"{c[1]}: {sum(r[3] for r in rows)} deliveries, {len({r[2] for r in rows})} workers", flush=True)
    if not out:
        raise SystemExit("nothing was read; the existing file was not changed")
    data = {"format": 1, "data_class": "hcm_snapshot", "taken": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "rules": RULES,
            "limits": {"day_start": f"{DAY_START:02d}:00", "day_end": f"{DAY_END:02d}:00", "max_per_minute": MAX_PER_MINUTE},
            "columns": ["district", "team", "worker", "deliveries", *RULES], "campaigns": out}
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    os.replace(path + ".tmp", path)


if __name__ == "__main__":
    main(sys.argv[1])
