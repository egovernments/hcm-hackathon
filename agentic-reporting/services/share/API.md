# Share service API

Base URL `http://127.0.0.1:8515`. JSON in, JSON out. Owner: `services/share/`.

## Who is asking

Two ways, side by side. Only `/health`, `/roles` and `/r/<id>` need neither.

- **Signed in:** `Authorization: Bearer <Keycloak access token>` meant for `share` (see `platform/identity/CLAIMS.md`). Tenant, role, area and campaigns come from the token. A missing one means no access. The answer has no `simulation`, and `/me` has `signIn: { by: "token", tenant, username, campaigns }`.
- **Demo role, a simulation and not security:** `X-Demo-Role: national | state | district | supervisor | partner | analyst`, and optionally `X-Demo-Person: district-2`; `/roles` lists them. Every answer carries `simulation`, a sentence to show next to your role switcher.

If both are sent, the token wins. A bad token is refused and never falls back to the header. `SHARE_SIGN_IN` chooses `both` (now), `token` or `header`; missing or anything else counts as `token`, so demo roles are off. With `token`, the simulated people's schedules rest and nothing of theirs is deleted.

Each tenant, and the simulation, has its own reports, templates, metrics, people and audit trail. None can see another's. The data service holds one tenant's records (`HCMDEMO`), so anyone else gets `403 NO_DATA` for numbers. Numbers come from the protected data service (8535), asked in each person's own name: their token, their demo role, or in a scheduled run a short signed ticket. Nothing is ever asked without a name. Someone we hold no sign-in for (a signed-in person's colleague, when a report is sent by hand) gets a link, without figures or a file.

Signed-in people have ids such as `HCMDEMO:<sub>`; you may also send a username. Ready-made templates keep their plain id in links (`t_daily-progress`): each tenant gets its own copy.

**What a role may do** comes from `platform/access/policy.yaml`, through the access owner's compiler (`rules.mjs`). Nothing about roles is written here. If the policy can't be read, everyone gets `503 NO_POLICY`.

**Schedules store no token.** At each run this service asks Keycloak what the owner and the readers may do now. If the owner lost their role, place or account, the schedule stops and the next person up is told. If Keycloak can't say, nothing is sent and it tries again (4 tries in all). Each absent reader's numbers and file are then asked for with their own ticket, which the data service compares with Keycloak's list. Tickets are made only by the scheduler, only for schedules of signed-in people, and never kept. `503 PEOPLE_UNAVAILABLE` means the same while someone is sharing with a named person or making a schedule; sharing with a role still works.

**Errors** are `{ "error": { "code", "message", ... }, "simulation" }`. `message` is plain language, ready to show. `401` no sign-in, a bad token, or an unknown demo role, `403` this role may not, `404` not there *or not shared with you*, `409` someone saved first, `422` something to fix, `502` a service behind this one failed.

**Writing** needs `Content-Type: application/json`. Calls from ports 8510-8519 on this machine are allowed straight from the browser (CORS); going through your own server works too.

## Start here

| Call | Gives |
|---|---|
| `GET /roles` | `roles: [{ key, label, plain, can, people: [{ id, label, area: { code, label } }] }]`. `people` is only for the menu of demo roles: nine made-up accounts from a fixed list, while demo roles are on and nobody is signed in. With a sign-in, or with demo roles off, it is empty |
| `GET /me` | `me: { id, role, label, plain, email, area: { code, label }, can: { "report.create": true, "schedule": false, ... } }`. `limits` says what is hidden for the role. Hide or disable buttons from `can`; the server checks again anyway |
| `GET /options` | what the pickers need, already limited to this role: `campaigns` (rounds marked `madeUp` are invented so schedules have days to run on), `areas` (down to facility), `periods`, `formats`, `channels`, `conditions`, `people` (`id`, `role`, `label`, `area` in words, `areaCode` as in `/me`; `line` is what to show; a signed-in person's `id` is not their username, so compare with `me.id`) |
| `GET /areas?under=Zemebodor\|Belepim` | the places one level below, down to communities. `note` is there only when the list couldn't be read in full, and says what is missing (in `/options`: `areasCut`) |

An **area code is the path of names**: `Zemebodor|Belepim|Triavizu` is state, LGA, ward (then facility, community). Use the codes from `/options`; don't build your own.

Who can do what follows `platform/access/README.md`. In short: national and state publish templates and share with partners; district and analyst share internally; a supervisor shares in the app inside their own LGA and schedules only for themselves; a partner works with partner versions only, for the area they support. National may see maps with one pin per facility, ward, LGA or state: a `points` query on `facility_cycles`, with the place in `label` or, without a label, in `color`. Points on visits or addresses are homes, so they are refused for national. **Partner-safe means marked `partnerSafe: true` in the catalogue; anything unmarked is internal.** Refusals, referrals and deaths are open to partners as totals by area (LGA or larger) where marked; if any count in such a column is from 1 to 9, the column is left out and `notes` says so. Side effects, lost or damaged stock and anything per distributor are never shown to partners. Answers to the questions ROLES.md leaves open are in the access policy.

## Reports

`spec` is the contract's report spec. The server sets `id`, `createdBy` and `createdAt`.

| Call | Does |
|---|---|
| `GET /reports?q=&mine=1` | `reports: [{ id, title, subtitle, campaign, audience, owner: { id, label }, right: "own|edit|view", access: { level: "private|shared|everyone", with }, version, updatedAt, fromTemplate, link }]` |
| `POST /reports` `{ spec, note? }` | `201 { report }` with `report.spec`; starts private |
| `GET /reports/:id` | `report`, its `spec` and `access` |
| `GET /reports/:id?version=3` or `?version=latest` | that version. **Without it, someone who can only read gets the version last sent to them**, so what they were sent doesn't change under them. `report` also has `version`, `latestVersion`, `newerVersion: { version, at }` or null, `sentVersion` for readers, and for the owner and editors `sent: { people, versions }`: who has it already. With `sent.people > 0`, don't say "saved for you only" |
| `GET /reports/:id?scoped=1` | also `scoped: { spec, notes }`: the same report with this person's area built into every query. **Run these queries, not the raw ones**, so numbers match what is exported and sent |
| `PUT /reports/:id` `{ spec, baseVersion, note? }` | saves a new version. `409` if `baseVersion` is not the latest |
| `POST /reports/:id/checked` | records "I have checked how this is counted" for this version; shown as `checked: { by, at, version }` |
| `DELETE /reports/:id` | owner only; its schedules stop |
| `GET /reports/:id/versions`, `GET /reports/:id/versions/:n` | history, and one old version with its `spec` |
| `POST /reports/:id/restore` `{ version }` | brings an old version back as a new one |
| `POST /reports/:id/copy` `{ title?, audience? }` | your own private copy. `audience: "partner"` makes a partner version from the partner-safe sections and lists what it left out in `report.hidden` |
| `PUT /reports/:id/access` `{ level, with: [{ role } or { person }, right?: "view|edit"] }` | replaces who can open it. Owner only |
| `POST /reports/:id/export` `{ format, version? }` | the file, limited to this person's area, and logged. Prefer this to calling 8514 yourself |
| `POST /export` `{ spec, format }` | the same for a report that is not saved yet |
| `POST /scope` `{ spec }` | `{ spec, notes }` for a report that is not saved yet |

Sharing shares the **report, not the numbers**: each reader sees it for their own area.

**Parts with fixed figures** (`section.data`, from a Superset dashboard) can't be narrowed to an area, so it is the whole part or nothing.
- On save the server writes `data.readBy: { id, area, role, campaigns }` from the person saving. Whatever a browser sends there is ignored. Unchanged figures keep their first mark.
- Someone whose area doesn't contain that area gets the part with empty `data: { withheld: true, columns: [], rows: [] }` and a `hiddenForYou` sentence. Saving the report puts the figures back, so nothing is lost. In `scoped`, files, emails and copies the part is left out, with a note.
- They are never in partner versions, whatever `internalOnly` says: nobody can check them for small counts.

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

## Metric proposals

Words for people to agree on. **Never calculated here**: every metric says `computed: false`.

| Call | Does |
|---|---|
| `GET /metrics?campaign=` | `metrics: [{ id, name, meaning, formula, uses, campaign, proposedBy, state: "proposed|approved|rejected", computed: false, history }]` |
| `POST /metrics` `{ name, meaning, formula, campaign }` | `formula` may hold measure keys from the pack, numbers, `+ - * /` and brackets: `(tasks - undelivered) / tasks` |
| `POST /metrics/check` `{ formula }` | checks a formula while someone types: `{ ok, uses, message }` |
| `POST /metrics/:id/decision` `{ decision: "approve | reject", note }` | national or state, never the proposer |

## Shares

| Call | Does |
|---|---|
| `POST /shares` `{ reportId, channel: "app", with: [{ role } or { person } or { everyone: true }], right?, note? }` | adds access, tells them in their inbox, returns the `link`. Sharing again is harmless: it never lowers a right (use `PUT /reports/:id/access` for that) |
| `POST /shares` `{ reportId, channel: "email", to: ["..."], format?, note? }` | sends now. `to` takes a person id, `role:district`, or an `example.org` / `example.com` address; anything else is refused. The people it reaches also get view access, see below |
| `POST /shares` with `channel: "sms"` or `"whatsapp"` | `422 CHANNEL_NOT_CONNECTED`, with a sentence to show: nothing is connected there. `POST /preview` still shows the exact message, with `connected: false`. `GET /options` has `channels: [{ key, label, connected, formats, notice }]` |
| `POST /preview` `{ reportId, channel, to?, note?, noteForPartners?, range? }` | the exact message without sending or saving anything. `422 NOT_IN_REPORT` or `NO_PART` when the report isn't about any place of that reader |
| `GET /people?reportId=&for=send\|schedule`, or `GET /people?audience=internal\|partner&for=...` for a report that isn't saved yet | who this person may send this report to, by name: `people: [{ id, name, line, label, role, roleLabel, area, inReport, why? }]`, `groups: [{ key, label, people }]`, `me`, and `selected: []`. Tick nobody in advance. `inReport: false`: the report isn't about their area, so they would be left out |
| `POST /runs/:runId/try-again` | after "Sent, but without the PDF": sends the same version again, only to the people whose file was missing |
| `GET /shares?reportId=` | what was shared, with whom, by whom, and how delivery went |
| `DELETE /shares/:id` | takes access back (`app` shares only). Owner only. The `id` is in `accessGiven`, `access.with` and `GET /shares` |

Sending the same thing to the same people again within a minute returns the first one with `duplicate: true`.

**How to show people when choosing.** Show `line`, as it is, from `GET /people` or `GET /options`: display name, role and place, such as "Ngozi (demo), National programme manager, Demo country". Two lines that would be the same get a number. `name` is null for demo roles and for people the reader may not send to. Never show a username, email or phone number, and don't save or log the name.

**Opening is noted.** `GET /reports/:id` and `GET /templates/:id` write `report.open` or `template.open` in the activity list: person, report, version and time, no figures. Once an hour for the same version. Being refused is noted too.

**Who has access, and who shared it.** On a report, `access.with` has `name` and `line` for each person, and `sharedBy: { id, label, name, line, at }` says who gave it to this reader (not on one's own report). `owner` has no name, only role and place. Names are for these uses only (docs/REPORT-SPEC.md, rule 2): never saved, sent to the AI, exported or put into a report. Names are looked up when asked, for signed-in people of the same tenant. Somebody who has left has `name: null`, and `line` is then their role. Emails always say the role.

**People who get a link.** When a signed-in person sends a report by hand, everyone else on the list gets the title, area, dates and a link. No figures and no file: those are read only when they sign in. Say so before sending: `POST /preview` with the whole `to` list gives `linksOnly: { count, people, text }`, and `text` is ready to show (null when nobody gets a link). `GET /people` has `gets: "link" | "report"` per person and `linkNote`. After sending, `gotLink` names them and `summary` says it. Repeating schedules are different: they send each reader their own figures and file. Don't offer a schedule as a way round this. An address outside the directory gives a signed-in sender `422 NOT_IN_DIRECTORY`.

**What a sending answers.** `share` (and each run of a schedule) has `summary`, ready to show: "Sent.", "Sent, but without the PDF.", "Waiting for data. ...". Also `runId`, `version`, `withoutFile: [{ id, label, why, canTryAgain }]`, `canTryAgain`, `leftOut: [{ id, label, why }]`, `waitingFor` and `deliveries`. Never show just "Sent" yourself.

**Formats.** Email takes `pdf` (the default), `docx`, `xlsx`, the other file types the role may make, or `link`. With `format: "link"` no file is attached: the message is the same, and the link shows each reader only what they may see. An outside address can't sign in, so it needs a file (`422 LINK_NEEDS_SIGN_IN`). WhatsApp takes `message` (short, with a link) or `pdf`; SMS always `line` (one line with a link).

**Several files in one email.** Send `formats: ["pdf", "docx", "xlsx", "link"]` instead of `format`, in `POST /shares`, `POST /preview`, `POST /schedules` and `PATCH /schedules/:id`. Email only. Each reader gets their own version of every file, all made from the same narrowed report. The link is in the message anyway. Files over 10 MB together are not attached: only the link goes, and the message says so. An Excel file with more than 20,000 rows is left out, also with a sentence, and the other files go. `deliveries[].attachment.files` lists `{ format, name, bytes, attached, why }`. `GET /options` says whether this is there: `sending: { together, maxMegabytes, excelRows, once, drafts }`. A schedule always answers with `formats`; `format` is the first of them. `POST /shares` and `POST /preview` also take `range: { from, to }`.

**A title partners will see.** Partners see the template's own title instead of a typed one everywhere: page, lists, email subject and text, file and file name ("Campaign report" when it came from no template). To keep it, ask the author ("Partners will see this title. Is it all right for them?") and send their answer as `titleForPartners: true` beside `spec` in `POST` or `PUT /reports`, `POST /reports/:id/copy` or `POST /export`. Never send it without asking. The answer holds for that title only: when the title changes, ask again. A mark inside `spec` alone is not taken. A title with a number gives `422 TITLE_HAS_NUMBER`.

**Section titles, asked together.** Partners see a typed section title only after a yes too; otherwise the name made from its question ("Treated by cycle"), the same in page, message and file. Titles from the catalogue, and parts marked `internalOnly: false`, are always shown. Ask once for the whole report: `POST /partner-titles` `{ spec }` (or `titlesToConfirm` in `GET /reports/:id` for its author) gives `{ question, titles: [{ title, instead }], notShown }`. Show the question with every title, then send the ones they agreed to as `titlesForPartners: ["...", "..."]` beside `spec` when saving, copying or exporting; `[]` means no. The list covers the report's title as well, so `titleForPartners` isn't needed with it. `titleForPartners: true` alone clears the report's title only.

A typed section title with a number in it is never shown to partners, not even in a part marked for them: it could be a count that is hidden from them. Dates, years and "Cycle 3" are fine, and so are the catalogue's own titles. Show `notShown` (`{ title, instead, why }`) next to the question. Such a title in `titlesForPartners` gives `422 TITLE_HAS_NUMBER`, with `title`.

**When a file can't be made:** `401 SIGN_IN_AGAIN` (the sign-in ran out), `503 DATA_UNAVAILABLE` (the data can't be reached, try again in a minute), `502 EXPORT_DOWN` (anything else). No file is ever sent with these. An email still goes, without the file and with the reason.

**The sender's own message** is `note` (at most 500 characters). If a partner is among the readers, `noteForPartners` must be there: `true` sends it to them too, `false` leaves it out for partners. Without it: `422 NOTE_FOR_PARTNERS`, with `confirm: "noteForPartners"`; ask the sender and send again.

**What a message says.** The subject and the first line name the report, its area and its dates, or "whole campaign". Then the main finding for that area and those dates, by the catalogue's own rules, one place to look at first, the sender's message, one link, and "Data up to" with date and hour. If only part of the data is in, the first line says so. A target of 0 or none is "No target set". On demand a report always goes, also with no records, and then says so.

**Links** look like `http://127.0.0.1:8518/r/<id>?v=2&place=Zemebodor/Belepim&as=district`. `v`: the version that was sent; pass it on as `?version=`. `place`: where to open, when that isn't the reader's usual place. `as`: demo people only; a signed-in person's link never says who they are. Old links on 8515 lead to the same page.

**Figures as they were sent.** Messages, shares and runs keep `figures: { campaign, area: "State/District" ("" is all), areas?: [several], from?, to?, asOf, readAt, share, done, target, first: { area, share } or null, version }`. `share` is null without a target; a partner's small counts are null. Compare them with today's to say what changed. Someone whose area doesn't hold that place doesn't get them.

**Words for partners.** Whatever isn't marked `internalOnly: false` is internal: part texts, notes and the subtitle are left out for partners on every path, and a part marked in any other way is left out whole.

**Emailing or scheduling gives view access.** So the link works, `POST /shares` with `email`, `POST /schedules` and a `PATCH /schedules/:id` that adds people let each person they reach open the report: view only, still limited to their own area and allowed measures. No separate access call is needed, and making one does no harm. The answer (`share` or `schedule`) says what happened:
- `accessGiven: [{ id, person, label, right, isNew }]`: `isNew: false` means they could open it already, and nothing changed.
- `noAccess`: outside addresses, which cannot open links.

It is in the audit trail as `report.grant`. If the owner takes access back, schedules skip that person, and only the owner can give it again (`403 ACCESS_TAKEN_BACK` for anyone else). Previews give no access.

## Schedules

| Call | Does |
|---|---|
| `GET /schedules?reportId=` | your schedules, each with `plain` ("Every day at 07:00, Lagos time"), `nextRunAt`, `lastRun`, `nextRuns` |
| `POST /schedules` | `{ reportId, name?, when, timezone?, channel: "email | sms | whatsapp", to, format?, note?, noteForPartners? }`. The time zone defaults to the campaign's |
| `POST /schedules/check` `{ when, reportId, timezone?, to? }` (send `to` as well, or the first date can be wrong) | `plain`, `startNote`, `ifNoRecords` (a sentence to show) and the next five times, while someone fills in the form |
| `PATCH /schedules/:id` `{ active?, name?, when?, to?, format?, channel?, note?, noteForPartners? }`, `DELETE /schedules/:id` | change, pause, remove |
| `POST /schedules/:id/test` `{ to?: "me" or "everyone" }` | runs it now; `me` is the default |
| `GET /schedules/:id/runs` | each run: `status: running | sent | partly_sent | failed | not_met | nothing_to_send | missed`, `reason`, `attempts`, `deliveries` |

`when` is one of:

```json
{ "type": "daily", "time": "07:00" }
{ "type": "weekly", "weekday": "monday", "time": "07:00" }
{ "type": "monthly", "monthDay": 5, "time": "07:00" }
{ "type": "monthly", "monthDay": "last", "time": "07:00" }
{ "type": "campaign_days", "time": "18:30" }
{ "type": "end_of_cycle", "time": "09:00" }
{ "type": "condition", "time": "07:00", "condition": { "measure": "target_achievement", "per": "facility", "op": "below", "value": 0.7 } }
```

`per` is `all`, `state`, `lga`, `ward`, `facility` or `community`. A schedule can hold a format per channel: `channels: [{ "channel": "email", "format": "link" }, { "channel": "whatsapp", "format": "pdf" }]` instead of `channel` and `format`. Only connected channels are taken, and today that is email. Answers always have `channels`, and `notConnected` names any that can't be used now.

**Once.** `when: { type: "once", date: "2026-12-24", time: "10:00", range?: { from, to } }` sends one time. Without `range` the report keeps its own dates; `{ last: 3 }` works too; partner versions cover the whole campaign. A time that has passed is `422 PASSED`; for other people the next day is the earliest (`422 STARTS_TOMORROW`), and the plan is refused rather than moved. After its run it has `finished: true`, and a change is `409 FINISHED`. It never runs again, also after a restart.

**Status and drafts.** Every schedule has `status`: `planned`, `sending`, `sent`, `partly_sent`, `not_sent`, `paused` or `stopped`. `POST /schedules` with `active: false` keeps a draft (`draft: true`): nothing is sent and nobody gets access until `PATCH` with `active: true`.

**First run for other people.** When a signed-in person makes a schedule that reaches anyone else, it starts on the next day at the earliest, both where the schedule runs and where the campaign is. The same wait starts again for everyone when they change when it is sent or its condition, or switch it on again. When they only add a reader, just that reader waits until the next day; the others get theirs as before. `startNote` is the sentence to show, with the date (null when there is no wait). If it would end before that day: `422 STARTS_TOMORROW`. Schedules for yourself, and those nobody changes, don't wait.

A `monthDay` of 29 to 31 means the last day in a shorter month.

Every kind also takes:
- `endsOn: "2027-01-04"`, the last day. Without it, the last campaign day, which is also the latest allowed.
- `range: { "last": 3 }`: the last 3 days with data, worked out at each run; the message gives the real dates. Without it, the report's own dates.
- For a partner version `range` is ignored and `plain` says so: partners' figures have no days, so everything in it covers the whole campaign (a cycle still works). The dates in the report's own questions are ignored too, for everybody who opens that version, and `notes` holds "Figures in a partner version cover the whole campaign, not single days." With `type: "condition"` it is `422 NO_DAYS_FOR_PARTNERS`, because an alert would watch other figures than it says.
- Deleting a report deletes its schedules.
- `waitUntil: "22:00"` (that is the default), later on the same day than `time`.
- `ifNoNewData: "short_note"`: a short note when nothing new has arrived.

**No data, no report.** Before each scheduled sending the reader's area must have records for the chosen dates. If not, the owner is told once ("No records yet for 23 July 2026 from Belepim; last data 22 July 2026, 18:10"), and it is tried again every hour until `waitUntil`. Then only that note goes out, without a file, and nothing to partners. Other readers aren't held up. Trying a schedule out is on demand, so it always goes.

An alert says "No records yet from ..." for places with a target and no records. That is separate from its condition: such a place never counts as "below". `GET /options` gives ready-made `conditions` in plain words; `available: false` ones say what data they need. A condition sends when an area **newly** meets it, not every day it stays true. Areas with under 30 records are never judged.

## Inbox and audit

| Call | Gives |
|---|---|
| `GET /inbox` | what this role would have received: `messages: [{ id, channel, simulated, status, statusLabel, at, subject, text, html, report, link, openInTestInbox }]` |
| `GET /reports/:id/history` | what happened to a report, newest first, only for its owner and people who may edit it (`403 VIEW_ONLY` for viewers): `entries: [{ at, what: "made|changed|planned|stopped|sent|shared", plain, version, by: { name, line }, people?, simulated? }]`. `plain` follows the name: "sent it to 3 people". People it went to are only counted, and downloads aren't listed, as they would name them. `note` is there when older entries are left out |
| `GET /audit?action=&reportId=&person=&role=&outcome=&from=&to=&limit=&before=` | `entries: [{ id, at, person, role, action, outcome: "done|refused|failed", report, detail, plain }]`, newest first. National and analyst see all; state sees its own area; others see their own actions and those on reports they own |

Each entry has `source`: `share` for ours, `bridge` for the bridge to Superset, whose actions start with `bridge.`.

It also has `app`: the program that asked. Send `X-App: <short name>` with every request (`console`, `chat`, `v1`, ...; a server that passes requests on sends its own name). Without it the entry says `no name, node` or `no name, Mozilla`. `null` means a schedule ran by itself, the entry came through `/audit/entries`, or it is older than this field. It is what the program says of itself: good for finding where a template came from, never used for rights.

`POST /audit/entries` is for two of our own programs, each with its own key: the bridge, and the AI chat. The chat sends what it allowed (`outcome: "done"`) and what it refused. When it then saves, shares or schedules through this service, that is logged as its own entry; the chat's reads "asked in the AI chat to share", so nothing looks done twice. Its actions are "save from chat", "template from chat", "download from chat", "share from chat" and "schedule from chat"; its `detail` holds only `policy`, `to`, `channel` and `reason`, never the question. For the bridge: from this machine, with `Authorization: Service <key>` from a private file. One entry: `{ id, at, tenant, person: "HCMDEMO.national", role, simulated, action, outcome: "done | refused", report, format, detail }`. `action` is "draft from Superset", "file from draft", "draft from file", "publish to Superset" or "translate" (with `from` and `to` in `detail`). `201` when written, `200` with `alreadyHere: true` when that id was there, `422 ENTRY` for unknown fields, values or sizes. Only a refusal may leave out tenant, person, role or `simulated`. An entry marked `simulated` is filed with the demo people.

Nothing can change or delete an audit entry through the API or the database file's normal use.

## Not real

Demo roles, people, places and each campaign's last round are made up. Email goes only to the test inbox at `http://127.0.0.1:8516`. WhatsApp and SMS are never sent. Data is synthetic and stops on 31 August 2026.

## Whom somebody may know of

`GET /options` and every id somebody types follow one rule. National: everyone of their tenant. Partner: themselves and whoever shared something with them that they can still open. Everybody else: themselves and those they may send to or share with. An id that isn't on the list gets `422 UNKNOWN_PERSON`, in the same words as an id that doesn't exist. Shares and schedules that are there already stay as they are.

## Figures of a partner version

Every figure in a partner version, also in a sentence, an alert or kept with a sent message, is what a partner may see. National and state are asked at `/api/campaign_partner`; there is no other way in when that address says no (`403 NO_PARTNER_FIGURES`). A figure that is kept back reads "Not shown to partners", never 0 and never "No records". One of our own people who receives a partner version sees their own figures, and their file is an internal one.

**What they cover.** Partners' figures have no days, so dates in the report are dropped. `POST /scope` and `GET /reports/:id?scoped=1` (in `scoped`) say so in `covers`: `{ what: "campaign" | "cycle", cycles: ["Cycle 3"], from, to, text: "whole campaign, 2 July to 31 August 2026", instead: { from, to } | null }`. Show `text`, never the report's own dates. `from` and `to` are the campaign's or the cycles' own days, both included, or null where the catalogue has none. `instead` is the range the report asked for. `covers` is null when it isn't a partner version. Emails, SMS, WhatsApp and files say the same, and a title that names certain days isn't shown over such figures.

## The emails somebody got

Only a signed-in person's own. An email counts as theirs when this service sent it to their account and it lies in the mail server with their address as its only recipient. Somebody else's id and an unknown one get the same `404`.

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
