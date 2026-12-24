# Report service: threat model and privacy note

Status: design-time review. Nothing here has been tested against a running service yet.
Design: [DESIGN.md](DESIGN.md). Rules: [RULEBOOK.md](RULEBOOK.md).

## 1. What is protected

| Asset | Why it matters |
|---|---|
| Beneficiary and household records | Personal data of children and families |
| Field staff details | Personal data of workers |
| Campaign figures outside a user's area | A district user must not see another district |
| Generated files | Copies of the above, outside the database |
| Chat turns and audit rows | Show who asked for what |
| Service and store credentials | Give access to everything above |

## 2. Trust boundaries

| Boundary | Trusted side | Untrusted side |
|---|---|---|
| Browser to gateway | Gateway | Everything the browser sends |
| Gateway to service | `RequestInfo.userInfo` | Every other field in the body |
| Service to model | The service's tools and checks | Model output, user text, tool results as text |
| Service to analytics store | Bound parameters from the scope resolver | Any SQL fragment from outside the catalog |
| Airflow to service | Service credential on internal endpoints | Run parameters (only a run id is accepted) |
| Service to file store | Access check before every download | A file reference held by a client |

## 3. Threats and controls

| # | Threat | Type | Control | Rule |
|---|---|---|---|---|
| 1 | Client sends another user's id or a wider area | Spoofing, elevation | Identity from the gateway only; request scope can only narrow | S-3, S-4 |
| 2 | Call reaches the service without the gateway | Spoofing | Service is not exposed; assumption A-1 has a token-check fallback | A-1 |
| 3 | User without an assignment gets a default scope | Elevation | Fail closed | S-5 |
| 4 | A query runs without a scope filter | Disclosure | One place binds scope; the client refuses unscoped SQL | S-6, S-7 |
| 5 | SQL injection through filters, column names or chat | Tampering | Bound values; identifiers from the catalog; the model writes no SQL | S-8, L-2 |
| 6 | Prompt injection in user text or data | Tampering, elevation | Text is data; strict tool schemas; server validates every proposed spec; no general tool | L-1, L-3, L-4, L-6 |
| 7 | Model reveals names outside the subtree | Disclosure | Chat tools run under the caller's scope; the model sees no rows | L-2 |
| 8 | Model invents a figure in a summary | Tampering | Numbers checked against computed values; template fallback | L-5 |
| 9 | Personal columns exported by a role that may not see them | Disclosure | Masking before any writer, from the role mapping | D-3, D-4 |
| 10 | Download link passed to another person | Disclosure | Link bound to the user and short-lived; file store id never returned; access check for that user when the link is made and when it is fetched. Open: the `GET` does not prove who fetches, so a forwarded link works for another signed-in user until it expires | S-9 |
| 11 | Shared or scheduled report outlives the owner's access | Elevation | Owner's scope resolved again at run, share and download time | S-9 |
| 12 | Shared history shows another area's runs | Disclosure | Metadata filtered by tenant, campaign and scope key; private flag | — |
| 13 | Internal endpoint called by a user | Elevation | Service credential only; own base path with no gateway route | S-10 |
| 14 | Same request sent twice creates two runs | Tampering | `idempotencyKey` on every `_create` | A-5 |
| 15 | Huge report exhausts the service or the store | Denial of service | Estimate first, advisory, row limits, streaming, optional hard ceiling | D-7 |
| 16 | Error text leaks SQL or addresses | Disclosure | One handler; catalogue code and correlation id only | S-11 |
| 17 | Logs or notifications carry personal data or figures | Disclosure | Ids and codes in logs; notifications carry a title code and a reference | S-12 |
| 18 | A user denies asking for a report or a share | Repudiation | Append-only audit of runs, shares, refusals and chat turns | L-8 |
| 19 | Secret or address committed to the public repository | Disclosure | Environment files outside the repository; secret scan in CI | S-1, S-2 |
| 20 | Mock or test data contains real records | Disclosure | Synthetic data only; loopback-only mocks | M-1 to M-4 |
| 21 | Share response reveals who has access to a run | Disclosure | A recipient without access looks the same as a failed delivery; no channel detail on failure | — |
| 22 | Oversized request inflates model cost or store load | Denial of service | Bounded arrays, maps, strings and offsets in the contract; AI token and cost limits | — |
| 23 | A run id is probed to learn that it exists | Disclosure | Not visible answers `NOT_FOUND` | — |
| 24 | Usage insights reveal what one colleague asked for | Disclosure | Counts only, from at least 3 different people (configurable, never below 2); same campaign and areas; private and scheduled runs left out; no name returned | — |
| 25 | A valid user runs up model cost | Denial of service | Daily tokens per user, turns per session, monthly cost cap per tenant; every call recorded in `llm_call` | L-9 |

## 4. Privacy note

| Topic | Position |
|---|---|
| Data read | Only what a report needs, from the analytics store, with a read-only account |
| Data stored by the service | Report specs, run status, schedules, chat turns, audit rows, model usage rows (no text), notifications. No beneficiary rows |
| Generated files | Held in the file store; removed on failure or cancel; retention is a deployment setting |
| Personal columns | Masked unless the role mapping allows them; flagged per column in the template file |
| Preview | Sample rows are made up, never read from the store |
| Model provider | Receives column definitions, aggregates and the user's question. Never rows, names or ids of beneficiaries |
| Peer comparison | Own scope against the campaign average and an anonymised rank; no named peers |
| Notifications | No figures, no personal data; a title code and a link |
| Building and testing | No individual record is read; structures and totals only |

## 5. Open items

| ID | Item | Owner decision needed |
|---|---|---|
| O-3 | Audit retention. Chat text is decided: `llm_call` holds sizes only, `chat_turn` keeps the visible messages | Product |
| P-1 | Retention period of generated files | Deployment |
| P-2 | Whether the model provider's data terms fit the deployment's country rules | Deployment |
| P-3 | Threat 2 depends on network isolation of the service | Integration phase |
| P-4 | Share, schedule and alert can message up to 50 users; no per-user send quota yet, and recipient scope is checked for shares only | Product |
| P-5 | An insight card computed at a parent boundary may name a sibling area; cards must be filtered to the caller's subtree | Step 2.10 |
| P-6 | Mock images are pinned by tag, not by digest | Before production use |

## 6. Not covered

- Gateway, authentication and request rate limits: owned by the platform.
- Security of the analytics store and its data loading.
- Penetration testing: none has been done.
