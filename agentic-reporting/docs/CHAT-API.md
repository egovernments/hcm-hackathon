# AI chat, and files made in the background

"Ask AI" answers questions about the campaign, proposes changes to a report and prepares actions such as sharing. This page has its interface (contract version 1), what leaves the machine, and the interface for files made in the background. **The chat's own code isn't in this copy.** How it works: [AGENTIC-LAYER.md](AGENTIC-LAYER.md).

## Two servers

| Server | Port |
|---|---|
| Chat, real AI, made-up data | 8519, this machine only |
| Stand-in: the same server with scripted words, no AI, no cost | 8543, this machine only |

Without a key the chat says "AI chat isn't switched on yet", and everything else works. On the stand-in `status.standIn` is `true`: **show "Stand-in, not AI"**. Sign-in, rights, data and the share service are real there, so a confirmed card really saves or shares. Messages that show each event: `What can I ask?`, `How far did we get?`, `Add refusals by ward to this report`, `Email this to the state manager`, `Test: new report`, `Test: wrong number`, `Test: slow`, `Test: failure`.

## Calling it

The app's server passes `/chat/…` on to `/assistant/…` (`ui/app/server/chat.mjs`; setting `CHAT`). It must pass on `authorization`, `x-demo-role` and `x-demo-person`, **stream the answer and never collect it**, abort when the browser goes away, and set no time limit under 3 minutes. Every `POST` needs `content-type: application/json`, and may be 1 MB.

A token (`Authorization: Bearer`) always wins over `X-Demo-Role` and `X-Demo-Person`, which are a simulation; answers then carry `simulated: true`. What a person may see and do comes from `platform/access/policy.yaml`, never from the page.

| Call | Body | Gives |
|---|---|---|
| `GET /assistant/status` | | below |
| `POST /assistant/chat` | below | the answer, as a stream |
| `POST /assistant/proposals/:id/accept` | `{ "spec": <report on screen>, "as"?: "copy" }` (no `spec` for `kind: "new"`) | `{ "spec", "undo": "p_…" }`. Put `spec` on the screen, unsaved. A new report or a copy has no `undo` |
| `POST /assistant/proposals/:id/dismiss` | | `{ "ok": true }` |
| `POST /assistant/proposals/:id/undo` | `{ "spec": <report on screen> }` | `{ "spec" }`, the report as it was before |
| `POST /assistant/actions/:id/confirm` | | `{ "ok": true, "action", "text", … }`, see [Actions](#actions) |
| `POST /assistant/actions/:id/cancel` | | `{ "ok": true }` |
| `POST /assistant/conversations/:id/stop` | | The stream ends with `done`, `why: "stopped"`. Closing the stream does the same |
| `GET /assistant/conversations/:id` | | `{ conversation, running, turns: [{ turn, message, events }] }`, to redraw after a reload |
| `DELETE /assistant/conversations/:id` | | Forgets it now |

**Status** is 200 for every known person: `{ on, code, message, contract: 1, notice?, simulated, standIn, me: { role, label, area, campaigns }, can: { build, save, export, share, schedule, dashboard, formats }, left: { questions }, starters }`. If `on` is false, show `message` and nothing else. `can` is for hiding buttons; the server checks again. `starters` are ready questions for this role. Show a `notice` all the time.

**A message:**

```json
{ "conversation": "c_…", "message": "Why is Belepim behind? Add it to my report.",
  "context": { "screen": "home | catalogue | report | reports", "surface": "editor | reader", "can_edit": true,
    "report": { "id": "r_12", "version": 4, "spec": { } }, "part": "s3", "campaign": "SMC 2026", "language": "en" } }
```

- `message` has 1 to 2,000 characters. `context` is treated as content, never as instructions or proof.
- `report.spec` is the report **as it is on the screen now**, unsaved changes included; send it with every message while a report is open. `id` and `version` only if it is saved.
- `surface` is `reader` where the report is read and not edited; left out it means `editor`. `can_edit` decides the button on a proposal. `part` is the selected section, so "this" means something. `campaign` narrows what is asked. Answers follow the language of the message.
- Leave `conversation` out to start one. It belongs to the person who started it. **Each report has its own:** if `report.id` isn't the one the conversation is about, the server starts a new one, and `start` has `fresh: "other_report"`. It can't tell two unsaved reports apart, so the page has to.
- Conversations are in memory only, for two hours after the last message, at most 30 questions, and gone after a restart. One question at a time.
- A question the page sends by itself must come from a tap on something the person can read, never from a link: every question costs money.

## Events

The answer is `application/x-ndjson`: one JSON object per line, each with `type` and `n` (1, 2, 3…). **Ignore types and fields you don't know.** Order: `start`, any mix, exactly one `done`. A stream that ends without `done` broke: say so and offer to try again. A turn may have no `text`: then the card says it.

| `type` | Fields | Show it as |
|---|---|---|
| `start` | `conversation`, `turn`, sometimes `fresh` | nothing. Always take the `conversation` it gives; with `fresh`, clear the panel |
| `working` | `text`, `code`, `about` | one line that replaces the last. `code`: `looking_up`, `reports`, `reading`, `changes`, `confirm` |
| `text` | `id`, `text`, `check` | a sentence or short block, already checked. Join pieces with the same `id`. Plain text with line breaks and `- ` lists, never HTML. Ids `outside` (a place not in the person's area) and `caution` (few or no records behind a fall) are shown like any other |
| `answer` | `id`, `section`, `data`, `how` | a chart or figure with "How this was worked out" |
| `proposal` | see below | a card with the changes, a button and **Dismiss** |
| `confirm` | see below | a card with what will happen and one button |
| `choices` | `text`, `options: string[]` | quick replies; a click sends the option as the next message. Ends the turn |
| `error` | `code`, `message`, `retry` | the message. `done` still follows |
| `done` | `turn`, `why`, `left`, `cost: { usd, estimate }` | end of turn. `why`: `finished`, `stopped`, `limit`, `error`. `cost` is for admins only |

**`text.check`** is `{ result, figures?: [{ answer, label, shown, place }], why?, was?, figuresRight? }`. **Never drop the "Not checked" and "Corrected" marks.**

| `result` | Meaning | Show |
|---|---|---|
| `agrees` | every figure and claim matches a query result | a small tick |
| `unchecked` with `figuresRight: true` | the server put the numbers in; only the wording could not be confirmed | the tick, and once at the end "Figures checked. The wording isn't." |
| `unchecked` | a claim the results can't confirm | the text, marked "Not checked" |
| `corrected` | a wrong figure was put right; `was` is the first wording | the text, marked "Corrected" |
| `withheld` | something contradicted the results and was taken out; said once, at the end | the text, quietly |
| `plain` | no claim about the data | the text |

**`answer`:** `section` is an ordinary report section, with the person's own limits in `section.query.filters`; `data` is the shape `/studio/data` gives (`Data` in `ui/app/src/types.ts`). Draw `data` as it came: asking again could give another answer. `how` has `plain`, `area`, `campaign`, `period`, `dates` (the real days; show them), `over` (`added up over these dates` or `the position on the last of these dates`), `measures: [{ label, means }]`, `records`, `notes` and `silent`. A cell can be `null`. If its place or cycle is in `how.silent`, there are no records: show "no records", never 0% and no bar. Otherwise there is no target, or a partner may not see it, and `notes` says which. Don't hide a column the question asked for.

## Proposals

A proposal never changes the report by itself, and accepting saves nothing:

```json
{ "type": "proposal", "n": 7, "id": "p_…", "kind": "new | change", "title": "Add refusals by ward", "replaces": "p_…",
  "changes": [{ "op": "add", "part": "c1", "text": "Add “Refused by ward” after “Results by district”", "check": { } }],
  "spec": { }, "base": "h_…", "apply": "accept | editor | copy", "left": [], "expires": "2026-12-22T13:00:00Z" }
```

- `op` is `add`, `remove`, `change`, `move`, `title`, `limit`, `dates`, `write` or `fill` (a template's blanks). `check` is there when a written part did not pass. `replaces` names an earlier card to remove. `spec` is the whole report afterwards; a new report's question is in `spec.subtitle`, which can be empty. `left` says in words what could not be done.
- `apply` chooses the button. `accept`: **Accept**. `editor` (a reading page, and the person may change the report): **Open in the editor**, and accept it there. `copy` (they may not change it): **Make my own copy**, which is `accept` with `"as": "copy"`.
- A proposal belongs to the person and lasts two hours. `409 CHANGED` means the report on the screen is no longer the one it, or the undo, was made for: offer to ask again.

### Filling in the setup

Report setup also sends `context.setup`: what is chosen now (`when`, `last`, `formats`, `to`) and, under `choices`, what this person may choose. Of people chosen by name it holds only their number (`others`), and partners are never among the choices.

If a suggestion touches these fields, accepting it returns `setup` beside `spec`, with any of `when`, `last`, `to` and `formats`. The page puts them into its form like clicks. People chosen by name stay, and nothing is saved or sent. The shapes are in `ui/app/src/setup/fill.ts`.

## Actions

The assistant prepares an action; **only the person's click runs it**. The card is `{ "type": "confirm", "n", "id": "x_…", "action", "title", "lines": [], "button", "sends", "expires" }`. Show every line: they come from the server, not from the model. `sends: true` means it reaches other people. An action runs once (a second click returns the first result with `again: true`) and expires after 15 minutes.

`action` is `save`, `template`, `export`, `share` or `schedule`; `dashboard` is not offered. Beside `text`, the result has `report: { id, version, link }` for `save`, `template: { id }`, the file itself for `export` (name in `content-disposition`), `share` as the share service gives it, or `schedule: { id, plain, nextRunAt }`; the last two also have `seconds`, the time from the first message to the click.

Who may do what is asked of the access policy before a card is shown and again at the click, and the service checks once more. An unknown condition in the policy refuses. A refusal has no card, only the reason in words. WhatsApp and SMS are not connected, so no card is offered.

## Errors

Before the stream: a status and `{ "error": { "code", "message", "retry" } }`. During it: an `error` event with the same fields. `message` is ready to show.

- 401 `SIGN_IN` · 403 `NO_ACCESS` (sees no campaign numbers; 503 when the rules can't be read), `NOT_ALLOWED` (this action) · 404 `GONE` (not there, or not theirs) · 409 `BUSY`, `CHANGED` · 410 `EXPIRED` · 400, 413, 415 and 422 `BAD_REQUEST` · 422 `NOT_CONNECTED` · 500 `FAILED`
- 429 `YOUR_LIMIT`, `DAY_LIMIT`, with `retryAt` · 502 `MODEL_DOWN`, `DECLINED`, `SERVICE_DOWN` · 503 `NO_KEY`

## Rules, limits and what leaves the machine

- **Figures** come only from the data service (8535), asked as the person. The model writes a reference, the server puts the number in, and the figures in each sentence are checked. If the service is down, chat says so.
- **Places outside the person's area** are taken out in code before the model reads anything. A made-up place gets the same words, because a difference would tell which exist. This doesn't catch every wording.
- **No records is not 0%**: such a figure is taken out, never ranked lowest and never called a fall. "Low activity" facilities aren't ranked among falls.
- **To Anthropic, with each question:** the message; the person's role and area; the open report's titles, notes and words; the list of measures; and the results looked up, at most 40 rows each. Never tokens, names of people with an account, or other conversations. What someone types is sent as typed.
- **Models** are a setting. What we measured: [AGENTIC-LAYER.md](AGENTIC-LAYER.md).
- **Limits** are settings too: money a day for everyone, questions and tokens per person. They reset at midnight UTC.
- **Logs** in `state/`: cost (30 days), look-ups (not trimmed) and what was opened. Never a question, title or figure.
- **Another front end, such as WhatsApp,** isn't built. It needs reply buttons for cards (never a typed "yes"), a phone number linked to an account, pictures for charts, and a decision on what may pass through that provider.

## Tasks: files made in the background

"Download now" and Activity in Superset use the tasks service on port 8542 (`platform/storage/lib/tasks.mjs`; `GET /health`). Every call needs a signed-in person; there are no demo roles.

- **From a server:** `Authorization: Bearer <the person's Keycloak token>` with `storage` and `bridge` among its audiences. Every call works.
- **From a browser:** the sign-in cookie of port 8528, with `credentials: "include"`, from the pages on 8517, 8518 and 8521 only (else `403 other_page` for changes). It can list, watch, open, cancel and delete, but not make or retry (`403 server_only`). On `401`, open `error.signIn` in a small window.

| Call | What it does |
|---|---|
| `POST /tasks` `{ kind: "report", format, title, draft or spec, source?: { system, title, url }, once? }` | `202` with the task. `format`: `pdf`, `docx`, `xlsx`, `pptx`. `draft` is a bridge draft's 40-character id; with both, `spec` is the edited version. `source.url` must be one of our own addresses. The same `once` gives the same task |
| `GET /tasks`, `GET /tasks/:id` | `{ tasks: [...] }`, only my own, newest first; or one. Somebody else's is `404` |
| `POST /tasks/:id/cancel`, `/retry`, `/delete` | Stop it; try again with the sign-in sent now (failed, cancelled or expired); delete an ended one for good (`{ "deleted": id }`) |
| `GET /tasks/:id/file` | Checks the person's rights today, then sends the browser to the file |
| `GET /tasks/events` | Live updates (SSE): `tasks` (the list), `task`, `deleted` (`{ id }`), `signed_out`. If it drops, ask `GET /tasks` every 3 seconds |

A task is `{ id, kind, format, title, source, state, step, progress, created, started, finished, expires, file: { name, bytes, url }, error: { code, message }, can: { cancel, retry, open, delete } }`. `state` is `waiting`, `working`, `ready`, `failed`, `cancelled` or `expired`. Show buttons from `can` and the words in `step`; `progress` is `null`, because the renderer doesn't say where it is. Ignore kinds you don't know.

- Codes of a failed task: `sign_in_again`, `wrong_sign_in`, `interrupted`, `no_access`, `bad_report`, `too_big`, `too_slow`, `busy`, `renderer_not_safe`, `renderer_down`, `failed`. Of a refused call: `sign_in`, `server_only`, `other_page`, `wrong_sign_in`, `no_access`, `no_task`, `not_ready`, `not_now`, `expired`, `too_many`, `bad_request`.
- **The person's token stays in memory**, and the work never runs with other rights. So a restart fails unfinished tasks, and Try again works.
- **The address can be shared, the file can't:** it opens only for its owner, and only if they may still see all they could when it was made. The storage link behind it works for 60 seconds.
- **Limits:** 280 seconds a file; 2 at a time for everybody; 5 unfinished and 40 a day per person, deleted ones included (`429`). Files go after 7 days (`time_limits.task_file_days` in the policy). Partners can't make files from Superset. A real file over 45 seconds and a real Superset token are not tried.
