"""Typed allow-list filtering of source JSONB (additionaldetails). Two layers:
1. SQL (runs on the source, inside the SELECT): only approved keys leave the database and nested objects/arrays are dropped.
2. Python (runs in the loader): re-validates every value by type, so a bad value under an approved key is rejected, not stored.
"""
from __future__ import annotations

import math
import re
from typing import Any

from .allowlist import JsonFilter, JsonKey

TOKEN_RE = re.compile(r"^[A-Za-z0-9_\-. ]{1,40}$")
DATE_STR_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2}([T ][0-9:.+\-Z]{1,20})?|\d{1,2}[/-]\d{1,2}[/-]\d{4})$"
)
MAX_STRING = 40


def _is_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _is_num(v: Any) -> bool:
    return (_is_int(v) or isinstance(v, float)) and math.isfinite(v)


def validate_value(jtype: str, v: Any) -> bool:
    if jtype == "integer":
        return _is_int(v) and abs(v) < 10**12
    if jtype == "number":
        return _is_num(v) and abs(v) <= 10**6
    if jtype == "boolean":
        return isinstance(v, bool)
    if jtype == "token":
        return isinstance(v, str) and bool(TOKEN_RE.match(v))
    if jtype == "date_like":
        if _is_int(v):
            return 0 <= v <= 4_102_444_800_000  # epoch seconds or milliseconds up to year 2100
        return isinstance(v, str) and bool(DATE_STR_RE.match(v))
    raise ValueError(f"unknown json type {jtype!r}")


def filter_details(obj: Any, keys: tuple[JsonKey, ...]) -> tuple[dict, list[str]]:
    """Return (clean, rejected_keys). Unknown keys are silently dropped (never stored); known keys with a bad value are
    reported by NAME only (the value is never echoed, it could be personal)."""
    clean: dict = {}
    rejected: list[str] = []
    if not isinstance(obj, dict):
        return clean, rejected
    spec = {k.name: k.type for k in keys}
    for name, jtype in spec.items():
        if name not in obj or obj[name] is None:
            continue
        if validate_value(jtype, obj[name]):
            clean[name] = obj[name]
        else:
            rejected.append(name)
    return clean, rejected


def sql_expression(alias: str, jf: JsonFilter) -> str:
    """SQL that builds a JSONB containing ONLY the approved keys, scalars only, strings capped in length."""
    parts = []
    for k in jf.keys:
        v = f"{alias}.{jf.column}->'{k.name}'"
        if k.type in ("integer", "number"):
            guard = f"jsonb_typeof({v}) = 'number'"
        elif k.type == "boolean":
            guard = f"jsonb_typeof({v}) = 'boolean'"
        elif k.type == "date_like":
            guard = f"(jsonb_typeof({v}) = 'number' OR (jsonb_typeof({v}) = 'string' AND length({v} #>> '{{}}') <= {MAX_STRING}))"
        else:  # token
            guard = f"(jsonb_typeof({v}) = 'string' AND length({v} #>> '{{}}') <= {MAX_STRING})"
        parts.append(f"'{k.name}', CASE WHEN {guard} THEN {v} END")
    return "jsonb_strip_nulls(jsonb_build_object(" + ", ".join(parts) + f")) AS {jf.target}"
