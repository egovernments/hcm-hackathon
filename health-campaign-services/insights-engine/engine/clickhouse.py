import json
import os
import urllib.error
import urllib.parse
import urllib.request
import uuid

from .sqlgen import wire


def _file(name, rows):
    """One table as a multipart upload."""
    mark = uuid.uuid4().hex
    text = "\n".join(json.dumps(row) for row in rows)
    return (f'--{mark}\r\nContent-Disposition: form-data; name="{name}"; filename="{name}"\r\n\r\n'
            f"{text}\r\n--{mark}--\r\n").encode(), {
                "Content-Type": f"multipart/form-data; boundary={mark}"}


def query(sql, params):
    """Run a query over ClickHouse's HTTP interface and return rows as dicts."""
    params = dict(params)
    outlines = params.pop("outlines", None)
    args = {f"param_{k}": v for k, v in wire(params).items()}
    args["database"] = os.environ.get("CLICKHOUSE_DATABASE", "default")
    args["output_format_json_quote_64bit_integers"] = "0"
    body, headers = (sql + "\nFORMAT JSON").encode(), {}
    if outlines is not None:  # too large for a bound value, so sent as a temporary table
        args["query"] = body.decode()
        args["outlines_structure"] = "code String, ring Array(Tuple(Float64, Float64))"
        args["outlines_format"] = "JSONCompactEachRow"
        body, headers = _file("outlines", outlines)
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
