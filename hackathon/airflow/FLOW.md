# How Airflow runs reports

How a report run moves between the UI, the report service and Airflow, and what happens when something fails. The design is in `../reporting/docs/DESIGN.md` (sections 5, 7 and 13); this is the Airflow part of it (`../reporting/docs/PLAN.md` step 2.8). Settings and the exact call bodies are in `README.md`.

## Who does what

| Part | Does | Never does |
|---|---|---|
| UI | Asks for a report, a schedule or a cancel; polls the run | Talks to Airflow |
| Report service | Checks the user's scope, plans the files, runs the query, writes and uploads the files, keeps each run's status, triggers Airflow | Leaves run status to Airflow |
| Airflow | Starts runs, waits on them, retries, turns due schedules into runs | Queries ClickHouse, writes files, holds report data |
| ClickHouse | Holds the data the service queries | |
| File store | Holds the finished files | |

Airflow only ever sees run ids and times. A run request with any other field is refused.

## The two DAGs

| DAG | Starts | Tasks |
|---|---|---|
| `report_generate` | When triggered, once per report run | `check_request` → `start_run` → `wait_for_run` |
| `schedule_dispatcher` | Every 5 minutes (`REPORT_DISPATCH_CRON`), one at a time | `fetch_due_runs` → `trigger_report_generate` (once per due run) |

Both DAGs start unpaused, because the sandbox forgets paused flags on every restart.

## Ids

| Id | What it is | Who makes it |
|---|---|---|
| `runId` | The report run | Report service |
| `workflowRunId` | The Airflow DAG run of that report run (`dag_run_id`) | Report service; `report__<runId>` when it sends none |
| `triggeredAtMs` | When the run was triggered | Stamped once at trigger time and carried through, so every log line shows how far into the run it is |

Airflow refuses a second DAG run with the same `workflowRunId` (HTTP 409). That is what stops a run from being started twice. To start a run again, the service gives it a new `workflowRunId`.

## Flow 1: generate a report now

```mermaid
sequenceDiagram
    participant UI
    participant S as Report service
    participant A as Airflow: report_generate
    UI->>S: reports/_create (idempotency key)
    S->>S: store run QUEUED
    S->>A: POST /api/v2/dags/report_generate/dagRuns<br/>dag_run_id = workflowRunId, conf = {runId, tenantId, triggeredAtMs}
    A->>A: check_request
    A->>S: internal reports/_execute {runId, workflowRunId}
    S-->>A: 202
    S->>S: query, write, package, upload, summarise
    loop every REPORT_RUN_POLL_SECONDS
        A->>S: internal reports/_status {runId}
        S-->>A: status, stage, attempt
    end
    A->>A: COMPLETED: success
    UI->>S: reports/_get (polls)
    S-->>UI: COMPLETED with file links
```

1. The UI calls `reports/_create`. The service stores the run as `QUEUED`.
2. The service triggers `report_generate` through the Airflow REST API, with the run's `workflowRunId` as the DAG run id.
3. `check_request` checks the conf: a run id, and optionally the tenant, trigger time and estimate. Anything else fails the DAG run at once, with no retry and no call to the service.
4. `start_run` asks the service to start the run. If the service can't be reached, Airflow retries with backoff.
5. `wait_for_run` asks for the run's status every 30 seconds, giving back its worker slot between checks. While the run is `RUNNING`, each log line shows its stage: `QUERYING`, `WRITING`, `PACKAGING`, `UPLOADING` or `SUMMARISING`.
6. When the service marks the run `COMPLETED`, the DAG run ends in success. The UI has been polling the service, not Airflow.

## Flow 2: a scheduled report

```mermaid
sequenceDiagram
    participant D as Airflow: schedule_dispatcher
    participant S as Report service
    participant A as Airflow: report_generate
    D->>S: internal schedules/_dispatch {dueBefore, limit}
    S->>S: one run per due schedule and due time (QUEUED)
    S-->>D: runs [{runId, tenantId, workflowRunId, triggeredAtMs}]
    D->>A: trigger once per run (dag_run_id = workflowRunId)
    Note over D,A: a run triggered already is skipped
    A->>S: then as in flow 1
```

1. Every 5 minutes `fetch_due_runs` sends the service the dispatch's scheduled time, in UTC.
2. The service turns each due schedule into one run, unique per schedule and due time, so asking twice makes no duplicates. The answer lists the runs it dispatched (`dispatched`, each with `runId` and `tenantId`) and the schedules it ended or suspended (`ended`, `suspended`).
3. `trigger_report_generate` starts one `report_generate` per run. A run whose `workflowRunId` already exists in Airflow is skipped.
4. Each run then follows flow 1.

Until the Airflow Connection `report_service` is set, the dispatcher skips instead of failing.

## Flow 3: cancel a run

1. The UI calls `reports/_cancel`. The service marks the run `CANCELLED` and stops between batches.
2. At its next check, `wait_for_run` reads `CANCELLED` and ends as skipped.
3. If the run was cancelled before it started, `start_run` gets HTTP 409, logs that the run can't start, and `wait_for_run` reads the final state.

`schedules/_cancel` stops future runs in the service, so the dispatcher simply stops receiving them.

## What `wait_for_run` does with each status

| Status from the service | `wait_for_run` |
|---|---|
| `QUEUED`, `RUNNING` | Asks again after `REPORT_RUN_POLL_SECONDS` |
| `COMPLETED` | Success |
| `CANCELLED` | Skipped |
| `FAILED`, retryable, attempts left | Calls `_execute` again, then keeps asking. At most `REPORT_RUN_MAX_ATTEMPTS` attempts, counted by the service |
| `FAILED`, not retryable, or no attempts left | Failed, logging only the failure code |
| No end within `REPORT_RUN_TIMEOUT_MINUTES` | Failed |

## When something fails

| What fails | What happens |
|---|---|
| Bad run request | `check_request` fails at once; the service is not called |
| Service unreachable or busy (timeout, lost connection, 5xx, 408, 425, 429) | Each call is tried 3 times, waiting 2 s then 4 s. `start_run` is then retried by Airflow from 1 minute, doubling up to 10. `wait_for_run` just asks again at its next check |
| Service refuses the call (other 4xx) | That task fails at once, logging only the error code |
| Airflow unreachable when the service triggers | The run stays `QUEUED`. Dispatch does not list it again; how such a run is restarted is still open |
| Airflow restarts | Airflow forgets every run. The service still has them; dispatch does not list unfinished runs, so how they are restarted is still open |
| Retryable failure in the service (for example an upload) | Started again while attempts remain, as in the table above |

Only calls that are safe to repeat are retried. Logs never contain report rows, names, the service address or response text.

## What the service needs to provide

The internal calls below are a proposal until the OpenAPI contract (`../reporting/openapi/report-service.yaml`) defines them. Bodies and answers are in `README.md`, "Internal endpoints".

| Call | Default path | Must |
|---|---|---|
| Start a run | `/internal/reports/_execute` | Be safe to repeat; start a retryable `FAILED` run again; answer 409 when the run can't start any more |
| Run status | `/internal/reports/_status` | Return status, stage, attempt, failure code and whether it can be retried |
| Due runs | `/internal/schedules/_dispatch` | Create at most one run per schedule and due time; list the dispatched runs and the ended and suspended schedules |

The service also:
- signs in to Airflow (`POST /auth/token`) and triggers with its own `workflowRunId`, treating HTTP 409 as "already started";
- reads Airflow's state (`GET /api/v2/dags/report_generate/dagRuns/<workflowRunId>`) for live progress, but keeps its own status as the final word: a skipped `wait_for_run` means cancelled, not completed.

## Not built yet

- `insight_refresh` (DESIGN.md section 10, PLAN.md step 2.10): computes insight cards on a schedule and will follow the same pattern.
