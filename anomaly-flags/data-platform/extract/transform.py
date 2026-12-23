"""Apply the allow-list to ONE raw source row (in memory): pseudonymise workers and beneficiaries, filter JSON, rename to target columns.
Raw worker and beneficiary ids exist only in the dict passed in; the returned row contains neither."""
from __future__ import annotations

from .allowlist import Table
from .jsonfilter import filter_details
from .pseudonym import UnknownPartyType, pseudonymize_beneficiary, pseudonymize_party, pseudonymize_worker


class QuarantineRow(Exception):
    """The row must not be stored. `reason` is a fixed code (never a data value) so it is safe to count and log."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def transform_row(table: Table, raw: dict, key: bytes) -> tuple[dict, list[str]]:
    """Raises QuarantineRow if a party type is not explicitly recognised (fail closed)."""
    out: dict = {}
    rejected: list[str] = []
    for c in table.columns:
        v = raw.get(c.name)
        if c.transform == "pseudonym_worker":
            v = pseudonymize_worker(v, key)
        elif c.transform == "pseudonym_beneficiary":
            v = pseudonymize_beneficiary(v, key)
        elif c.transform == "party_by_type":
            try:
                v = pseudonymize_party(v, raw.get(c.type_column), key)
            except UnknownPartyType:
                raise QuarantineRow(f"{table.name}.{c.target}:unknown_party_type") from None
        out[c.target] = v
    for j in table.json:
        clean, rej = filter_details(raw.get(j.target), j.keys)  # SQL already aliased the filtered JSON to its target name
        out[j.target] = clean
        rejected.extend(f"{j.column}.{k}" for k in rej)
    return out, rejected


def transform_batch(table: Table, rows, key: bytes) -> tuple[list[dict], dict[str, int], dict[str, int]]:
    """Transform many rows. Returns (accepted_rows, rejected_value_counts, quarantine_counts); counts are AGGREGATES by fixed
    reason code (or json key name). Quarantined rows are dropped, never stored, and their values are never reported."""
    good: list[dict] = []
    rejected: dict[str, int] = {}
    quarantined: dict[str, int] = {}
    for raw in rows:
        try:
            out, rej = transform_row(table, raw, key)
        except QuarantineRow as q:
            quarantined[q.reason] = quarantined.get(q.reason, 0) + 1
            continue
        good.append(out)
        for r in rej:
            rejected[r] = rejected.get(r, 0) + 1
    return good, rejected, quarantined
