"""Retries for the engine's ClickHouse calls: a busy or briefly unreachable server should not drop a rule from the list.

The team shares a few ClickHouse query slots with Superset and analysts, so "too many simultaneous queries" is
expected at times. Only errors that can pass are retried; a wrong query fails at once.
Waits 15, 30 and 60 s between tries: up to 4 tries.
"""
from __future__ import annotations

import socket
import time
import urllib.error

# ClickHouse error codes that pass with time: 202 too many simultaneous queries, 159 timeout exceeded,
# 209 socket timeout, 210 network error, 241 memory limit (another query may finish), 999 Keeper.
PASSING_CODES = ("Code: 202.", "Code: 159.", "Code: 209.", "Code: 210.", "Code: 241.", "Code: 999.")


WAITS = (15, 30, 60)   # seconds between tries


def passing(error: Exception) -> bool:
    if isinstance(error, (urllib.error.URLError, TimeoutError, ConnectionError, socket.timeout)):
        return True   # the server did not answer
    text = str(error)
    return any(code in text for code in PASSING_CODES) or "TOO_MANY_SIMULTANEOUS_QUERIES" in text


def retrying(query, log=print):
    """Wraps engine.clickhouse.query with the same arguments and result."""
    def run(sql, params):
        for attempt, wait in enumerate([*WAITS, None], start=1):
            try:
                return query(sql, params)
            except Exception as error:
                if wait is None or not passing(error):
                    raise
                log(f"ClickHouse busy or unreachable (try {attempt}): {str(error)[:120]}; waiting {wait}s")
                time.sleep(wait)
    return run
