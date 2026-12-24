# Report service: high-level design

Status: agreed design, not yet built. The build order is in [PLAN.md](PLAN.md).
Requirements: `hackathon/PROMPT.md` and `hackathon/PLOBLEM-STATEMENT.md`.

## 1. Goals

| Goal | Meaning |
|---|---|
| Reports | Generate, fetch, schedule and cancel reports from the UI or the chat |
| AI chat | Talks about one campaign only, proposes reports, returns action items the UI renders |
| Access control | A user sees only their campaign, projects and boundary subtree, enforced on the server |
| Configurable | No limit, model, endpoint, role name, table name or format is fixed in code |
| Portable | HCM and DIGIT specifics live only in adapters, so another platform can plug in |
| Mockable | Every external service can be replaced by a stub through configuration |
| Scale | 2 million rows now, a defined path to 5 billion |
| Resilient | Every failure has a defined code, retry rule and user-visible outcome |

Not built here: the UI, the gateway, authentication, request rate limits (gateway), localization service, MDMS.

## 2. Decisions

| Topic | Decision |
|---|---|
| Backend | New service in Java 25 and Spring Boot 4.2 |
| Existing Python backend | Frozen as the reference behaviour to port; not the runtime |
| UI | Built by a separate developer from the OpenAPI contract and a mock server |
| API style | DIGIT style: `POST` with `RequestInfo`, one URL per action |
| Analytics store | ClickHouse, read-only account |
| Metadata store | Postgres |
| Workflow | Airflow 3 runs every asynchronous job |
| File storage | Our own Postgres by default; `egov-filestore` and S3-compatible adapters as alternatives |
| User boundaries | HRMS jurisdiction plus a role mapping held in MDMS-shaped config |
| Platform data | Read from the platform database and the analytics store with read-only accounts. The only services called are the gateway login and Airflow |
| Chat transport | Plain HTTP request and response; server-sent events can be added on the same endpoint |
| Report history | Shared by users with the same role at the same boundary; "mine" filter; private flag |
| Large reports | Suggest alternatives; the user may still continue |
| Peer comparison | Own scope against the campaign average and an anonymised rank; no named peers |

## 3. Components

```
 UI (separate developer) ── builds against ──> mock server from the OpenAPI contract
        │
        ▼
 DIGIT gateway: authentication, role-action check, rate limit; fills RequestInfo.userInfo
        │
        ▼
 ┌─────────────────────────────── report-service ───────────────────────────────┐
 │ API layer (generated from the contract)                                      │
 │   Reports · Templates · Schedules · Chat · Insights · Meta · Internal        │
 │ Core (no HCM terms)                                                          │
 │   scope check · spec validation · query builder · output planner ·           │
 │   export writers · insight engine · chat orchestrator · audit                │
 │ Ports                                                                        │
 │   Identity · Scope · Config · Localization · FileStore · Notifier ·          │
 │   Workflow · AnalyticsStore · LlmPort                                        │
 └───┬────────┬────────┬─────────┬──────────┬─────────┬────────┬────────┬───────┘
     ▼        ▼        ▼         ▼          ▼         ▼        ▼        ▼
  user     project   MDMS    localization filestore  Kafka   Airflow  ClickHouse
  info     staff,                          or S3     topics   REST    (Postgres
           boundary                                                    possible)
                         Postgres: the service's own metadata
```

### Ports and adapters

| Port | Job | HCM adapter | Demo or mock |
|---|---|---|---|
| Identity | Who is calling | `RequestInfo.userInfo` from the gateway | Same shape, sent by a stub login |
| Scope | User to campaigns and boundary roots | HRMS jurisdiction in the platform database; campaigns and areas from the project tree in the analytics store | Same |
| Config | Role access, limits, formats, templates, catalog | MDMS v2 | Files with the same JSON shape |
| Localization | Label code to text | Localization table in the analytics store; falls back to the code | Same |
| FileStore | Store and serve generated files | Our own Postgres, `egov-filestore` or S3-compatible store | Our own Postgres |
| Notifier | Email, SMS, in-app and desktop | DIGIT notification topics; in-app feed in our own store | Message logged on a local topic |
| Workflow | Trigger, read and cancel runs | Airflow 3 REST | Same; stub in tests |
| AnalyticsStore | Run scoped queries, stream rows | ClickHouse | Same; container with synthetic data in tests |
| LlmPort | Chat and wording tasks | Claude through the Anthropic Java SDK | Stub provider in tests |

A mock is a base URL in configuration. No adapter has a second "fake" implementation in code.

### Services to run

| Service | Purpose | Status |
|---|---|---|
| `report-service` | This service | New |
| Postgres | Metadata | New |
| Airflow 3 | Report runs, schedule dispatch, insight refresh | Exists in `hackathon/airflow/`; DAGs are new |
| ClickHouse | Analytics | Exists |
| Kafka-compatible broker | Notification messages | Local only |
| WireMock | Stubs for DIGIT services | Local and tests |
| Prism | Mock API from the contract for the UI developer | Local |
| S3-compatible store | Files in the demo and large files | Optional profile |

## 4. API

All calls are `POST` with `RequestInfo` in the body and `ResponseInfo` in the response.
The contract is `hackathon/reporting/openapi/report-service.yaml`.

| Resource | Actions |
|---|---|
| Reports | `_preview`, `_create`, `_search`, `_get`, `_cancel`, `_download`, `_share` |
| Templates | `_create`, `_search`, `_get` |
| Schedules | `_create`, `_search`, `_cancel` |
| Alerts | `_create`, `_search`, `_cancel` |
| Chat | `sessions/_create`, `messages/_create`, `sessions/_get` |
| Insights | `_search`, `_acknowledge` |
| Notifications | `_search`, `_acknowledge` |
| Meta | `datasets/_search`, `context/_search`, `audit/_search` |
| Internal | Run execution, schedule dispatch, insight refresh; service credential only, never routed through the gateway |

- Field names are neutral: `contextId` (the id of the campaign's root project in HCM), `boundaryCode`.
- Every `_create` accepts an `idempotencyKey`.
- A report request carries an ordered `columns` list per sheet: the user chooses and reorders columns, and the file follows that order.
- `reports/_preview` returns the chosen columns and a few made-up sample rows (count from configuration, default 5), marked `synthetic`, with the resolved spec.
- Something the caller may not see answers `NOT_FOUND`, the same as something that does not exist.
- Internal calls are served under their own base path, which the gateway has no route for.
- Errors use one shape: `ResponseInfo` + `Errors[{code, message, description, params}]`.

### Chat response contract

```
{ type: question | preview | refusal | answer,
  text,
  actions: [ choice{options}
           | form{fields: date_range | select | timezone | locale | format | recipients}
           | button{action: GENERATE_REPORT | SAVE_TEMPLATE | SCHEDULE | OPEN_REPORT | SHARE, ref} ] }
```

- Action kinds are an allow-list. The UI renders them; it never parses free text.
- `ref` is an id held by the server. Clicking calls the normal API, which validates again.
- For generate, save and schedule the `ref` travels as `spec.specRef`; for open and share it is the run id.

## 5. Key flows

### Generate a report now

1. UI calls `reports/_preview` with a template or spec.
2. Service resolves scope, validates the spec, estimates rows and plans the output.
3. Response carries the chosen columns, synthetic sample rows, the estimate, the file plan and, if large, the advisory.
4. UI calls `reports/_create` with format, locale, timezone and an idempotency key.
5. Service stores a run as `QUEUED` and triggers the `report_generate` DAG with the run id.
6. The DAG calls the internal execute endpoint and waits on the run status.
7. Service re-resolves the owner's scope, streams the query into the writers, stores the files.
8. Service writes the summary, audit rows and notifications, then marks the run `COMPLETED`.
9. UI polls `reports/_get`; `reports/_download` checks access again and returns links bound to that user. The file store id is never returned; fetching a link checks access once more.

Run status: `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`.
While running, `stage` is one of `QUERYING`, `WRITING`, `PACKAGING`, `UPLOADING`, `SUMMARISING`.

### Schedule and cancel

1. `schedules/_create` stores type, parameters, timezone, recipients and the next run time.
2. The `schedule_dispatcher` DAG asks the service for due schedules at a configured interval.
3. Each due schedule becomes one run, unique per schedule and due time, then follows the flow above.
   The same call hands runs that wait as `QUEUED` to Airflow again, for example after Airflow was down.
4. `schedules/_cancel` stops future runs. `reports/_cancel` stops a run in flight.
5. A repeating schedule stops at the campaign end date. The dispatcher reads that date again at each due time, so an extended campaign keeps its schedules.
6. A user may set an earlier `endDate`, never a later one. The schedule shows `effectiveEndDate` and `endReason`.
7. Every type also works for a campaign that has ended, for late-synced data. A repeating one then needs an `endDate` at most a configured number of days ahead (30) and stops there. The data is not limited by date.

Schedule types are a table of "next run" functions: `NOW`, `ONCE`, `DAILY`, `WEEKLY`, `MONTHLY`. A new type is one entry.

### Threshold alerts

1. `alerts/_create` stores a template, a measure, a comparison, a value, recipients and channels.
2. The `insight_refresh` DAG checks every active alert under the owner's scope, resolved again at that time.
3. A new crossing writes one notification per recipient (`ALERT_FIRED`); it fires once per crossing, not on every check.
4. The notification links to the alert and carries no figures. Opening it previews the alert's spec.
5. An alert stops at the campaign end date or on `alerts/_cancel`.

A template's `alerts` are suggested defaults for this call, not alerts that already run.

### Chat turn

1. UI calls `chat/messages/_create`.
2. Service resolves scope and loads the session, which is bound to one user and one campaign.
3. The orchestrator calls the model with tools that all run on the server under that scope.
4. A proposed spec is parsed strictly and checked against scope. Out of scope means a server refusal.
5. Response returns text and actions. Generating goes through `reports/_create`.
6. Every turn is appended to the audit store.

### First open

1. UI calls `chat/sessions/_create`.
2. Service returns the top insight cards for the caller's scope and suggested questions.
3. No model call is needed to compute the cards.

### Notifications

Events that notify: report ready, report failed, schedule suspended, report shared with me, new high-rank insight, alert fired.

| Channel | How it is delivered | Status |
|---|---|---|
| In-app | A row in our store, returned by `notifications/_search` | Demo |
| Desktop | The UI raises a browser notification for each new in-app row while the page is open | Demo |
| Email, SMS | DIGIT notification topics | Not offered; live at integration |
| Desktop when the page is closed | Web push through a service worker, or the platform's push service | Design only |
| WhatsApp | No standard send channel | Design only |

1. The service writes one in-app row per recipient, then fans out to the other channels the user or schedule chose.
2. The UI polls `notifications/_search` for unread rows at a configured interval; server-sent events can replace polling later.
3. The UI asks for browser permission once and shows the desktop notification; clicking it opens the report.
4. `notifications/_acknowledge` marks rows as read.

- Channels are a registry, like formats: a new channel is one entry.
- A channel that fails or is not available fails alone; the in-app entry is always written. A logged message is not a delivery.
- A notification carries a title code, a short text and an object reference. It never carries figures or personal data.
- Recipients are resolved on the server; a user only ever reads their own rows.
- Which channels a role may use, and the defaults, are configuration.

## 6. Access control

The model is never the enforcement point. It can only propose a spec.

1. Identity comes from the gateway. Scope values in a request body can only narrow.
2. Scope resolution:
   - The user's active HRMS jurisdiction gives the area. Project staff rows are not used.
   - A campaign is a root project with deliveries. Its project tree gives every area's path and level.
   - A jurisdiction at the top level gives the whole of the selected campaign, inside the user's own tenant.
   - A lower jurisdiction gives that area when the campaign contains it.
   - Of the user's mapped roles, the one that works at the area's level is used, else the deepest. A user with no mapped role gets the default entry.
   - When the area is above the level the role works at, personal data stays masked whatever the mapping says.
3. No jurisdiction, no role entry or no matching campaign means deny.
4. Every query gets tenant, campaign and scope codes as bound parameters from one place.
5. The query client refuses any SQL without the scope parameter unless it is on an allow-list.
6. Requested areas outside the subtree return 403 and an audited refusal.
7. Chat tools use the same scope, so the model never learns names outside the subtree.
8. Metadata rows are filtered by tenant, campaign and scope key.
9. Scheduled runs, downloads and shares resolve the owner's scope again at run time.
10. Personal-data columns are masked unless the role mapping allows them, before any writer.

Role mapping (MDMS-shaped config), per role:

| Field | Use |
|---|---|
| `scopeLevel` | Boundary type the role works at |
| `templates` | Template codes the role may run |
| `personalData` | Whether masked columns may be shown |
| `historyVisibility` | Own runs or runs of the same scope key |
| `features` | Schedule, share, chat, audit, alert |

DIGIT has no standard master that maps a role to a boundary level, so this mapping is ours.

## 7. Data model (Postgres)

| Entity | Key fields |
|---|---|
| `report_template` | Owner or system, visibility, role codes, scope key, dataset, spec, title code, version |
| `report_run` | Template and version, resolved spec, scope key, owner, trigger, format, locale, timezone, workflow run id, status, stage, row counts, file references, summary, failure code, idempotency key |
| `alert` | Owner, scope key, spec, measure, comparison, value, recipients, channels, status, last checked, last fired |
| `report_schedule` | Template, owner, scope key, type, parameters, timezone, next run, recipients, channels, status |
| `chat_session` | User, tenant, campaign, scope key |
| `chat_turn` | Append-only: input, tool calls, spec, outcome, refusal reason, model, latency |
| `llm_call` | Append-only, one per model attempt (a fallback is its own row): tenant, campaign, user, scope key, task, session, turn key, round, run id, model requested and used, fallback flag, token counts, cost estimate, price version, latency, status, error code, prompt part sizes |
| `audit_event` | Append-only: actor, action, object, scope key, recipients, time |
| `insight` | Scope key, rule, values, rank, computed at, acknowledged by |
| `notification` | Recipient, event type, title code, text, object reference, channels and their send status, read at |

- `scope_key` = tenant, campaign, role and boundary code. It drives shared history.
- Airflow holds no business data. Live run state is read from it; the final state is copied to the run.

## 8. Configuration

| Layer | Holds | Where |
|---|---|---|
| Deploy | Service addresses, adapter choice, credential references, timeouts, retries | `application.yml` and environment |
| Tenant | Role mapping, limits, formats, schedule types, insight rules, system templates, dataset catalog, LLM task profiles | MDMS masters; files with the same shape as fallback |
| User | Saved templates, schedules, preferences | Postgres |

### Dataset catalog

One entry per dataset: store, table or query template, tenant column, campaign column, boundary columns by level, columns with label code, type and personal-data flag, default sort.

- Templates point at a dataset and choose columns, filters and sheets.
- One template schema replaces the three definitions that exist today.
- A dataset may declare `store: postgres`; the builder for that dataset supplies its SQL.

### Report templates

File: `../hcm_report_templates.json` (version 2.0), schema `../hcm_report_templates.schema.json`, check `../scripts/check_report_templates.py`.

| Section | Holds |
|---|---|
| `config.defaults` | Access, output, schedule and delivery applied to every template unless it overrides them |
| `valueSets` | Shared enum values, each with a label code |
| `filters` | Filter library: type, label code, value set or run-time source, default |
| `columns` | Column library: label code, type, personal-data flag, optional `repeat` |
| `datasets` | The dataset catalog: store, source or builder, tenant, campaign and boundary columns, date fields, column to field map |
| `templates` | Base templates and presets |

- A base template is generic: any campaign type, any boundary hierarchy.
- A preset extends a base. A field set on the preset replaces the base field whole.
- `access` is the exception: a field the preset's `access` leaves out comes from the base, then from the defaults, so a preset cannot widen the base's roles by accident.
- Table and column names in the dataset catalog must match a strict identifier shape, and a column expression must be one of a fixed list of forms. Anything else stops loading.
- Area columns are one column, `boundary`, repeated per level of the tenant's hierarchy.
- Product, role, facility type and stock leg values come from the campaign at run time (`valuesFrom`).
- Derived figures are structured `measures` (`ratio`, `sum`, `diff`), so the logic can be shown and checked.
- A template is disabled while its dataset has no source.
- A column's `personalData` is `true`, or `{when, is}` to mask only rows where another column has that value (a holder that is a person). The engine reads that column even when it is not selected, and masks every row when the dataset does not have it.
- A dataset join must include the tenant column; the query binds the tenant on both sides.
- Adjacent columns that repeat per the same thing expand together: all of them for cycle 1, then all for cycle 2.
- A sheet can fix filter values with `params`, so one template can hold one sheet per stock leg.
- Row limits name their scope: per file for PDF and CSV, per sheet for XLSX, because a split report is one workbook with many sheets.
- The 19 presets were checked against the sample reports in use today: all 31 sample sheets give the same column sequence.
- A saved user or team template is a preset stored in Postgres with `access.visibility` `USER` or `TEAM`.
- The role mapping in section 6 decides which templates a role may run; `access.roles` on a template can only narrow that.
- The file has one version. A saved template gets its own version in `report_template`.

| Template field | Use |
|---|---|
| `dataset`, `filters`, `params`, `sheets` | What the report reads and shows |
| `sheets[].layout`, `groupBy`, `pivotBy`, `splitBy`, `sort` | List, aggregate or pivot; one sheet per value of `splitBy` |
| `logic.explainCode` | Plain-language logic; the query comes from the resolved spec |
| `tagCodes` | Find a template by asking |
| `access` | Visibility, roles, lowest boundary level |
| `output` | Formats, row limits, file name pattern, timezone and locale of the user |
| `schedule`, `delivery` | Allowed schedule types and channels |
| `alerts`, `insights` | Default thresholds and insight rules per measure |

## 9. LLM

### Task profiles (configuration)

| Task | Model | Effort | Why |
|---|---|---|---|
| Chat orchestrator | `claude-opus-5-6` | `medium` | Accuracy on spec building and refusals |
| Report summary, insight wording | `claude-haiku-5-5` | `low` | Numbers come from code; the model only words them |
| Large-report suggestion wording | `claude-haiku-5-5` | `low` | Same pattern, high volume |
| Offline scoring judge | `claude-opus-5-6` | `high` | Not in the request path |

Each profile sets model, effort, token limit, timeout, retries and fallback model (`report.llm.tasks`).

What is sent to the model: the user's chat text and earlier turns, report, column and filter codes, and the names and codes of areas in the caller's scope. For summaries: the template sentences, which hold totals. Rows are never sent. Without `ANTHROPIC_API_KEY` chat answers `ASSISTANT_UNAVAILABLE` and summaries keep the template text.

### Rules

- The model never writes SQL and never sees rows; it sees column definitions and aggregates.
- Every turn ends in exactly one tool call; tool inputs use strict schemas.
- Tool results and user text are data, never instructions.
- Text shown to the user is length-capped and rendered as plain text.
- Numbers in model-written text must match computed values, or a template sentence is used.
- There is no general-purpose tool, so off-topic requests can only be refused.
- No second "guard" model: enforcement is on the server.

### Usage, limits and cost

Every model call (chat rounds, summary wording, retries and fallback) goes through one gate, `MeteredLlm`, and writes one append-only `llm_call` row per model attempt, priced at that attempt's model.

| Limit | Setting | Where | Demo default |
|---|---|---|---|
| Tokens per user per UTC day | `aiDailyTokens` | `limits.json`; a role entry may override it | 2,000,000 |
| Turns per chat session | `aiSessionTurns` | `limits.json` | 200 |
| Model cost per tenant per month | `aiTenantMonthlyCostUsd` | `limits.json` | 200 USD |

- 0 means no limit.
- Limits are checked before each model call and charged after it, so a user may overshoot by one call.
- Tokens counted: input + output + cache read + cache write.
- A reached limit answers 429 `AI_QUOTA_EXCEEDED` with `limit` and `retryAfterSeconds`.
- When the tenant cap is reached, chat is off. Reports still work and summaries keep the template text.
- One chat turn in flight per user (in-service lock, per replica). A second turn waits up to `report.chat.turn-wait` (default 2 s), then answers 409 `CHAT_TURN_IN_PROGRESS` with `retryAfterSeconds`.
- Request rate limits stay with the gateway. Token budgets are ours, because the gateway cannot see tokens.

| Topic | Position |
|---|---|
| Logged | Who and where (tenant, campaign, user, scope key), task, session, turn key, round, run id, model requested and used, fallback flag, input, output, cache read and cache write tokens, cost, price version, latency, status, error code, character counts of system, tools and user text |
| Never logged | Prompt or chat text |
| Cost | Tokens times the price of the model (`report.llm.prices`, `price-version`), in millionths of a US dollar, fixed when the row is written |
| Usage search | `meta/usage/_search`, `AUDIT` feature only: totals for the caller's scope, grouped by user, session, day, model or task |
| Own budget | A chat answer carries `budget`: `usedTokensToday` and `dailyTokens` |

Deferred:

- Micrometer or OpenTelemetry metrics, with names following the OpenTelemetry GenAI convention (`gen_ai.client.token.usage`).
- Redis counters, when several instances run.
- A daily rollup and retention job.

## 10. Insights without asking

- Rules are configuration: type, dataset, metric, threshold, roles, priority.
- An `insight_refresh` DAG computes cards per campaign and boundary and stores them.
- `insights/_search` returns the top cards for the caller's scope; the limit is configurable.

| Rank | Insight | Computation | Prompts |
|---|---|---|---|
| 1 | Boundaries behind target | Child boundaries ranked by gap to expected progress | Open the gap report one level down |
| 2 | Forecast to target | Achieved plus recent daily rate times days left | Plan extension or mop-up |
| 3 | Stock risk | On hand divided by mean daily issue; non-reconciling balances | Resupply or transfer |
| 4 | Silent teams | Attendance but no records, or stale sync | Contact the team |
| 5 | Data-quality exceptions | Flagged rate per team against peers | Audit records |

- Rank = significance, impact, actionability, novelty and role fit.
- Cards are suppressed when data is stale. Users can acknowledge or mute.
- Each card carries actions: open a prefilled report, schedule it, ask a follow-up.
- A digest by notification carries a count and a link, not figures.

## 11. Large reports

1. `_preview` returns the row estimate, file count and size.
2. Above `warnRows`, it adds a `LARGE_REPORT` advisory with ranked suggestions.
3. The user picks a suggestion or continues with `acknowledgeLarge`.
4. Continuing produces zipped parts; the choice is audited.

| Suggestion | Offered when |
|---|---|
| Aggregate one boundary level up | Row-level data over the threshold |
| Narrow the date range or cycle | Many days or cycles |
| Split by child boundary | Wide subtree |
| Switch format | The format is the limit |
| Drop columns | Wide template |

- `hardMaxRows` is an optional operator ceiling, unset by default.
- PDF keeps its configured row limit and has no "continue" option.

## 12. Export and scale

| Format | Limit (configurable) | Writer |
|---|---|---|
| PDF | 1,000 rows | Table writer |
| CSV | 1 million rows per file | Store output streamed to the file store |
| XLSX | 1 million rows per sheet | Streaming workbook writer |
| Parquet (later) | — | Store's native output passed through |

- Rows are never held in memory as a whole result.
- Each part is its own query on the sort key and can be retried alone.
- Files above the file-store size limit go to the S3-compatible store and are served by signed link.

| Concern | 2 million rows | 5 billion rows |
|---|---|---|
| Row-level export | Parts, zipped | Only when filters bring it under the ceiling; else aggregate |
| Path of the rows | Store to service to file store | Store writes directly to object storage |
| Aggregates | Marts at request time | Pre-rolled daily boundary marts |
| Estimates | Exact count | Approximate |
| Execution | Inside the service | One pod per run |

Output formats are a registry of writers. A new format is one entry.

## 13. Failure handling

| Failure | Handling |
|---|---|
| Bad input, out-of-scope request | 400 or 403 with a catalogue code; never retried; refusal audited |
| Analytics store slow or over quota | Limits from config; 503 marked retryable; background runs retry with backoff |
| Airflow unreachable | Run stays `QUEUED`; dispatcher retries |
| Export part fails | That part is retried; partial files removed on final failure |
| File store upload fails | Retry with backoff; run ends `FAILED` with a code |
| Model timeout, refusal or invalid output | One retry, then the fallback model; chat reports "assistant unavailable"; summaries use a template |
| AI usage limit reached | 429 `AI_QUOTA_EXCEEDED` with the limit; reports outside the chat still work; summaries keep the template text |
| Second chat turn while the user's first still runs | 409 `CHAT_TURN_IN_PROGRESS` after `report.chat.turn-wait`; retryable after `retryAfterSeconds`; no model call |
| Scope, config or label source down | Serve from cache; no cache means deny for scope, codes for labels |
| Scope source fails again and again | That user's scope is not asked for again within the configured backoff; one request per user asks at a time |
| Notification fails | Share status `FAILED`, visible and re-sendable |
| Run cancelled | Checked between batches; files cleaned up |
| Unexpected | One handler: `INTERNAL_ERROR` with a correlation id; detail only in logs |

- Labels have no cache: with the label source down, codes and the service's own wording are the labels and the request goes on.
- Retries, backoff and timeouts are configuration per external call.
- Retries happen only on idempotent calls or calls with an idempotency key.
- Error responses never contain stack traces, SQL or internal addresses.
- Run status carries `failureCode`, `failureReason` and `retryable`.

## 14. Localization and timezone

- Templates and metadata store codes only; labels are resolved per run.
- Locale and timezone are chosen per run or schedule and stored with it.
- A missing label falls back to its code.
- Date filters, timestamp columns, day buckets and file names use the run's timezone.
- Schedules compute the next run in their own timezone and store it in UTC.

## 15. Technology

| Need | Choice |
|---|---|
| Platform | Java 25, Spring Boot 4.2, Maven |
| LLM | Anthropic Java SDK behind `LlmPort`; another provider is another implementation of the port |
| ClickHouse | `client-v2`, streamed |
| Postgres | `JdbcClient` and Flyway |
| XLSX, PDF | fastexcel, OpenPDF |
| Object storage | AWS SDK v2 against any S3-compatible endpoint |
| Contract | Contract-first with openapi-generator; springdoc to check the running service |
| Mocks | WireMock for DIGIT services; Prism for the UI developer |
| Messaging | Spring Kafka |
| Airflow | Plain HTTP client against the Airflow 3 REST API |

- The eGov Java libraries are not used: they target an older Java, Spring Boot and JSON library. The service has its own thin HTTP clients.
- The service needs its own Docker image on a Java 25 base.
- No new runtime dependency or container without need.

## 16. Ambiguities resolved

| Conflict | Resolution |
|---|---|
| Scope trusted from client headers | Derived from the verified user and their HRMS jurisdiction only |
| SQLite audit, in-memory sessions | Postgres, append-only |
| Backend jobs versus Airflow | Airflow runs everything asynchronous |
| Different row tiers in plan, code and prompt | One configurable output planner |
| English only versus localization | Codes stored, labels per run |
| Three template definitions | One schema, `hcm_report_templates.json` version 2.0: generic base templates plus presets |
| Existing trigger API has no caller auth or scoping | Not exposed; its status lifecycle and duplicate check are reused as patterns |
| Small default file limit in the file store | File store up to a configured size; object store above it |
| WhatsApp | No standard send channel in DIGIT; the Notifier has email and SMS; WhatsApp is design only |
| Roles to boundary level | No platform master exists; our role mapping holds it |

## 17. Assumptions and open items

| ID | Item | Effect if wrong |
|---|---|---|
| A-1 | The gateway forwards a verified `userInfo` | Add a token check against the user service |
| A-2 | The user's HRMS employee record is reached from the login uuid through the individual record | The join is in one adapter; change it there |
| A-3 | An HRMS jurisdiction at the top level means the whole of the campaign the user selects, inside their own tenant. Codes are not compared at that level, because one country can have several codes | Compare codes at the top level too; users with another code are then refused |
| A-4 | Reporting marts in the team workspace are not readable by the app account | Demo reads the standard marts and entity tables |
| A-5 | Five synthetic sample rows are enough for the preview table | Change the configured count |
| A-6 | A user may end a repeating schedule earlier than the campaign end, never later. Once the campaign has ended, a repeating schedule needs an end date at most 30 days ahead (configuration), and its data is not limited by date | Set `REPORT_SCHEDULE_AFTER_END_DAYS` to another number of days |
| A-7 | The root project of a project tree is the campaign, and the tree has the same levels as the boundary hierarchy | A campaign with another shape needs its own campaign and boundary source |
| A-8 | A user with no mapped role may see coverage without personal data | Remove the default entry from the role mapping; those users are then refused |
| O-1 | Address of the DIGIT sandbox | Needed only for integration |
| O-2 | Demo campaign with district-level rows | Chosen at build step 2.3 |
| O-3 | Decided for model calls: `llm_call` stores only the sizes of prompt parts; `chat_turn` keeps the visible messages. Still open: how long audit rows are kept | Product decision on retention |
| O-4 | Which notification channels the deployment has | Integration phase |
