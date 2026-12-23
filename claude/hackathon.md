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

> **Partly out of date:** later on 22 Dec `recommendation-engine/` was merged into the team branch (rules, SQL,
> penalty, feedback). The status and blockers below describe the older Airflow engine only. See
> [recommendation-engine.md](recommendation-engine.md) and [plan.md](plan.md).

## Status: brief's baseline deliverables (from reading code; nothing was run)
| # | Deliverable | State |
|---|---|---|
| 1 | Scheduled daily run | DAG written (17:00 IST). **Cannot run as committed** (below) |
| 2 | Recommendations table in analytics store | `sql/schema.sql`, but in **Postgres**, not ClickHouse; reruns replace rows per rule version |
| 3 | Penalty model | Not found. Definition also undecided |
| 4 | Attribution by boundary (location) | Cannot verify: lives in the missing extract SQL |
| 5 | Versioned rule config | Engine reads MDMS `HCM-SUPERVISOR-NBA.rules`; schema and records not in repo |
| 6 | One working rule per severity | Severities supported; no rules in repo |
| 7 | Superset view | Not in repo |
| 8 | Recurrence across days | Engine reads yesterday's flags |
| 9 | Readiness log | `nba_run_log` table |
| 10 | README + open licence | Neither |

Added scope: field app insights / Accept-Reject / push: **not started**. Console severity-rulesets screen: reads and
saves the campaign's `recommendation-engine` ruleset in MDMS; tested in a browser with stand-in ruleset calls only (see [frontend-health.md](frontend-health.md)).

Code paths: [backend-services.md](backend-services.md) section 8, [frontend-health.md](frontend-health.md).

## Blockers, in order
1. `dags/supervisor_nba/sql/extract_carre_day.sql` and `boundary_names.sql` are read by `engine.py` but are not in git
   (and no ignore rule hides them). Probably on a teammate's machine (assumption). `localdata/generate.py` is missing too.
2. No MDMS rule schema or records.
3. DAG needs Airflow 3 (`airflow.sdk`); the Helm chart in `health-campaign-devops` ships 2.1.4. DAG and persister
   file are not wired into devops.
4. Sandbox DB is read-only: where does the recommendations table live so Superset can read it?

## Stale or inconsistent in the team docs
- They say the job runs at 18:30; the code runs at 17:00 IST.
- `ARCHITECTURE.md` is referenced but not in the repo.
- Guidelines say all six members are mapped in `hackathon/teams.yml` on `main`. The local copy of `origin/main`
  lists five, three with `github: null`, so their commits are not credited on the board.
