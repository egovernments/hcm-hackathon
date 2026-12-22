# Chat API

For whoever builds the chat panel. Contract version 1, updated 2026-12-22 13:00. Owner: lenspack. [What changed](#changes)

The chat runs on `http://127.0.0.1:8519` (real AI, made-up data). Since 13:56 on 22 December it answers on this machine only, so call it from your server, and keep the address a setting. Without a working key it answers "AI chat isn't switched on yet" and everything else goes on. To build without the AI, see [Without a key](#without-a-key).

## The short version

1. `GET /assistant/status` says whether chat is on. If it isn't, show `message` and nothing else.
2. `POST /assistant/chat` sends one message and streams typed events, one JSON object per line.
3. A **proposal** changes the open report only when the person accepts it.
4. An **action** (save, export, share, schedule, open a dashboard) runs only when the person clicks to confirm it.
5. The panel sends who is asking the same way as every other request. The page's own idea of role or area is never trusted.

## Through your own server

Call it through the app's server, as with the other services. Pass on `authorization`, `x-demo-role` and `x-demo-person`. **Stream the answer; don't collect it first.** Your current `proxy()` waits for the whole body (`arrayBuffer()`), so chat needs its own route, for example:

```js
const up = await fetch(LENS + "/assistant/chat", { method: "POST", headers, body: req, duplex: "half", signal });
res.writeHead(up.status, { "content-type": up.headers.get("content-type"), "cache-control": "no-store" });
await pipeline(Readable.fromWeb(up.body), res);
```

Abort `signal` when the browser goes away. No time limit under 3 minutes.

## Who is asking

| Header | Meaning |
|---|---|
| `Authorization: Bearer <token>` | A real sign-in. Role, areas, campaigns and tenant come from its claims |
| `X-Demo-Role`, `X-Demo-Person` | The made-up people in the menu. A simulation that protects nothing; answers carry `simulated: true` |

A token always wins. What the person may see and do comes from `platform/access/policy.yaml`.

## `GET /assistant/status`

```json
{ "on": false, "code": "NO_KEY", "message": "AI chat isn't switched on yet.", "contract": 1,
  "simulated": true, "standIn": false,
  "me": { "role": "district", "label": "District data officer", "area": "Belepim, Zemebodor", "campaigns": ["SMC 2026"] },
  "can": { "build": true, "save": true, "export": true, "share": true, "schedule": true, "dashboard": false },
  "left": { "questions": 40 }, "starters": ["What can I ask?", "Did we reach our target?"] }
```

Always 200 for a known person. `can` is for hiding buttons; the server checks again. `starters` are ready questions for this role. If there is a `notice`, show it on the panel all the time.

## `POST /assistant/chat`

```json
{
  "conversation": "c_…",
  "message": "Why is Belepim behind? Add it to my report.",
  "context": {
    "screen": "home | catalogue | report | reports",
    "surface": "editor | reader",
    "can_edit": true,
    "report": { "id": "r_12", "version": 4, "spec": { } },
    "part": "s3",
    "campaign": "SMC 2026",
    "language": "en"
  }
}
```

| Field | Notes |
|---|---|
| `conversation` | Leave out to start one. The `start` event gives the id. A conversation belongs to the person who started it; anyone else gets 404 |
| `message` | 1 to 2,000 characters |
| `context.report.spec` | The report **as it is on the screen now**, unsaved changes included. Send it with every message while a report is open. `id` and `version` only if it is saved |
| `context.surface` | `reader` on a page where the report is read and not edited. Left out: `editor` |
| `context.can_edit` | Whether this person may change this report. Decides the button on a proposal; the share service still decides what they may save |
| `context.part` | The section the person has selected, so "this" means something |
| `context.campaign` | The campaign in the picker. Narrows what is asked; it can't widen what the person may see |
| `context.language` | Of the page. Answers follow the language of the message |

Everything in `context` is treated as content, not as instructions or proof of anything.

The answer is `200` with `application/x-ndjson`, or a normal error before the stream starts (see [Errors](#errors)). One question at a time per conversation; a second one gets `409 BUSY`.

### Opening the panel with a question

There is no call for this: open the panel and send the question as its first message, as if the person had typed it. The panel should take:

```ts
openChat({ ask?: string, part?: string, report?: { id?, version?, spec }, surface: "editor" | "reader", canEdit: boolean })
```

- With `ask`, send it at once, show it as the person's own message, and start a new conversation for it.
- `ask` must come from a tap on something the person can read, such as "Why is Belozu low?" beside a chart. Don't send text taken from a link or a page address without a tap: every question costs money and counts against their limit.
- With `part`, "this" means that part.

### One conversation for each report

**Start a new conversation whenever another report is opened, in the editor and on the reading page.** Keep the conversation id beside the report's id, not one for each person. Going back to a report within two hours may go on with its conversation.

The server guards this for saved reports: if `context.report.id` isn't the report the conversation is about, it starts a new one. `start` then has a new `conversation` and `fresh: "other_report"`: clear the panel and use the new id. It can't tell two unsaved reports apart, so the page has to.

### Events

Every event has `type` and `n` (1, 2, 3…). **Ignore types and fields you don't know.** Order: `start`, then any mix, then exactly one `done`. If the stream ends with no `done`, the connection broke: say so and offer to try again.

| `type` | Fields | Show it as |
|---|---|---|
| `start` | `conversation`, `turn`, sometimes `fresh` | nothing. Always take the `conversation` it gives |
| `working` | `text`, `code`, `about` | one line that replaces the last: "Looking up: Refusals by ward". It is in the language of the message. `code` (`looking_up`, `reports`, `reading`, `changes`, `confirm`) is for your own wording |
| `text` | `id`, `text`, `check` | a sentence or short block, already checked. See below |
| `answer` | `id`, `section`, `data`, `how` | a chart or figure with "How this was worked out" |
| `proposal` | see [Proposals](#proposals-changing-a-report) | a card with the changes, **Accept** and **Dismiss** |
| `confirm` | see [Actions](#actions-a-click-to-confirm) | a card with what will happen and one button |
| `choices` | `text`, `options: string[]` | quick replies. A click sends the option as the next message. The turn ends with it |
| `error` | `code`, `message`, `retry` | the message. `done` still follows |
| `done` | `turn`, `why`, `left`, `cost` | end of turn. `why`: `finished`, `stopped`, `limit`, `error` |

**Empty figures.** A cell in `answer.data.rows` can be `null`. If its place or cycle is named in `answer.how.silent`, there are no records there: show "no records" or an empty cell, never 0%, and no bar or point. Otherwise there is no target, or a partner may not see it; `answer.how.notes` says which.

A text with the id `outside` says that a place asked about is not in the person's area. Show it like any other text. So does one with the id `caution`: it stands under a fall, a loss or a drop-off that rests partly on missing or very few records ("Wexavek includes Fliezu Primary Health Centre, which sent no records in cycle 3…").

`cost` is `{ "usd": 0.012, "estimate": true }`, for admins and testing. Don't show it to everyone.

A turn that ends in a proposal, a card or choices may have no `text` at all. That is not an error: the card says it.

**text.** Text arrives in whole sentences, not letters, because each is checked against the figures first. Pieces with the same `id` belong to one message: join them in order. `text` is plain text with line breaks and `- ` lists. Never render it as HTML.

```json
{ "type": "text", "n": 5, "id": "m1", "text": "Belepim reached 57.8% of its target. ",
  "check": { "result": "agrees", "figures": [{ "answer": "a1", "label": "Target achievement", "shown": "57.8%", "place": "Belepim" }] } }
```

| `check.result` | Meaning | Show |
|---|---|---|
| `agrees` | Every figure and claim in it matches a query result | a small tick; `figures` say which |
| `unchecked` with `figuresRight: true` | The numbers were put in from the results by the server and belong to the place and dates named. Only the wording could not be confirmed: French, say, or "stands out" | the tick, and one quiet note at the end of the answer: "Figures checked. The wording isn't." |
| `unchecked` | It makes a claim the results can't confirm. `why` says so | the text, marked "Not checked" |
| `corrected` | A figure was wrong and has been put right. `was` is the first wording | the text, marked "Corrected" |
| `withheld` | Something contradicted the results and was taken out. `text` says so once, at the end of the answer; `why` explains | the text, quietly |
| `plain` | No claim about the data | the text |

**Never drop the "Not checked" and "Corrected" marks, and never show `unchecked` without `figuresRight` as checked.**

**answer.**

```json
{ "type": "answer", "n": 4, "id": "a1",
  "section": { "id": "a1", "title": "Target achievement by ward", "show": "bar", "query": { "kind": "breakdown", "measure": "target_achievement", "dimension": "ward", "limit": 10 } },
  "data": { "ok": true, "columns": [], "rows": [], "readAt": "…", "now": "2026-09-01T00:00:00Z", "truncated": false },
  "how": { "plain": "Treated ÷ target, for each ward", "area": "Belepim, Zemebodor", "campaign": "SMC 2026", "period": "The whole campaign",
    "dates": "2 to 6 July 2026; 30 July to 3 August 2026", "over": "added up over these dates",
    "measures": [{ "label": "Target achievement", "means": "Treated / target." }], "records": 1240, "notes": [] } }
```

`section` is an ordinary report section, and `data` is the shape `/studio/data` gives (`Data` in `ui/app/src/types.ts`), so your existing charts can draw it. The person's own limits are already in `section.query.filters`. Draw `data` as it came: asking again could give a different answer.

- `how.dates` are the real days the figures are from. Show them on the card. `how.over` is `added up over these dates` or `the position on the last of these dates` (stock, "so far").
- `how.measures` has each measure's meaning, for one tap.
- **Don't hide a column the question asked for.** If a table is too wide, keep the first column, every column with role `measure`, and every value of `query.by`; hide `count` first. The first test hid cycle 3 of "cycle 1 against cycle 3" behind "Show 2 more columns".

## Proposals: changing a report

The report never changes by itself.

```json
{ "type": "proposal", "n": 7, "id": "p_…", "kind": "change", "title": "Add refusals by ward, remove the map",
  "changes": [
    { "op": "add", "part": "c1", "text": "Add “Refused by ward” after “Results by district”" },
    { "op": "remove", "part": "s4", "text": "Remove “Where: target achievement”" }],
  "spec": { }, "base": "h_…", "apply": "accept", "left": [], "expires": "2026-12-22T13:00:00Z" }
```

`kind` is `new` (a report to open) or `change`. `op` is `add`, `remove`, `change`, `move`, `title`, `limit`, `dates`, `write` or `fill` (what went into a template's blanks: area, dates, "below 80%"). If `replaces` is there, this proposal takes the place of that earlier one: remove the earlier card. `spec` is the whole report afterwards, for a preview. A written part that did not pass its check has `check` on its change, with the same results as text. `left` lists what could not be done, in plain words.

`apply` says which button to show in place of **Accept**:

| `apply` | When | Button | What it does |
|---|---|---|---|
| `accept` | In the editor, or a new report | **Accept** | As below |
| `editor` | On a reading page, and the person may change the report | **Open in the editor** | Open the editor on this report with the proposal's id, show the proposal there, and accept it there with the report on that screen |
| `copy` | The person may not change the report | **Make my own copy** | `accept` with `"as": "copy"`. Gives their own unsaved report, "Copy of …", with the change in it and no `id`. The report they were reading stays as it is |

A proposal belongs to the person and lasts two hours, so it can move from the reading page to the editor.

| Call | Body | Gives |
|---|---|---|
| `POST /assistant/proposals/:id/accept` | `{ "spec": <report on screen>, "as"?: "copy" }` (leave `spec` out for `kind: "new"`) | `{ "spec", "undo": "p_…" }`. Put `spec` on the screen, unsaved |
| `POST /assistant/proposals/:id/dismiss` | | `{ "ok": true }`. `404 GONE` for an id that is not theirs or not there |
| `POST /assistant/proposals/:id/undo` | `{ "spec": <report on screen> }` | `{ "spec" }`, the report as it was before |

`409 CHANGED` means the report on the screen is no longer the one the proposal (or the undo) was made for. Say so, and offer to ask again. If your editor has its own undo, treat an accepted proposal as one step in it; you then don't need the undo call. Accepting saves nothing.

## Actions: a click to confirm

The assistant can prepare an action. **Only the person's click runs it.** The assistant has no way to press the button.

```json
{ "type": "confirm", "n": 9, "id": "x_…", "action": "share",
  "title": "Share “Belepim daily report”?", "lines": ["By email to Zemebodor state manager", "As a PDF", "They can open it, limited to their own area"],
  "button": "Share", "sends": true, "expires": "2026-12-22T12:15:00Z" }
```

**Who may do what is decided in one place**, from `platform/access/policy.yaml` and never from the prompt: whether this person may do it, for these recipients, with this report and format. It is asked before a card is offered and again at the click, and the service checks once more. A refusal has no card; the answer gives the reason in plain words. WhatsApp and SMS are not connected, so no card is offered for them.

`action` is `save`, `template`, `export`, `share` or `schedule`. `dashboard` is not offered yet. `sends: true` means it reaches other people. Show every line: they come from the server, not from the model's words.

| Call | Gives |
|---|---|
| `POST /assistant/actions/:id/confirm` | `{ "ok": true, "action", "text", … }`. See below |
| `POST /assistant/actions/:id/cancel` | `{ "ok": true }`. `404 GONE` for an id that is not theirs or not there |

An action runs once; a second click returns the first result with `again: true`. It expires after 15 minutes (`410 EXPIRED`). The result has `text` to show, and:

| `action` | Also |
|---|---|
| `save` | `report: { id, version, link }` |
| `template` | `template: { id }`. The card's lines say what was left open |
| `export` | The file itself, not JSON (`content-disposition` has the name) |
| `share` | `share` as the share service gives it; `simulated: true` for WhatsApp and SMS |
| `schedule` | `schedule: { id, plain, nextRunAt }` |

`share` and `schedule` also have `seconds`: the time from the first message to the click.

## Another front end, such as WhatsApp

Not built. The contract mostly fits; four things would stand in the way:

1. **Cards need a click.** The adapter would send the card's `lines` and a reply button, and call `confirm` when that button's own id comes back, never when somebody types "yes".
2. **Sign-in.** A phone number is not a sign-in. The number has to be linked to an account once, in the app, and the adapter must send that person's token.
3. **Charts and long tables.** `data` is for drawing. The adapter would send a picture, or the first five rows and a link.
4. **The open report.** `context.report.spec` comes from the page. The adapter would have to fetch a saved report and send it. Marks need words there too: "not checked" after the sentence.

Answers would also pass through that provider, so what may be sent needs its own decision.

## Stop, reload, forget

| Call | Does |
|---|---|
| `POST /assistant/conversations/:id/stop` | Stops the current answer. The stream ends with `done`, `why: "stopped"`. What was shown stays. Closing the stream does the same |
| `GET /assistant/conversations/:id` | `{ conversation, turns: [{ turn, message, events }] }`, to redraw after a reload |
| `DELETE /assistant/conversations/:id` | Forgets it now |

Conversations are kept in memory only, for two hours after the last message, and are gone after a restart. `404 GONE` then: start a new one.

## Errors

Before the stream: a status and `{ "error": { "code", "message", "retry" } }`. During it: an `error` event with the same fields. `message` is plain language, ready to show.

| Status | `code` | When |
|---|---|---|
| 503 | `NO_KEY` | "AI chat isn't switched on yet." Everything else works |
| 401 | `SIGN_IN` | No person, or a token that can't be checked |
| 403 | `NO_ACCESS` | This person sees no campaign numbers |
| 404 | `GONE` | Conversation, proposal or action not there, or not theirs |
| 409 | `BUSY`, `CHANGED` | Still answering; the report has changed |
| 410 | `EXPIRED` | The action is too old |
| 422 | `BAD_REQUEST` | Something in the request is wrong |
| 429 | `YOUR_LIMIT`, `DAY_LIMIT` | This person's, or everyone's, limit for today. `retryAt` says when it opens |
| 502 | `MODEL_DOWN`, `DECLINED`, `SERVICE_DOWN` | The AI service or another service failed, or the AI declined |

## Without a key

`http://127.0.0.1:8543` (this machine only; service `hack-chat-standin`) is the same server with a scripted stand-in instead of the AI. It really queries the data, checks claims, and makes proposals and actions, but its words are written in advance. `status.standIn` is then `true`; **show "Stand-in, not AI"** on the panel. Send one of these messages to see each event:

| Message | Shows |
|---|---|
| `What can I ask?` | text and choices |
| `How far did we get?` | working, answer, checked text |
| `Add refusals by ward to this report` | proposal |
| `Test: new report` | proposal with `kind: "new"`: a whole report, with its question in `spec.subtitle` |
| `Email this to the state manager` | confirm, `sends: true` |
| `Test: wrong number` | corrected or withheld text |
| `Test: slow` | a long answer, for Stop |
| `Test: failure` | error, then done |

Sign-in, rights, data and the share service are real there: a card you confirm really saves or shares.

## Changes

**2026-12-22, afternoon**
- A new report's question is in `spec.subtitle`. It can be empty: offer the person's own words then.
- `Test: new report` on the stand-in.
- `answer.how.silent`, and the text with id `outside`.

**2026-12-22, 13:15**
- The reason for a refused action; no cards for WhatsApp and SMS.

**2026-12-22, 13:00**
- `context.surface`, `context.can_edit`, and `apply` on a proposal, for the reading page.
- A new conversation for each report; `fresh` on `start`.
- `figuresRight` on a check. "I left out a sentence" no longer opens an answer: it is said once, at the end.
- `replaces` and op `fill` on a proposal; op `dates`; action `template`.
- `working.code` and `about`; `how.dates`, `over` and `measures`.
