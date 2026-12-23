import json
import os
import urllib.error
import urllib.parse
import urllib.request
import uuid

from .sqlgen import wire

# Values too large for the address of a request, so each is sent as a temporary table with these columns.
TABLES = {"outlines": "code String, ring Array(Tuple(Float64, Float64))", "assignments": "login String, area String"}
ASSIGNMENTS = "(SELECT mapFromArrays(groupArray(login), groupArray(area)) FROM assignments)"


def _files(tables):
    """The tables as one multipart upload."""
    mark = uuid.uuid4().hex
    parts = []
    for name, rows in tables.items():
        text = "\n".join(json.dumps(row) for row in rows)
        parts.append(f'--{mark}\r\nContent-Disposition: form-data; name="{name}"; filename="{name}"\r\n\r\n{text}\r\n')
    return f"{''.join(parts)}--{mark}--\r\n".encode(), {
        "Content-Type": f"multipart/form-data; boundary={mark}"}


def query(sql, params):
    """Run a query over ClickHouse's HTTP interface and return rows as dicts."""
    params = dict(params)
    tables = {name: params.pop(name) for name in TABLES if name in params}
    if "assignments" in tables:
        tables["assignments"] = tables["assignments"].items()
        sql = sql.replace("{assignments:Map(String, String)}", ASSIGNMENTS)
    args = {f"param_{k}": v for k, v in wire(params).items()}
    args["database"] = os.environ.get("CLICKHOUSE_DATABASE", "default")
    args["output_format_json_quote_64bit_integers"] = "0"
    body, headers = (sql + "\nFORMAT JSON").encode(), {}
    if tables:
        args["query"] = body.decode()
        for name in tables:
            args[f"{name}_structure"] = TABLES[name]
            args[f"{name}_format"] = "JSONCompactEachRow"
        body, headers = _files(tables)
    request = urllib.request.Request(
        os.environ["CLICKHOUSE_URL"].rstrip("/") + "/?" + urllib.parse.urlencode(args),
        body,
        {**headers, "X-ClickHouse-User": os.environ.get("CLICKHOUSE_USER", "default"),
         "X-ClickHouse-Key": os.environ.get("CLICKHOUSE_PASSWORD", "")},
    )
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            return json.load(response)["data"]
    except urllib.error.HTTPError as error:
        raise RuntimeError(error.read().decode(errors="replace")[:500]) from None
