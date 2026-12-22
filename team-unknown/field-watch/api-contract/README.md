# FieldWatch engine API — contract for the dashboard

`openapi.yaml` is the API the FieldWatch dashboard (`../../field-watch-ui`) calls. It is a
draft for the engine team to review, not a finished spec.

- **Version:** `1.2.0-draft`. It follows the engine starter (Spring Boot, on
  the `team/unknown/engine-starter` branch) and the *FieldWatch engine design*
  site that replaced the v1.0 PDF.
- **Where each part comes from.** Every operation, and every field that differs
  from its operation, carries `x-origin`:
  - `engine-built`: the engine answers it today, with these exact fields.
  - `engine-design`: in the design plan, not built yet.
  - `proposed`: what the dashboard needs and the design does not cover yet.

Open it in any OpenAPI viewer (for example the *Swagger Editor*, or the
*OpenAPI* extension in VS Code); the engine's own Swagger page is at `/docs`.
The dashboard can answer every call from an in-browser mock that follows this
file, or only the `engine-built` ones (`VITE_MOCK_PROFILE=engine`); see
`../../field-watch-ui/README.md`.

## Operations

| Call | What it does | Origin |
|---|---|---|
| `GET /health` | `{status, data}`; `data` is `not_configured`, `loading`, `ready` or `failed` | engine-built |
| `GET /api/flags` | Flags, most urgent first, offset cursor paging | engine-built |
| `GET /api/flags/summary` | Open, high and escalated counts, and open flags per area | engine-built |
| `GET /api/flags/{id}` | Everything the flag card shows | engine-built |
| `GET /api/flags/{id}/activity` | The worker's (or the area's) day in hourly counts | engine-built |
| `POST /api/flags/{id}/transition` | Move a flag one step, with note and context | engine-built |
| `PATCH /api/flags/{id}/context` | Save what the supervisor knows without moving the flag | engine-built |
| `POST /api/login` | Demo sign-in | engine-design |
| `GET /api/stream` | Server-Sent Events: which flag changed, the clock, reset | engine-design |
| `POST /api/replay` | Demo admin: start, pause, speed, reset | engine-design |
| `GET /api/rules` | Active version of every rule, with dismissal stats | engine-design |
| `POST /api/rules/{rule_id}/versions` | Save an approved threshold as a new version | engine-design |
| `GET /api/suggestions` | Threshold suggestions from dismissals | engine-design |
| `POST /api/suggestions/{id}/decision` | Approve or reject a suggestion | engine-design |
| `GET /api/metrics` | Scoreboard: review and response numbers, per rule, per area | engine-design |
| `GET /api/demo-users` | The demo identities the sign-in screen offers | proposed |
| `POST /api/logout` | End the session | proposed |
| `GET /api/me` | Who is signed in: level, areas, permissions, campaign time zone | proposed |
| `GET /api/areas` | Area shapes as GeoJSON, for the map | proposed |
| `GET /api/replay` | Campaign clock and replay state | proposed |
| `GET /api/rules/{rule_id}/versions` | Version history of one rule | proposed |
| `POST /api/rules/{rule_id}/preview` | What a changed threshold would flag (FR-18) | proposed |
| `POST /api/rules/draft` | Draft a rule from a plain-English sentence (FR-16, stretch) | proposed |
| `GET /api/brief` | Short end-of-day brief (FR-20, stretch) | proposed |

## Rules the dashboard relies on

- **Access token.** Every `/api/*` call needs `Authorization: Bearer
  <FIELDWATCH_ACCESS_TOKEN>`, or the engine answers `401 SIGN_IN`. The dashboard
  never holds the token: in development the Vite proxy adds it from
  `field-watch-ui/.env.local`. Until sign-in exists the engine records every step as
  `demo-supervisor` and has no access by area.
- **Buttons come from `allowed_actions`.** The dashboard never works out who may
  do what. Today the list is the moves possible from the status; an empty list
  means nothing can be done (a final flag).
- **Optimistic concurrency.** Every write sends the `row_version` it read; a
  stale one gets `409 CHANGED`. The dashboard reloads the flag and keeps what
  the user typed. `row_version` goes up on status and context changes only.
- **Errors** are `{ "code", "message", "fields" }`; `fields` names the inputs to
  mark (`context.finding`, `reason_code`, `area`…) and is empty when none.
  Built codes: `SIGN_IN` (401), `NOT_FOUND` (404), `CHANGED` (409),
  `MOVE_NOT_ALLOWED`, `MISSING_FIELD`, `INVALID`, `FINAL` (422). Proposed:
  `READ_ONLY` (403) and `AI_UNAVAILABLE` (503, rule drafting only).
- **Check order on a move:** 404, `409 CHANGED`, `422 FINAL`,
  `MOVE_NOT_ALLOWED`, `INVALID` context, then `MISSING_FIELD`. Context sent
  with a move is merged into the saved context first, so a finding saved with
  `PATCH /context` counts for `CONFIRM`.
- **"Not built yet" is a 404 without `code`.** That is Spring's default answer
  for an unknown path, and the dashboard reads it as "this call does not exist
  yet": it hides the map, replay bar and brief, polls instead of streaming, and
  shows a notice on Rules and Scoreboard. Every FieldWatch 404 therefore needs
  its `code` (`NOT_FOUND`).
- **Times** are UTC instants (`2026-06-12T05:08:00Z`). The dashboard shows them
  in the campaign time zone (`GET /api/me`, or `VITE_CAMPAIGN_TIMEZONE` until
  that exists). A flag's `day` is the campaign day in local time.
- **Timers.** High: start review within 30 min, close within 4 h. Medium: 4 h,
  and close by the start of the day two days on. Low: none. Any move clears
  `ack_due_at`; a final move clears `close_due_at`.
- **No personal data in any response:** `worker_ref` is `W-` plus 10 hex digits
  of a salted hash, and is `null` for a flag about a whole area. No names, GPS
  points or child data; the map gets area shapes and counts, never points.
- **No accuracy claims.** Real data has no confirmed anomalies, so
  `GET /api/metrics` has response numbers only (time to flag, to review, to
  close, dismissal rate, escalations); subject-matter experts review a sample.

## Evidence keys per check

`evidence` on the flag is free-form so each check can say what it measured. The
dashboard labels these keys (`field-watch-ui/src/utils/constants.js`, `EVIDENCE_LABELS`)
and shows any other key with its raw name. Counts and times only. The engine
has built `delivery_rate`; the other rows are proposals for when each check is
written.

| Check (`rule.check`) | Rule | Keys |
|---|---|---|
| `delivery_rate` | R-RATE-01 | `deliveries`, `window_start`, `window_end` (built) |
| `outside_area` | R-AREA-01 | `deliveries_today`, `deliveries_far`, `share_far_pct`, `distance_limit_m`, `median_distance_far_m` |
| `load_mismatch` | R-LOAD-01 | `stock_issued`, `stock_delivered`, `stock_returned`, `stock_unaccounted`, `unaccounted_pct` |
| `outside_hours` | R-HOURS-01 | `outside_hours`, `earliest`, `latest`, `working_hours` |
| `late_sync` | R-SYNC-01 | `record_saved_at`, `record_arrived_at`, `wait_hours` |
| `coverage_gap` | R-SKIP-01 | `households_target`, `households_visited`, `households_not_visited`, `uncovered_pct` |
| `duplicate_beneficiary` | R-DUP-01 | `records_for_beneficiary`, `beneficiaries_affected`, `same_product_each_time` |

## Questions for the engine team

1. **Rule id field.** `rules.yaml` and the flag's `rule` use `id`; the rules
   list in this contract (`GET /api/rules`, from the design) uses `rule_id`.
   Which one should the rules API return?
2. **Trail `changes`.** The engine stores `flag_event.changes` but does not
   return it. Please return it on each trail entry as the context fields the
   step set, with their new values (`null` = cleared). The card shows "What you
   found: …" under the step from it.
3. **Read-only flags.** Once there is access by area and level: `404` for a
   flag outside the user's areas (so the answer does not reveal it exists), and
   `403 READ_ONLY` for one the user can see but not act on yet. Agreed?
4. **Area names.** `area_path` is boundary codes (`…/…/…/`). The dashboard
   would like `area_name` on the list, card and summary, and `GET /api/areas`
   for the map. Until then it shows the path and a table instead of the map.
5. **Measure on the list.** The proposed list fields (`rule_id`, `measured`,
   `threshold`, `unit`, `close_due_at`, `area_name`, `can_act`) let each row
   say "28 deliveries in 10 min · limit 20" without a call per flag. Without
   them the row shows title, status, worker, area and the deadline.
6. **When a suggestion appears.** The mock waits for two dismissals whose reason
   says the limit was wrong (`THRESHOLD_TOO_STRICT`, `BULK_ENTRY`, `GPS_ERROR`).
   Which reasons count, and what minimum?
7. **Preview with more than one parameter.** The mock preview only moves the
   rule's main threshold (`threshold_param`). Can the engine re-run the check
   for any parameter?
8. **The `reset` event.** After `POST /api/replay {"command": "RESET"}` the
   dashboard expects `event: reset` on the stream so every open screen drops
   its cache.
9. **Display names.** `actor_label`, `approved_by_label` and `decided_by_label`
   (proposed) let the dashboard show "Samuel Mensah (campaign manager)" instead
   of a user id. Fine to compute in the API once sign-in exists?
10. **Alert emails in the trail.** The engine writes an outbox row for a new
    flag. Will the dispatcher add `EMAIL_SENT` / `EMAIL_FAILED` (and the
    escalation job `ESCALATED`) trail entries? The full mock does.
