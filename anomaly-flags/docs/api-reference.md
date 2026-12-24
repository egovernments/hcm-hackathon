# API reference

From [app/main.py](../app/main.py) on branch `niramaya-final-release` (code commit `f22203a1`). Examples show shapes, not captured output.

Requests and responses are JSON. Errors are `{"detail": "..."}`; a body that fails schema validation returns 422 with a list
in `detail`. Timestamps are epoch seconds (UTC based, floats); the campaign timezone is reported as `timezone`. `_sim` fields are
replay time; `_wall` fields are real time. New fields are only ever added: existing fields and units do not change.

## Authentication

Send the token from `POST /api/login` in the `X-Token` header. Tokens are held in memory and end at expiry, logout or restart.

**Public:** `GET /`, `/static/*`, `GET /api/health`, `GET /api/login-options`, `POST /api/login`, `POST /api/logout`.
Every other `/api/*` route answers 401 `Not signed in` without a valid token.

FastAPI's `/docs`, `/redoc` and `/openapi.json` are not disabled, so the schema is publicly readable. The interactive pages are
expected not to render because the Content-Security-Policy blocks their external scripts (not tested).

## Routes

| Method and path | Who | Purpose |
|---|---|---|
| `POST /api/login` | anyone | sign in |
| `POST /api/logout` | anyone | end the session in `X-Token` |
| `GET /api/login-options` | anyone | account list, only if enabled |
| `GET /api/users` | signed in | own account; manager gets all |
| `GET /api/health` | anyone | liveness |
| `GET /api/state` | signed in | clock, workers, flags, counts |
| `GET /api/flags/{id}` | team access | one flag with context |
| `POST /api/flags/{id}/transition` | person responsible | move the flag |
| `POST /api/flags/{id}/comment` | team access | add an audit comment |
| `GET /api/flags/{id}/investigation` | team access | stored investigation |
| `POST /api/flags/{id}/investigation/regenerate` | person responsible | queue a new run |
| `GET /api/rules` | signed in | rules and defaults |
| `PUT /api/rules/{rule_id}` | manager | change a rule |
| `GET /api/config-log` | signed in | last 50 rule changes |
| `GET /api/feedback` | signed in | dismissals per rule |
| `GET /api/metrics` | signed in | timings and accuracy |
| `GET /api/outbox` | signed in | alerts addressed to you (latest 60) |
| `POST /api/replay` | manager | demo controls |

"Team access" means the manager, or the supervisor of the flag's team. The "person responsible" is that supervisor, or the manager if
the rule had `acts_role` `manager` when the flag was raised (`supervisor_id` holds their id). A missing flag and another team's flag both answer
404 `Flag not found`. A duplicate-beneficiary flag that matches another team's delivery shows its supervisor only
`cross_team_match: true`, not that delivery's worker, household, time or location; the manager sees everything.

Scope of the `signed in` routes:

| Route | What a supervisor gets |
|---|---|
| `/api/state`, `/api/feedback`, `/api/metrics` | their own teams |
| `/api/rules` | all rules |
| `/api/config-log` | all rule changes, with `effect` set to `null` |
| `/api/outbox` | messages addressed to them (the manager's is normally empty) |
| `/api/users` | their own account |

## Session routes

`POST /api/login` with `{"user_id": "S-1", "pin": "<pin>"}` returns:

```json
{"token": "...", "expires_in": 28800, "user": {"id": "S-1", "name": "Supervisor A", "role": "supervisor"}}
```

- 401 `Wrong user or PIN` (the same for an unknown user).
- 429 with `Retry-After` after too many failures; checked before the PIN.
- A valid `X-Token` sent with a successful login is revoked.

`POST /api/logout` always returns `{"ok": true}`. `GET /api/health` returns `{"ok": true}`.

## `GET /api/state`

| Field | Content |
|---|---|
| `user`, `campaign` | signed-in user; campaign name |
| `sim_now`, `sim_start`, `sim_end`, `shift`, `speed`, `finished` | replay clock; `shift` is `[start, end]` |
| `demo_reset` | whether the reset is enabled by configuration |
| `data_class` | the database marker (`"synthetic"` for demo data), or `null` if the database has none |
| `timezone` | the campaign timezone name, `"Asia/Kolkata"` |
| `workers[]` | `id, team_id, area, lat, lon, radius_m, deliveries, first_delivery, last_delivery, per_hour, households_visited, households_assigned, coverage_pct, route_km, last_gps, last_sync, open_flags` |
| `flags[]` | `id, rule_id, worker_id, team_id, severity, status, title, event_ts, flagged_sim, closed_sim, lat, lon` |
| `counts` | flags per status |
| `events_received` | released events for the visible teams |

## `GET /api/flags/{id}`

Writes an `access_log` row.

| Field | Content |
|---|---|
| `flag` | full flag record, `evidence` as an object (shape depends on the rule) |
| `rule` | `id, name, description, severity, params, version` as of now |
| `worker` | worker record |
| `recent` | latest 25 delivery and load events |
| `route` | last 120 GPS points |
| `hourly` | deliveries per local hour (IST): `{h, n}` |
| `households` | assigned household coordinates |
| `other_flags_for_worker` | up to 10 |
| `audit` | `ts_sim, ts_wall, actor, actor_role, action, from_status, to_status, note` |
| `alerts` | `channel, recipient_id, status, detail, ts_sim` |
| `next_statuses` | allowed moves; empty unless you are the person responsible |
| `dismiss_reasons` | reason code to label |

## `POST /api/flags/{id}/transition`

```json
{"to": "DISMISSED", "note": "Border community, checked with the area lead", "reason_code": "OUTSIDE_AREA_LEGITIMATE"}
```

Returns the same body as `GET /api/flags/{id}`.

| From | To |
|---|---|
| `OPEN` | `IN_REVIEW`, `DISMISSED` |
| `IN_REVIEW` | `VALIDATED`, `DISMISSED` |
| `VALIDATED` | `ACTION_TAKEN` |
| `ACTION_TAKEN` | `CLOSED` |

- `VALIDATED`, `ACTION_TAKEN` and `CLOSED` need a note of at least 3 characters. Notes are limited to 2000.
- `DISMISSED` needs a `reason_code`: `OUTSIDE_AREA_LEGITIMATE`, `DEVICE_OR_NETWORK`, `DATA_ENTRY_ERROR`, `APPROVED_EXCEPTION`,
  `DUPLICATE_FLAG`, `RULE_TOO_SENSITIVE` or `OTHER` (which also needs a note of at least 5 characters).
- Errors: 400 invalid move or missing note or reason; 403 not the person responsible; 404; 409 the flag changed meanwhile.

## `POST /api/flags/{id}/comment`

`{"note": "..."}` returns `{"ok": true}`. 400 `Empty comment`. The manager may comment, and so may anyone with access after the
flag is closed. The dashboard has no comment control.

## Investigations

`GET /api/flags/{id}/investigation`:

| Field | Content |
|---|---|
| `flag_id`, `enabled` | |
| `state` | `pending`, `ready`, `failed`, `disabled` or `none` |
| `investigation` | latest successful version or `null`: `version, status (DONE or FALLBACK), source ("rules" or "llm"), fallback_reason, created_sim, result, facts[]` |
| `facts[]` | `id, kind, statement, source` |
| `last_attempt_status` | `DONE`, `FALLBACK`, `FAILED` or `null` |
| `versions[]` | `version, status, source, fallback_reason, created_sim` |
| `regenerate` | `allowed`, `reason` (`not_owner`, `disabled`, `pending`, `cooldown` or `null`), `retry_after_seconds` |

`result` holds `schema_version, source, flag_id, rule_id, fallback_reason, summary {text, cites}, hypotheses[], next_checks[],
missing_data[], caveats[]`. `source` is `rules` (templates) or `llm` (AI, only when asked for). A `DONE` rules result whose
`fallback_reason` starts with `ai_` means that AI was asked for and could not be used. `ai_available` says whether it can be asked for.

`POST .../regenerate` (no body; `?ai=true` asks for an AI explanation) returns 202 `{"queued": bool, "already_pending": bool}`. Errors: 403 not the responsible
supervisor; 404; 429 cooldown with `Retry-After`; 503 switched off, queue full or AI not available.

## Rules

`GET /api/rules` returns a list: `id, campaign_id, name, description, data_type, enabled, severity, params, notify, acts_role,
version, updated_at, updated_by, defaults`.

`PUT /api/rules/{rule_id}` takes any of:

```json
{"enabled": true, "severity": "LOW", "params": {"radius_factor": 1.5}, "notify": ["whatsapp", "email"], "acts_role": "manager"}
```

Returns `{"before": {...}, "after": {...}, "effect": {"created": 0, "updated": 0, "superseded": 0}}`.

- `params` are merged; `notify` is replaced (`in_app`, `sms`, `whatsapp`, `email`).
- `acts_role` is `supervisor` or `manager`: who is responsible for the **new** flags of the rule. Flags already raised do not move.
- `include_same_worker` must be `true` or `false`. Numbers must be 0 to 100000, times `HH:MM`, checkpoint lists 1 to 24 items with exactly `at` and `min_pct`.
  Values are not cross-checked (for example start before end).
- A real change raises the version, re-evaluates that rule, supersedes `OPEN` and `IN_REVIEW` flags that no longer match
  (all of them if disabled) and is written to the configuration log. All of that is one transaction: if any part fails
  (HTTP 500) nothing is kept, and no alert is sent for flags that were not stored. Alerts for new flags go out after the commit.
- Errors: 400 invalid value or unknown parameter; 403 not the manager; 404 unknown rule.

`GET /api/config-log`: `id, rule_id, ts_sim, ts_wall, actor, before, after, effect`. `effect` is `null` for supervisors.

## Feedback, metrics, alerts

`GET /api/feedback`, per rule: `rule_id, name, severity, params, raised, reviewed, dismissed, dismissal_rate, reasons,
recent (5), suggestion`. A suggestion appears when at least half of reviewed flags were dismissed.

`GET /api/metrics`: `sim_now, flags_raised, median_event_to_flag_min, median_flag_to_closure_min_sim,
median_flag_to_closure_sec_wall, finished_flags, closed, dismissed, dismissal_rate_pct, per_rule, accuracy, coverage_gaps,
notes, data_class, timezone`. `accuracy` compares flags with the planted synthetic anomalies and says nothing about accuracy on real data.
Superseded flags are excluded.

How to read the timings:

- **Event to flag** starts at the device time of the event (for `DOWN_SYNC`, when the threshold is crossed), so offline sync
  delay is included.
- **Flag to closure** covers closed and dismissed flags, in replay minutes and in real seconds, because the replay is compressed.
- Run at a steady speed when measuring; do not use `jump`.

`GET /api/outbox`: `id, flag_id, channel, recipient, body, status (delivered, simulated, sent, failed), detail, ts_sim`.

## `POST /api/replay`

| Body | Effect |
|---|---|
| `{"action": "speed", "speed": 600}` | set speed 0 to 3000; 0 pauses |
| `{"action": "jump", "speed": 15}` | advance to hour 0 to 23 of the simulated day (`speed` carries the hour; whole hours) |
| `{"action": "reset"}` (optional `speed`) | wipe and reload the synthetic day |

Returns `{"ok": true, "speed": ..., "sim_now": ...}`. Use `jump` forwards only: an earlier hour moves the clock back without
removing released events. Errors: 400 unknown action or value; 403 not the manager, or reset refused.

## Campaign totals

Which problems happen most, by campaign, team and worker. All need a sign-in.

| Route | Returns |
|---|---|
| `GET /api/campaigns` | every campaign this user may see: totals and `problems`, most common first |
| `GET /api/campaigns/{campaign}` | the same for one campaign, with `team_list` and `not_checked` rules |
| `GET /api/campaigns/{campaign}/problems/{rule}` | one problem by area, team and worker, and in the other rounds of the same campaign |
| `GET /api/campaigns/{campaign}/teams/{team}` | the same for one team, with `worker_list` (always empty for HCM campaigns; an HCM team with fewer than 5 workers is 404) |

`source` is `demo` (this application's synthetic day; dismissed and superseded flags are left out) or `hcm` (totals from HCM). A
supervisor gets only their own team in the demo campaign and no HCM campaign; anything else is 404.

HCM totals come from an optional file, `data/hcm_campaigns.json` (or `NIRAMAYA_HCM_SNAPSHOT`), which is never committed. It is made by
hand with `data-platform/campaign_snapshot.py`, which reads HCM in a read-only session and brings back counts only: worker and area ids
are replaced by running numbers inside the query. Which campaigns it reads is in `data/hcm_campaign_list.json` (or
`NIRAMAYA_HCM_CAMPAIGN_LIST`), also never committed; `data-platform/campaigns.example.json` shows the format. `hcm_error` is set when the file is damaged; it is then ignored as a whole.

**Small counts in HCM totals.** These are real people, so no worker is listed (`worker_list` and `top_workers` are empty), a team with
fewer than 5 workers is left out (`teams_hidden` says how many), and a count of 1 to 4 is `null` together with its rate and share. The
`flags` total does not include hidden counts. The simulated campaign is not changed.

### AI review of a campaign (optional)

| Route | Does |
|---|---|
| `GET /api/campaigns/{campaign}/review` | `{available, reason, review}`; asks nobody. `review` is the last one made from exactly the current figures, or `null` |
| `POST /api/campaigns/{campaign}/review` | asks Claude and waits (about 5 to 15 seconds). 429 with `Retry-After` within 30 seconds or while another review runs; 503 when AI cannot be used or its answer was refused |

Manager only. `review` has `attention` (`LOW`, `MEDIUM`, `HIGH`), `summary`, `actions[]`, `checks[]`, the `facts[]` they cite and
`not_known[]`. Claude receives totals only: no campaign name, worker, team or id. Reviews are kept in memory, so a restart clears them.
HCM totals are sent only when `NIRAMAYA_AI_HCM_TOTALS=1` is set as well; see app/campaign_ai.py for the checks on an answer.

`pattern` says where a problem likely sits. It comes from fixed limits, not AI, and is a place to start looking, not a cause:

| Value | Meaning, checked in this order |
|---|---|
| `too_few` | fewer than 30 flags |
| `few_workers` | at most 10% of workers have it, and half the flags come from at most 1% of workers |
| `most_workers` | at least half of the workers have it |
| `few_areas` | areas at 1.5 times the campaign's rate or more (`high`) hold at least 40% of the flags |
| `spread` | none of these |
