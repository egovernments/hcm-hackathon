# Airflow on the team sandbox

Airflow 3.0.6 in one container (`airflow standalone`), deployed with the sandbox's `hack-deploy`.

## Files

| File | What it is |
|---|---|
| `dags/` | DAGs and the modules they share. `clickhouse_utils.py` builds a ClickHouse client from the Airflow Connection `clickhouse_default` (`get_clickhouse_client()`); it holds no DAG. |
| `Dockerfile` | The image: Airflow 3.0.6, `clickhouse-connect` and `dags/`. |
| `start.sh` | Gives the user `admin` the password from `AIRFLOW_ADMIN_PASSWORD`, then starts `airflow standalone`. |
| `deploy.sh` | Copies this folder to `~/airflow` on the sandbox and runs `hack-deploy`. `--local` only builds the image here. |
| `.env.example` | The settings the server's `~/airflow/.env` needs. |

## Deploy

1. Once, on the server: write the settings.
   ```bash
   ssh <login>                 # the login on the hub's "SSH access" page
   mkdir -p ~/airflow && nano ~/airflow/.env    # fill in the names from .env.example
   ```
2. From the repository root on your laptop, each time the DAGs change:
   ```bash
   SANDBOX_SSH=<login> hackathon/airflow/deploy.sh
   ```
   The first build takes some minutes. At the end, `hack-deploy` prints the address.
3. Open the address and sign in as `admin` with `AIRFLOW_ADMIN_PASSWORD`.

To check the image builds without deploying: `hackathon/airflow/deploy.sh --local` (needs Docker).

On the server: `hack-list` shows whether the service runs, `hack-logs airflow` shows its log.

## Report service DAGs

| DAG | Starts | What it does |
|---|---|---|
| `schedule_dispatcher` | Every `schedule_dispatcher_interval_s` (default 5 minutes), no catch-up, one run at a time | Calls `POST /internal/schedules/_dispatch` with `dueBefore` = now (UTC) and `limit`; logs only the counts dispatched, ended and suspended. |
| `report_generate` | Only when the report service triggers it (`conf`: `runId`, `tenantId`) | Calls `POST /internal/runs/_execute`, repeating the call every poll interval (task in `reschedule` mode, so no worker slot is held) until the run is `COMPLETED` or `CANCELLED`. `FAILED` fails the task without retry. |

Both DAGs read the Connection `report_service_internal` (`dags/report_service_client.py`): `host`, `schema` (http or https) and `port` give the service, `extra.base_path` its internal base path, `password` the service credential sent as a Bearer token. Calls that fail to connect or answer 5xx are retried with backoff; a 4xx fails without retry. Logs carry run ids, statuses and counts only.

Variables are read from the environment at parse time, so set them as `AIRFLOW_VAR_<NAME>` in `.env`:

| Variable | Default | Meaning |
|---|---|---|
| `report_service_connect_timeout_s` | 5 | Connect timeout |
| `report_service_read_timeout_s` | 60 | Read timeout |
| `report_service_retries` | 5 | Airflow retries on unreachable or 5xx |
| `report_service_retry_delay_s` | 30 | First retry delay, doubled each time |
| `report_service_max_retry_delay_s` | 600 | Longest retry delay |
| `report_generate_max_active_runs` | 4 | Reports running at once |
| `report_generate_poll_interval_s` | 15 | Seconds between status calls |
| `report_generate_timeout_s` | 7200 | Longest wait for one run |
| `schedule_dispatcher_interval_s` | 300 | Seconds between dispatcher runs |
| `schedule_dispatcher_limit` | 100 | Most schedules per call (1 to 1000) |

Tests run inside the image:
```bash
docker build -t hcm-airflow-test hackathon/airflow && docker run --rm -v "$PWD/hackathon/airflow":/src -w /src --entrypoint bash hcm-airflow-test -c "pip install -q pytest && python -m pytest -q -p no:cacheprovider tests"
```

## Limits

- Nothing is kept between restarts or deploys: run history, task logs, and Variables or Connections set in the web page start empty. Put Connections and Variables in `.env` (`AIRFLOW_CONN_<ID>`, `AIRFLOW_VAR_<NAME>`).
- DAGs that query ClickHouse use the team's shared hourly row quota.
- The service uses 2 CPUs and 4 GiB of the team limit. It needs about 2 GiB when idle.
- The address is public. The web page needs the admin password, so keep it strong.
