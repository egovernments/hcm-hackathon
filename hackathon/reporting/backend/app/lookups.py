"""Values a list report fills in after its query, only for the rows returned.

A lookup takes the rows and returns one value per row. Names of people are read here and nowhere else.
"""

from datetime import date

from . import clickhouse, report
from .clickhouse import quote_list

ID_BATCH = 2000  # keeps each query under ClickHouse's query size limit


def _batches(refs: set[str]):
    ordered = sorted(refs)
    for start in range(0, len(ordered), ID_BATCH):
        yield quote_list(ordered[start : start + ID_BATCH])


def people(refs: set[str], params: dict) -> dict[str, dict]:
    found = {}
    for ids in _batches(refs):
        rows = clickhouse.query(
            "SELECT client_reference_id AS ref, any(individual_id) AS beneficiary_id,"
            " any(trimBoth(concat(given_name, ' ', family_name))) AS name, toString(any(date_of_birth)) AS dob"
            " FROM analytics.stg_individual WHERE tenant_id = {tenant:String}"
            f" AND client_reference_id IN {ids} GROUP BY client_reference_id",
            params,
        )
        found.update({r["ref"]: r for r in rows})
    return found


def household_heads(children: set[str], params: dict) -> dict[str, str]:
    """Child reference -> reference of the head of that child's household."""
    members = []
    for ids in _batches(children):
        members += clickhouse.query(
            "SELECT DISTINCT individual_client_reference_id AS child, household_client_reference_id AS household"
            f" FROM analytics.household_member_entity FINAL WHERE {report.BASE} AND NOT is_deleted"
            f" AND individual_client_reference_id IN {ids} AND household_client_reference_id != ''",
            params,
        )
    by_household = {}
    for ids in _batches({m["household"] for m in members}):
        heads = clickhouse.query(
            "SELECT household_client_reference_id AS household, any(individual_client_reference_id) AS head"
            f" FROM analytics.household_member_entity FINAL WHERE {report.BASE}"
            f" AND is_head_of_household AND NOT is_deleted AND household_client_reference_id IN {ids}"
            " GROUP BY household_client_reference_id",
            params,
        )
        by_household.update({h["household"]: h["head"] for h in heads})
    return {m["child"]: by_household.get(m["household"], "") for m in members}


def age_months(dob: str, on: str):
    if not dob or dob <= "1901":
        return None
    born, day = date.fromisoformat(dob[:10]), date.fromisoformat(on[:10])
    return max(0, (day.year - born.year) * 12 + day.month - born.month - (day.day < born.day))


def fill(rows: list[dict], columns: dict[str, dict], params: dict) -> None:
    """Replace or add the looked-up values. columns: the chosen columns that have a lookup."""
    kinds = {key: column["lookup"] for key, column in columns.items()}
    areas = [k for k, kind in kinds.items() if kind == "area_name"]
    if areas:
        names = report.area_names({r[k] for r in rows for k in areas if r[k]}, params)
        for r in rows:
            r.update({k: names.get(r[k], r[k]) for k in areas})

    if not {"person_name", "person_id", "age_months", "household_head"} & set(kinds.values()):
        return
    children = {r["child"] for r in rows if r["child"]}
    heads = household_heads(children, params) if "household_head" in kinds.values() else {}
    refs = {h for h in heads.values() if h}
    if {"person_name", "person_id", "age_months"} & set(kinds.values()):
        refs |= children
    found = people(refs, params)
    values = {
        "person_name": lambda r: found.get(r["child"], {}).get("name"),
        "person_id": lambda r: found.get(r["child"], {}).get("beneficiary_id"),
        "age_months": lambda r: age_months(found.get(r["child"], {}).get("dob", ""), r["given_on"]),
        "household_head": lambda r: found.get(heads.get(r["child"], ""), {}).get("name"),
    }
    for r in rows:
        r.update({key: values[kind](r) for key, kind in kinds.items() if kind in values})
