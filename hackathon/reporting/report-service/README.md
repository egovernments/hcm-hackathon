# Report service

Java service behind the report API. The contract `../openapi/report-service.yaml` is the source of truth.

## What is here

- API interfaces and models are generated from the contract at build time into `target/generated-sources`. Nothing generated is committed.
- One controller per contract tag in `org.egov.hcm.report.api`. An operation without an implementation answers `501`.
- Operations tagged `Internal` are served under their own base path, never under the public one.
- Every internal operation needs `Authorization: Bearer <service credential>` (`InternalCredential`, an MVC interceptor on the handlers of `InternalApi`). It is checked before the body is read and compared in constant time. A missing, malformed or wrong credential answers `NOT_FOUND` (404) with the same body as a path with no operation, so the answer never tells whether a credential was missing, wrong or close. It does not hide which internal operations exist: they are public in the contract, and a wrong method or `Content-Type` fails during handler lookup and answers `INVALID_REQUEST` (400) before the check runs. The credential is never logged; the public base path ignores it.
- Internal calls have no end user. `RequestInfo.userInfo` sent to an internal operation is dropped when the body is read. An internal operation acting for a user (run execution, schedule dispatch) takes the owner's uuid and tenant from the stored run or schedule and resolves that owner's scope again (S-9).
- One error handler turns every failure into the contract error shape: `ResponseInfo` + `Errors[{code, message, description, params}]`.
- HTTP status and retryability of each error code are read from the contract's `x-error-catalogue` at start-up.

## Build and test

Java 25 and Maven run inside Docker. Run from `hackathon/reporting`. The tests read `../hcm_report_templates.json`, so the mount is the `hackathon` folder. The tests start containers through Testcontainers (ClickHouse, Postgres and MinIO), so the Maven container gets the Docker socket and a name for the host that sibling containers answer on:

```
docker run --rm --add-host host.docker.internal:host-gateway -e TESTCONTAINERS_HOST_OVERRIDE=host.docker.internal -v /var/run/docker.sock:/var/run/docker.sock -v "$PWD/..":/w -v "$HOME/.m2":/root/.m2 -w /w/reporting/report-service maven:3.9-eclipse-temurin-25 mvn -B clean verify
```

- In CI, `mvn -B verify` runs directly on the runner and needs none of the extra flags. On a machine with Docker and Java 25 it runs the same tests directly.
- `--network host` does not work on Docker Desktop: a server listening on loopback inside the container refuses connections.
- One ClickHouse container (`clickhouse/clickhouse-server:24.8-alpine`) is started per test run and seeded from `src/test/resources/analytics/seed.sql`. All data in it is synthetic.

Build the image. The build context is `hackathon/reporting`, so the contract is reachable:

```
docker build -f report-service/Dockerfile -t report-service .
```

- `Dockerfile.dockerignore` limits the context to the contract and this folder.
- The image build skips tests; run `mvn verify` first.
- The image runs as a non-root user.
- The image holds no tenant configuration. Mount the config files at run time and point the `REPORT_CONFIG_*` variables at them.

To run the service with its database and Airflow, see `../compose/README.md`.

## Configuration

All settings live in `src/main/resources/application.yml` and can be overridden by environment variables.

| Setting | Environment variable | Default |
|---|---|---|
| HTTP port | `SERVER_PORT` | `8080` |
| Public base path | `REPORT_API_BASE_PATH` | `/report-service/v1` |
| Internal base path | `REPORT_API_INTERNAL_BASE_PATH` | `/report-service-internal/v1` |
| Service credential for internal operations (`report.internal.credential`) | `REPORT_INTERNAL_CREDENTIAL` | none; leading and trailing whitespace is removed, then the service does not start when it is shorter than 32 characters |
| Secret that signs download links (`report.download.link-secret`) | `REPORT_DOWNLOAD_LINK_SECRET` | none; same length rule as the service credential, and the same value on every instance. Changing it ends all open links |
| Notification poll interval sent to the UI, seconds | `REPORT_NOTIFICATIONS_POLL_SECONDS` | `60` |
| How long an `idempotencyKey` is kept per user (`report.idempotency.window`) | `REPORT_IDEMPOTENCY_WINDOW` | `PT24H`; an older key is released and starts a new schedule |
| Notification channels that may be used; must include `IN_APP`, and each needs a registered channel, else the service does not start | `REPORT_NOTIFICATIONS_CHANNELS` | `IN_APP` |
| Most recipients of one notification send | `REPORT_NOTIFICATIONS_MAX_RECIPIENTS` | `500` |
| Attempts per notification channel | `REPORT_NOTIFICATIONS_RETRY_ATTEMPTS` | `2` |
| Delay before the first channel retry | `REPORT_NOTIFICATIONS_RETRY_INITIAL_DELAY` | `200ms` |
| Channel retry backoff multiplier | `REPORT_NOTIFICATIONS_RETRY_MULTIPLIER` | `2.0` |
| Database URL (`spring.datasource.url`) | `REPORT_DB_URL` | none; the service does not start without it |
| Database user (`spring.datasource.username`) | `REPORT_DB_USER` | none |
| Database password (`spring.datasource.password`) | `REPORT_DB_PASSWORD` | none |
| Pool maximum size | `REPORT_DB_POOL_MAX` | `10` |
| Pool minimum idle | `REPORT_DB_POOL_MIN_IDLE` | `2` |

Tenant configuration is read from files at start-up. Each path has no default: an unset path, an unreadable file or a file that fails validation stops the service. Error messages name the file, the field and the template, never the file contents.

| Property | Environment variable | Holds |
|---|---|---|
| `report.config.templates-file` | `REPORT_CONFIG_TEMPLATES_FILE` | Report templates, dataset catalog, column, filter and value-set libraries, defaults (`../../hcm_report_templates.json`) |
| `report.config.role-mapping-file` | `REPORT_CONFIG_ROLE_MAPPING_FILE` | Per role: `scopeLevel`, `templates` (codes or `*`), `personalData`, `historyVisibility` (`OWN`, `SCOPE`), `features`; the role `*` is the default entry (`config/role-mapping.json`) |
| `report.config.limits-file` | `REPORT_CONFIG_LIMITS_FILE` | `warnRows`, optional `hardMaxRows`, `previewSampleRows`, `downloadLinkLifetime`, `runExecutorThreads` (`config/limits.json`) |
| `report.config.boundary-hierarchy-file` | `REPORT_CONFIG_BOUNDARY_HIERARCHY_FILE` | Boundary types from top (level 1) to bottom, and `topLevelNames`, the HRMS names of the top level (`config/boundary-hierarchy.json`) |

- Tests set these paths in `src/test/resources/config/application.yml`, relative to this folder.
- A preset takes every field of its base; a field it sets replaces the base field whole. `config.defaults` then fill each `access`, `output`, `schedule` and `delivery` field that neither sets.
- `access` is the exception: a field the preset leaves out comes from the base's `access` first, so a preset can never widen who may run it. `access.roles: []` lets no role run the template.
- Table, alias and column names are checked against strict identifier patterns at load. A dataset column source is a column or one of a few allow-listed expression forms (`has(col, 'CODE')`, `sum(col)`, `concat(toString(col), ',', toString(col))`); anything else stops the service.
- Format, schedule type, channel and insight rule names are kept as strings; they are checked against their registries once those exist.
- An enabled template whose dataset has no `source` and no `builder` fails validation, as in `../../scripts/check_report_templates.py`.
- The files in `config/` are synthetic and tenant-neutral. Each is a JSON array of records, each record shaped like the `data` of an MDMS v2 master, so they can be uploaded unchanged.
- Row limits per format and per file or sheet come from the templates' `output.rowLimits`; `limits.json` does not repeat them.
- The rest of the service reads configuration through `ConfigPort`. `ConfigFileAdapter` is the only implementation; an MDMS-backed adapter replaces it at integration.
- A role may run a template when the role mapping lists it (or `*`), the template's `access.roles` contains the role (or `*`), and the template is enabled. A user with roles of which none is mapped gets the default entry `*` (coverage only, no personal data, own history); without that entry such a user is denied. A user with no role at all is always denied.

## Scope

Identity:

- The caller is read only from `RequestInfo.userInfo`, which the gateway fills (assumption A-1). Nothing else in the body or the headers names the caller.
- No `userInfo`, no `uuid` or no `tenantId` answers `SCOPE_DENIED`.
- A tenant in the request must equal `userInfo.tenantId` exactly. The contract defines no sub-tenant rule, so a city tenant under the user's tenant is also refused with `SCOPE_DENIED`.
- Roles are the `userInfo.roles` codes whose `tenantId` is empty or equals the user's tenant. Roles of another tenant are ignored.

Campaigns and areas (`ScopePort`, implemented by `ProjectTreeScope`):

- The caller's active HRMS jurisdictions come from `UserDirectoryPort`. None means no campaign. Project staff rows are not read.
- A campaign is a root project (empty hierarchy, or a hierarchy of only its own id) of the caller's tenant that has at least one task row. `contextId` is its id. Campaigns are listed with the most task rows first.
- A jurisdiction whose boundary type is one of `topLevelNames` in `boundary-hierarchy.json` (any letter case) covers every campaign of the tenant as a whole: the root is the campaign's own top code. The jurisdiction's code is not compared (assumption A-3).
- Any other jurisdiction covers the campaigns whose project tree holds its boundary code, with that area as the root.
- One query (`CONTEXTS`) returns all covered campaigns with their paths. A project whose ancestors are not all present with a boundary code has no path and is left out.
- `paths(scope, codes)` gives the path of each code inside the scope of one campaign, for narrowing.

| Property | Environment variable | Default |
|---|---|---|
| `report.scope.retry-after` | `REPORT_SCOPE_RETRY_AFTER` | `PT30S`, sent as `retryAfterSeconds` with `SCOPE_SOURCE_UNAVAILABLE` |
| `report.scope.cache.refresh-after` | `REPORT_SCOPE_CACHE_REFRESH_AFTER` | `PT5M` |
| `report.scope.cache.lifetime` | `REPORT_SCOPE_CACHE_LIFETIME` | `PT1H`, longest an entry is served while the source is down |
| `report.scope.cache.max-entries` | `REPORT_SCOPE_CACHE_MAX_ENTRIES` | `10000` |
| `report.scope.cache.failure-backoff` | `REPORT_SCOPE_CACHE_FAILURE_BACKOFF` | `PT1M` |

Resolution (`ScopeResolver`, DESIGN section 6):

- The scope is the caller's area in the requested campaign. With areas at several levels only the highest level counts, as the union of its codes.
- Role: the mapped role of the token whose `scopeLevel` equals the area's level, else the deepest mapped role. A tie takes the first role code in alphabetical order.
- When the area is above the role's level, the scope carries that role without personal data, whatever the mapping says.
- `boundaryType` is the name of the area's level in `boundary-hierarchy.json`.
- No jurisdiction, no role entry (mapped or default) or a campaign that is not covered answers `SCOPE_DENIED`.
- `scopeKey` = `tenant|campaign|role|root,root…` with the roots sorted.
- Narrowing: every requested boundary code must lie on a path whose code at the scope level is one of the scope codes (checked by a scoped query, then again in Java). Any code outside, or unknown, answers `OUT_OF_SCOPE` with `boundaryCode`, `contextId` and `boundaryCount` in `params`. Inside, the scope becomes the requested codes at their own level. Codes at different levels answer `INVALID_REQUEST`.
- Callers narrow through `ScopeService.resolve(identity, contextId, boundaryCodes, objectType, objectId)`, not `ScopeResolver.narrow` directly. On `OUT_OF_SCOPE` it writes one `SCOPE_REFUSED` audit row (outcome `REFUSED`, reason `OUT_OF_SCOPE`) with the caller, role, tenant, campaign, the caller's own scope key, the correlation id of the response and `detail` `{boundaryCount}`. The refused code is not stored: a boundary code in a request is unchecked text. `objectId` is empty when the request has no object yet.
- The audit row is written in its own transaction, so it stays when the caller's transaction rolls back. If the write fails, the failure is logged (code and correlation id) and the caller still gets the original `OUT_OF_SCOPE`.
- Cache: covered campaigns with their roots are kept in memory per (tenant, user). An entry younger than `refresh-after` is served without asking the source. Otherwise the source is asked; if it is down (HRMS database or analytics store), an entry younger than `lifetime` is served, and without one the answer is `SCOPE_SOURCE_UNAVAILABLE` (503) with `params.retryAfterSeconds` from `report.scope.retry-after`. An empty result is never cached; a request for an unknown campaign adds no entry. The least recently used entry is dropped above `max-entries`. After the source fails for a user, it is not asked again for that user for `failure-backoff`; meanwhile the entry or the 503 is served. Only one request per user asks the source at a time; the others serve the entry, or wait for that answer when there is none. Narrowing is not cached; with the source down it answers `SCOPE_SOURCE_UNAVAILABLE`.
- `ResolvedScope` can only be built by `ScopeResolver` (package-private constructor). It is the object the analytics client binds tenant, campaign and scope codes from.

`meta/context/_search`:

- With `contextId`: the resolved scope of that campaign, or the error of the resolution.
- Without `contextId`: one entry per covered campaign. A campaign that resolves to `SCOPE_DENIED` is left out; any other error fails the call. No campaign gives an empty list.
- Each entry: campaign name, type and dates, role mapping fields (`role.scopeLevel` is the boundary type of the area), boundary roots, the role's features and templates, the default formats, channels and schedule types of the templates file, and the limits.

`meta/audit/_search`:

- Resolves the caller's scope for `criteria.contextId`; a resolution error is answered as is. A role without the `AUDIT` feature answers `FEATURE_NOT_ALLOWED` with `params.feature`.
- Returns only events of the caller's tenant, campaign and own scope key, newest first, filtered by `actor`, `actions`, `objectId`, `from` and `to` (both inclusive), paged by `limit` and `offset`, with `totalCount`.
- `detail` and the correlation id are stored but never returned. The search itself is not audited: the contract has no audit action for it.
`meta/datasets/_search`:

- Lists the datasets read by the templates allowed for the caller's mapped roles (all of them, since no campaign is named), filtered by `criteria.codes`, in the order the templates name them, paged with `limit` and `offset`.
- Columns are only those the sheets of those templates show, measures included; filters are the union of those templates' filters. Codes only, never labels.
- `personalData` is true for a personal-data column, a conditional one (with `personalDataWhen`) and a looked-up one. `masked` is true for such a column unless every mapped role of the caller sees personal data and so does the scope in every covered campaign. A `list` column is shown as `string`, the contract having no list type.
- `access.minBoundaryLevel` is not applied here, because no scope exists without a campaign; the spec resolver applies it on the scope of each run.

`templates/_search` and `templates/_get`:

- List the system templates that the role of the caller's resolved scope may run, at that scope's level (`access.minBoundaryLevel`) and for that campaign type. Without `contextId`, and always for `_get`, a template counts when it fits at least one of the caller's campaigns.
- An allowed template whose dataset has no source is returned with `enabled` false.
- `_search` returns the short form; `_get` adds filters, sheets, formats, schedule types and channels. A system template has version `1` only.
- A template the caller may not run answers `NOT_FOUND`, the same as an unknown code.
- Saved templates follow the system templates, newest first; paging and `totalCount` run across both. The caller sees their own and the `TEAM` templates of the same scope key, only in a campaign they still have access to and only while they may still run the base template there. Anything else is left out of `_search` and answers `NOT_FOUND` in `_get`.
- A saved template has no tags of its own: `tagCodes` matches and returns those of its base. `enabled` is that of the base.
- `_get` of a saved template adds `scopeKey`, `createdAt`, the stored `spec` and the sheets with the chosen columns. To run it, send that `spec` to `reports/_create`, with a `format` when it has none.

`templates/_create`:

- Saves a spec that names an enabled system template the caller may run. The spec passes the same checks as a report; `format` may be left out, and one the base does not offer answers `INVALID_SPEC`. `specRef` is refused.
- `TEAM` needs the role feature `SHARE`, else `FEATURE_NOT_ALLOWED` with `params.feature`. `USER` needs none.
- A boundary outside the caller's scope answers `OUT_OF_SCOPE`, audited as `SCOPE_REFUSED` with object type `TEMPLATE`.
- The server makes the code (`UT-` and a random uuid) and takes tenant, campaign, owner, scope key, base and dataset from the resolved values. The name must hold a visible character and no control characters.
- Idempotent per user by `idempotencyKey` over name, visibility and spec. Access and the spec are checked before the key, so a replay by a user who lost access is refused. A new template writes one `TEMPLATE_CREATED` audit row with its code; the name is not in it.

`reports/_download` and `GET <public base path>/files/<link>`:

- `_download` resolves the caller's scope again for the run's campaign and gives one `downloadPath` per part, valid for `downloadLinkLifetime` of `limits.json`. Each call writes one `REPORT_DOWNLOADED` audit row with the part numbers; fetching a link writes none.
- An unknown run, a run the caller may not see, or an unknown part answers `NOT_FOUND`. A run that is not `COMPLETED` answers `RUN_NOT_READY`. A completed run without files answers `FILE_EXPIRED`.
- An owner whose scope key changed since the run (other areas or role) gets `OUT_OF_SCOPE`, audited as `SCOPE_REFUSED`.
- The link holds tenant, run, part, user and the expiry, signed with HMAC-SHA256 and compared in constant time. It never holds the file store reference. It is encoded, not encrypted.
- The `GET` checks the signature and expiry, then resolves the scope and visibility of the user in the link once more, with the roles the user has now in the platform database. A changed or expired link, or lost access, answers `NOT_FOUND`. A file the store no longer has answers `FILE_EXPIRED`.
- The file is streamed as an attachment with `nosniff` and `no-store`. When the store fails after the first bytes, the connection is dropped, so a cut file never looks complete.
- Limit: a `GET` carries no `RequestInfo`, so the service cannot compare the user who fetches with the user in the link. The gateway must require the user's token on this path. Until the service can check that token's user, another signed-in user who holds the link can fetch the file until it expires. Treat links as secrets: the service never logs them, and the gateway should not log this path.

## Analytics store

The service reads the analytics store (ClickHouse) through `AnalyticsStorePort`. `ClickHouseAnalyticsStore` is the only implementation.

| Property | Environment variable | Default |
|---|---|---|
| `report.analytics.host` | `REPORT_ANALYTICS_HOST` | none |
| `report.analytics.port` | `REPORT_ANALYTICS_PORT` | none (HTTP interface) |
| `report.analytics.secure` | `REPORT_ANALYTICS_SECURE` | `true` (TLS) |
| `report.analytics.database` | `REPORT_ANALYTICS_DATABASE` | none |
| `report.analytics.username` | `REPORT_ANALYTICS_USERNAME` | none |
| `report.analytics.password` | `REPORT_ANALYTICS_PASSWORD` | none |
| `report.analytics.connect-timeout` | `REPORT_ANALYTICS_CONNECT_TIMEOUT` | `PT5S` |
| `report.analytics.query-timeout` | `REPORT_ANALYTICS_QUERY_TIMEOUT` | `PT60S`, sent as `max_execution_time` |
| `report.analytics.max-result-rows` | `REPORT_ANALYTICS_MAX_RESULT_ROWS` | `10000`, ceiling for small results held in memory |
| `report.analytics.retries` | `REPORT_ANALYTICS_RETRIES` | `2`, on connection failures only |
| `report.analytics.max-concurrent` | `REPORT_ANALYTICS_MAX_CONCURRENT` | `3`, queries at once per service instance; keep it below the account's own limit |
| `report.analytics.max-queue-wait` | `REPORT_ANALYTICS_MAX_QUEUE_WAIT` | `PT30S`, longest wait for a free slot, then `ANALYTICS_UNAVAILABLE` |

- Use a read-only account. The client sends one setting, `max_execution_time`, so the account needs `readonly = 2` or a profile that allows it. The tests run as such an account.
- Every query is SQL text with named server-side parameters (`{name:Type}`). There is no way to pass a pre-formatted value.
- A scoped query (`stream`, `list`) takes a `ResolvedScope`. The client binds `{tenant_id:String}`, `{scope_codes:Array(String)}` and, when used, `{context_id:String}` (root project id, for project tree queries), `{campaign_number:String}` (the root project's `reference_id`, for the marts) and `{scope_level:UInt8}` from it. SQL that does not use the tenant, the scope codes and at least one of the two campaign ids is refused before it is sent, and so is a `campaign_number` query for a campaign that has no number.
- An allow-listed lookup is named in `AnalyticsStorePort.Lookup` and bound to exactly one SQL text. The adapter that owns it registers the SQL once at start-up (`register`); registering other SQL under the same name is refused, and `lookup` takes only the name, so no other SQL can run as a lookup. A lookup runs before a scope exists, so the client binds `{tenant_id:String}` and, when used, `{user_id:String}` and `{context_id:String}` from the caller. SQL that does not use the tenant cannot be registered.
- Callers cannot pass a value under these reserved names, cannot pass a parameter the SQL does not use, and cannot send SQL that holds a comment.
- `stream` hands rows to a callback one at a time; the callback returns `false` to stop. `list` holds at most `max-result-rows` rows and fails above it.
- A query holds its slot until its last row is read, so a row callback must not start another query.
- Store unreachable, timeout, quota, memory and concurrency limits (the service's own and the server's) answer `ANALYTICS_UNAVAILABLE` (503). Any other store error is an internal error. Logs hold the query id and the ClickHouse error code, never the server message, which can quote SQL or data.

### Labels

`AnalyticsLabels` implements `LocalizationPort`: codes and a locale give texts, for one tenant. A code can appear in several modules; the newest value that is not empty wins. The first text found is used: the store in the asked locale, `messages/` in that language, the store in the default locale, `messages/` in its language or English, the code itself.

`Messages` holds the service's own wording: `src/main/resources/messages/en.json`, `fr.json` and `pt.json`, with the same codes and `{placeholders}` in each. The language is the part of the locale before `_` or `-`. For a sentence the service writes itself, call `Messages.text(locale, code, values)`.

| Property | Environment variable | Default |
|---|---|---|
| `report.tree.project`, `report.tree.address` | `REPORT_TREE_PROJECT_TABLE`, `REPORT_TREE_ADDRESS_TABLE` | `rpt_project`, `rpt_project_address`: the campaigns a user sees and their areas. Load a campaign with `ddl/20` |
| `report.clock.start` | `REPORT_CLOCK_START` | empty (real time). A date-time such as `2025-02-15T09:00:00+05:30` makes the service run as if it began then, for a demonstration on a campaign that is over |
| `report.localization.table` | `REPORT_LOCALIZATION_TABLE` | `rpt_boundary_label` |
| `report.localization.default-locale` | `REPORT_LOCALIZATION_DEFAULT_LOCALE` | `en_IN`, used when a request names none and for codes the asked locale lacks |
| `report.localization.batch-size` | `REPORT_LOCALIZATION_BATCH_SIZE` | `200` codes per query; the codes travel in the request address, which the store limits |

### Area picker

`meta/boundaries/_search` returns the direct children of `parentCode` in the campaign's project tree, ordered by code, with labels; without `parentCode` it returns the caller's roots. `ScopeService` checks the parent first: a parent outside the scope answers `OUT_OF_SCOPE` and is audited. `type` is the boundary type of `boundary-hierarchy.json` at that depth, the same value the `boundary_level` filter takes.

### File store

- `report.filestore.adapter` chooses the adapter: `s3`, `egov` or `db`. It has no default; an unset value stops start-up.
- Only the chosen adapter's settings are read. The port is `FileStorePort`: `put`, `open` (streamed) and `delete`, each with a tenant id.

| Setting | Environment variable | Meaning |
|---|---|---|
| `report.filestore.adapter` | `REPORT_FILESTORE_ADAPTER` | `s3`, `egov` or `db`; required |
| `report.filestore.idle-timeout` | `REPORT_FILESTORE_IDLE_TIMEOUT` | Longest silence on the connection before a try fails; not a limit on the whole transfer (60s) |
| `report.filestore.retry.attempts` | `REPORT_FILESTORE_RETRY_ATTEMPTS` | Total tries per call, first included (3) |
| `report.filestore.retry.initial-delay` | `REPORT_FILESTORE_RETRY_INITIAL_DELAY` | Wait before the second try (500ms) |
| `report.filestore.retry.multiplier` | `REPORT_FILESTORE_RETRY_MULTIPLIER` | Growth of the wait between tries (2.0) |
| `report.filestore.egov.base-url` | `REPORT_FILESTORE_EGOV_BASE_URL` | Base URL of the file store service; required with `egov` |
| `report.filestore.egov.upload-path` | `REPORT_FILESTORE_EGOV_UPLOAD_PATH` | Multipart upload path (`/filestore/v1/files`) |
| `report.filestore.egov.download-path` | `REPORT_FILESTORE_EGOV_DOWNLOAD_PATH` | Download path, called with `tenantId` and `fileStoreId` (`/filestore/v1/files/id`) |
| `report.filestore.egov.module` | `REPORT_FILESTORE_EGOV_MODULE` | `module` form field of an upload (`report-service`) |
| `report.filestore.egov.connect-timeout` | `REPORT_FILESTORE_EGOV_CONNECT_TIMEOUT` | Connect time limit (5s) |
| `report.filestore.s3.endpoint` | `REPORT_FILESTORE_S3_ENDPOINT` | Base URL of any S3-compatible store; required |
| `report.filestore.s3.region` | `REPORT_FILESTORE_S3_REGION` | Signing region; required |
| `report.filestore.s3.bucket` | `REPORT_FILESTORE_S3_BUCKET` | Bucket that holds the exports; required, must exist |
| `report.filestore.s3.access-key` | `REPORT_FILESTORE_S3_ACCESS_KEY` | Access key; required |
| `report.filestore.s3.secret-key` | `REPORT_FILESTORE_S3_SECRET_KEY` | Secret key; required |
| `report.filestore.s3.path-style` | `REPORT_FILESTORE_S3_PATH_STYLE` | Path-style addressing, needed by most self-hosted stores (false) |
| `report.filestore.s3.key-prefix` | `REPORT_FILESTORE_S3_KEY_PREFIX` | Optional prefix before `<tenant>/<random id>` |
| `report.filestore.s3.connect-timeout` | `REPORT_FILESTORE_S3_CONNECT_TIMEOUT` | Connect time limit (5s) |
| `report.filestore.db.chunk-size` | `REPORT_FILESTORE_DB_CHUNK_SIZE` | Bytes per stored chunk, at most 64MB (1MB) |

- `db` keeps files in the service's own Postgres (`report_file`, `report_file_chunk`). A file is cut into chunks, one statement each, inside one transaction, so a reader sees the whole file or none. Reading fetches one chunk at a time and holds no connection in between. The reference is a random uuid that only opens under its own tenant.
- S3 object keys are `<prefix>/<tenant>/<random uuid>`; the user-facing file name is never part of the key. The key is the reference, and a reference only opens under its own tenant.
- The `egov` reference is the `fileStoreId`; the tenant of the run is sent on upload and download. The standard file store has no delete, so `delete` does nothing there. A retried upload can leave an extra stored copy that cannot be removed.
- The idle timeout is a socket read timeout on both adapters, so large files may take as long as they keep moving. Uploads are streamed from the file; there is no limit on the time an upload write may block.
- A missing object (S3, or 404 from `egov`) is not retried; a connection failure, 5xx, 408 or 429 is. After the last try the call fails with `FILESTORE_UNAVAILABLE`.
## Workflow

The service starts, reads and stops asynchronous runs through `WorkflowPort`. `AirflowWorkflow` is the only implementation and calls the Airflow 3 REST API (v2). Airflow holds no business data: the trigger carries ids only.

| Setting | Environment variable | Meaning |
|---|---|---|
| `report.workflow.base-url` | `REPORT_WORKFLOW_BASE_URL` | Base URL of Airflow; required |
| `report.workflow.username` | `REPORT_WORKFLOW_USERNAME` | Service account for the token call; required |
| `report.workflow.password` | `REPORT_WORKFLOW_PASSWORD` | Its password; required, never logged |
| `report.workflow.token-lifetime` | `REPORT_WORKFLOW_TOKEN_LIFETIME` | How long a token is reused before a new one is fetched; keep it below Airflow's token expiry (`[api_auth] jwt_expiration_time`, 24 h by default). Default PT1H |
| `report.workflow.connect-timeout` | `REPORT_WORKFLOW_CONNECT_TIMEOUT` | Connect time limit (5s) |
| `report.workflow.idle-timeout` | `REPORT_WORKFLOW_IDLE_TIMEOUT` | Longest wait for a response before a try fails (30s) |
| `report.workflow.retry.attempts` | `REPORT_WORKFLOW_RETRY_ATTEMPTS` | Total tries per call, first included (3) |
| `report.workflow.retry.initial-delay` | `REPORT_WORKFLOW_RETRY_INITIAL_DELAY` | Wait before the second try (500ms) |
| `report.workflow.retry.multiplier` | `REPORT_WORKFLOW_RETRY_MULTIPLIER` | Growth of the wait between tries (2.0) |
| `report.workflow.dags.<name>` | `REPORT_WORKFLOW_DAG_REPORT_GENERATE`, `REPORT_WORKFLOW_DAG_SCHEDULE_DISPATCH` | DAG id of each logical workflow name; at least one is required |

- A workflow name (`report-generate`, `schedule-dispatch`) maps to a DAG id only through `report.workflow.dags`. A call with an unmapped name fails; no other DAG is guessed.
- Checked against the Airflow 3.0.6 API spec. Calls: `POST /auth/token` (JSON `username`, `password`, answers `201` with `access_token`); `POST /api/v2/dags/{dag}/dagRuns` with `dag_run_id`, `logical_date: null` and `conf`; `GET` and `PATCH` of `/api/v2/dags/{dag}/dagRuns/{run}`. Every call but the token call carries `Authorization: Bearer`.
- The token is cached in memory and fetched again after `token-lifetime`, or once after a `401`. A second `401` fails the call.
- Idempotent trigger: the run key is the Airflow `dag_run_id`. A `409` (run exists) is success and the same key is returned, so a repeated trigger starts at most one run.
- `state` maps `queued`, `running`, `success`, `failed` to `QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`; a missing run or any other state is `UNKNOWN`.
- `cancel` reads the run first and sets `failed` only on a queued or running run; a missing or finished run is not an error.
- `conf` keys and values and every run id and run key must be short id-shaped strings (letters, digits, `.`, `_`, `:`, `-`; at most 64, run key 128). Anything else is refused before a call.
- A connection failure, 5xx, 408 and 429 are retried with backoff, then answer `WORKFLOW_UNAVAILABLE`. A `401` after the refresh, `403`, `404` on trigger (unknown DAG) and other 4xx answer `WORKFLOW_UNAVAILABLE` at once. Logs and errors never hold the token, the password or a response body.
- The retry runner is shared with the file store (`adapter/Retries`); each adapter gives it its own error to end with.
- The HTTP client is the JDK client, not the file store's `HttpURLConnection`, which cannot send `PATCH`. Its timeout bounds the wait for each response.

## Schedule timing

`core.run.ScheduleTiming` holds one entry per schedule type (`NOW`, `ONCE`, `DAILY`, `WEEKLY`, `MONTHLY`): a parameter check and a next-run function. It is pure (no storage, no controller, no dispatcher); a new type is one entry. Every refusal is `INVALID_REQUEST` (`INVALID_SPEC` is for the report spec) and names the field.

- Needed parameters: `ONCE` `runAt`; `DAILY` `timeOfDay`; `WEEKLY` `timeOfDay` and `weekday`; `MONTHLY` `timeOfDay` and `dayOfMonth` (1 to 31); `NOW` nothing. The contract names no forbidden field, so a field a type does not use is ignored.
- `timezone` must be an IANA region id (`UTC` included). An offset such as `+05:30` is refused.
- `ONCE` with `runAt` not after the moment of creation is refused.
- `first(type, parameters, zone, createdAt)` gives the first run, `next(type, parameters, zone, after)` the first run strictly after `after`. Both return UTC and are empty when no run is left.
- `NOW`: `first` is `createdAt` (due at once); `next` is always empty. `ONCE`: `first` and `next` are `runAt` until it has passed, then empty.
- `DAILY`, `WEEKLY`, `MONTHLY`: `timeOfDay` is the wall-clock time in the schedule's timezone, so the UTC time moves with daylight saving. The weekday and the day of the month are those of the same timezone.
- Spring-forward: a local time that does not exist runs at the same instant shifted by the length of the gap (02:30 in a one-hour gap runs at 03:30 local). That day is neither skipped nor run twice.
- Fall-back: a local time that occurs twice runs once, at the first occurrence.
- `MONTHLY` with a day past the end of the month runs on the last day of that month (29 in a common February, 30 and 31 in 30-day months). Each month is computed from the configured day, so it returns to day 31 in the next long month.
- `effectiveEnd(userEndDate, campaignEndDate, createdOn)` is the earlier date with `USER` or `CAMPAIGN_END`; on a tie it is `USER`. It never refuses: a campaign shortened below a stored user date takes over. For a schedule made after the campaign ended (`createdOn` is later than the campaign end) it is the user date.
- `checkUserEndDate` refuses a user `endDate` after the campaign end (`INVALID_REQUEST`, `field` and `campaignEndDate` in `params`); it is for create time. When the campaign has ended, in the schedule's timezone, a repeating schedule needs an `endDate` at most `report.schedule.after-end-days` ahead (`REPORT_SCHEDULE_AFTER_END_DAYS`, default 30); a refusal carries `campaignEndDate` and `latestEndDate`. The data of such a run is not limited by date.
- `pastEnd(run, end, zone)` is true when the run's date in the schedule's timezone is after the end date. The end date is inclusive: a run on the end date, in that timezone, is allowed. The end applies to repeating schedules only; the caller decides which.

## Schedules

`core.run`: `ScheduleCreation`, `ScheduleSearch`, `ScheduleCancellation` (behind `schedules/_create`, `_search`, `_cancel`) and `ScheduleDispatcher` (behind `internal/schedules/_dispatch`).

- Create resolves the caller's scope and spec, needs the `SCHEDULE` feature, checks the template's schedule types and channels, validates the timing and stores the first run time. Same key and body returns the first schedule; same key and another body is `IDEMPOTENCY_KEY_CONFLICT`. Audited as `SCHEDULE_CREATED`.
- Search returns the caller's schedules, and those with the same scope key when the role's `historyVisibility` is `SCOPE`. Without `contextId` it covers every campaign the caller can resolve.
- Cancel is for the owner only. A schedule the caller cannot see is `NOT_FOUND`; one they can see but do not own is `FEATURE_NOT_ALLOWED`. Audited as `SCHEDULE_CANCELLED`.
- Dispatch takes due schedules with `FOR UPDATE SKIP LOCKED` and handles each in its own savepoint, so one failure leaves the others alone. For each it resolves the owner's scope again (S-9) and re-reads the campaign end:
  - no scope, or the role lost the feature or the report: `SUSPENDED`, audited as `SCOPE_REFUSED` with the owner as actor;
  - scope source down: left as it is for the next call;
  - past the effective end: `ENDED`, logged only;
  - otherwise one `QUEUED` run, unique per schedule and due time. Missed due times give one run for the latest, then the schedule moves to its first due time after `dueBefore`. `NOW` and `ONCE` become `ENDED` with their run.
- The owner's roles come from the user directory (`UserDirectoryPort.roles`) at each due time, as for run execution; an owner with no roles is `SUSPENDED` with `SCOPE_DENIED`.

## Metadata store

Postgres holds the user-owned state. Flyway applies `src/main/resources/db/migration` at start-up. Repositories live in `org.egov.hcm.report.store` and use `JdbcClient` with bound parameters only.

- `report_run`: one row per run. Unique on (`tenant_id`, `owner_uuid`, `idempotency_key`) and on (`schedule_id`, `due_at`), so a repeated create or a repeated dispatch inserts nothing new.
- A repeated create returns the first run and says whether the request body hash matches; a mismatch is `IDEMPOTENCY_KEY_CONFLICT` in the service layer.
- Status changes are guarded updates (`UPDATE ... WHERE status IN (...)`) that report whether they applied. `QUEUED` to `RUNNING` is won by one caller only.
- Every read takes tenant, context id and the caller's visibility. A run is visible to its owner, or to the same scope key when the role's history visibility is `SCOPE` and the run is not private.
- `audit_event`: append-only. A database trigger rejects `UPDATE`, `DELETE` and `TRUNCATE`; a deploy should also give the app role no such grant. `detail` holds codes, ids and counts only, never labels or row values. Search is always bound to tenant, context id and the caller's scope key.
- `report_template`: templates users save (`USER` or `TEAM`); system templates stay in the templates file. Code is unique per tenant, and a template is looked up by tenant and code; the row carries its context id so the service can resolve the caller's scope for that context. Also unique on (`tenant_id`, `owner_uuid`, `idempotency_key`). Version starts at 1. Visible to the owner, or for `TEAM` to the same scope key. The user's `name` is free text; everything else is codes.
- `report_schedule`: unique on (`tenant_id`, `owner_uuid`, `idempotency_key`); a key older than the idempotency window is released (set to null, V8) before a create with the same key. `next_run_at` is UTC. `findDue` must run inside a transaction (it is `MANDATORY`) and uses `FOR UPDATE SKIP LOCKED`, so two dispatchers never take the same schedule; `advance` applies only while `next_run_at` still holds the expected value. `cancel`, `end` and `suspend` apply only from the states that allow them.
- `notification`: one row per recipient and event, unique on (`tenant_id`, `recipient_uuid`, `event_type`, `object_type`, `object_id`), so a repeated event inserts nothing new. The row is the in-app entry; `channels` holds each channel's send status. Every read and acknowledgement is bound to the tenant and the recipient; acknowledging keeps the first `read_at`. Codes, ids and a short text only, never figures or personal data.
- File store references live only in the run's `files` column and are never part of a response.
- Tests start one PostgreSQL container per test JVM (`TestContainersConfig`), so they need Docker.

## Headings

- A file heading or sheet name uses the message for its code. A `HCM_REPORT_` code with no message reads as words (`HCM_REPORT_COLUMN_COVERAGE_PCT` as "Coverage pct"), in every locale.

## Notifications

- Other features call `NotificationService.notify(tenantId, recipients, eventType, titleCode, text, objectRef, channels)`. Everything is checked before anything is written: tenant, recipients (at most `max-recipients`, duplicates removed), event and object types from the contract, title code, a text of at most 200 characters, and channels the contract knows. A failed check is `INVALID_REQUEST`.
- One row per recipient and event. A repeated event writes no second row and sends nothing again; its delivery says `created: false` with the stored channel statuses.
- Channels are a registry (`NotificationChannels`): a new channel is one `NotificationChannel` bean and one entry in `report.notifications.channels`. `IN_APP` is always sent and always first, because the row is the in-app entry. `EMAIL` is off by default; when enabled it only logs one line with ids and codes (`LOGGED`), which does not count as delivered. The channels a user is offered are `delivery.channels` in the templates file.
- Each channel is tried up to `retry.attempts` times with backoff. A channel that still fails, or is not enabled, is recorded as `FAILED` with code `NOTIFICATION_FAILED` and a warning with ids, channel and code; the other channels still go out. The statuses are stored on the row after delivery.
- Logs carry ids and codes only, never the text, recipient details or figures.
- `notifications/_search` and `notifications/_acknowledge` read and mark only the caller's own rows in the caller's tenant; a request without `userInfo` is `SCOPE_DENIED`. Channel statuses are stored, not returned.

## Query engine

| Property | Environment variable | Default |
|---|---|---|
| `report.query.default-timezone` | `REPORT_QUERY_DEFAULT_TIMEZONE` | `UTC`, used when neither the request nor the template names an IANA timezone (`USER` in the templates) |
| `report.query.max-slices` | `REPORT_QUERY_MAX_SLICES` | `200`, most values a sheet may be split or pivoted into; a spec above it is refused as `INVALID_SPEC` |
| `report.query.database-overrides.<name>` | none | Database name to read instead of `<name>` in dataset sources, for a deployment whose workspace database differs. Both names must be plain identifiers |
| `report.query.tables.individual` | `REPORT_QUERY_TABLES_INDIVIDUAL` | `unifyhack_workspace.rpt_individual`, the table the `individual.*` lookups read |
| `report.query.tables.coverage-targets` | `REPORT_QUERY_TABLES_COVERAGE_TARGETS` | `unifyhack_workspace.rpt_project_target`, targets per project for the `coverage` builder |
| `report.query.tables.coverage-reached` | `REPORT_QUERY_TABLES_COVERAGE_REACHED` | `unifyhack_workspace.rpt_combined_child_report`, one row per child and cycle for the `coverage` builder |
| `report.query.coverage.delivered-statuses` | `REPORT_QUERY_COVERAGE_DELIVERED_STATUSES` | `ADMINISTRATION_SUCCESS`, comma-separated task statuses that count as reached |
| `report.query.coverage.beneficiary-type` | `REPORT_QUERY_COVERAGE_BENEFICIARY_TYPE` | `INDIVIDUAL`, the target rows that count |
| `report.query.tables.household-distribution` | `REPORT_QUERY_TABLES_HOUSEHOLD_DISTRIBUTION` | `unifyhack_workspace.rpt_household_distribution`, deliveries for the `household_coverage` builder |
| `report.query.tables.registration-cells` | `REPORT_QUERY_TABLES_REGISTRATION_CELLS` | `unifyhack_workspace.rpt_registration_location_cells`, location squares for the `registration_anomalies` builder |
| `report.questions.max` | `REPORT_QUESTIONS_MAX` | `3`, most questions a preview carries; `0` turns them off |
| `report.questions.max-options` | `REPORT_QUESTIONS_MAX_OPTIONS` | `12`, a cycle, product or role is only asked about when there are no more than this many (at most 20) |
| `report.questions.behind-percent` | `REPORT_QUESTIONS_BEHIND_PERCENT` | `80`, the limit of "only the areas that are behind" |

Spec resolution (`core.spec.SpecResolver`) turns a `ReportSpec` and the caller's `ResolvedScope` into an immutable `ResolvedSpec`:

- `templateCode`, or `dataset` with inline `sheets`, or a template with overrides. `specRef` loads the spec held for a chat or insight button and checks it again; other fields can only narrow it or set format, locale and timezone.
- Unknown or disabled template, unknown dataset, or a dataset without a source: `INVALID_SPEC`. A template or dataset the role may not use: `FEATURE_NOT_ALLOWED`. An inline dataset is usable when a template allowed for the role reads it; its columns are only those the sheets of those templates show, its filters the union of their filters, and its sheets are lists.
- A template whose `access.minBoundaryLevel` is set may not be run when the narrowed scope is deeper than that level (level 1 is the top): `FEATURE_NOT_ALLOWED`. The same filter decides which templates an inline dataset spec may draw on.
- A `tenantId` other than the scope's answers `SCOPE_DENIED`; another `contextId` answers `OUT_OF_SCOPE`. A template for other campaign types answers `INVALID_SPEC`.
- `boundaryCodes` go through `ScopeResolver.narrow`, so a code outside the scope answers `OUT_OF_SCOPE`. A template's `boundaryType`, `minBoundaryType` and `required` on the boundary filter are checked on the narrowed scope.
- Override sheets name template sheets, each once; a sheet not named keeps its template settings. Columns are a subset of the sheet's columns, in the order sent. Sort keys are selected columns; a personal-data column is refused as a sort key unless the role sees personal data, and a template or dataset default sort on one is dropped. `splitBy` is a selected column that is not personal data, a measure, a lookup or a repeated column other than `boundary`.
- Filters: only the template's filters; `campaign` and `boundary` are refused. Values must match the filter type: whole numbers (JSON integers only) for `cycle` (1 to 255) and `integer`; text for the rest, checked against the value set, the boundary types, the dataset's date fields, or a plain-text shape. A single-valued filter takes one value. Date ranges need `from` or `to`, with `from` not after `to`.
- Values come in this order, later ones winning: filter default, template `params`, request `filters`, sheet `params`. A template with a column per campaign day covers the campaign's start to end date when the request gives no date range. A required filter without a value answers `INVALID_SPEC`.
- A filter applies to the dataset column with its key, or to the one non-repeated column with the same value set or run-time source. A filter with no such column is dropped when it only has a default and refused when the request sends it (`measure`, `user`, `facility` today). Dataset builders take the filters they know.
- Boundary level per sheet: `boundary_level` if given, between the scope level and the deepest level the dataset and the hierarchy both have; otherwise one level below the scope for aggregates and the deepest level for lists and pivots.
- Error descriptions and params name the field, never the value sent.

Query building (`core.query.QueryBuilder`) turns one sheet of a `ResolvedSpec` into SQL text, named parameters and an ordered list of output columns:

- It is the only place that writes report SQL. Identifiers come only from the catalog (pattern-checked at load), from the validated `report.query` settings or from constants in the builder. Every value from the request is a named parameter; lists are `Array(...)` parameters. Output columns are aliased `_c1`, `_c2`, … in file order, so no catalog key is used as a name in SQL.
- Every query reads through `AnalyticsStorePort` with the `ResolvedScope`, which binds tenant, campaign and scope codes. The main table is filtered on the dataset's `tenantColumn`, `campaignColumn` and `has({scope_codes:Array(String)}, <boundary column of the scope level>)`; the column is `boundaryColumns.boundary[level - 1]`. A dataset with no column at that level is refused.
- A join reads the joined table as a subquery filtered on its own tenant, campaign and scope level column (D-5), then joins on the catalog keys. A table whose name ends in `_entity` is read with `FINAL`; marts are not.
- Lookup columns (`{lookup, ref}`) read the latest version per id from `report.query.tables.individual` (`name`, `dateOfBirth`, `gender`, `mobileNumber`, `age`), only for ids of rows inside the scope, and in the scope's tenant. Any other lookup is refused naming the column. Lookup columns are always personal data.
- A column with no source (`null` in the catalog) is an empty column, as in the reference report queries, so presets keep their column sequence.
- Each output column carries its code, label code, type, format, repeat value and personal-data rule. A conditional rule (`{when, is}`) adds its condition column as a hidden output when it is not selected; when the dataset has no such column the rule becomes "always".
- A filter on a column with two listed values (`delivery_status` today) also matches a flag or a count: true or above 0 is the first value, false or 0 the second, as the file prints them. A household without a delivery counts as not delivered.
- A filter whose meaning is spread over several columns (`transaction_type` today) follows the dataset's `filterValues`: for each listed value the rules for its rows, `when` all of these columns hold one of these values, `unless` one of those does. Loading stops when a listed value has no rule. For stock the rules follow the reconciliation totals (`StockTotalsBuilder`); change both together.
- Date filters compare `toDate(<date field>, run timezone)` with the bound dates; timestamp columns are converted to the run timezone.
- Order: the sheet sort, then every other output column, which makes the order total, so parts are stable. For a role without personal-data access, personal columns are left out of that tie-breaker and a hash of them comes last, so rows are never ordered by values the role sees masked.
- Aggregate sheets group by the sheet's `groupBy` columns that are selected (the repeated `boundary` column groups at every level from the scope down to the sheet's boundary level) and by hidden condition columns. Other columns are totals: `sum` for integer, decimal and percent columns, `max` for the rest, kept as written when the catalog source is already `sum(...)`.
- Measures: `sum` adds its operands, `diff` subtracts the second from the first, `ratio` divides the first by the second and multiplies by `scale`, `change` is that ratio minus the same ratio in the cycle before, for the same area; it needs the `cycle` column and is empty in the first cycle shown. A list operand is the sum of its columns. Division by zero gives an empty value. In aggregates the operands are totals first. Numbers are bound as parameters.
- Pivot sheets group by `groupBy`, or by their first column when the template has none, and take the largest value of the other columns. A column that repeats per cycle or per campaign day expands to one column per value, with `repeatValue` set; adjacent columns that repeat per the same thing expand together (all for cycle 1, then all for cycle 2). Values come from the `cycle` filter, or else from the distinct cycles or days in scope. Numbers in a repeated column are added up per value; other values take the largest. A column that repeats per checklist question, or per something other than the sheet's `pivotBy`, is refused.
- Split: `ReportQueries.slices(spec, sheet)` first reads the distinct split values under scope (and the pivot values), then the caller runs `rows(spec, sheet, slice, window)` once per value. A split by `boundary` uses the level of the `boundary_level` filter, or else the level below the scope. Split values are compared as text and bound.
- Dataset builders: a dataset with a `builder` gets its rows from a small registry in `QueryBuilder` (`DatasetBuilder`, one class per builder). A builder writes the subquery the sheet then reads as its table: it binds tenant, campaign and scope on every table it reads through the same helpers, takes its tables from `report.query.tables` (checked at start), and declares the filters it applies itself. The sheet query applies tenant, campaign and scope again on the builder's rows. An unknown builder is refused.
- `coverage`: one row per area and cycle at the sheet's boundary level, for every area of the campaign's project tree (`ProjectTree`, where `contextId` is the root project id) inside the scope. `target` is the sum of the configured beneficiary type on projects exactly at that level, 0 when there is none. `reached` is the number of different beneficiaries with a configured delivered status, counted at that level from every project at or below it; the date range applies to the time of delivery in the run timezone. Tables are read with `FINAL`, so a delivery that was later deleted or changed status is not counted. Only the cycle number is taken out of the task's details; a delivery without one is left out. A sheet below the level where deliveries are recorded has no cycles, so it is empty unless a cycle is chosen. Cycles are the `cycle` filter or every cycle with deliveries in scope. Without the `cycle` column exactly one cycle must be chosen, because targets are per cycle. `quantity` adds up the resources of the counted deliveries; it is read only when the sheet shows that column, because it roughly doubles the query time.
- `household_coverage`: households, people and nets registered (the dataset source) against households, people and nets with a successful delivery, per area at the sheet's boundary level. Each side is scoped and takes the date range on its own date (registration, distribution).
- `registration_anomalies`: per user and area, the most registrations in one minute, the minutes at or above `per_minute_threshold` and when they were (run timezone), and the total; joined to the user's busiest location square (count and centre) from the squares table, limited to the users in scope and, below the top level, to squares in scope. The date range applies to the minutes in the run timezone; squares carry no time. The square size is fixed by the prepared table, so a `radius_m` sent in the request is refused.
- Array values (such as `times_over_threshold`) come back from the client as its `ArrayValue`; `asList()` gives the items.
- Parts: `rows(spec, sheet, Window(offset, limit))` adds `LIMIT {part_limit} OFFSET {part_offset}`. `count(spec, sheet)` counts the same rows for the estimate.

## Export

Package `org.egov.hcm.report.core.export`. Library code only: no controller, no database, no analytics store. The run executor feeds it rows one at a time.

- Formats are a registry. A `ReportWriter` bean declares its format name, content type and file extension; `ReportWriters` collects all writer beans, so a new format is one new bean. A format with no writer answers `INVALID_REQUEST` with `params.format`.
- A part is one file: `open(file, options)`, then `beginSheet`, `row` (one `Object[]` per row, in column order), `endSheet`, `close`. `facts()` gives rows, sheets and bytes. Rows go straight to the file; nothing keeps them.
- A cell is `null` (empty), `String`, `Long`/`Integer`, `BigDecimal`/`Double`, `Boolean`, `LocalDate` or a point in time (`Instant`, `ZonedDateTime`). Dates and times are rendered in the run's zone.
- A write failure answers `EXPORT_FAILED`. The message holds no cell value and no file path.
- CSV: UTF-8 with a byte order mark, RFC 4180 quoting, `\r\n`, one header row, one sheet per file.
- CSV formula guard: a string value or a header label that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`. Numbers are never guarded, so a negative number stays a number.
- CSV dates use ISO formats unless the column has a `format` (a `DateTimeFormatter` pattern); numeric columns take a `DecimalFormat` pattern. A percent column without one has two decimals. Date-times inside a list cell read `yyyy-MM-dd HH:mm` in the run's zone.
- XLSX (fastexcel, streamed): several sheets per workbook, bold header, freeze and filter from `config.excel` (`freezeHeader`, `autoFilter`, `maxSheetNameLength`, never above Excel's 31), column widths from the header only, rows flushed every 1000 rows.
- XLSX cells: numbers are numbers; dates and times are real Excel dates (the wall clock in the run's zone); every string is an inline string and never a formula, so `=1+1` opens as text. Characters XML cannot hold are removed and a string is cut at 32,767 characters.
- XLSX number format: a column's `format` is used as the Excel number format; with none, decimals use `0.00####` (coordinates keep six decimals), percents `0.00"%"` (percent values are already in percent units), dates `yyyy-mm-dd` and date-times `yyyy-mm-dd hh:mm:ss`.
- XLSX sheet names: the characters `[ ] : * ? / \` and control characters become `_`, quotes at the ends go, an empty name becomes `Sheet`, the name is cut to the maximum length, and a repeat (case-insensitive) gets ` (2)`, ` (3)` inside that length.
- PDF (OpenPDF, streamed): one sheet per file, the sheet name as title, then the campaign, areas, filters, row filter and time of the request with its time zone (a user filter is masked for a role without personal data), a landscape table with the header row and a page number on every page. Rows are flushed every 100 rows. Numbers are right-aligned. Values are formatted as in CSV, without the formula guard, so `-5` and `=1+1` print unchanged.
- PDF layout: column widths come from the header and the first 100 rows, and longer text wraps. The page is A4; a table too wide for it gets a smaller font (7 instead of 9 points) and, when still needed, a wider page.
- PDF characters: Liberation Sans, which comes with OpenPDF, is embedded. It covers Latin (English, French, Portuguese and other accented Latin), Greek and Cyrillic. A character it cannot print, such as Arabic, Hebrew, Devanagari, Ethiopic or Chinese, shows as `□`; use XLSX or CSV for those scripts. The file information holds only the sheet name, the OpenPDF version and the creation time.
- Output planner (`OutputPlanner.plan(format, sheets, rowLimit, zipParts)`): from per-sheet row estimates and the template's row limit for the format it answers the contract's `FilePlan` (`parts`, `sheets`, `zipped`, `approxSizeMb`). It answers for any format, also one with no writer; `ReportWriters.has(format)` tells whether a file can be written, and the caller decides whether an estimate above the limit is `FORMAT_LIMIT_EXCEEDED`.
- Limits: a limit with `per: FILE` makes every sheet (and every `splitBy` value) its own file, and a sheet over `rows` continues in further files. A limit with `per: SHEET` keeps all sheets in one file, and a sheet over `rows` continues on further sheets of the same file, named `name (2)`, `name (3)`. A file holds at most `report.export.max-sheets-per-workbook` sheets; the next sheet then starts another file. The header repeats on every file and every continuation sheet. Zero rows still give one valid file with the header. A writer can bound this further (`maxSheets`, `maxRowsPerSheet`): CSV and PDF hold one sheet per file, so a `per: SHEET` limit acts as `per: FILE` for them, and XLSX never puts more than 1,048,575 rows on a sheet, whatever the configured limit.
- `sheets` in the plan counts sheets only when the limit is per sheet (XLSX); it is `0` for CSV and PDF. `zipped` is true when there is more than one file and the template's `zipParts` is true.
- `PartingWriter` applies the same rules while streaming. The caller pushes sheets and rows without knowing the limits; a new file or sheet starts when the next row arrives after the limit, so a sheet with exactly `rows` rows makes no empty extra one. Each finished file is handed to a callback (`Finished`: part number, temp file, file name, content type, facts) so it can be uploaded and deleted at once. The last file is handed over on `close()`. `abort()` closes the open file and hands nothing over; the caller removes the temp files.
- File names: the template's `fileNamePattern` with `{report}` (the report's title in its language), `{templateCode}`, `{campaign}` (the campaign name, or its id when it has none), `{date}` (the day the report was asked for), `{boundary}` (the names of the areas; an area with no name is left out), `{dateFrom}`, `{dateTo}` filled from values the caller gives (dates already in the run's zone). Each value is reduced to letters, digits, `.`, `_` and `-` (anything else becomes `_`, no leading or trailing separator, cut at a word to 40 characters at most) and the whole name to 150. A missing value leaves no gap; an empty name is `report`. With more than one file the part number is added (`_part2`, also on part 1); when each sheet is its own file the sheet's title comes first. The extension comes from the writer.
- Zip (`ZipPackager.pack(entries, target, compress)`): streams each part file into one zip, never loading a part into memory, in the order given (part order). An entry name is cut to its last path component, reduced to the safe file-name characters and made unique (`name_2.ext`), so `../x` or `/etc/passwd` cannot escape. `compress` comes from the writer (`ReportWriter.compressible()`): `false` for XLSX and PDF, which are already compressed, writes the entries uncompressed (deflate level 0). The zip is named `FileNames.zipName()`; its content type is `ZipPackager.CONTENT_TYPE`. It removes nothing: the caller owns cleanup.
- Temp directory: `ExportTemp.create()` makes a private `<root>/<random id>` directory for a run; `delete(dir)` removes a run directory with its content. Only a run directory directly under the root can be deleted: it refuses the root itself, anything deeper, anything outside the root (also through `..` or a link in the path) and a link as the directory. A link inside a run directory is removed, never followed. `report.export.temp-dir` is the root (default `<java.io.tmpdir>/report-service`).

| Setting | Environment variable | Default |
|---|---|---|
| `report.export.bytes-per-cell.<format>` | `REPORT_EXPORT_BYTES_PER_CELL_CSV`, `_XLSX`, `_PDF`, `_DEFAULT` | `12`, `8`, `30`, `10`; a format with no entry uses `default`. Only feeds `approxSizeMb` |
| `report.export.max-sheets-per-workbook` | `REPORT_EXPORT_MAX_SHEETS_PER_WORKBOOK` | `100` |
| `report.export.temp-dir` | `REPORT_EXPORT_TEMP_DIR` | `<java.io.tmpdir>/report-service` |

## Report runs

Package `org.egov.hcm.report.core.run` connects the query engine, the writers, the run store and the workflow.

`reports/_preview` (`PreviewService`, `ReportPlanner`):

- Resolves scope through `ScopeService` (a refused area is audited), resolves the spec, then reads the store once per sheet for the row count, plus once per split or pivot for its values. No row is read.
- Sample rows are made up from the column types; every column that is, or may be, masked for the caller shows the configured mask. The count is `previewSampleRows`, at most 20 (contract).
- A row count above `warnRows`, or a PDF above its row limit, adds the `LARGE_REPORT` advisory. Suggestions, best first: another format (PDF only), the later half of the date range, one boundary level up (aggregates), split by child boundary, drop the masked columns. Each `specPatch` can be merged and previewed again. A row count above `hardMaxRows` answers `HARD_LIMIT_EXCEEDED`.
- A format the template does not offer answers `INVALID_SPEC`.

`reports/_create` (`RunService`):

- A known `idempotencyKey` of the caller returns the first run without reading the store; another body under the same key answers `IDEMPOTENCY_KEY_CONFLICT`. The body is the spec, `acknowledgeLarge` and `private`; the order of filters does not matter.
- Plans the report as the preview does. A PDF above its row limit answers `FORMAT_LIMIT_EXCEEDED`, a format with no writer `INVALID_REQUEST`, and a large report without `acknowledgeLarge` `LARGE_REPORT_NOT_ACKNOWLEDGED`.
- Stores the resolved spec as `QUEUED`, audits `REPORT_CREATED` (and `LARGE_REPORT_ACKNOWLEDGED`), then triggers the workflow `report-generate` with the run key `report__<run id>` and the conf `{runId, tenantId}`.
- A failed trigger is logged with the run id and code; the run stays `QUEUED` and is returned. A replay of the same request while the run is `QUEUED` triggers it again; the fixed run key keeps it to one workflow run.

`internal/runs/_execute` (`RunExecutor`):

- Answers the run's state at once; the work goes on in the background. A finished run is returned unchanged, so the workflow repeats the call to wait.
- One caller claims the run. At most `runExecutorThreads` runs work at once in one instance; above that the run stays `QUEUED` until a later call finds a free slot.
- A working run renews its lease every `heartbeat` and reads the cancel flag at the same time. A `RUNNING` run whose lease ran out (the instance died) is claimed by the next call and starts from the beginning. Each claim writes a new `attempt_id`; every later change of the run needs it, so a worker that lost its claim cannot change the run and deletes the files it stored.
- The owner's roles are read from the user directory and the scope is resolved again. No role, or a scope key other than the stored one, fails the run with `SCOPE_DENIED` or `OUT_OF_SCOPE`.
- Rows go from the store to the writer one at a time, in windows of the format's row limit. Personal-data columns are masked before the writer unless the role mapping allows them. A conditional column is masked when its condition matches, is empty or is itself a total. When a sheet is split by a hidden personal column its sheets are numbered.
- Area codes, headers and sheet names become labels from the `LocalizationPort`; with the label source down, headers, sheet names and the summary use `messages/` and areas keep their code.
- Several files are zipped when the template's `zipParts` is true. Files are stored before the run is `COMPLETED`. On a failure or a cancel, stored files are deleted; the temp directory is always deleted.
- An instance that dies leaves files behind. At startup (`Leftovers`) run directories older than `leftover-age` are deleted from the temp root, links are left alone, and the `db` file store deletes files of that age that no run refers to. The `s3` and `egov` stores do not clean up such files.
- A retryable failure (analytics store, scope source, export) starts the run again up to `attempts` times; the file store has its own retries. Then the run is `FAILED` with the catalogue code, a short reason and `retryable`.

| Setting | Environment variable | Meaning |
|---|---|---|
| `report.run.lease` | `REPORT_RUN_LEASE` | Longest silence before a running run counts as abandoned (PT2M) |
| `report.run.heartbeat` | `REPORT_RUN_HEARTBEAT` | Time between lease renewals and cancel checks, shorter than the lease (PT5S) |
| `report.run.attempts` | `REPORT_RUN_ATTEMPTS` | Total tries of a run, first included (3) |
| `report.run.retry-delay` | `REPORT_RUN_RETRY_DELAY` | Wait before the second try (PT5S) |
| `report.run.retry-multiplier` | `REPORT_RUN_RETRY_MULTIPLIER` | Growth of the wait between tries (2.0) |
| `report.run.queued-check-after` | `REPORT_RUN_QUEUED_CHECK_AFTER` | Age at which a queued run is checked against the workflow, and the time between checks (PT1M) |
| `report.run.leftover-age` | `REPORT_RUN_LEFTOVER_AGE` | Age at which files of an unfinished run are deleted at startup. Must be longer than the longest run (PT24H) |
| `report.summary.max-areas` | `REPORT_SUMMARY_MAX_AREAS` | Area names the run summary lists before it counts the rest, at least 1 (10) |

Run summary (`RunSummarizer`, `summary` of a completed run, `source` always `TEMPLATE`):

- Figures are collected from the same rows that go to the file, in memory bounded by the number of cycles (at most `report.query.max-slices`). No extra analytics query is made. A new try starts with new figures.
- Every summary gives the row count, or says that no data matched, then the period and the areas the report covers (below). The other sentences need the measure of the template's first `insights` entry as a column of an aggregate or pivot sheet; the first such sheet is used.
- Overall value: for a `ratio`, the sum of the numerators over the sum of the denominators, only when both component columns are in the sheet. It is left out when a row has components but no value (for example a target of 0). For a `sum`, the column total. A `diff` has no overall value, because its rows may mix products.
- Rows past the threshold use the template's alert on the same measure. The lowest and highest place are named only when each row is one area, the value is not shared and the area has a label.
- A sheet with a `rowFilter` holds only some rows, so its summary says so and leaves out the overall value, the threshold count, the outliers and the trend.
- The largest gap is denominator minus numerator of a `ratio` whose alert is `<` or `<=`, named under the same rules as the lowest place.
- Outliers are the areas of the last cycle more than 1.5 times the interquartile range outside the middle half, for 8 to 10,000 areas.
- With a `cycle` column, cycles are never added together: the figures are for the last cycle, followed by the first and last cycle's overall values.
- Personal-data columns are never read, for any role. Columns a dataset builder lists in `notAdditive()` make their measure unusable here.
- Numbers use the column's `format`, or else the workbook defaults. The text has at most 1200 characters; a sentence that does not fit is left out.
- Sentences are labels in the run's locale, with defaults in `messages/`: `HCM_REPORT_SUMMARY_` plus `EMPTY`, `ROWS`, `PERIOD`, `PERIOD_DAY`, `PERIOD_FROM`, `PERIOD_TO`, `CAMPAIGN`, `CAMPAIGN_UNDATED`, `AREAS`, `AREAS_MORE`, `CYCLE`, `FILTERED`, `OVERALL`, `THRESHOLD`, `LOWEST`, `HIGHEST`, `GAP`, `OUTLIERS`, `TREND`, and the comparisons `LT`, `LE`, `GT`, `GE`, `EQ`. A translation keeps the `{placeholders}` of the default.
- Period: the run's date range, from the request, the template or the campaign days, with its number of days counted inclusively. With no range, or a range that is exactly the campaign's start and end, it says the whole campaign, with those dates when the campaign has them. A range open at one end is said as from or up to; a reversed range is left out.
- Areas: the codes of the run's scope after any narrowing, as labels in alphabetical order; a code without a label stays as it is. At most `report.summary.max-areas` names are listed and the rest are counted.
- A failure is logged with the run id and cause class, and the run completes without a summary.
- The summary is returned only while the run's scope key equals the caller's present one for that campaign, the same rule as for downloads. `_get` and `_search` with `contextId` check it; an owner whose scope changed still sees the run, without its summary. `_search` without `contextId` resolves no scope, so it never returns summaries; neither do `_create`, `_cancel` and `internal/runs/_execute`.

`reports/_search`, `_get`, `_cancel`:

- With `contextId`, `_search` returns the caller's runs, plus the runs of the same scope key that are not private when the role's history visibility is `SCOPE`. Without `contextId` it returns the caller's own runs of every campaign.
- `_get` and `_cancel` find the run's campaign, resolve the caller's scope there and apply the same visibility. A run that is not visible, or whose campaign the caller has no access to, answers `NOT_FOUND`.
- `_get` checks a stuck run against the workflow. A run `QUEUED` longer than `queued-check-after` is triggered again when the workflow does not know it, and fails with `WORKFLOW_UNAVAILABLE` (retryable) when its workflow ended. A `RUNNING` run whose lease ran out and whose workflow ended fails with `EXPORT_FAILED` (retryable). With the workflow engine down the run is returned unchanged.
- `internal/schedules/_dispatch` makes the same check for every run `QUEUED` longer than `queued-check-after`, after its answer and with its own `limit`, those checked longest ago first. It stops at the first call the workflow engine does not answer and goes on at the next dispatch.
- Only the owner may cancel; another user who sees the run gets `FEATURE_NOT_ALLOWED`. A queued run is `CANCELLED` at once, a running one at the next heartbeat. A first accepted cancel is audited as `REPORT_CANCELLED`. A cancelled run is returned unchanged, a finished one answers `RUN_NOT_CANCELLABLE`.
- `RunMapper` is the only place that turns a stored run into the contract's `Run`; it never copies the file store reference.

## Generator notes

| Contract shape | Generated as | Fix in `pom.xml` |
|---|---|---|
| `FilterValue.values` items `[string, integer]` | `List<Object>` | `schemaMappings` |
| `PreviewResult.sampleRows` items `[string, number, boolean, null]` | `List<List<Object>>` | `schemaMappings` |
| `InsightCard.values` map of `[number, string]` | `Map<String, Object>` | `schemaMappings` |
| `PreviewResult.synthetic` `const: true` | one-value enum | template override in `src/main/openapi-templates` |
| `Action` `oneOf` with `kind` discriminator | interface with Jackson subtypes | none needed |
| Optional arrays | `null` when absent | `containerDefaultToNull` |

- `FilterValue.values` accepts any JSON value after this mapping. The spec validator must refuse an item that is not a string or a whole number before a filter is used.

## Insights, alerts and chat

| Part | How it works |
|---|---|
| Insights | `internal/insights/_refresh` works out the cards per campaign and area. With a `tenantId` it covers that tenant; without one, every campaign with a completed report run, as the DAG `insight_refresh` calls it. A run that completes also refreshes its own campaign in the background; a failure there is only logged. Rules and limits: `report.insights` |
| Usage | `insights/_search` also returns `usage`: the most requested reports of the caller's areas, and what others with the same role use, in the last 6 hours, else 24 hours, else the campaign. Counted on each call from `report_run`, in real time even when `report.clock.start` is set. A report needs `REPORT_INSIGHTS_MIN_USERS` different people (default 3, never below 2); each rule returns at most `REPORT_INSIGHTS_USAGE_PER_RULE` (default 2) |
| Alerts | Checked in the same call, under the owner's access at that time. An alert fires when a row crosses the limit that was not over it at the last check. Recipients who may not see the area are not told |
| Chat | One request to the model per step, at most `report.chat.rounds`. Each ends in one strict tool call: ask, find areas, propose, answer or refuse. The server checks every proposal and works out every figure. A chat nobody used for `report.chat.idle-timeout` is closed; it can still be read |
| Summary wording | The model rewords the template summary. If its numbers are not the same, in the same order, the template text is kept |

- Set `ANTHROPIC_API_KEY` in the environment to turn on chat and summary wording. Never commit it.
- Models, effort, limits and timeouts: `report.llm.tasks` in `application.yml`.
