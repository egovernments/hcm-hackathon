# Airflow on the team sandbox

Airflow 3.0.6 in one container (`airflow standalone`), deployed with the sandbox's `hack-deploy`.

## Files

| File | What it is |
|---|---|
| `dags/` | DAGs and the modules they share. `clickhouse_utils.py` builds a ClickHouse client from the Airflow Connection `clickhouse_default` (`get_clickhouse_client()`); it holds no DAG. |
| `FLOW.md` | How a report run moves between the UI, the report service and Airflow, and what happens when something fails. |
| `dags/report_generate.py` | DAG: starts one report run in the report service and waits until it ends. See "Report DAGs". |
| `dags/schedule_dispatcher.py` | DAG: turns due report schedules into `report_generate` runs. |
| `dags/insight_refresh.py` | DAG: refreshes insight cards and checks alerts of every campaign with a completed report run. |
| `dags/report_service.py` | The report service client the two DAGs share: settings, calls with retries, and the rules for each run state. No DAG and no Airflow imports; listed in `dags/.airflowignore`. |
| `tests/` | Tests for the client and the DAGs, with a stand-in for the report service (`stub_service.py`). See "Tests". |
| `Dockerfile` | The image: Airflow 3.0.6, `clickhouse-connect` and `dags/`. |
| `start.sh` | Gives the user `admin` the password from `AIRFLOW_ADMIN_PASSWORD`, then starts `airflow standalone`. |
| `deploy.sh` | Runs the image that GitHub Actions built for a commit on the sandbox with `hack-deploy`. `--local` only builds the image here. |
| `.env.example` | The settings the server's `~/airflow/.env` needs. |

## Deploy

1. Once, on the server: write the settings.
   ```bash
   ssh <login>                 # the login on the hub's "SSH access" page
   mkdir -p ~/airflow && nano ~/airflow/.env    # fill in the names from .env.example
   ```
2. From the repository root on your laptop, each time the DAGs change:
   ```bash
   SANDBOX_SSH=<login> hackathon/airflow/deploy.sh <commit>
   ```
   The first build takes some minutes. At the end, `hack-deploy` prints the address.
3. Open the address and sign in as `admin` with `AIRFLOW_ADMIN_PASSWORD`.

To check the image builds without deploying: `hackathon/airflow/deploy.sh --local` (needs Docker).

On the server: `hack-list` shows whether the service runs, `hack-logs airflow` shows its log.

## Report DAGs

Airflow only starts, waits on and schedules report runs. The report service does the work (scope, query, files, upload) and keeps each run's state; Airflow holds no report data (`../reporting/docs/DESIGN.md` sections 5, 7 and 13, `../reporting/docs/PLAN.md` step 2.8).

```
UI ─ reports/_create ─▶ report service: run QUEUED ─ Airflow REST ─▶ report_generate (conf: runId)
                                                                        1 check_request
schedule_dispatcher (every 5 min) ─ schedules/_dispatch ─▶ due runs ─▶ 2 start_run   ─ _execute ─▶ service works
   triggers report_generate once per run                               3 wait_for_run ─ _status ─▶ until it ends
```

| DAG | Runs | Tasks | Outcome |
|---|---|---|---|
| `report_generate` | When triggered, with conf `{"runId", "tenantId"?, "triggeredAtMs"?, "expectedRows"?, "expectedSeconds"?}`; any other key is refused | `check_request`: a bad conf fails at once, never retried. `start_run`: asks the service to start the run; an unreachable service is retried with backoff. `wait_for_run`: reads the run's status every `REPORT_RUN_POLL_SECONDS`, giving back its worker slot between checks (reschedule mode) | `COMPLETED`: success. `CANCELLED`: skipped. `FAILED`: failed, unless the service marks it retryable and attempts remain, then it starts the run again. No end within `REPORT_RUN_TIMEOUT_MINUTES`: failed |
| `schedule_dispatcher` | `REPORT_DISPATCH_CRON`, one at a time | `fetch_due_runs`: sends `dueBefore` (the end of the DAG run's interval, UTC) and gets the dispatched runs. `trigger_report_generate`: triggers `report_generate` once per dispatched run, as `report__<runId>` with conf `{"runId", "tenantId", "triggeredAtMs"}`, including runs the service reports with `created: false` | A run already triggered is skipped, so repeating a dispatch is safe. Without the Connection `report_service` it skips instead of failing |

- **Run ids:** the `report_generate` DAG run id is the run's workflow run id: the service's `workflowRunId`, or `report__<runId>` when it sends none. Airflow refuses a second DAG run with the same id (HTTP 409), so a run is never started twice by mistake. To start a run again, the service gives it a new workflow run id.
- **Both DAGs start unpaused.** The sandbox forgets paused flags on every restart, and `report_generate` only runs when triggered.
- **Log lines** show the run id, status, stage, attempt and seconds since `triggeredAtMs`, the "stamp once, carry through" timing of the custom reports' status events. Never report rows, names or addresses.

### How the report service uses Airflow

All through the Airflow 3 REST API, with Airflow's address and password in the service's environment.

| Step | Call |
|---|---|
| Sign in | `POST /auth/token` `{"username", "password"}` → `access_token`, then `Authorization: Bearer <token>` |
| Start a run | `POST /api/v2/dags/report_generate/dagRuns` `{"dag_run_id": "<workflowRunId>", "logical_date": null, "conf": {"runId": "...", "tenantId": "...", "triggeredAtMs": ...}}`. HTTP 409 means it was started already |
| Read its state | `GET /api/v2/dags/report_generate/dagRuns/<workflowRunId>` → `queued`, `running`, `success`, `failed`. After a restart Airflow has forgotten every run (404): the run stays with the service, which starts it again while it is `QUEUED` |

If Airflow cannot be reached, the run stays `QUEUED`. At each `schedules/_dispatch` the service itself starts such runs again, with the same DAG run id; the answer lists only runs for due schedules.

### Internal endpoints (proposed)

The OpenAPI contract (`../reporting/openapi/report-service.yaml`) does not define these yet. Until it does, this is a proposal for the backend to agree or change; the paths are settings. All are `POST` with `RequestInfo` (`msgId` is the DAG run id, also sent as `X-Correlation-Id`) and the service credential as `Authorization: Bearer <password of the Connection report_service>`. Errors use `Errors[{code}]`; the DAGs keep only the code, never the message.

| Call | Default path | Body | Answer |
|---|---|---|---|
| Start a run | `/internal/reports/_execute` | `{"runId", "workflowRunId"}` | 202. Safe to repeat: no effect on a run that is already running. Starts a retryable `FAILED` run again. 409 when the run cannot start any more (cancelled or finished) |
| Run status | `/internal/reports/_status` | `{"runId"}` | `{"run": {"runId", "status", "stage", "attempt", "failureCode", "retryable"}}`. Status: `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`. Stage: `QUERYING`, `WRITING`, `PACKAGING`, `UPLOADING`, `SUMMARISING` |
| Dispatch | `/internal/schedules/_dispatch` | `{"dueBefore": "<UTC time>", "limit"}`, limit 1 to 1000 (`REPORT_DISPATCH_LIMIT`, default 100) | As in the contract: `{"dispatched": [{"scheduleId", "dueAt", "runId", "created", "tenantId"}], "ended": [<scheduleId>], "suspended": [<scheduleId>]}`. One run per due schedule and due time; `created` is false when it existed already. Ended and suspended schedules are only counted in the log. Safe to repeat |

The contract now defines `/internal/runs/_execute`: it needs `tenantId`, answers with the run (`run.id`) and is repeated to wait, so there is no separate status call. The DAGs send `tenantId` when the conf has it and read either id field. To use it, set both `REPORT_SERVICE_EXECUTE_PATH` and `REPORT_SERVICE_STATUS_PATH` to that path, as `../reporting/compose/docker-compose.yml` does.

Retries: the client retries timeouts, lost connections, 5xx, 408, 425 and 429 (`REPORT_SERVICE_HTTP_ATTEMPTS`, backoff doubling from `REPORT_SERVICE_BACKOFF_SECONDS`); any other 4xx fails at once. `start_run` is also retried by Airflow (`REPORT_START_RETRIES`, from 1 minute, doubling up to 10). Only calls that are safe to repeat are retried.

`insight_refresh` runs on `REPORT_INSIGHT_CRON` (default every 6 hours) and calls `/internal/insights/_refresh` once, without `tenantId`. The service works out insight cards and checks alerts for every campaign (tenant and `contextId`) with at least one completed report run. Without the Connection it skips.

## Tests

```bash
# Client and rules, and start.sh, no Airflow needed (Python 3.12 with requests and pytest)
python3 -m pytest hackathon/airflow/tests/test_report_service.py hackathon/airflow/tests/test_start_sh.py

# Everything, including the DAGs end to end against the stand-in, inside the image
hackathon/airflow/deploy.sh --local
docker run --rm -v "$PWD/hackathon/airflow":/work:ro \
  -e AIRFLOW__CORE__DAGS_FOLDER=/work/dags -e PYTHONDONTWRITEBYTECODE=1 \
  --entrypoint bash unifyhack-airflow:local -c \
  'pip install -q pytest && airflow db migrate >/dev/null && cd /work && python -m pytest tests -q -p no:cacheprovider'
```

The image has no `pytest`, so the command installs it for the run. The tests only call a stand-in on 127.0.0.1. `tests/test_dags.py` works around an Airflow 3.0.6 bug that only affects `dag.test()`: the sensor's first check date arrives as text.

## Limits

- Nothing is kept between restarts or deploys: run history, task logs, and Variables or Connections set in the web page start empty. Put Connections and Variables in `.env` (`AIRFLOW_CONN_<ID>`, `AIRFLOW_VAR_<NAME>`).
- DAGs that query ClickHouse use the team's shared hourly row quota. The report DAGs do not query it: the report service does.
- The service uses 2 CPUs and 4 GiB of the team limit. It needs about 2 GiB when idle.
- The address is public. The web page needs the admin password, so keep it strong.
