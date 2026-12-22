# Planned design (stated by the team member, 2026-12-22)

Spec: `../../Supervisor Next Best Action Spec.md` (outside this repo, so it is not copied here).
Current code fit: [recommendation-engine.md](recommendation-engine.md).

## Flow
1. Field data syncs about 17:00-17:30.
2. DAG runs, updates dashboards.
3. Dynamic ruleset per campaign type, with predefined factors.
4. Superset KPI dashboard, on 5. ClickHouse.
6. Ruleset factors are free-form (probably JSONB). An AI layer takes factors, database model context and campaign
   details (campaign day, problem size), generates ClickHouse SQL, and the SQL is run.
7. Personas: Campaign Manager (configures campaign, supervises supervisors); Campaign Supervisor (manages teams).
8. AI layer turns rules + query results into next-day actions (about top 10) per persona.
9. Feedback: approve or discard; reasoning optional.
10. Feedback persisted in Postgres with the insight.
11. High-level feedback summary is context for the next run.
12. Repeated discards lead to suggested ruleset changes for the Campaign Manager.

## Recommendations (proposed, not yet agreed)
- Build on `recommendation-engine/`; do not start a third engine. Take schedule and level roll-ups from `airflow-dags/supervisor_nba`, then remove that one.
- Step 6: generate SQL when a factor is created or edited, not nightly. Validate, have the manager approve a preview,
  store it versioned; the daily run executes stored SQL. Guardrails: read-only ClickHouse user limited to the tenant,
  single SELECT, time and row limits, fixed output columns (boundary_code, value, numerator, denominator).
- Keep trigger, score and ranking deterministic; the model words and explains.
- Cap at 10 without ever dropping critical or "cannot verify (not synced)" items.
- Rule-change suggestions need manager approval and never suppress critical rules.

## Ask later (2026-12-23: architecture plan still in progress)
- AI-written SQL: on factor save with approval, every night, or both?
- Where supervisors give feedback: web console, field app, or both? (Superset cannot take input.)
- Build on `recommendation-engine/`, or a fresh design?
- ClickHouse for results and tests: local, shared writable, or read-only?
