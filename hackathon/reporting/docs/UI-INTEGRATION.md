# Report service: guide for the UI developer

Contract: [`../openapi/report-service.yaml`](../openapi/report-service.yaml). Mock: [`../mocks/README.md`](../mocks/README.md).
The contract is the source of truth. If this guide and the contract differ, the contract wins: report it.

## 1. Start in two minutes

1. Start the mock: `docker compose -f hackathon/reporting/mocks/docker-compose.yml up -d`
2. Call `POST http://localhost:4010/meta/context/_search` with header `auth-token: mock-token` and body
   `{"RequestInfo":{"apiId":"hcm-report-ui"},"criteria":{"tenantId":"demo"}}`.
3. Open the contract in any OpenAPI viewer to browse the examples.

## 2. Rules for every call

| Rule | Detail |
|---|---|
| Method | Always `POST`, JSON body |
| Request | `RequestInfo` in the body; `apiId` is required |
| Response | `ResponseInfo` plus the result |
| Base URL | One setting. Mock: `http://localhost:4010`. Real: gateway address + `/report-service/v1` |
| Header | `auth-token`. The mock accepts any value |
| Identity | Never send a user, role or scope as your own field. The server takes them from the gateway |
| Scope | `contextId` and `boundaryCodes` in a request can only narrow what the user may see |
| Labels | Area names come with `meta/boundaries/_search`. Everything else is a code (`titleCode`, `labelCode`). Resolve them with the localization service; show the code if no label exists |
| Times | ISO 8601. A value ending in `Z` is UTC. Dates are in the run's or schedule's timezone |
| Lists | Every `_search` takes `limit` and `offset` and returns `totalCount` |
| `_create` | Send a new `idempotencyKey` per user action. Reuse the same key when you retry the same action |
| Internal | Ignore every path under `/internal/`. They are for the workflow engine |
| Not visible | Something the user may not see answers `NOT_FOUND`, the same as something that does not exist |

## 3. Screen to call map

| Screen or moment | Call | Use from the response |
|---|---|---|
| Campaign picker | `meta/context/_search` | `contextId` (opaque), `campaignName`, `campaignNumber` to match a link from another page |
| Area picker | `meta/boundaries/_search` | Children of `parentCode` with `code`, `type`, `label`; send the chosen codes as `boundaryCodes` |
| Page opens | `meta/context/_search` | Campaigns, role, boundary roots, `features`, `formats`, `channels`, `scheduleTypes`, `limits`, `campaignEndDate` |
| Hide what a role may not use | same | `features`: `SCHEDULE`, `SHARE`, `CHAT`, `AUDIT`, `ALERT` |
| My reports: list | `reports/_search` | `runs`; filter with `status`, `mine`, `templateCode`, dates |
| My reports: scheduled tab | `schedules/_search` | `schedules`, `nextRunAt`, `effectiveEndDate`, `status` |
| Create a report: catalogue | `templates/_search` | System, team and own templates the role may run |
| Template chosen | `templates/_get` | Its filters, sheets, columns, formats |
| Column picker | `templates/_get`, `meta/datasets/_search` | Columns of the dataset; `masked` shows what this user will see hidden |
| Preview table | `reports/_preview` | `preview`: `spec`, `columns`, `sampleRows`, `estimate`, `filePlan`, `advisory` |
| "How this was calculated" | `reports/_preview` | `preview.explainCode`; filters and columns from `preview.spec` |
| Generate | `reports/_create` | `run.id` |
| Progress | `reports/_get` (poll) | `status`, `stage`, `rowCounts` |
| Download | `reports/_download` | One `downloadPath` per part; fetch it with `GET` and the user's token |
| Cancel a run | `reports/_cancel` | `cancelRequested` |
| Share | `reports/_share` | Status per recipient and channel |
| Save as template | `templates/_create` | `template.code` |
| Schedule | `schedules/_create` | `schedule.id`, `nextRunAt`, `effectiveEndDate` |
| Cancel a schedule | `schedules/_cancel` | `status` |
| Alert me when a figure crosses a value | `alerts/_create`, `alerts/_search`, `alerts/_cancel` | `alert.id`, `status`, `lastFiredAt` |
| Chat opens | `chat/sessions/_create` | `session.id`, `insights`, `suggestedQuestions` |
| Chat reopens after reload | `chat/sessions/_get` | `messages` |
| User sends text or answers an action | `chat/messages/_create` | `message` |
| Insight cards outside chat | `insights/_search`, `insights/_acknowledge` | Cards with actions; `mute` to stop a card; `usage`: what others ask for |
| Bell and desktop notifications | `notifications/_search`, `notifications/_acknowledge` | `notifications`, `unreadCount` |
| Audit view | `meta/audit/_search` | `events`; only with feature `AUDIT` |

## 4. Preview

- Send `spec` with `templateCode` and, per sheet, an ordered `columns` list.
- The order you send is the order of the file. Leave `columns` out to get the template's default.
- Everything in the response is under `preview`.
- `preview.spec` is the resolved spec: defaults filled in. Fill the editor from it and send it back, edited, to preview again.
- `columns` in the response is the final list, in order, with `labelCode`, `type` and `masked`.
- `sampleRows` is an array of rows; each row is an array of values in the same order as `columns`.
- Sample rows are made up (`synthetic: true`). Show a "Sample data" label. They are never real records.
- A repeated column such as `boundary` appears once per level; `repeatValue` names the level.
- A template with several sheets previews one sheet: send `sheetKey`, or get the first.
- Masked values show as `****`.

## 5. Large reports

1. `_preview` returns `advisory` (`code: LARGE_REPORT`) when the estimate is over `limits.warnRows`.
2. Show the ranked `suggestions`. Each has a `labelCode` and a `specPatch`.
3. User picks one: merge `specPatch` into the spec (objects merge, arrays replace) and call `_preview` again.
4. User continues anyway: only if `continueAllowed` is true. Call `_create` with `acknowledgeLarge: true`.
5. `_create` without it returns `LARGE_REPORT_NOT_ACKNOWLEDGED`.
6. PDF has a fixed row limit and no "continue": `FORMAT_LIMIT_EXCEEDED`.

## 6. Run status

```
QUEUED ──> RUNNING ──> COMPLETED
   │          │ └────> FAILED
   └──────────┴──────> CANCELLED
```

| Field | Meaning |
|---|---|
| `status` | `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED` |
| `stage` | Only while `RUNNING`: `QUERYING`, `WRITING`, `PACKAGING`, `UPLOADING`, `SUMMARISING` |
| `rowCounts` | `estimated` and `written`, for a progress bar |
| `cancelRequested` | Cancel was accepted; the run stops at the next checkpoint |
| `failureCode`, `failureReason` | Set when `FAILED`; show `failureReason`, never raw details |
| `retryable` | Show "Run again" when true |
| `summary` | Short text when `COMPLETED`; plain text only |

- Poll `reports/_get` while the status is `QUEUED` or `RUNNING`. Stop on the other three.
- A download link works only for the user who asked, until `expiresAt`. If it is past, call `reports/_download` again.
- `FILE_EXPIRED` means the files were removed for good: offer "Generate again" from `run.spec`.

## 7. Schedules

| Topic | Rule |
|---|---|
| Types | `NOW`, `ONCE`, `DAILY`, `WEEKLY`, `MONTHLY`; offer only those in `scheduleTypes` |
| End | While the campaign runs, a repeating schedule stops at the campaign end date |
| Earlier end | While the campaign runs, the user may send `endDate`, earlier than the campaign end, never later |
| Campaign already ended | Every type works. A repeating one must send `endDate`, at most 30 days ahead (server setting); a refusal gives the limit in `params.latestEndDate` |
| What to show | `effectiveEndDate` and `endReason` (`CAMPAIGN_END` or `USER`) |
| Campaign extended | The server picks it up; `effectiveEndDate` moves by itself |
| Recipients | User ids, never emails or phone numbers |
| Failed share | A recipient with status `FAILED` has no channel detail; offer "send again" |
| Partly sent share | A recipient is `SENT` when at least one channel sent it; each channel has its own status, and a `FAILED` one can be sent again |
| Status | `ACTIVE`, `SUSPENDED` (with `suspendedReason`), `CANCELLED`, `ENDED` |

## 8. Chat

The UI renders what the server sends. It never reads meaning from `text`.

| `message.type` | Render |
|---|---|
| `question` | `text` plus its `actions` |
| `preview` | `text`, the `preview` object (same shape as section 4) and its buttons |
| `answer` | `text`, optional `actions` |
| `refusal` | `text`; `refusalReason` for styling only |

| Action `kind` | Render | Reply with |
|---|---|---|
| `choice` | Up to 3 options: buttons. More than 3: a dropdown. Tick boxes when `multiple` | `reply: {actionId, optionCodes}` |
| `form` | One input per field | `reply: {actionId, values}` keyed by field `key` |
| `button` | One button | Nothing to the chat: call the normal API (table below) |

Form field kinds: `date_range`, `select`, `timezone`, `locale`, `format`, `recipients`.

| Button `action` | Then call |
|---|---|
| `GENERATE_REPORT` | `reports/_create` with `spec.specRef` = `ref` |
| `SAVE_TEMPLATE` | `templates/_create` with `spec.specRef` = `ref` |
| `SCHEDULE` | `schedules/_create` with `spec.specRef` = `ref` |
| `OPEN_REPORT` | `reports/_get` with `id` = `ref` |
| `SHARE` | `reports/_share` with `id` = `ref` |

- `ref` on a button is an id the server holds. Never build one yourself.
- With `specRef` you still send `tenantId`, `contextId` and `format`.
- A button with `formats`: the user has not chosen a file type. Ask, then send the pick as `spec.format`.
- `SESSION_CLOSED` (409): keep the old lines on screen, open a new session and send the message once more with a new `idempotencyKey` and the last `preview.spec`.
- An unknown `kind` or `action` must be ignored, not guessed.
- Show `text` as plain text. Never render it as HTML or Markdown.
- A message is either free `text` or a `reply` to an action.
- A `preview` message carries `preview.spec`. If the user edits the preview by hand, send the edited `spec` with the next message so the chat continues from it.
- `ASSISTANT_UNAVAILABLE` (503): show "assistant unavailable" and keep the catalogue usable.

## 9. Notifications

1. Poll `notifications/_search` with `unreadOnly: true` and `since` every `limits.notificationPollSeconds`.
2. Ask for browser permission once. Raise one desktop notification per new row.
3. Title: the label for `titleCode`. Body: `text`. Click: open `objectRef` (`REPORT_RUN`, `SCHEDULE`, `INSIGHT` or `ALERT`).
4. Call `notifications/_acknowledge` when the user opens or dismisses it.

- Events: `REPORT_READY`, `REPORT_FAILED`, `SCHEDULE_SUSPENDED`, `REPORT_SHARED`, `INSIGHT`, `ALERT_FIRED`.
- A notification never carries figures or personal data. Do not add any on the client.

## 10. Errors

Shape, on every error: `{ResponseInfo, Errors: [{code, message, description, params}]}`.
`ResponseInfo.correlationId` is the id to show the user for support.

| Code | HTTP | Retry | What the UI does |
|---|---|---|---|
| `INVALID_REQUEST` | 400 | No | Fix the request; a UI bug if seen by a user |
| `INVALID_SPEC` | 400 | No | Show `message` next to the preview |
| `FORMAT_LIMIT_EXCEEDED` | 400 | No | Offer another format |
| `HARD_LIMIT_EXCEEDED` | 400 | No | Ask the user to narrow the report |
| `LARGE_REPORT_NOT_ACKNOWLEDGED` | 400 | No | Show the advisory (section 5) |
| `SCOPE_DENIED` | 403 | No | "No reporting access" page |
| `OUT_OF_SCOPE` | 403 | No | "Outside your area" message |
| `FEATURE_NOT_ALLOWED` | 403 | No | Hide the feature |
| `NOT_FOUND` | 404 | No | Remove the item from the list |
| `IDEMPOTENCY_KEY_CONFLICT` | 409 | No | Use a new key; a UI bug if seen by a user |
| `SESSION_CLOSED` | 409 | No | Open a new chat session and send once more (section 8) |
| `CHAT_TURN_IN_PROGRESS` | 409 | Yes | The last message is still being answered; send again after `retryAfterSeconds` |
| `RUN_NOT_READY` | 409 | No | Keep polling |
| `RUN_NOT_CANCELLABLE` | 409 | No | Refresh the run |
| `FILE_EXPIRED` | 410 | No | Files are gone: offer "Generate again" |
| `ANALYTICS_UNAVAILABLE` | 503 | Yes | "Try again" |
| `WORKFLOW_UNAVAILABLE` | 503 | Yes | "Try again" |
| `FILESTORE_UNAVAILABLE` | 503 | Yes | "Try again" |
| `SCOPE_SOURCE_UNAVAILABLE` | 503 | Yes | "Try again" |
| `ASSISTANT_UNAVAILABLE` | 503 | Yes | Chat banner; rest of the page works |
| `INTERNAL_ERROR` | 500 | No | Generic message with the correlation id |
| `EXPORT_FAILED` | — | Yes | Only as a run's `failureCode` |
| `NOTIFICATION_FAILED` | — | Yes | Only as a share or channel status; offer "send again" |

- Retry a retryable call with the same `idempotencyKey`, after a short wait.
- The machine-readable list is `x-error-catalogue` in the contract.

## 11. How to verify your screens

| Want to see | How |
|---|---|
| The normal answer | Call the mock with no extra header |
| Another state (running, failed, large, refusal) | `Prefer: example=<name>`; names are in the contract |
| An error | `Prefer: code=403` (or another status the call lists) |
| Your request is valid | The mock answers 400 with the error shape when the body does not match the contract. The code shown is a fixed example, not a diagnosis |

Useful example names:

| Call | Names |
|---|---|
| `reports/_preview` | `coverageByDistrict`, `largeStockMovements` |
| `reports/_get` | `completedRun`, `runningRun`, `failedRun` |
| `reports/_download` | `allParts`, `zippedLargeRun` |
| `schedules/_create` | `weeklyUntilCampaignEnd`, `dailyWithUserEnd` |
| `chat/messages/_create` | `askForReport`, `answerForm`, `outOfScope`, `askQuestion` |

## 12. Limits of the mock

- Answers are fixed examples. Nothing is saved and ids do not carry over between calls.
- It does not check scope, roles or idempotency.
- Paths have no `/report-service/v1` prefix on the mock.
