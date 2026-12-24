# Share service API

Saves reports and templates, shares and sends them, runs schedules and keeps the activity list. Port 8515, JSON in and out. Email goes only to the test inbox (8516); WhatsApp and SMS are never sent. Demo roles, people, places and data are made up, and the data stops on 31 August 2026.
Run it with `node server.mjs` (saved data: `state/share.db`), check it with `GET /health`, test it with `npm test`.

## Who is asking

Two ways, side by side. Only `/health`, `/roles` and `/r/<id>` need neither.

- **Signed in:** `Authorization: Bearer <Keycloak access token>` meant for `share`. Tenant, role, area and campaigns come from the token; a missing one means no access. The answer has no `simulation`, and `/me` has `signIn: { by: "token", tenant, username, campaigns }`.
- **Demo role, a simulation and not security:** `X-Demo-Role: national | state | district | supervisor | partner | analyst`, and optionally `X-Demo-Person: district-2`; `/roles` lists them. Every answer carries `simulation`, a sentence to show next to your role switcher.
- If both are sent, the token wins. A bad token is refused and never falls back to the header. `SHARE_SIGN_IN` chooses `both` (now), `token` or `header`; missing or anything else counts as `token`. With `token`, the simulated people's schedules rest and nothing of theirs is deleted.
- **What a role may do** comes only from `platform/access/policy.yaml`. If it can't be read, everyone gets `503 NO_POLICY`. Partner-safe means marked `partnerSafe: true` in the catalogue; anything unmarked is internal.
- **While the catalogue is missing or broken** (`SETTINGS MISSING` in the log), our own roles go on with the last whole one, and partners get `503 PARTNERS_CLOSED` for everything but `/me`. Partner versions can't be made or sent then; a sending is tried four times within about 21 minutes. Whole again by then: it goes out by itself, once. Longer: it is recorded as failed, nobody gets it later, and the next planned one goes as usual. Once the file is whole, the rest comes back by itself, with the marks the new file has.
- **Tenants** have their own reports, templates, metrics, people and audit trail, and so has the simulation. The data service holds one tenant's records (`HCMDEMO`); anyone else gets `403 NO_DATA` for numbers. Signed-in people have ids such as `HCMDEMO:<sub>`; you may also send a username. Ready-made templates keep their plain id in links (`t_daily-progress`).
- **Numbers** come from the protected data service (8535), always in a person's own name. **Schedules store no token:** at each run Keycloak says what the owner and the readers may do now. An owner without rights any more stops the schedule. If Keycloak can't say, nothing is sent (`503 PEOPLE_UNAVAILABLE`).
- **Errors** are `{ "error": { "code", "message", ... }, "simulation" }`. `message` is plain language, ready to show. `401` no sign-in, a bad token, or an unknown demo role, `403` this role may not, `404` not there *or not shared with you*, `409` someone saved first, `422` something to fix, `502` a service behind this one failed.
- **Writing** needs `Content-Type: application/json`. Pages on ports 8510-8519 of this machine may call from the browser (CORS); going through your own server works too. Send `X-App: <short name>` with every request (see [Activity](#inbox-and-activity)).

## Start here

| Call | Gives |
|---|---|
| `GET /roles` | `roles: [{ key, label, plain, can, people: [{ id, label, area: { code, label } }] }]`. `people` is only for the menu of demo roles; with a sign-in, or with demo roles off, it is empty |
| `GET /me` | `me: { id, role, label, plain, email, area: { code, label }, can: { "report.create": true, "schedule": false, ... } }`. `limits` says what is hidden for the role. Hide or disable buttons from `can`; the server checks again anyway |
| `GET /options` | what the pickers need, already limited to this role: `campaigns` (rounds marked `madeUp` are invented so schedules have days to run on), `areas` (down to facility), `periods`, `formats`, `channels: [{ key, label, connected, formats, notice }]`, `conditions` (ready-made, in plain words; `available: false` ones say what data they need), `sending: { together, maxMegabytes, excelRows, once, drafts }`, `people` (`id`, `role`, `label`, `area` in words, `areaCode` as in `/me`, `line`; a signed-in person's `id` is not their username, so compare with `me.id`) |
| `GET /areas?under=Zemebodor\|Belepim` | the places one level below, down to communities. `note` is there only when the list couldn't be read in full, and says what is missing (in `/options`: `areasCut`) |

An **area code is the path of names**: `Zemebodor|Belepim|Triavizu` is state, LGA, ward (then facility, community). Use the codes from `/options`; don't build your own. National may see maps with one pin per facility, ward, LGA or state: a `points` query on `facility_cycles`, with the place in `label` or, without a label, in `color`. Points on visits or addresses are homes, so they are refused for national.

## Reports

`spec` is the contract's report spec. The server sets `id`, `createdBy` and `createdAt`. Sharing shares the **report, not the numbers**: each reader sees it for their own area.

| Call | Does |
|---|---|
| `GET /reports?q=&mine=1` | `reports: [{ id, title, subtitle, campaign, audience, owner: { id, label }, right: "own|edit|view", access: { level: "private|shared|everyone", with }, version, updatedAt, fromTemplate, link }]` |
| `POST /reports` `{ spec, note? }` | `201 { report }` with `report.spec`; starts private |
| `GET /reports/:id` | `report`, its `spec` and `access` |
| `GET /reports/:id?version=3` or `?version=latest` | that version. **Without it, someone who can only read gets the version last sent to them.** `report` also has `version`, `latestVersion`, `newerVersion: { version, at }` or null, `sentVersion` for readers, and for the owner and editors `sent: { people, versions }`: who has it already. With `sent.people > 0`, don't say "saved for you only" |
| `GET /reports/:id?scoped=1` | also `scoped: { spec, notes, covers }`: the same report with this person's area built into every query. **Run these queries, not the raw ones**, so numbers match what is exported and sent |
| `PUT /reports/:id` `{ spec, baseVersion, note? }` | saves a new version. `409` if `baseVersion` is not the latest |
| `POST /reports/:id/checked` | records "I have checked how this is counted" for this version; shown as `checked: { by, at, version }` |
| `DELETE /reports/:id` | owner only; its schedules are deleted |
| `GET /reports/:id/versions`, `GET /reports/:id/versions/:n` | history, and one old version with its `spec` |
| `POST /reports/:id/restore` `{ version }` | brings an old version back as a new one |
| `POST /reports/:id/copy` `{ title?, audience? }` | your own private copy. `audience: "partner"` makes a partner version from the partner-safe sections and lists what it left out in `report.hidden` |
| `PUT /reports/:id/access` `{ level, with: [{ role } or { person }, right?: "view|edit"] }` | replaces who can open it. Owner only |
| `POST /reports/:id/export` `{ format, version? }` | the file, limited to this person's area, and logged. Prefer this to calling 8514 yourself |
| `POST /export` `{ spec, format }` | the same for a report that is not saved yet |
| `POST /scope` `{ spec }` | `{ spec, notes, covers }` for a report that is not saved yet |

- **When a file can't be made:** `401 SIGN_IN_AGAIN`, `503 DATA_UNAVAILABLE` (try again in a minute), `502 EXPORT_DOWN`. An email still goes, without the file and with the reason.
- **Parts with fixed figures** (`section.data`, from a Superset dashboard) can't be narrowed. The server marks whose area they are for (`data.readBy`), from the person saving; what a browser sends there is ignored. Others get `data: { withheld: true, … }` and a `hiddenForYou` sentence; partners never get them, whatever `internalOnly` says.

## Templates

The same calls under `/templates` (list, create, read, save, versions, restore, copy, access). A template is a report spec plus `blanks`:

```json
{ "spec": { }, "blanks": [{ "key": "campaign | area | period", "label": "Which area?", "required": true, "default": "" }], "requiresApproval": true }
```

| Call | Does |
|---|---|
| `GET /templates?official=1` | each has `status: draft | pending | changes_requested | official | unofficial`, `blanks`, `for`, `when`, `answers`, `catalogueKey` |
| `POST /templates/:id/use` `{ values: { campaign, area, period }, title?, save? }` | `{ spec, notes, missing }` with the blanks filled into every query. `save: true` also saves it as your report and returns `report` |
| `POST /templates/:id/submit` | asks for approval |
| `POST /templates/:id/decision` `{ decision: "approve | request_changes", note }` | national or state, never the author |

Editing an official template starts a new draft; everyone else keeps the last official version until the change is approved. Approval by the state covers that state; by national, everywhere. `requiresApproval: false` makes a team template marked `unofficial`.

**Metric proposals** (`GET` and `POST /metrics`, `POST /metrics/check`, `POST /metrics/:id/decision`) are words for people to agree on, never calculated here. National or state decides, never the proposer.

## Sharing and sending

| Call | Does |
|---|---|
| `POST /shares` `{ reportId, channel: "app", with: [{ role } or { person } or { everyone: true }], right?, note? }` | adds access, tells them in their inbox, returns the `link`. It never lowers a right (use `PUT /reports/:id/access` for that) |
| `POST /shares` `{ reportId, channel: "email", to: ["..."], format?, note?, range? }` | sends now. `to` takes a person id, `role:district`, or an `example.org` / `example.com` address; anything else is refused |
| `POST /shares` with `channel: "sms"` or `"whatsapp"` | `422 CHANNEL_NOT_CONNECTED`, with a sentence to show. `POST /preview` still shows the exact message, with `connected: false` |
| `POST /preview` `{ reportId, channel, to?, note?, noteForPartners?, range? }` | the exact message without sending, saving or giving access. `422 NOT_IN_REPORT` or `NO_PART` when the report isn't about any place of that reader |
| `GET /people?reportId=&for=send\|schedule`, or `GET /people?audience=internal\|partner&for=...` for a report that isn't saved yet | who this person may send this report to: `people: [{ id, name, line, label, role, roleLabel, area, inReport, gets: "link" or "report", why? }]`, `groups: [{ key, label, people }]`, `me`, `linkNote`, and `selected: []`. Tick nobody in advance. `inReport: false`: the report isn't about their area, so they would be left out |
| `POST /runs/:runId/try-again` | after "Sent, but without the PDF": sends the same version again, only to the people whose file was missing |
| `GET /shares?reportId=` | what was shared, with whom, by whom, and how delivery went |
| `DELETE /shares/:id` | takes access back (`app` shares only). Owner only. The `id` is in `accessGiven`, `access.with` and `GET /shares` |

- **What a sending answers.** `share`, and each run, has `summary`, ready to show ("Sent, but without the PDF."). Never show just "Sent" yourself. Also `runId`, `withoutFile`, `canTryAgain`, `leftOut`, `waitingFor`, `deliveries`. The same again within a minute returns the first one with `duplicate: true`.
- **Emailing or scheduling gives view access,** so that the link works; `accessGiven` and `noAccess` say to whom. If the owner takes it back, schedules skip that person, and only the owner can give it again.
- **People who get a link.** When a signed-in person sends by hand, everybody else gets title, area, dates and a link, without figures or a file, because we hold no sign-in for them. `POST /preview` gives `linksOnly: { count, people, text }`: say so before sending. Schedules send each reader their own figures and file. An address outside the directory gives `422 NOT_IN_DIRECTORY`.
- **Formats:** `pdf` (default), `docx`, `xlsx`, the other types the role may make, or `link`. `formats: [...]` for several files in one email. Over 10 MB together only the link goes; an Excel file over 20,000 rows is left out. The message says so.
- **`note`** has at most 500 characters. With a partner among the readers, `noteForPartners: true | false` must be there (`422 NOTE_FOR_PARTNERS`): ask the sender.
- **Links:** `<app address>/r/<id>?v=2&place=Zemebodor/Belepim&from=2026-08-25&to=2026-08-31&as=district`. `v` is the version sent, `place` where to open, `from` and `to` (both included) the days that were sent, when the saved report isn't fixed to them itself, never for partners, `as` for demo people only.
- **Figures as they were sent** are kept in `figures`, to say what changed since. Someone whose area doesn't hold that place doesn't get them; a partner's small counts are null.
- Sent on demand, a report always goes, also without records, and says so.

## Names and people

- Show `line` as it is, from `GET /people` or `/options`: name, role, place. Never a username, email or phone number. Names are looked up when asked and never saved, logged or sent to the AI. Emails say the role.
- **Whom somebody may know of.** National: everybody of their tenant. Partner: themselves and whoever shared something with them. Others: themselves and those they may send to. Any other id gets `422 UNKNOWN_PERSON`, in the same words as one that doesn't exist.

## Partner versions

- **Figures** come only from `/api/campaign_partner`; without it, `403 NO_PARTNER_FIGURES`. One that is kept back reads "Not shown to partners", never 0 and never "No records". Refusals, referrals and deaths are totals by LGA or larger; if any count in such a column is from 1 to 9, the column is left out. Side effects, lost or damaged stock and anything per distributor are never shown.
- **No days:** dates in the report are dropped. Show `covers.text` ("whole campaign, 2 July to 31 August 2026"), never the report's own dates.
- **Words:** whatever isn't marked `internalOnly: false` is left out on every path: texts, notes, subtitle. A part marked in any other way is left out whole.
- **Titles somebody typed** are replaced by the template's own until the author says yes. `POST /partner-titles` `{ spec }` gives `{ question, titles, notShown }`. Send the ones they agreed to beside `spec`: `titleForPartners: true`, `titlesForPartners: ["…"]`. Never without asking, and again when the title changes; a mark inside `spec` alone isn't taken. A title with a number is never shown (`422 TITLE_HAS_NUMBER`): it could be a hidden count.

## Schedules

| Call | Does |
|---|---|
| `GET /schedules?reportId=` | your schedules, each with `plain` ("Every day at 07:00, Lagos time"), `nextRunAt`, `lastRun`, `nextRuns`, and `status`: `planned`, `sending`, `sent`, `partly_sent`, `not_sent`, `paused` or `stopped` |
| `POST /schedules` | `{ reportId, name?, when, timezone?, channel: "email", to, format?, note?, noteForPartners?, active? }`. The time zone defaults to the campaign's. `active: false` keeps a draft (`draft: true`): nothing is sent and nobody gets access until `PATCH` with `active: true` |
| `POST /schedules/check` `{ when, reportId, timezone?, to? }` (send `to` as well, or the first date can be wrong) | `plain`, `startNote`, `ifNoRecords` (a sentence to show) and the next five times |
| `PATCH /schedules/:id` `{ active?, name?, when?, to?, format?, channel?, note?, noteForPartners? }`, `DELETE /schedules/:id` | change, pause, remove |
| `POST /schedules/:id/test` `{ to?: "me" or "everyone" }` | runs it now; `me` is the default |
| `GET /schedules/:id/runs` | each run: `status: running | sent | partly_sent | failed | not_met | nothing_to_send | missed`, `reason`, `attempts`, `deliveries` |

`when` is one of:
```json
{ "type": "daily", "time": "07:00" }
{ "type": "weekly", "weekday": "monday", "time": "07:00" }
{ "type": "monthly", "monthDay": 5, "time": "07:00" }
{ "type": "campaign_days", "time": "18:30" }
{ "type": "end_of_cycle", "time": "09:00" }
{ "type": "once", "date": "2026-12-24", "time": "10:00" }
{ "type": "condition", "time": "07:00", "condition": { "measure": "target_achievement", "per": "facility", "op": "below", "value": 0.7 } }
```

`monthDay` can also be `"last"`; 29 to 31 means the last day in a shorter month. `per` is `all`, `state`, `lga`, `ward`, `facility` or `community`. Every kind also takes:
- `endsOn: "2027-01-04"`, the last day. Without it, the last campaign day, which is also the latest allowed.
- `range: { "last": 3 }`, the last 3 days with data, worked out at each run. `once` also takes `{ from, to }`. Without it, the report's own dates. For a partner version it is ignored and `plain` says so.
- `waitUntil: "22:00"` (the default), later on the same day than `time`.
- `ifNoNewData: "short_note"`: a short note when nothing new has arrived.
- **Once:** a time that has passed is `422 PASSED`; it never runs twice (`409 FINISHED`).
- **First run for other people:** the next day at the earliest, again after a change of time or condition, or when it is switched on again; a reader added later waits alone. `startNote` is the sentence to show.
- **No data, no report.** Without records for the reader's area and dates, it is tried every hour until `waitUntil`; then only a note goes out, and nothing to partners.
- **Conditions** send when an area **newly** meets them. Areas under 30 records are never judged, and places without records are named apart. Not for partner versions (`422 NO_DAYS_FOR_PARTNERS`).

## Inbox and activity

| Call | Gives |
|---|---|
| `GET /inbox` | what this role would have received: `messages: [{ id, channel, simulated, status, statusLabel, at, subject, text, html, report, link, openInTestInbox }]` |
| `GET /reports/:id/history` | what happened to a report, newest first, only for its owner and people who may edit it (`403 VIEW_ONLY` for viewers): `entries: [{ at, what: "made|changed|planned|stopped|sent|shared", plain, version, by: { name, line }, people?, simulated? }]`. `plain` follows the name: "sent it to 3 people". People it went to are only counted, and downloads aren't listed, as they would name them. `note` is there when older entries are left out |
| `GET /audit?action=&reportId=&person=&role=&outcome=&from=&to=&limit=&before=` | `entries: [{ id, at, person, role, action, outcome: "done|refused|failed", report, detail, plain, source, app }]`, newest first. National and analyst see all; state sees its own area; others see their own actions and those on reports they own. `person` is an id or `TENANT.accountname`; an account that doesn't exist, or whose activity you don't see, gives no entries |
| `GET /audit/queries?from=&to=&outcome=&programs=` | the reader's own questions from the data service's log: `recorded, entries, more, programs, names`. Nobody else's, whatever the role. Not live yet |
| `GET /audit/sql?id=&from=&to=&programs=` | `recorded, open, entries, more`: the statements of the reader's own questions, for roles in `SHARE_AUDIT_SQL`; for others `open: false` and none. Not live yet |
| `GET /audit.html` | the audit page with these three lists; its other files are `/audit.css`, `/audit.js` and `/audit-tabs.js`. Not live yet |

**The emails somebody got** (for the page "Inbox"): only a signed-in person's own. An email counts as theirs when this service sent it to their account and it lies in the mail server with their address as its only recipient. Somebody else's id and an unknown one get the same `404`.

| Call | Gives |
|---|---|
| `GET /mail` | `{ unread, emails: [{ id, unread, by, report: { id, title, version, link }, from: { name, address }, subject, at, files }] }`, newest first. `link` is null when the report is no longer shared with them; `files` is a number |
| `GET /mail/unread` | `{ unread }`, for the header |
| `GET /mail/:id` | `{ email }` with `text`, `html` and `files: [{ n, name, type, size }]`. Show the `html` only where nothing in it can run |
| `GET /mail/:id/files/:n` | the file; noted in the activity list |
| `POST /mail/:id/read` | `{ read: true }` or `{ read: false }` |

With the mail server away: `503 INBOX_AWAY`. Accounts that get no reports: `403`. Copies to real addresses are off; they would need `SHARE_OUTGOING=on` and `state/keys/outgoing.json` with the list of accounts.

**An email from the event engine:** `POST /mail/from-engine` with `{ id, to, role, place, subject, text, stays: "test inbox" }`, from this machine only and with the engine's own key (`state/keys/engine.key`). `to` is an account, never an address; it gets the email only while it holds exactly that role and place. National, state, district and supervisor only, no partners. The same `id` twice sends once. These emails never leave the test inbox.

A report about a campaign that isn't in the data is refused everywhere: `422 CAMPAIGN`.

**Typed numbers in texts for partners** (subtitle, note, paragraph, heading of a text part, "nothing here" text, column names) are refused on saving: `422 TEXT`, with `at` naming the place. Dates and cycle numbers are fine. It counts for parts marked for partners. In older reports such a text is left out when a partner reads, and the report says so. The sender's own message follows the same rule when partners would read it (`at: "note"`). **Web and mail addresses** are refused in every text of a report or template and in the message, for every reader: also `422 TEXT`.

**Typed numbers for people who see less.** Figures are cut to each reader's area; typed words are not. So saving a report others can open, `POST /shares`, `PUT /reports/:id/access`, `POST /schedules` and `PATCH /schedules/:id` answer `422 TYPED_NUMBERS` when a text or the message holds a number the writer typed and a reader sees less than the writer: `texts: [{ at, text }]`, `confirm: "typedOk"`. Ask the writer, then send the same again with `typedOk: ["the exact words", ...]`. Saving asks only about new or changed texts. Partners have the stricter rule above. `typedNumbers` in `said.mjs` is the same rule for a page. `SHARE_ASK_TYPED=off` turns the question off.

**A copy with other data.** `SHARE_LABEL` replaces "Demo with made-up data" in every message, `SHARE_MAIL_FIGURES=off` keeps figures out of messages, and `makeApp({ campaigns })` takes the copy's own campaigns.

- `source` is `share` or `bridge`. `app` is the program that asked, from `X-App`; it is never used for rights. Opening a report is noted once an hour, being refused always. Nothing can change or delete an entry.
- **`POST /audit/entries`** is for the bridge and the AI chat on this machine, with `Authorization: Service <key>`. Unknown fields are refused (`422 ENTRY`); only a refusal may leave out tenant, person or role; never a question or a figure.

## Setting up reports without seeing figures

For the access administrator only, with a real sign-in, and only while the access policy has `setup_without_figures`. They get in nowhere else here (`403 NO_REPORTS`), and nobody else gets in here (`403`). If `GET /setup/options` doesn't answer 200, don't offer it.

| Call | What it does |
|---|---|
| `GET /setup/options` | `reports: [{ key, title, answers, for, campaignTypes, parts: [{ title, show, measures }] }]`, `sendTo: [{ role, label }]`, `campaigns`, `formats`, `when`, `conditions: false`. Words from the catalogue; the data service is not asked |
| `POST /setup/schedules/check` | the body below; gives `plain`, `nextRuns`, `note` |
| `POST /setup/schedules` | `{ report, campaign, to: ["district"], when, timezone?, formats?, active? }`. `to` takes roles from `sendTo` only. No name, no message, no condition, email only. The first one goes out on the next day at the earliest. `active: false` keeps a draft |
| `GET /setup/schedules`, `GET /setup/schedules/:id` | their own plans |
| `PATCH /setup/schedules/:id`, `DELETE /setup/schedules/:id` | change, pause, remove. After a one-time plan has gone out: `409 FINISHED` |

A plan has `status` (`planned`, `under_way`, `done`, `not_run`, `paused`, `ended`) and `lastRun: { plannedFor, status, plain }`. The result shows 45 minutes after the planned time, always, because how long a run took would tell how much there was to send. `done` ("It ran.") says only that: not whether anybody had records, and not whether every mail arrived, because only a reader with records gets one. `not_run` is for what comes before any reader: the service was down, the campaign is over, or whoever set it up may no longer do so. Mails that could not be delivered are in the audit trail as `setup.delivery`, for those who may read everybody's activity. An account with the administrator's own address gets nothing.

Each reader is also the one who asks: at every run their report is worked out with their rights alone, and nothing is worked out for whoever set it up. The link opens the ready report of that name. Before each run Keycloak and the policy are asked whether the administrator may still do this; if not, the plan stops. Partners never get these.
