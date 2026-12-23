# Local stack

Project `hcm-report`: `report-service`, its own Postgres, and Airflow with the DAG `report_generate`. The service reads the hackathon ClickHouse and Postgres with read-only accounts; nothing else is called.

| Service | Address | Memory limit |
|---|---|---|
| `report-service` | `http://127.0.0.1:18080/report-service/v1` | 768 MB |
| `airflow` | `http://127.0.0.1:18081` (user `admin`) | 1.8 GB |
| `postgres` | not published | 256 MB |

There is no gateway here: a caller fills `RequestInfo.userInfo` itself, so the ports are open on this machine only.

## Start

1. Copy the names in `.env.example` to `~/.config/hcm-report/local.env` and fill them in. `REPORT_INTERNAL_CREDENTIAL` needs at least 32 letters or digits.
2. From `hackathon/reporting`:

```
docker compose --env-file ~/.config/hcm-report/local.env -f compose/docker-compose.yml up -d --build
```

Airflow takes about a minute to answer.

## Stop

`docker compose -p hcm-report stop` keeps the data. `docker compose -p hcm-report down -v` deletes it; ask first.

`schedule_dispatcher` is left out: the operation it calls is not built yet.
