"""One engine for every list report in report_map.yaml. Rows go to the user only, never to the AI."""

from datetime import date

from . import clickhouse, config, lookups, report
from .catalog import REPORT_MAP, mask
from .spec import ReportSpec

SCREEN_LIMIT = 5000
FILE_LIMIT = 100_000  # the database client's own limit on rows


class ListReport:
    def __init__(self, name: str):
        self.source = REPORT_MAP[name]
        self.columns = self.source["columns"]

    # -- the query -------------------------------------------------------------

    def _campaign(self) -> str:
        if self.source["campaign"] == "own":
            return "t.tenant_id = {tenant:String} AND t.campaign_number = {campaign:String}"
        return (
            "t.tenant_id = {tenant:String} AND t.project_id IN (SELECT project_id FROM analytics.project_entity"
            " WHERE tenant_id = {tenant:String} AND campaign_number = {campaign:String})"
        )

    def where(self, spec: ReportSpec, area_codes: list[list[str]]) -> tuple[str, dict]:
        params = report._base_params()
        conditions = [self._campaign()]
        if "where" in self.source:
            conditions.append(self.source["where"])
        if spec.date_from:
            conditions.append(f"{self.source['date']} >= {{date_from:Date32}}")
            params["date_from"] = str(spec.date_from)
        if spec.date_to:
            conditions.append(f"{self.source['date']} <= {{date_to:Date32}}")
            params["date_to"] = str(spec.date_to)
        for i, (area, codes) in enumerate(zip(spec.area_filters, area_codes, strict=True)):
            column = self.columns[area.level]["sql"]
            conditions.append(f"{column} IN {{area{i}:Array(String)}}")
            params[f"area{i}"] = codes
        if spec.cycles:
            conditions.append(f"{self.source['cycle']} IN ({','.join(str(int(c)) for c in spec.cycles)})")
        return " AND ".join(conditions), params

    def _table(self) -> str:
        return f"{self.source['table']} AS t" + (" FINAL" if self.source.get("final") else "")

    def build(self, spec: ReportSpec, area_codes: list[list[str]], limit: int) -> tuple[str, dict]:
        """SQL for the chosen columns only. All SQL text comes from the map; values are parameters."""
        condition, params = self.where(spec, area_codes)
        wanted = [k for k in spec.columns if "sql" in self.columns[k]]
        # Columns that decide whether another is masked are read even when not shown.
        for key in spec.columns:
            personal = self.columns[key].get("personal")
            if isinstance(personal, dict) and personal["when"] not in wanted:
                wanted.append(personal["when"])
        selects = [f"{self.columns[k]['sql']} AS `{k}`" for k in wanted]
        selects += [f"{sql} AS `{key}`" for key, sql in self.source.get("keys", {}).items()]

        joins = dict.fromkeys(self.columns[k]["join"] for k in wanted if "join" in self.columns[k])
        order = [f"`{s.key}` {s.dir.upper()}" for s in spec.sort if s.key in wanted]
        order += self.source["order"]
        latest = self.source.get("latest_per")
        if latest:
            order.append(f"{latest['newest']} DESC")
        sql = "SELECT " + ",\n    ".join(selects) + f"\nFROM {self._table()}\n"
        sql += "".join(self.source["joins"][j].replace("{where}", condition) + "\n" for j in joins)
        sql += f"WHERE {condition}\nORDER BY {', '.join(order)}\n"
        if latest:
            sql += f"LIMIT 1 BY {latest['key']}\n"
        return sql + f"LIMIT {int(limit) + 1}", params

    # -- what the chat and the API call ------------------------------------------

    def resolve(self, spec: ReportSpec) -> tuple[ReportSpec, list[str]]:
        notes = list(self.source.get("notes", []))
        if spec.last_days:
            condition, params = self.where(
                spec.model_copy(update={"date_from": None, "date_to": None, "area_filters": [], "cycles": []}), []
            )
            query = f"SELECT max({self.source['date']}) AS last FROM {self.source['table']} AS t WHERE {condition}"
            last = date.fromisoformat(str(clickhouse.query(query, params)[0]["last"]))
            start = date.fromordinal(last.toordinal() - spec.last_days + 1)
            spec = ReportSpec.model_validate(
                {**spec.model_dump(mode="json"), "date_from": str(start), "date_to": str(last)}
            )
            notes.append(f"'Last {spec.last_days} days' counts back from the latest record, {last}.")
        if not config.SHOW_PERSONAL_DATA and any(self.columns[c].get("personal") for c in spec.columns):
            notes.append("Personal details are masked on this server.")
        return spec, notes

    def _codes(self, spec: ReportSpec) -> list[list[str]]:
        return [report._area_codes(f.level, f.names) for f in spec.area_filters]

    def estimate_rows(self, spec: ReportSpec) -> int:
        condition, params = self.where(spec, self._codes(spec))
        counted = self.source.get("count", "uniqExact(t.id)")
        query = f"SELECT {counted} AS n FROM {self.source['table']} AS t WHERE {condition}"
        return int(clickhouse.query(query, params)[0]["n"])

    def too_large(self, rows: int) -> bool:
        return rows > self.source.get("narrow_over", rows)

    def explain(self, spec: ReportSpec) -> list[str]:
        lines = [f"Columns: {', '.join(self.columns[k]['label'] for k in spec.columns)}."]
        if spec.cycles:
            lines.append(f"Cycles: {', '.join(map(str, spec.cycles))}.")
        lines += [f"Only {f.level.replace('_', ' ')}: {', '.join(f.names)}." for f in spec.area_filters]
        if spec.date_from or spec.date_to:
            lines.append(f"Dates: {spec.date_from or 'start'} to {spec.date_to or 'latest'}.")
        return lines

    def sample_rows(self, columns: list[str], count: int = 3) -> list[dict]:
        """Made-up rows for the preview. No campaign data is read."""
        fake = {"date": "2000-01-01", "cycle": 1, "dose": 1, "quantity": 1, "age_months": 24}
        return [
            {k: fake.get(k, f"Sample {self.columns[k]['label']} {'ABC'[i]}") for k in columns} for i in range(count)
        ]

    def _shown(self, row: dict, key: str):
        personal = self.columns[key].get("personal")
        if config.SHOW_PERSONAL_DATA or not personal:
            return row[key]
        if isinstance(personal, dict) and row[personal["when"]] != personal["is"]:
            return row[key]
        return mask(key, row[key])

    def run(self, spec: ReportSpec, limit: int = SCREEN_LIMIT) -> dict:
        spec, notes = self.resolve(spec)
        sql, params = self.build(spec, self._codes(spec), limit)
        rows = clickhouse.query(sql, params)
        truncated = len(rows) > limit
        rows = rows[:limit]
        looked_up = {k: self.columns[k] for k in spec.columns if "lookup" in self.columns[k]}
        lookups.fill(rows, looked_up, params | {"locale": config.LOCALE})
        # Looked-up columns cannot be sorted in SQL.
        for s in reversed(spec.sort):
            if s.key in looked_up:
                rows.sort(
                    key=lambda r: (r[s.key] is None, r[s.key] if r[s.key] is not None else 0), reverse=s.dir == "desc"
                )
        rows = [{k: self._shown(r, k) for k in spec.columns} for r in rows]
        if truncated:
            notes.append(
                f"Only the first {limit:,} rows are shown. Download the file for all of them."
                if limit < FILE_LIMIT
                else f"The file holds the first {limit:,} rows. Narrow by date or area for the rest."
            )
        return {
            "title": spec.title,
            "columns": [{"key": k, "label": self.columns[k]["label"]} for k in spec.columns],
            "rows": rows,
            "spec": spec.model_dump(mode="json"),
            "logic": self.explain(spec) + notes,
            "sql": sql + ("\n\n-- Names are then looked up for these rows only." if looked_up else ""),
            "params": {k: v for k, v in params.items() if k not in ("tenant", "campaign")},
        }

    def run_all(self, spec: ReportSpec) -> dict:
        """Every row, for a download."""
        return self.run(spec, FILE_LIMIT)
