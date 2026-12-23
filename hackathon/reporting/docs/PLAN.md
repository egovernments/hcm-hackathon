# Report service: build plan

Status: approved plan. Phases 0 and 1 are done. In Phase 2, steps 2.1 to 2.7 and 2.13 are done, and so are the run part of 2.8 and the no-model part of 2.11. Next: schedules and `_dispatch` (rest of 2.8), then 2.9 to 2.12. The design is in [DESIGN.md](DESIGN.md).
This plan replaces the staged plan in `../plan.md` and `../plan/` where they differ.

## Goal and order

1. Contracts first, so the UI developer can start.
2. A working demo on the new Java service, with DIGIT services mocked or replaced by configuration.
3. Integration with live DIGIT services afterwards.

## Scope

| In | Out |
|---|---|
| OpenAPI contract, mock server, UI guide | Building the UI |
| Java service: scope, reports, templates, schedules, chat, insights | Gateway, authentication, rate limits |
| Airflow DAGs for runs, schedules and insights | Changes to the analytics data or marts |
| Mocks for every DIGIT service | Parquet, the 5-billion-row path, server-sent events, WhatsApp |

## Facts checked before planning

| Check | Result |
|---|---|
| Analytics store | Reachable with the read-only account; the main analytics database only |
| Team workspace marts (`rpt_*`) | Not readable by that account; the demo reads `dm_*` and `*_entity` |
| Scope columns | Most analytics tables carry campaign and boundary level codes |
| Staff table | Holds user, role, campaign and project for the demo roles |
| Staff boundaries in the demo tenant | Mostly empty, so a district cannot be derived from data alone |
| Scoring on `main` | Rewards tests, green CI, a scan in CI, real platform calls, external config, small commits; penalises platform addresses in files and committed build output |

## Open items

| Item | Needed for |
|---|---|
| Address of the DIGIT sandbox | Phase 3 only |
| A gateway login whose user id is also in the platform database | UI against the real service |
| Read access to the team workspace marts | Live data for every report except coverage |
| A lookup of the users a caller may pick as recipients (share, schedule); the contract takes user ids but has no call that lists them | Share and schedule screens |
| Comparison on a measure in a report ("only below 80%"): the spec has value and date filters only | Chat refinement in the demo |
| Dropping or reordering one level of the repeated `boundary` column | Column picker |
| Relative date window for a repeating schedule ("last 3 days") | Daily and weekly schedules |
| Pause and resume of a schedule; delivery status of a scheduled run | My reports screen |
| A name for a run; paging of a long chat; the underlying query shown to the user | UI polish |
| Per-user send quota; recipient scope check for schedules and alerts | Step 2.12 |

## Phase 0: shared documents

| Step | File | Content |
|---|---|---|
| 0.1 | `docs/DESIGN.md` | Done |
| 0.2 | `docs/RULEBOOK.md` | Done. Rules for security, data, API, config, LLM, mocks, tests, git and scoring; assumptions register |
| 0.3 | `docs/SECURITY.md` | Done. Threat model and privacy note |
| 0.4 | `CLAUDE.md` here and in `hackathon/` | Done. Pointer to the rulebook, top rules, new folder rows |
| 0.5 | `plan/*.md`, `CHANGELOG.md` | Done. One "superseded by DESIGN.md" line where a decision changed; changelog entry |

## Phase 1: contracts for the UI developer

| Step | File | Content |
|---|---|---|
| 1.1 | `openapi/report-service.yaml` | Done. DIGIT-style contract with an example on every request and response; lint config in `openapi/redocly.yaml` |
| 1.2 | `docs/UI-INTEGRATION.md` | Done. Screen to API call map, chat action contract, status lifecycle, error codes, how to verify |
| 1.3 | `mocks/docker-compose.yml` | Done. Prism serving the contract (compose project `hcm-report-mock`) |
| 1.4 | `mocks/README.md`, `mocks/check_mock.py` | Done. One command to start the mock, sample calls, a check that every call returns its example |

Contract must include:

- Resources and actions listed in DESIGN.md section 4.
- One error shape and a fixed error-code catalogue, each code marked retryable or not.
- Run status with `stage`, `failureCode`, `failureReason`, `retryable`.
- `idempotencyKey` on every `_create`.
- The `LARGE_REPORT` advisory on `_preview` and `acknowledgeLarge` on `_create`.
- The chat action allow-list.
- The notification feed (`notifications/_search`, `_acknowledge`) that the UI uses for desktop notifications.
- Synthetic sample rows and the chosen columns on `_preview`; an ordered `columns` list in every report request.
- The end rule for repeating schedules: campaign end, or an earlier date set by the user.
- Threshold alerts (`alerts/_create`, `_search`, `_cancel`) and the `ALERT_FIRED` notification.

## Phase 2: working demo on Java

Folder: `report-service/` (Maven, Java 25, Spring Boot 4.2, own Dockerfile).

| Step | What | Reference to port from | Status |
|---|---|---|---|
| 2.1 | Skeleton generated from the contract, `.gitignore` with `target/`, CI job (build, test, secret scan) | `.github/workflows/unifyhack-reporting.yml` | Done |
| 2.2 | Config model: `application.yml`, dataset catalog, role mapping, limits, formats, LLM tasks | `../hcm_report_templates.json` and its schema `../hcm_report_templates.schema.json`, `backend/app/report_map.yaml`, `backend/app/catalog.py` | Done |
| 2.3 | Scope: identity from `RequestInfo`, area from the HRMS jurisdiction, campaigns from the project tree, role mapping, fail closed | `backend/app/scope.py` | Done |
| 2.4 | Query engine: spec validation, bound parameters, scope predicate, unscoped-SQL guard | `backend/app/spec.py`, `report.py`, `stock.py`, `lists.py` | Done |
| 2.5 | Postgres metadata and migrations | — | Done |
| 2.6 | Reports: preview, output planner, advisory, streamed CSV, XLSX and PDF, zip parts, download check | `backend/app/export.py` | Done |
| 2.7 | File store port: Postgres adapter (local default), S3-compatible adapter; `egov-filestore` adapter against a stub | — | Done |
| 2.8 | Airflow DAGs `report_generate` and `schedule_dispatcher`; run state read back | `../airflow/` | Runs done; schedules open |
| 2.9 | Chat: `LlmGateway`, task profiles, scoped tools, action items, audited turns | `backend/app/agent.py` | Open |
| 2.10 | Insights: rule engine with three rules, first-open card | `dm_*` marts | Open |
| 2.11 | Run summary: numbers by code, model wording, number check, template fallback | — | Numbers and template text done; model wording and number check open |
| 2.12 | Notifications: in-app feed that the UI turns into desktop notifications, channel fan-out, email as a logged message; rows in our own Postgres, no broker | — | Open |
| 2.13 | Compose stack `hcm-report`: service, Postgres, Airflow (`../compose/`) and its end-to-end check | — | Done |

Demo cut line:

| In | If time | Not in the demo |
|---|---|---|
| Steps 2.1 to 2.10 | PDF | Parquet |
| CSV and XLSX | Step 2.11 | 5-billion-row path |
| Schedules: Daily and Once | More insight rules | Server-sent events, WhatsApp |
| In-app and desktop notifications, email as a logged message | | Live DIGIT calls, web push when the page is closed |

## Failure handling in every step

- Each row of the failure table in DESIGN.md section 13 is implemented and has a test that forces it.
- Retries, backoff and timeouts are configuration values.
- No stack traces, SQL or internal addresses in responses; logs carry ids and codes only.

## Phase 3: integration

- Live adapters where a deployment needs them: MDMS, `egov-filestore`, notification topics. People, areas, campaigns and labels already come from the databases.
- Gateway route and role-action entries for the new endpoints.
- Reporting marts once the app account can read the team workspace.

## Rules for the work

- Credentials and addresses only in environment files outside the repository.
- No individual beneficiary records read; structures and totals only.
- Mock data is synthetic and avoids anything shaped like a phone number, identity number or real email.
- No platform addresses in committed files, including documents and the contract.
- Work on a branch from `unifyhack`, merged by pull request; commit only when asked; small commits with conventional messages.
- Each group of source files ships with tests.
- Local runs through Docker Compose with a named project.

## Agents and models

| Work | Agent | Model |
|---|---|---|
| OpenAPI contract and examples | `backend-engineer` | `opus` |
| Scope, query engine, chat | `backend-engineer` | `opus` |
| Skeleton, CI, compose, mocks, exports | `backend-engineer` | `sonnet` |
| Documents | main session | — |

At most three agents at a time, each with a narrow file scope.

## Verification

| # | Check | Passes when |
|---|---|---|
| 1 | Contract | Lint passes with example checks as errors (`openapi/redocly.yaml`); `mocks/check_mock.py` shows the mock returns every named example |
| 2 | Build | `mvn verify` passes in Docker; CI on `unifyhack` is green including the scan |
| 3 | Scope matrix | National user sees the campaign; each district user sees only their district; a request for the other district returns 403 and an audit row |
| 4 | Report run | Preview, create, status and download work for CSV and XLSX; row count matches the estimate |
| 5 | Large report | A spec over `warnRows` returns the advisory; `acknowledgeLarge` produces zipped parts |
| 6 | Chat | An in-scope question ends in a generate action; an off-topic or injection prompt ends in a refusal; both turns appear in the audit search |
| 7 | Schedule | A Once schedule fires through Airflow; a cancelled one does not |
| 8 | Failures | Each forced failure returns its catalogue code; a repeated `_create` with the same key returns the first run |
| 9 | Scoring | The scoring script's checks find no flags or platform addresses in our diff |
