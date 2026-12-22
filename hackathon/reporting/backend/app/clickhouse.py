"""Small read-only ClickHouse client over HTTPS, with server-side query parameters."""

import json
import logging

import httpx

from .config import env

log = logging.getLogger("uvicorn.error")


class ClickHouseError(RuntimeError):
    pass


def _format(value):
    if isinstance(value, (list, tuple)):
        quoted = ",".join("'" + str(v).replace("\\", "\\\\").replace("'", "\\'") + "'" for v in value)
        return f"[{quoted}]"
    return str(value)


def quote_list(values) -> str:
    """A quoted SQL list, for IN lists too long to send as a URL parameter."""
    return "(" + _format(list(values))[1:-1] + ")"


def query(sql: str, params: dict | None = None) -> list[dict]:
    host = env("CLICKHOUSE_HOST")
    if not host:
        raise ClickHouseError("ClickHouse is not configured.")
    # Plain HTTP only for a local server: credentials must not cross a network unencrypted.
    scheme = "http" if host in ("localhost", "127.0.0.1") else "https"
    url_params = {
        "max_execution_time": "60",
        "max_result_rows": "100000",
        "output_format_json_quote_64bit_integers": "0",
    }
    url_params.update({f"param_{k}": _format(v) for k, v in (params or {}).items()})
    try:
        response = httpx.post(
            f"{scheme}://{host}:{env('CLICKHOUSE_PORT', '8443')}/",
            params=url_params,
            content=(sql + "\nFORMAT JSON").encode(),
            auth=(env("CLICKHOUSE_USER"), env("CLICKHOUSE_PASSWORD")),
            timeout=70,
        )
    except httpx.HTTPError as exc:
        raise ClickHouseError(f"Could not reach ClickHouse ({type(exc).__name__}).") from exc
    if response.status_code != 200:
        # The server message can echo SQL and data, so only its error code is logged.
        log.warning(
            "ClickHouse error: HTTP %s, code %s",
            response.status_code,
            response.headers.get("X-ClickHouse-Exception-Code", "unknown"),
        )
        raise ClickHouseError(f"The query failed (HTTP {response.status_code}).")
    return json.loads(response.text)["data"]
