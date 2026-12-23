"""Step 1: read ClickHouse (read-only) and shape the numbers per facility, community and worker."""
import json
import os
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

SQL = Path(__file__).parent / "sql"


def lit(v) -> str:
    if isinstance(v, (list, tuple)):
        return "(" + ", ".join(lit(x) for x in v) + ")"
    if isinstance(v, (int, float)):
        return str(v)
    return "'" + str(v).replace("\\", "\\\\").replace("'", "\\'") + "'"


class ClickHouse:
    """prefix CH = the organisers' read-only data; OUT_CH = our own server for the results."""

    def __init__(self, env=os.environ, prefix="CH"):
        g = lambda k, d=None: env.get(f"{prefix}_{k}", d) if d is not None else env[f"{prefix}_{k}"]
        self.url = f"{g('SCHEME', 'https')}://{g('HOST')}:{g('PORT')}/?database={g('DATABASE')}&default_format=JSONEachRow&output_format_json_quote_64bit_integers=0"
        self.headers = {"X-ClickHouse-User": g("USER"), "X-ClickHouse-Key": g("PASSWORD")}

    def query(self, sql: str) -> list[dict]:
        for left in range(20, -1, -1):
            try:
                with urllib.request.urlopen(urllib.request.Request(self.url, sql.encode(), self.headers), timeout=130) as r:
                    return [json.loads(x) for x in r.read().decode().splitlines() if x]
            except urllib.error.HTTPError as e:
                text = e.read().decode(errors="replace")[:500]
                if "TOO_MANY_SIMULTANEOUS_QUERIES" not in text or not left:      # the limit is shared by the whole team: wait for a free place
                    raise RuntimeError(f"ClickHouse: {text}") from None
                time.sleep(2)

    def command(self, sql: str) -> None:
        self.query(sql)

    def insert(self, table: str, rows: list[dict]) -> None:
        self.query(f"INSERT INTO {table} FORMAT JSONEachRow\n" + "\n".join(json.dumps(r, ensure_ascii=False) for r in rows))


def render(name: str, values: dict) -> str:
    text = (SQL / f"{name}.sql").read_text()
    text = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    for k, v in values.items():
        text = text.replace("{{" + k + "}}", v)
    if "{{" in text:
        raise ValueError(f"{name}.sql: value missing near {text[text.index('{{'):][:40]}")
    return text


def campaign_filter(ch, rules: dict) -> tuple[str, str]:
    """(filter for this campaign, filter for earlier rounds). Several campaigns can run in one tenant on the same days. Projects made in the console share one campaign number;
    older ones have a number per project, so there only the campaign type can tell them apart."""
    kind = f"AND project_type = {lit(rules['campaignType'])}"
    number = f"AND campaign_number = {lit(rules['campaignNumber'])}"
    known = ch.query(f"SELECT count() AS n FROM project_entity WHERE tenant_id = {lit(rules['tenantId'])} {number}")[0]["n"]
    return f"{kind} {number}" if known else kind, kind


def load(ch, rules: dict, day: str, as_of: str | None = None) -> dict:
    """as_of (local 'YYYY-MM-DD HH:MM:SS') hides records that reached the server later, so a replay sees what the supervisor would have seen."""
    st = rules["status"]
    burst = next(r for r in rules["rules"] if r["ruleId"] == "MANY_ENTRIES_PER_MINUTE")["params"]["entries_in_a_minute"]
    v = {"tenant": lit(rules["tenantId"]), "tz": lit(rules["timezone"]), "start": lit(rules["startDate"]), "day": lit(day),
         "asof": f"AND synced_time_stamp <= toDateTime({lit(as_of)}, {lit(rules['timezone'])})" if as_of else "",
         "given": lit(st["given"]), "not_given": lit(st["notGiven"]), "excluded": lit(st["excluded"]),
         "not_refusal": lit(st["notRefusalReasons"]), "burst": lit(burst), "target_type": lit(rules["targetType"]),
         "registered_until": lit(str(date.fromisoformat(day) - timedelta(days=1)) if as_of else day),      # a child registered today may get the dose today
         "age_min": lit(rules["ageMonths"][0]), "age_max": lit(rules["ageMonths"][1])}
    v["campaign"], earlier = campaign_filter(ch, rules)
    v["tasks"], v["projects"] = render("tasks", v), render("projects", v)
    old = []
    for a, b in rules["previousRounds"]:
        o = {**v, "start": lit(a), "day": lit(b), "asof": "", "campaign": earlier}
        old.append(render("history", {**o, "tasks": render("tasks", o)}))
    names = (["team_sync"] if as_of else []) + ["projects", "targets", "places", "facility_day", "area_day", "area_total", "worker_day", "missed", "stock", "stock_count"]
    with ThreadPoolExecutor(3) as ex:           # 4 at once are allowed for the whole team: leave one for Superset
        rows = list(ex.map(ch.query, [render(n, v) for n in names] + old))
    # with as_of the day is not complete yet: many records are still on the phones
    return {"partial": bool(as_of), **dict(zip(names, rows, strict=False)), "history": [{r["area"]: r["given"] for r in x} for x in rows[len(names):]]}
