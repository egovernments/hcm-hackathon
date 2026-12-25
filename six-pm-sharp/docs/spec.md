# Spec: Supervisor Next Best Action — design of the service and the screen

Intent: [intent.md](intent.md) (draft, 2026-12-22). Design shown in: [../mock/index.html](../mock/index.html). Rule detail: [../RECOMMENDATIONS.md](../RECOMMENDATIONS.md).

Status: **Draft, 2026-12-22. Not yet agreed by the team.** Nothing in this spec is built yet.

**How to read this.**
- Requirements are R1, R2, …; each names the success criteria (S1–S9 in the intent) it serves.
- Decisions still needed are listed first, as concerns C1–C6.

## Concerns to settle before this spec is agreed

| # | Concern | Recommended answer |
|---|---|---|
| C1 | Which campaign and days (intent Q1) | Pick by row counts: the campaign must have targets, daily progress, missed children and sync timing |
| C2 | What a team is (intent Q2) | A named group of worker logins, held in our store, one row per login |
| C3 | Thresholds (intent Q3) | Keep the assumed values in the rules file, show the rule version on every recommendation, and adjust after the SME review |
| C4 | Store | SQLite file for the demo, behind one small data-access module so it can move to Postgres |
| C5 | How the 6 PM run is started | A button and an API call for the demo; the scheduled time is a setting |
| C6 | Format of `SUBMISSION.md` blocks (intent Q6) | Ask on the hub and correct the file if it differs |

## 1. Requirements

| # | Requirement | Serves |
|---|---|---|
| R1 | The service reads only aggregates from the shared ClickHouse database, with a read-only login | S1, S8 |
| R2 | Rules and thresholds live in one versioned file. Each rule has an id, a version, a severity, its inputs, its condition and its suggested actions | S1, S2, S9 |
| R3 | Runs are numbered per supervisor and day. A run stores what it read and what each rule returned, so it can be repeated | S1, S3 |
| R4 | Each recommendation has six parts: where and what, what happened, evidence, what happens if nothing changes, a suggested action, other choices | S2 |
| R5 | A decision is stored with the recommendation, the action chosen, an optional remark, who, when and the run | S3 |
| R6 | A later run on the same day keeps earlier decisions and marks what changed | S3 |
| R7 | Tomorrow's plan is calculated from the planned target, today's gap, work done ahead and the decisions. The supervisor's own changes are stored separately and marked "by you" | S4 |
| R8 | The plan check runs on every change and on request. Problems block confirmation; warnings do not | S5 |
| R9 | A confirmed plan is a version. Editing after confirmation makes a new version and keeps the old one | S3, S4 |
| R10 | An action that needs a reply has a check time. The next run reopens it at the next step if nothing changed | S6 |
| R11 | Days before today are view only | S3 |
| R12 | The supervisor decides. Penalty, payment and reassignment actions are stored as suggestions that need confirmation | intent constraints |
| R13 | Outputs are aggregates; people appear by code; no household location | S8 |
| R14 | Secrets come from environment variables. The repo holds none | S8 |
| R15 | A campaign, its teams and its thresholds are configuration, not code | S9 |
| R16 | The service has a Dockerfile, listens on `0.0.0.0:8080`, and deploys on the hackathon sandbox with `hack-deploy` | S7 |

## 2. Architecture overview

```
Shared ClickHouse (analytics, read-only)
            │  aggregates for one campaign day
            ▼
   ┌──────────────────────┐      ┌──────────────┐
   │ Daily run            │◄─────│ Rules file   │  versioned
   │ read → evaluate      │      └──────────────┘
   └──────────┬───────────┘
              ▼
   ┌──────────────────────┐
   │ Our store            │  run · recommendation · decision ·
   │                      │  plan version · team mapping
   └──────────┬───────────┘
              ▼
   ┌──────────────────────┐
   │ API                  │  run · list · decide · plan · validate · confirm
   └──────────┬───────────┘
              ▼
   Supervisor screen (web, also at phone width)
```

One Python service. The screen is the mock's HTML, with its sample figures replaced by API calls. The screen reads our store, never ClickHouse directly, so a slow or unreachable database does not break the demo.

## 3. Data: what we read

Checked on 22 December with read-only aggregate queries.

| Need | Table | What it holds |
|---|---|---|
| Targets | `dm_targets_base` | Target population, target per day, total days, start and end date |
| Daily progress | `dm_campaign_daily_progress` | Cumulative progress by campaign day |
| Missed children | `dm_missed_children_daily_by_node` | Children outstanding, repeat misses per day |
| Bursts of records | `dm_suspected_fraud` | Task counts by minute |
| Sync timing | `dm_cdd_sync_hourly`, `dm_user_sync` | When records reached the server, by hour and by user |
| Stock | `dm_stock_reconciliation` | Issued, returned, reconciled |
| Refusals and absences | `project_task_entity` | Status values include refused, absent, closed household |

What the data does not hold:

| Wanted | Finding |
|---|---|
| Who holds a device over time | Every device id has exactly one user |
| Sync state on the device | Only the time records reached the server |
| Boundary shapes for maps | The boundary shape table is empty |
| Per-team daily targets | HCM holds one target per project; we hold team targets ourselves |

## 4. Rules

Nine rules, listed with their conditions, severities, suggested actions and source tables in [../RECOMMENDATIONS.md](../RECOMMENDATIONS.md) §3. Each rule in the file has:

- `id`, `version`, `name`, `severity`;
- `inputs`: the queries it needs;
- `when`: the condition, with named thresholds;
- `evidence`: the three figures to show;
- `risk`: the "if nothing changes" sentence;
- `actions`: the suggested action first, then the other choices. Each action may carry an effect on a team's target or capacity, an instruction to a team, a message upward, and a check time.

## 5. Store

| Table | Main fields |
|---|---|
| `team` | campaign, team code, supervisor, worker logins, planned target per day, capacity |
| `run` | campaign, day, run number, started at, rules version, what was read |
| `recommendation` | run, rule id, rule version, place, severity, evidence, risk, actions, state (open, decided, waiting, resolved, came back) |
| `decision` | recommendation, action chosen, remark, who, when, run, check time |
| `plan_version` | campaign, day, version, per-team target with its parts, instructions, confirmed by, confirmed at |
| `plan_change` | plan version, team, kind (target change or move), amount, who, when |

## 6. API

| Call | What it does |
|---|---|
| `POST /api/days/{day}/runs` | Start a run for the day (`include_late` counts data that arrived after the first run); returns the day |
| `GET /api/days/{day}` | Data check, today's result by team and by person, recommendations, plan |
| `POST /api/days/{day}/decisions` | Record the action chosen and a remark for a recommendation key. A sensitive action needs `confirmed` |
| `DELETE /api/days/{day}/decisions?key=` | Undo, while the day is open |
| `POST /api/days/{day}/own` | Add the supervisor's own recommendation |
| `PUT /api/days/{day}/plan` | Change a target or move work between teams |
| `POST /api/days/{day}/plan/validate` | Run the plan check; returns problems, warnings and a better split |
| `POST /api/days/{day}/plan/confirm` | Confirm the plan as a new version; refused while a problem stands |
| `GET /api/days/{day}/summary` | What went well, what went badly, what was decided, what is still open |
| `GET /api/campaign/summary` | Reach per day, each team's total, risks raised and decided, the projected finish day |

Changes to a day before today are refused (R11).

Status 22 Dec: all calls are built and tested, on sample data.

## 7. Tomorrow's plan and the plan check

**Plan for a team** = planned target + today's gap if it is outside the buffer − work done ahead + the effect of each decision + the supervisor's own changes.

**Plan check:**

| Check | Result |
|---|---|
| A team's target would go below zero | Problem |
| A team gets more than 1.5 times its capacity | Problem |
| The whole plan is more than all teams can do | Problem |
| A team is above capacity | Warning |
| A team is more than 30% from the suggested figure | Warning |
| Children are left out of the plan | Warning |
| More work goes to a team that sent no data | Warning |
| A critical risk has no decision | Warning |

The check also returns the most the teams can do, and a better split where one team is over capacity and another has room.

## 8. Screen

Four views: During the day, End of day (Decide, Change the plan, Teams and data, Today team by team, with tomorrow's plan beside them), Day summary, Campaign summary. They are reached from a left menu that also holds Day 0, Preparation and the Morning meeting. The same page works at phone width. Status colours always come with an icon and a label.

## 9. Deployment

- A `Dockerfile` in the service folder; the service listens on `0.0.0.0:8080`.
- Local: one command starts it against the shared database, with the login read from the environment.
- Sandbox: `git pull` and `hack-deploy` on the team's dev server.
- Without database access the service starts on a small recorded sample, so the evaluator can still walk the journey. The screen says when it is on sample data.

## 10. Test strategy

| Layer | What it proves |
|---|---|
| Rule tests | Each rule fires and stays quiet on small fixed inputs |
| Run test | The same day run twice gives the same recommendations (S1) |
| Store test | A decision survives a restart; a second run keeps it (S3) |
| Plan tests | Totals add up; the 500-for-50 case is blocked (S4, S5) |
| Follow-up test | A waiting action past its check time reopens at the next step (S6) |
| Journey test | The `SUBMISSION.md` journey passes in a browser at desktop and phone width (S7) |
| Repo checks | A secret scan passes; no data files are committed (S8) |

## 11. Main risks

| Risk | What we do |
|---|---|
| The chosen campaign has thin data for a rule | Choose by row counts; switch off a rule with no data and say so |
| The shared database is slow during the demo | The screen reads our store; the last run is kept |
| Thresholds do not fit a real campaign | Versioned in the rules file; shown on every recommendation |
| Time | Build order in [plan.md](plan.md) keeps a working slice at the end of each wave |

## 12. Not decided here

- How notifications reach a team lead's phone in production. HCM's push service could carry them; we do not call it.
- Where the supervisor screen lives in the HCM console in production.
- Who owns the rules file after the hackathon.
