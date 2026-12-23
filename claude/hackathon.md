# Hackathon: The Daily Dozen, Supervisor Next Best Action

Snapshot of 2026-12-22. Originals: `health-campaign-services/insights-engine/docs/HACKATHON_CONTEXT.md` (scope, decisions)
and `HACKATHON_GUIDELINES.md` (rules, official brief). Read those for detail; re-check this status against the code.

## Must-follow
- Repo is **public**: no keys, passwords, server addresses or data rows.
- Team branch is `the-daily-dozen`; never push to it or `main` directly unless told to (see `CLAUDE.md`). Hackathon runs 22-24 Dec; a review bot reads the latest commit about 22:00 nightly.
- Build on DIGIT HCM. Only aggregates in slides/video. No re-identification, no row-level data off the sandbox.
- Submit: demo video (3-5 min), repo, slide deck, plus `SUBMISSION.md` (not in repo yet).

## What we are building
Daily rule run per carré (level 5), rolled up to the health facility (CS, level 4), stored with evidence, ranked,
ready before the 18:00 meeting. Shown in Superset. Added scope: push + insight cards with Accept/Reject in the field app.

> `recommendation-engine/` (rules, SQL, penalty, feedback) is a separate engine on the team branch. The status and
> blockers below describe the Airflow pipeline: `insights-engine/` and DAG `supervisor_next_best_action_daily`. See
> [recommendation-engine.md](recommendation-engine.md) and [plan.md](plan.md).

## Status: brief's baseline deliverables (from reading code; nothing was run)
| # | Deliverable | State |
|---|---|---|
| 1 | Scheduled daily run | DAG `supervisor_next_best_action_daily`, hourly; each campaign runs in the two hours before its own meeting time |
| 2 | Recommendations table in analytics store | `nba.insights_recommendation` (`utilities/airflow-dags/dags/supervisor_next_best_action/tables.sql`), in **Postgres**, not ClickHouse; insert-only, written by the DAG itself |
| 3 | Penalty model | Not built (engine README: not defined yet) |
| 4 | Attribution by boundary (location) | Records placed in the carré their GPS point falls in; needs real carré outlines in the campaign file |
| 5 | Versioned rule config | MDMS `HCM-INSIGHTS.Ruleset`; schema and default ruleset in `insights-engine/mdms/` |
| 6 | One working rule per severity | Default ruleset has R01-R12 across all four severities; R02 and R07 are blocked drafts |
| 7 | Superset view | Views `insights_cards` and `insights_current` exist; no dashboard in repo |
| 8 | Recurrence across days | `days_flagged` and `cleared`, from the previous day's flags |
| 9 | Readiness log | `nba.insights_run`, `nba.insights_run_rule`, `nba.insights_run_finish` |
| 10 | README + open licence | `insights-engine/README.md` exists; licence not checked |

Added scope: field app insights / Accept-Reject / push: **not started**. Console severity-rulesets screen: reads and
saves the campaign's `recommendation-engine` ruleset in MDMS; create and update work on the sandbox (see [frontend-health.md](frontend-health.md)).

Code paths: [backend-services.md](backend-services.md) section 8, [frontend-health.md](frontend-health.md).

## Blockers, in order
1. Table and column names in the metric SQL come from a mock, not the real database (engine README); `python -m engine check` has to pass on real data first. R02 and R07 stay blocked until their tables exist.
2. The MDMS schema `HCM-INSIGHTS.Ruleset` and its records are in `insights-engine/mdms/`; whether they are loaded in any MDMS is not known from the repo.
3. DAG needs Airflow 3 (`airflow.sdk`); the Helm chart in `health-campaign-devops` ships 2.1.4. DAG and persister
   file are not wired into devops.
4. Sandbox DB is read-only: where does the insights data live so Superset can read it? (Engine writes Postgres.)

## Stale or inconsistent in the team docs
- They say the job runs at 18:30; the DAG runs each campaign in the two hours before its own meetingTime, so the list is ready before the meeting.
- `ARCHITECTURE.md` is referenced but not in the repo.
- Guidelines say all six members are mapped in `hackathon/teams.yml` on `main`. The local copy of `origin/main`
  lists five, three with `github: null`, so their commits are not credited on the board.
