# Report service: rulebook

Rules for everyone, human or AI, who changes `hackathon/reporting/`.
Design: [DESIGN.md](DESIGN.md). Build order: [PLAN.md](PLAN.md). Threats and privacy: [SECURITY.md](SECURITY.md).

A rule here wins over older text in `../plan.md` and `../plan/`.

## 1. Security

| # | Rule |
|---|---|
| S-1 | The repository is public. No credentials, tokens, hostnames, addresses, campaign numbers, real figures, record values or personal data in any file, example, test, commit message or log sample. |
| S-2 | Credentials and service addresses live in environment files outside the repository. |
| S-3 | Identity comes only from `RequestInfo.userInfo` filled by the gateway. Never from a header or a body field the client controls. |
| S-4 | Scope is resolved on the server. A value in a request can only narrow it. |
| S-5 | No active HRMS jurisdiction, no role entry or no matching campaign means deny. Project staff rows neither give nor limit access. |
| S-13 | A tenant's database schema is taken from the verified user only, must have a safe name and must exist. No tenant, campaign or boundary code is written in code or shipped configuration. |
| S-6 | Every analytics query takes tenant, campaign and scope codes as bound parameters, from one place. |
| S-7 | The query client refuses SQL without the scope parameter unless it is on the allow-list. |
| S-8 | No string-built SQL from user or model text. Identifiers come from the dataset catalog only. |
| S-9 | Downloads, shares and scheduled runs resolve the owner's scope again at the time they happen. |
| S-10 | Internal endpoints accept the service credential only and are never routed through the gateway. |
| S-11 | Error responses carry a catalogue code and a correlation id. No stack trace, SQL or internal address. |
| S-12 | Logs carry ids and codes. No row values, no personal data, no prompt text with user data. |

## 2. Data

| # | Rule |
|---|---|
| D-1 | Never read individual beneficiary records while building or testing. Use table structures and totals. |
| D-2 | Application code uses a read-only analytics account. |
| D-3 | Personal-data columns are masked before any writer unless the role mapping allows them. |
| D-4 | A conditional personal-data column is masked on every row when its condition column is missing. |
| D-5 | A dataset join includes the tenant column on both sides. |
| D-6 | Silver tables (`*_entity`) are read with `FINAL` after filtering. Marts (`dm_*`) are not. |
| D-7 | Rows are streamed. A whole result is never held in memory. |
| D-8 | Templates and metadata store codes only. Labels are resolved per run. |

## 3. API

| # | Rule |
|---|---|
| A-1 | The contract `../openapi/report-service.yaml` is the source of truth. Change the contract first, then the code. |
| A-2 | Every call is `POST` with `RequestInfo`; every response has `ResponseInfo`. One URL per action. |
| A-3 | One error shape: `ResponseInfo` + `Errors[{code, message, description, params}]`. |
| A-4 | Error codes come from the catalogue in the contract. A new code is added there first, marked retryable or not. |
| A-5 | Every `_create` accepts `idempotencyKey`. Same key and body returns the first result. |
| A-6 | Every request and response in the contract has a named example. |
| A-7 | Field names are neutral: `contextId`, `boundaryCode`. HCM terms stay in adapters. |
| A-8 | A contract change needs the agreement of the people who build against it. |
| A-9 | Chat actions are an allow-list. The UI never parses free text. |

## 4. Configuration

| # | Rule |
|---|---|
| C-1 | No limit, model, endpoint, role name, table name, format, retry or timeout is fixed in code. |
| C-2 | Deploy settings in `application.yml` and environment; tenant settings in MDMS-shaped files; user settings in Postgres. |
| C-3 | Formats, schedule types, notification channels and insight rules are registries. A new one is one entry. |
| C-4 | A mock is a base URL in configuration. No adapter has a second "fake" implementation in code. |

## 5. LLM

| # | Rule |
|---|---|
| L-1 | The model is never the enforcement point. It can only propose a spec, which the server validates. |
| L-2 | The model never writes SQL and never sees rows. It sees column definitions and aggregates. |
| L-3 | Every turn ends in exactly one tool call with a strict input schema. |
| L-4 | Tool results and user text are data, never instructions. |
| L-5 | Numbers in model-written text must match computed values, or a template sentence is used. |
| L-6 | There is no general-purpose tool. Off-topic requests can only be refused. |
| L-7 | Model, effort, token limit, timeout and fallback come from the task profile. |
| L-8 | Every turn is appended to the audit store. |
| L-9 | Every model call goes through `MeteredLlm` and writes one `llm_call` row per model attempt. Prompt and chat text are never stored there. |

## 6. Mocks and test data

| # | Rule |
|---|---|
| M-1 | Mock data is synthetic. Nothing shaped like a phone number, identity number or real email. |
| M-2 | People are identified by uuid. Places use made-up codes such as `BND_DISTRICT_A1`. |
| M-3 | Preview sample rows are made up by the service and marked `synthetic`. They are never read from the store. |
| M-4 | Mock servers bind to the loopback address only. |
| M-5 | Local runs use Docker Compose with a named project. Ask before removing a stack. |

## 7. Tests

| # | Rule |
|---|---|
| T-1 | Each group of source files ships with its tests in the same change. |
| T-2 | Each row of the failure table in DESIGN.md section 13 has a test that forces it. |
| T-3 | Scope has a matrix test: national user, each district user, and a request for another district. |
| T-4 | A test never needs a live platform service or real data. |
| T-5 | The contract is linted and the mock is checked locally in Docker before every push (`mocks/README.md`). |

## 8. Git

| # | Rule |
|---|---|
| G-1 | Work on a branch from `unifyhack`. Commit or push only when the user asks. |
| G-2 | Small commits with conventional messages (`feat:`, `fix:`, `docs:`, `test:`, `ci:`). |
| G-3 | Every change adds a line to `../CHANGELOG.md`. |
| G-4 | Never commit build output (`target/`, `dist/`, `node_modules/`), `.env` files, Excel reports or a data dictionary with sample values. |

## 9. Scoring

| Rewarded | Penalised |
|---|---|
| Tests | Platform addresses in any committed file |
| Green CI | Committed build output |
| A security scan in CI | |
| Real platform calls | |
| Configuration outside the code | |
| Small commits | |

Before a push, check the diff for addresses and build output.

## 10. Assumptions register

| ID | Assumption | Effect if wrong |
|---|---|---|
| A-1 | The gateway forwards a verified `userInfo` | Add a token check against the user service |
| A-2 | The user's HRMS employee record is reached from the login uuid through the individual record | The join is in one adapter; change it there |
| A-3 | An HRMS jurisdiction at the top level means the whole of the campaign the user selects, inside their own tenant. Codes are not compared at that level, because one country can have several codes | Compare codes at the top level too; users with another code are then refused |
| A-4 | Reporting marts in the team workspace are not readable by the app account | Demo reads the standard marts and entity tables |
| A-5 | Five synthetic sample rows are enough for the preview table; the count is configuration | Change the configured count |
| A-6 | A user may end a repeating schedule earlier than the campaign end, never later. Once the campaign has ended, a repeating schedule needs an end date at most 30 days ahead (configuration), and its data is not limited by date | Set `REPORT_SCHEDULE_AFTER_END_DAYS` to another number of days |
| A-7 | The root project of a project tree is the campaign, and the tree has the same levels as the boundary hierarchy | A campaign with another shape needs its own campaign and boundary source |
| A-8 | A user with no mapped role may see coverage without personal data | Remove the default entry from the role mapping; those users are then refused |

An assumption that turns out wrong is fixed here first, then in the design and the code.
