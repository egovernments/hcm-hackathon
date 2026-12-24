"""Aggregate-only bookkeeping for one import batch. Nothing here ever holds a worker id or any row value other than the
source PRIMARY KEY (hashed into an order-independent checksum) and numeric timestamps."""
from __future__ import annotations

import hashlib

from .allowlist import Table

TIME_COLUMNS = ("createdtime", "startdate")
_MOD = 1 << 256


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


class TableStats:
    def __init__(self, table: Table):
        self.table = table
        targets = {c.target for c in table.columns}
        self.time_col = next((c for c in TIME_COLUMNS if c in targets), None)
        self.pk = next(c.target for c in table.columns if c.name == table.pk)
        self.has_isdeleted = "isdeleted" in targets
        self.received = 0
        self.accepted = 0
        self.duplicates = 0
        self.soft_deleted = 0
        self.quarantined: dict[str, int] = {}
        self.rejected: dict[str, int] = {}
        self.excluded: dict[str, int] = {}
        self.selected: dict[str, int] = {}
        self.min_ms: int | None = None
        self.max_ms: int | None = None
        self._sum = 0
        self._seen: set[str] = set()
        self._distinct: int | None = None      # set by finish(); the id set is released at that point

    def quarantine(self, reason: str) -> None:
        self.quarantined[reason] = self.quarantined.get(reason, 0) + 1

    def reject_values(self, keys) -> None:
        for k in keys:
            self.rejected[k] = self.rejected.get(k, 0) + 1

    def exclude(self, label: str) -> None:
        self.excluded[label] = self.excluded.get(label, 0) + 1

    def select(self, label: str) -> None:
        self.selected[label] = self.selected.get(label, 0) + 1

    def finish(self) -> None:
        """Freeze the distinct-id count and release the id set. Everything the manifest needs from it (distinct count,
        duplicate count, order-independent checksum) has been accumulated incrementally, so the set is no longer needed.
        Peak memory is therefore ONE table's ids, not the sum over all tables."""
        if self._distinct is None:
            self._distinct = len(self._seen)
            self._seen = set()

    def accept(self, row: dict) -> None:
        if self._distinct is not None:
            raise RuntimeError("accept() after finish()")
        self.accepted += 1
        pk = row[self.pk]
        if pk in self._seen:
            self.duplicates += 1
        else:
            self._seen.add(pk)
            self._sum = (self._sum + int(hashlib.sha256(pk.encode("utf-8")).hexdigest(), 16)) % _MOD
        if self.has_isdeleted and row.get("isdeleted") is True:
            self.soft_deleted += 1
        if self.time_col:
            v = row.get(self.time_col)
            if _is_int(v):
                self.min_ms = v if self.min_ms is None else min(self.min_ms, v)
                self.max_ms = v if self.max_ms is None else max(self.max_ms, v)

    def to_dict(self) -> dict:
        d = {
            "received": self.received,
            "accepted_rows": self.accepted,
            "distinct_ids": len(self._seen) if self._distinct is None else self._distinct,
            "duplicate_ids_in_batch": self.duplicates,
            "soft_deleted_rows": self.soft_deleted,
            "quarantined_rows": sum(self.quarantined.values()),
            "excluded_rows": sum(self.excluded.values()),
            "time_column": self.time_col,
            "min_ms": self.min_ms,
            "max_ms": self.max_ms,
            "id_checksum_sha256sum": format(self._sum, "064x"),
        }
        return d
