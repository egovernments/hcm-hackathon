# Local stack

Project `hcm-report`: `report-service`, its own Postgres, and Airflow with the DAG `report_generate`. The service reads the hackathon ClickHouse and Postgres with read-only accounts; nothing else is called.

| Service | Address | Memory limit |
|---|---|---|
| `report-service` | `http://127.0.0.1:18080/report-service/v1` | 768 MB |
| `airflow` | `http://127.0.0.1:18081` (user `admin`) | 1.8 GB |
| `postgres` | not published | 256 MB |

There is no gateway here: a caller fills `RequestInfo.userInfo` itself, so the ports are open on this machine only.

## Start

1. Copy the names in `.env.example` to `~/.config/hcm-report/local.env` and fill them in. `REPORT_INTERNAL_CREDENTIAL` and `REPORT_DOWNLOAD_LINK_SECRET` each need at least 32 letters or digits.
2. From `hackathon/reporting`:

```
docker compose --env-file ~/.config/hcm-report/local.env -f compose/docker-compose.yml up -d --build
```

Airflow takes about a minute to answer.

Chat and model-worded summaries need `ANTHROPIC_API_KEY`. Put it in the same file, or in a second one outside the repository passed as another `--env-file`. Without it everything else works. The DAG `insight_refresh` refreshes every campaign with a completed report run; it needs no tenant list.

## Stop

`docker compose -p hcm-report stop` keeps the data. `docker compose -p hcm-report down -v` deletes it; ask first.

`schedule_dispatcher` asks the service for due schedules every 5 minutes; set `REPORT_DISPATCH_CRON` on the `airflow` service to change that.

## Test

```
python3 compose/check_e2e.py ~/.config/hcm-report/local.env
```

It takes more than one file. It goes from the campaign list to the downloaded XLSX and CSV, then insights, alerts, sharing and (with `ANTHROPIC_API_KEY`) chat for the first profile, checks the refusals, and prints `PASS` or `FAIL` per item with totals only. Any failure gives a non-zero exit code. Settings, from the environment or the file:

| Name | Meaning |
|---|---|
| `E2E_PROFILES` | Comma-separated profile names, such as `A,B` |
| `E2E_<P>_TENANT`, `_CONTEXT`, `_USER`, `_ROLES`, `_EXPECT_DISTRICTS` | One profile: tenant, campaign, login uuid, comma-separated roles, number of districts |
| `E2E_AREA_*` | Optional: a user limited to one district of a profile's campaign |
| `E2E_NOHRMS_*` | Optional: a user with no HRMS record |
| `E2E_CYCLE` | Round to report (`1`) |
| `E2E_DISTRICT_TYPE` | Boundary type of a district (`DISTRICT`) |
| `E2E_DELIVERED_STATUSES` | Task statuses counted as reached (`ADMINISTRATION_SUCCESS`) |
| `E2E_BASE_URL`, `E2E_RUN_TIMEOUT_SECONDS` | Service address (`http://127.0.0.1:18080`), longest wait for a run (`300`) |

With `REPORT_PLATFORM_DB_*` set, the report's totals are also compared with Postgres. That needs `psycopg2` and can take a few minutes.
