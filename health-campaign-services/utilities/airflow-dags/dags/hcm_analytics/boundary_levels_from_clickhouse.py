"""
Hackathon deployment only: boundary levels for the silver DAGs, read from ClickHouse instead of the
boundary-service (which needs a login on this sandbox).

analytics.lkp_boundary_levels is rebuilt by pg_to_bronze from Postgres public.boundary_relationship.
sql_flatten_common.py (deployed copy) rebinds its resolve_boundary_levels to the function below when
BOUNDARY_LEVELS_FROM_CLICKHOUSE is set. Same contract as egov_api_utils.resolve_boundary_levels:
{(tenant_id, hierarchy_type): {codes}} -> {(tenant_id, hierarchy_type, code): {level_*_code..., hierarchy_type}};
an unknown code is simply absent (the silver LEFT JOIN then leaves the levels empty).
"""
from __future__ import annotations

import logging

from clickhouse_utils import get_clickhouse_client

log = logging.getLogger(__name__)

LEVELS = ["level_one_code", "level_two_code", "level_three_code", "level_four_code", "level_five_code",
          "level_six_code", "level_seven_code", "level_eight_code", "level_nine_code"]
_cache: dict[tuple[str, str, str], dict | None] = {}


def resolve_boundary_levels(lookup_keys: dict) -> dict:
    client = None
    resolved: dict = {}
    for (tenant_id, hierarchy_type), codes in lookup_keys.items():
        missing = [c for c in codes if (tenant_id, hierarchy_type, c) not in _cache]
        if missing:
            client = client or get_clickhouse_client()
            rows = client.query(
                f"SELECT boundary_code, {', '.join(LEVELS)} FROM analytics.lkp_boundary_levels "
                "WHERE tenant_id = %(t)s AND upper(hierarchy_type) = upper(%(h)s) "
                "AND boundary_code IN %(codes)s AND chain_complete",
                parameters={"t": tenant_id, "h": hierarchy_type, "codes": missing},
            ).result_rows
            found = {r[0]: dict(zip(LEVELS, r[1:], strict=False)) for r in rows}
            for code in missing:
                levels = found.get(code)
                _cache[(tenant_id, hierarchy_type, code)] = (
                    {**levels, "hierarchy_type": hierarchy_type} if levels else None)
        for code in codes:
            levels = _cache.get((tenant_id, hierarchy_type, code))
            if levels:
                resolved[(tenant_id, hierarchy_type, code)] = levels
    log.info("boundary levels from ClickHouse: %d of %d codes resolved", len(resolved),
             sum(len(c) for c in lookup_keys.values()))
    return resolved
