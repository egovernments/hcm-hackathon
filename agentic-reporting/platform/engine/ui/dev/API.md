# What the pages read and send

For contract 1.1. The exact forms behind sections 9 and 12 of `CONTRACT.md`; where the two differ, the contract wins. `mock.mjs` in this folder answers exactly like this.

## For every answer

- JSON, UTF-8. Times are ISO 8601 in UTC. **Campaign time** is `at`, `as_of`, `asked_at`, `from`, `to`. **Real time** is `recorded_at`, `expires_at`, `last_at`, `since`.
- **Not known** is `value: null` with a `reason` in plain words. Never 0, never a missing field.
- **Value** = `{ value, unit?, as_of, stand_in, reason? }`. **Fact** = Value plus `{ fact, label, source }`.
- **Who** = `{ role, role_label, place }`. Never a name of a person.
- Errors: `{ error: { code, text } }`, `text` a plain sentence without details of foreign places. 401 = not signed in, 403 = not for this role (`code: "role"` for partners and access administrators, everywhere except `people`, `me`, `sign-in`), 404 = unknown or foreign, 409 = changed meanwhile, 413 = too long, 429 = too many, 503 = can't be stored now.
- **Cursor:** an opaque string. The page only hands it back. No `seq` anywhere.
- Everything is limited to the person's area by the server. The page hides nothing for safety, only for clarity.
- Every POST: `Content-Type: application/json` and the same-origin check.

## Sign-in

| | |
|---|---|
| `GET /api/people` | `{ simulated: true, people: [{ id, role, role_label, place }] }`. With `SIGN_IN=token`: `{ simulated: false, people: [], sign_in: "/auth/login" }` |
| `GET /api/me` | `{ person: { id, role, role_label, place }, may: { see, mode, clock, capture }, places: ["Zemebodor/Belepim/Belozu", …] }`, or 401. `places` are those the person may write for. For partners and access administrators all `may` are false and `may.see` is false; otherwise `may.see` is true |
| With `SIGN_IN=token` | `GET /api/me` also has `person.name`, `simulated: false` and `sign_out: "/auth/logout"`; otherwise `simulated: true`. Not signed in or run out: 401 `sign_in` everywhere, and the stream ends. The account service doesn't answer: 503. The page goes to `/auth/login?next=/` and keeps what stood after `#`, and typed text, in this tab for the same `person.id`. A 401 clears everything the person before saw, on both entrances; a 503 clears nothing |
| `POST /api/sign-in` `{ person }` | like `/api/me`, and sets an HttpOnly, SameSite=Strict cookie. A new choice replaces the old one |

## Demo

- `/api/status` has `sending: { simulated: true }` when nothing leaves the engine. Only then the pages say "Messages are simulated. Nobody receives anything.", at the top and beside a yes. With `{ simulated: false, nobody_real: true, channels: { email: "test_inbox", whatsapp: "preview", … } }` they say "SMS, WhatsApp and phone calls are only shown here. Emails go to our test inbox. No real person gets anything." In every other case they say nothing. A message whose channel is `preview` is called a preview. `data.also: [{ connector: "email", result: "done" | "failed" | "unsure", reason? }]` on `action.done`, `action.failed` or `action.unsure` stands under the message, a failure with its reason.
- `/api/status` has `answers`: `"prepared"` (fixed answers of the stand-in), `"model"` or `"off"`. Only for `"prepared"` the pages say, at the top and on "Agents and rules": "The agents' answers are prepared for this demo. No AI model reads the messages here."
- `/api/status` has `demo_rules: [{ rule, after_answer_minutes }]` only with the demo's rules. "Agents and rules" marks them as "shorter for the demo".
- A second report while a request is waiting: `rule.skipped` in its own story with `reason` and `joined: { chain, request, waiting: true }`. The page shows the reason with a link to `joined.chain`. `/api/chain` of that story also holds the new report, with its own `chain`, and the page shows it as "Reported again" with its words.

## Links from other pages

`#/story/latest?place=Belozu` opens the newest report of a shortage from that place which the person may see; `&answered=1` the one in which somebody said yes or no last. If there is none, the page says so and opens it when it arrives. Through the sign-in: `/auth/login?tenant=HCMDEMO&next=%2F%23%2Fstory%2Flatest%3Fplace%3DBelozu%26answered%3D1`; `next` has to be encoded as a whole, or the `#` and the `&` get lost.

## Status

`GET /api/status`

```json
{
  "campaign": { "name": "SMC 2026", "from": "2026-07-02", "to": "2026-08-31" },
  "time_zone": "Africa/Lagos",
  "clock": { "at": "2026-07-14T09:12:00Z", "speed": 60, "replay": true, "ended": false, "waits_for_person": false },
  "run": "opaque id of this run",
  "mode": { "value": "ask_first", "since": "2026-12-23T07:00:00Z" },
  "today": {
    "from": "2026-07-13T23:00:00Z", "to": "2026-07-14T09:12:00Z",
    "records": { "value": 1284, "as_of": "…", "stand_in": false },
    "workers_sent": {}, "phones_fetched": {}, "sign_ins": {},
    "last_data": { "value": "2026-07-14T08:55:00Z", "stand_in": false }
  },
  "records_total": {}, "last_data_by_place": [ { "place": "Zemebodor/Belepim/Belozu", "value": "2026-07-14T08:55:00Z", "as_of": "…", "stand_in": false } ],
  "parts": [ { "part": "feeder", "state": "ok", "last_at": "…" } ],
  "log": { "ok": true, "reason": null },
  "waiting_for_me": 2, "unseen_reports": 0
}
```

- `today` starts at midnight in `time_zone`. `workers_sent` is the number of different workers whose records arrived today, from records; if only hourly counts exist, `null`, because those can't be added up. `phones_fetched` and `sign_ins` are always `stand_in: true`; the page says "HCM doesn't report this today".
- `today.work_day` (true, false, or missing if the data doesn't say) and `today.next_work_day` ("2026-07-30" or `null`): between two rounds the page says that no work is planned instead of listing every ward as silent.
- `example: { title, place, from, to }`, only while an example added for the demo is loaded and only for people who may see that ward: the page says under the figures that they are lower because of it. The `rule.matched` that begins the ward's story carries `demo_example: true`.
- `records_total`: records since the start of the campaign up to now in the replay. `last_data_by_place`: every area the person may see, also those nobody has heard from (`value: null`).
- Sign-ins from 1 to 4: `{ value: null, under: 5, … }`. The page says "under 5".
- `clock.waits_for_person: true`: the replay stands still because somebody has to answer. The page says so.
- `run`: when it changes, the page throws away its stories and loads them again.
- `log.ok: false`: the log is damaged or can't be written. The page says that nobody acts on anything.
- `unseen_reports`: see "Reports nobody has acted on".
- `waiting_for_me`: requests this person can answer now.
- `parts`: always all of `feeder`, `rules`, `agents`, `connectors`, `approvals`; `state` is `ok`, `late` or `not_known`. For `late`, `last_at` is when it was last heard, `reason` why, if known. `not_known` with `unused: true` means that it had nothing to do yet; the page then shows the `reason` without a warning.
- `mode.value: null` is shown as stopped.

## Events and stories

| | |
|---|---|
| `GET /api/stories?last=40` | `{ stories: [{ chain, events: [event, …] }], next }`. The latest chains that hold more than counts, each complete. Current run only. New address, see below |
| `GET /api/events?after=CURSOR&limit=500` | `{ events, next, more }`. `next` also passes events the person may not see. An unknown cursor: 409 `code: "cursor"`, and the page starts afresh |
| `GET /api/chain/:id` | `{ chain, events, can_reply: ["action_id", …], next }`. 404 for unknown **and** for foreign areas |
| `GET /api/stream?after=CURSOR` | server-sent events, see below |

**Never cut off by `last`:** two kinds of stories are in the answer however many newer ones there are, each complete and in the order of all others: (1) every story about a child's health (`side_effect.reported`, or an `action.*` with `health: true`) until it is closed by a `report.seen` or by a `reply.received` to a message with `health: true` that came after it; an answer to another message closes nothing, and an answer that is itself about health opens it again; (2) the story of the latest collected message to this person (`action.done` with `collected`) from the last 24 hours of campaign time. Otherwise a flood of ordinary reports would push exactly these off the page.

**Why `stories`:** the live page needs whole stories, and the last 200 events may all be counts. The words stay in the page.

**Event as the pages get it:** `id, type, at, recorded_at, source, stand_in, trust, based_on_untrusted, catch_up, actor: { kind, role, role_label }, place, campaign, data, cause, causes, chain`. No `seq`, `key`, `prev`, `hash` or `actor.id`. An event with several causes stands in every story it joins; its `chain` names only the first. **A step outside the person's area** is `{ id, chain, foreign: true }` and nothing else, also no time; `id` may be a stand-in value, but always the same one.

**Stream.** Everything after `after` (or `Last-Event-ID`) comes first, then new events, in the order of the log, without gaps.

```
id: CURSOR
event: log
data: {…one event…}

id: CURSOR
event: skip          ← nothing here for this person up to here
data: {}

event: status        ← no id; after every change and at least every 5 seconds
data: {…as /api/status…}

event: reset         ← the cursor no longer fits (new run): load everything again
data: {}
```

If the page hears nothing for 15 seconds it calls itself not connected, closes the stream and starts again with `after`.

## Requests

`GET /api/approvals` → `{ items: [Request], answered: [Request, latest 10] }`

```json
{
  "id": "ev_…", "action_id": "…", "kind": "ask", "state": "waiting", "chain": "ev_…",
  "asked_at": "2026-07-14T09:14:00Z", "expires_at": "2026-12-23T09:01:00Z",
  "action": { "id": "stock.request", "label": "Request stock", "connector": "email", "audience": "outside_area", "reversible": false },
  "by": { "name": "Stock agent, Belepim" },
  "to": { "role": "warehouse", "role_label": "Warehouse", "place": "Zemebodor/Belepim" },
  "text": "the finished message, exactly as it will be sent",
  "fields": [ { "label": "Amount", "value": 400, "unit": "doses" } ],
  "reason": "one or two sentences",
  "facts": [ { "fact": "stock.balance", "label": "Doses left", "value": 12, "unit": "doses", "as_of": "…", "source": "Stock records", "stand_in": false } ],
  "based_on_untrusted": true,
  "unconfirmed": true,                 // only if it rests on a call with `confirmed: false`; otherwise left out
  "contents_hash": "sha256…",
  "can_answer": true, "waits_for": { "role": "district", "role_label": "District data officer", "place": "…" },
  "answer": null
}
```

- `kind`: `ask` or `unsure`. `state`: `waiting`, `approved`, `rejected`, `expired`, `refused`, `settled`. After an escalation it stays `waiting` with a new `waits_for`.
- `answer`: `{ yes | result, by: Who, at }`, `at` in campaign time.
- After asking again the old request carries `asked_again`, the new one `again_of`.
- `fields`: `{ key, label, value, unit? }` for every input field of the action besides recipient and text, or `[]`. The hash covers action, connector, `to`, `text`, `fields` and `expires_at`, and the page shows all of them.
- `items` also holds those that wait for somebody else in the area, with `can_answer: false`.

`POST /api/approvals/:id`

| Body | When | Answer |
|---|---|---|
| `{ yes: true \| false, contents_hash }` | `kind: ask` | 200 `{ request }`. If the facts no longer hold after a yes: `state: "refused"` with `answer.changed: [Fact]`, the values now |
| `{ result: "arrived" \| "not_arrived" \| "unknown" }` | `kind: unsure` | 200 `{ request }`, writes `action.settled` with `data.result` |
| `{ again: true, contents_hash }` | settled as `not_arrived` | 200 `{ request }`, the **new** request. In the agent's name, through the gate like every other; the person who asked for it may also say yes to it |

The same answer again: 200 with the first result, nothing happens twice. A different answer, an expired or changed request: 409 `{ error, request }` with the state now. Codes: `role`, `own` (403), `form` (400), `not_found` (404); 409 with `changed`, `expired`, `answered`, `stopped`, `mode`, `limit` (the recipient already got 6 messages this hour; the request stays open). In mode `stopped` a yes gets 409 `code: "stopped"` and the request stays open.

## "I'm looking after this"

- `POST /api/care/:chain` `{ instead?: true }` → 200 `{ by: Who, at }`, only for a story about a child's health (section 12, no. 56). `at` is campaign time, that of the event.
- The same person again: 200 with the first `by` and `at`, no new event. Somebody else has it: 409 `{ error: { code: "taken", text }, by, at }`; with `instead: true` it passes to the new person. `instead: true` when nobody has it simply takes it.
- 403 `role`: sees the story, but is neither the person responsible for the place nor one of their bosses up. 404: unknown, foreign, or not about health, always the same answer. 503: it can't be stored.
- It writes `report.taken` into the story, caused by the report, with `data: { report, by: Who }`. The latest one counts; "since when" is its `at`.
- It closes nothing and stops no message: the story stays among those `last` never cuts off.
- `/api/me`: `may.care: true` for roles that can ever be responsible or a boss up; missing as long as the address doesn't exist, and then the page shows no button.

## What a limit held back

- `GET /api/held/:action_id` → `{ total, outside, items: [{ action_id, matter, place, at, action, chain }] }`: `:action_id` is the collected message itself; the answer is the complete list behind a collected message (section 12, no. 48), not cut, in the order of the message, so the most urgent first. In an item, `action_id` is the id of the action that was held back. `matter` is the rule's title as in the message, `action` the label of the action, `at` the campaign time at which it was held back, `chain` its story. `total` counts everything and equals the sum of the numbers in the message; `outside` is how many of them lie where this person may not see; those aren't in `items`.
- Nothing about a child's health is ever in it: such reports go out on their own.
- 404 for an id that is no collected message, and for whoever may not see that message.
- The `action.done` of a collected message carries `collected`. The page then offers "See everything that was held back" under the message in its story, so the message needs no link of its own.

## Reports nobody has acted on

After the mode leaves `stopped`, after a jump forward (section 12, no. 40), and whenever no rule got a report to anybody (no. 44: "Not looked at yet").

- `GET /api/unseen` → `{ items: [{ event, why: "stopped" | "jump" | "told" | "nobody" | "unclear", responsible: Who | null, text?, health? }] }`, first those with `health: true`, then the rest, each oldest first. `health: true`: the message about somebody's health was held back or failed, so the report stands here with `why: "nobody"`, even if another rule acted on it. `event` is the person's report as in a story, so always with `id`, `type`, `place`, `at`, `chain` and, in `data`, what was reported. `responsible` is the person responsible for that place (`role`, `role_label`, `place`; never a name), `null` only if the directory has nobody there. `unclear`: the person responsible wrote it, and it isn't clear whether it is about a child's health; it goes to them and to the next boss up. `nobody`: no rule got the report to anybody; the page says "Not looked at yet". It goes to the person in `responsible`, and to everybody who may see the place if that is `null`. An item never goes to somebody who may not see the place; for them `POST` gives the same 404 as for an unknown id. `told`: a judge said no to the report; `text` is the text of the `action.alerted`, and only the person in its `data.told` gets the item and can mark it as seen; everybody else gets 404. `status.unseen_reports` counts all four.
- `POST /api/unseen/:id` `{ seen: true }` with the event's id → 200 `{ seen_at }`, writes `report.seen` in the report's story. Again: 200, nothing more. Nothing is sent by it.

**Reported again.** A report that `once_per` holds back joins the open story of its place: `rule.skipped` with `causes: [the open story's rule.matched, the new report]`, so that it stands in the open story, and `data: { rule, again: N, report: id of the new report }`. `N` counts all repeats so far. The page shows only the last one ("Reported again, 3 times") and leaves the new report's own story out of the list. If the request of the open story was answered a short time ago, the step also holds `joined: { chain, request, waiting: false }`, and the page links there: "See the request that was already answered".

## Events the engine gave up on

National and state only (section 12, no. 34).

- `GET /api/parked` → `{ items: [{ handler, event, type, place, chain, since, code }] }`
- `POST /api/parked/:event` `{ handler, how: "retry" | "settle" }` → `{ ok, code? }`

## Capture and reply

- `POST /api/capture` `{ channel: "sms" | "whatsapp" | "call", place, text, type?, confirmed?, key }` → 202 `{ event: { id, chain }, new, masked }`. `text` up to 1,000 characters, otherwise 413, never cut. 503 if it can't be stored; the page never says "received" then. `type` is optional (for example `stock.reported_out`); the page doesn't send it. `confirmed: true | false` is optional and only for channel `call`, otherwise 400 `form`; it stands in `data.confirmed` (contract 61). The page says "Not confirmed by the caller" only for exactly `false`; a missing field means that nothing was said about it. An unknown field: 400 `form`, naming the field, and nothing is stored. The same key with another text or another `confirmed`: 409. `warning`: a sentence to show when the log is damaged. `masked: true` if Core took out a number or an address.
- `POST /api/reply` `{ action_id, text, key }` → 202, the same form.
- `key` is made by the page for each message and stays the same when the person presses again after an error. The same key, person and contents return the first event with `new: false`; anything else 409.

## Agents, rules, actions

- `GET /api/agents` → `{ agents: [ as in agents.yaml, plus `hcm_role` ] }`. Whether answers are missing is said for all agents together by the part `agents` in `/api/status`
- `GET /api/rules` → `{ rules: [ as in the YAML ] }`
- `GET /api/actions` → `{ actions: [ as in actions.yaml ], facts: [{ id, label, unit }], roles: [{ id, label }] }`. The page takes all labels from here.

## Mode and clock

- `GET /api/mode` → `{ mode, since }`. `POST /api/mode` `{ mode }` → the same, plus `in_flight: [{ label, to: Who }]`, the actions already handed to a connector.
- `POST /api/clock` `{ at?, speed?: 0 | 1 | 60 | 600 }` → `{ clock }` as in status.

## What the pages read in `event.data`

Anything missing is left out or shown as not known; nothing breaks.

| Type | Fields |
|---|---|
| `report.received` | `text`, `channel`, `confirmed` (calls only) |
| any other type | whatever a person wrote, in any field (contract 58). The page shows it as a quote; `written()` in words.js follows Core's `freeText` |
| `stock.reported_out` | `item`, `text` |
| `stock.received`, `stock.level` | `item`, `value`, `unit` |
| `refusal.reported` | `count`, `text` |
| `side_effect.reported` | `text` |
| `rule.matched`, `rule.skipped` | `rule`, `title`, `reason`; for a repeat `again`, `report` |
| `report.seen` | `by: Who` |
| all `action.*` of a rule about somebody's health | also `health: true`; such stories stand first on Live, as do those of `side_effect.reported` |
| `agent.called`, `agent.answered`, `agent.failed` | `agent`, `agent_name`, `purpose` (`handle`, `judge`), `finding`, `reason`, `facts` (Facts without label; the page takes it from `/api/actions`), `answer` (yes, no, unsure; only for `judge`), `finding_pattern` (not shown), `joined` (ids of the findings a coordinator joined), `result` (why it failed), `last` (`false`: a second try follows) |
| all `action.*` | `action_id` (**the same in every event of one action**), `action`, `label`, `agent_name` (who proposed; a field called `name` is refused), `to: Who`, `text`, `connector`, `level`, `decided_by` |
| all with a `text` to send | also `lang` (`en`, `fr`, `hi`) and `native_read: false` if no native speaker has read it; the same two in a request |
| `action.asked` | also `waits_for: Who`; the event's own `id` is the id of the request |
| `action.logged_only` | also `limit_event`, if a limit held it back (`decided_by: "limit"`) |
| `action.approved`, `action.rejected` | also `by: Who` |
| `action.refused`, `action.failed`, `action.unsure` | also `reason` |
| `action.escalated` | also `waits_for: Who` |
| `action.settled` | also `result` |
| `answer.refused` | `action_id`, `reason` |
| `clock.hour`, `rules.changed`, `engine.*` | never in a story |
| `reply.received` | `text`, `by: Who` |
| `follow_up.due`, `follow_up.closed` | `reason` |
| `action.logged_only` held back about health | `held_as: "health"`: in no collected message and not in `/api/held`; the report stands in `/api/unseen` |
| `action.*` with `flood: "health"` | the message "More than 20 reports about children's health in the last hour", again every 10 minutes while more arrive |
| `action.proposed`, `action.logged_only` with `own_answer: true` | somebody's own answer; they get no message about it, and it is no new sign |
| `action.logged_only` with `told_by` | the same person already got a message about this report (`told_by` is its action_id); nothing was held back |
| `report.taken` | `report`, `by: Who` |
| `limit.reached` | `limit`, `reason` |
| `engine.mode_changed`, `clock.changed` | `mode`, `speed` |

`decided_by` is one of `action_list`, `agent`, `rule`, `access`, `mode`, `caller`, `untrusted`, `limit`.

## Serving

`ui/public` at `/`, `ui/shared` at `/shared/`, both read only, with this policy:

```
default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'
```

plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-cache` for `ui/public`. `.js` is `text/javascript`, `.css` is `text/css`, `.woff2` is `font/woff2`. All pages are one file: the address after `#` stays in the browser.
