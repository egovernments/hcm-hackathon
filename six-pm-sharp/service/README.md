# Service

The Supervisor Next Best Action service. Standard library only, so there is nothing to install.

## Run

From the `six-pm-sharp` folder:

```
python -m service
```

Then open `http://localhost:8080/`. With Docker:

```
docker build -t six-pm-sharp .
docker run -p 8080:8080 six-pm-sharp
```

## What it does today

| Path | Returns |
|---|---|
| `/` | The supervisor screen (the frozen mock, on sample figures) |
| `/health` | Status, data source (`sample` or `clickhouse`), rules version, number of rules |
| `/api/rules` | The rules file: nine rules with thresholds, evidence, risk and actions |

It does not read the shared database yet. The daily run, the store and the decisions API are the next changes in [../docs/plan.md](../docs/plan.md).

## Settings

Read from environment variables. None are needed to start.

| Variable | Use | Default |
|---|---|---|
| `PORT` | Port to listen on | `8080` |
| `CLICKHOUSE_HOST`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` | Read-only login for the shared database. All three must be set, otherwise the service runs on sample data | not set |
| `CLICKHOUSE_DATABASE` | Database name | `analytics` |

Never put these values in the repo.

## Test

```
python -m unittest discover -s tests
```
