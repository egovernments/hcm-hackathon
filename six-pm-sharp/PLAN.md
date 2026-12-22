# Supervisor Next Best Action: plan

Team Six PM Sharp · HCM Health Campaign Effectiveness Hackathon · 22 to 24 December 2026

Status on 22 December: the design is frozen as a clickable mock. The service is not built yet.

## 1. The problem

A field supervisor runs five or six teams during a health campaign. Every evening they have to answer four questions with whatever data has reached the server:

1. Is today's data complete?
2. How did today go?
3. What should I do about each problem?
4. What does each team do tomorrow?

Today the supervisor answers these from dashboards and phone calls. Dashboards show numbers but do not say what to do next, and nothing records what the supervisor decided or whether it worked.

## 2. What we are building

A screen and a small service that, for one supervisor and one campaign day:

- find the risks in the day's data, using fixed rules,
- give each risk its evidence, what happens if nothing changes, and a suggested next action,
- let the supervisor accept, change or reject each suggestion in one tap,
- turn the decisions into tomorrow's plan for each team,
- check the plan before it goes out,
- record every run, suggestion and decision, so the next day starts from what was decided.

The supervisor always makes the final decision. The service suggests; it never applies penalties, payment changes or reassignments by itself.

## 3. Who uses it

| User | What they do here |
|---|---|
| Supervisor | Watches the day, closes the day, decides on each risk, confirms tomorrow's plan |
| Team lead | Receives the target and instructions, replies "Got it" |
| District supervisor, campaign manager | Receive what the supervisor raises upward (for example a request for one more day) |

## 4. The four views

The mock is in [mock/index.html](mock/index.html). Screenshots are in [mock/screens/](mock/screens/).

| View | When | What it answers |
|---|---|---|
| Today so far | During the day | Where each team and each person stands now, where the day is heading at this pace, the risk if nothing changes, and ways to finish in the days left |
| Close the day | Evening | The four questions above, in four steps, with tomorrow's plan always visible beside them |
| Day summary | After closing | What went well, what went badly, what the supervisor did about it |
| Campaign summary | After the last day | Coverage, reach per day, each team's total, lessons for the next cycle |

Design rules we hold to:

- **Day 1 is different.** It shows the starting plan and a first estimate from one day only. From Day 2 the screen adds the earlier result and the pace across days.
- **Earlier days are view only.** Only today can be changed.
- **Warn, do not block, on missing data.** A plan built on incomplete data says so.
- **Block on impossible plans.** A plan with a figure that cannot be right (for example 500 typed instead of 50) cannot be confirmed until it is fixed.
- **People are shown by code**, never by name or phone number.

## 5. How a recommendation works

See [RECOMMENDATIONS.md](RECOMMENDATIONS.md) for the rules, the follow-up when an action gets no reply, and the plan check.

## 6. Where the data comes from

All reads are from the shared hackathon ClickHouse database (`analytics`), read-only. We use aggregates only and commit no data.

| Need | Table we checked | Finding |
|---|---|---|
| Targets | `dm_targets_base` | Has target population, target per day, total days, start and end date |
| Daily progress | `dm_campaign_daily_progress` | Cumulative progress by campaign day |
| Missed children | `dm_missed_children_daily_by_node` | Children outstanding and repeat misses per day |
| Bursts of records | `dm_suspected_fraud` | Task counts by minute |
| Sync timing | `dm_cdd_sync_hourly`, `dm_user_sync` | When records were synced, by hour and by user |
| Stock | `dm_stock_reconciliation` | Issued, returned, reconciled |
| Refusals and absences | `project_task_entity` | Status values include refused, absent, closed household |

What the data does **not** support, so we do not claim it:

- which person holds which device over time (every device has exactly one user),
- sync states on the device itself (we only see what reached the server),
- boundary shapes for maps (the boundary table is empty).

No HCM service needs to change. HCM has no "team" entity and holds one target per project, so teams and per-team daily targets live in our own store.

## 7. The service (to build)

A small Python service that runs on a laptop and on the team's dev server.

| Part | What it does |
|---|---|
| Daily run | Reads the day's aggregates from ClickHouse and evaluates the rules. Runs are numbered and repeatable; a later run with late data keeps earlier decisions |
| Rules file | The rules and their thresholds in one versioned file |
| Store | Our own tables: run, evaluation, recommendation, decision, plan version, rule version |
| API | Start a run, list recommendations, record a decision, get and confirm the plan, validate the plan |
| Screen | The "Close the day" flow from the mock, served by the service |

Secrets are read from environment variables. None are in this repository.

## 8. Build order

| Step | Deliverable | Status |
|---|---|---|
| A | Problem, plan and frozen mock in the repo | Done (this commit set) |
| B | Rules file and the daily run against ClickHouse for one campaign | Not started |
| C | Store and API for recommendations and decisions | Not started |
| D | Tomorrow's plan from decisions, plus the plan check | Not started |
| E | Screen wired to the API (Close the day first, then Today so far) | Not started |
| F | Day summary and follow-up when an action gets no reply | Not started |
| G | Demo script on real aggregates, with the mock as fallback | Not started |

If time runs short we keep B to E and show F and the campaign summary from the mock.

## 9. Open decisions

- Which campaign and which days we demo on.
- Whether a "team" in the demo is one worker login or a group of them.
- The thresholds, which are assumed for now: 5% buffer for "achieved", capacity of about 460 children a team a day, 30% for an "unusual" plan change.
- Where the service keeps its tables on the dev server.

## 10. Out of scope

Road-aware routing, machine-learned predictions, automatic penalties or payment changes, household-level location in the demo, and any change to shared HCM data.
