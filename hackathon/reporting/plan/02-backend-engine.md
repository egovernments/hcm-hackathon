# Backend 1: report engine

> Superseded where they differ by `docs/DESIGN.md` and `docs/PLAN.md`: the audit log is in Postgres, not SQLite, and background jobs run in Airflow.

Read `00-shared-context.md` first. You turn a report spec into permitted, correct results.

| Stage | Do | Output | Done when | Needs |
| --- | --- | --- | --- | --- |
| 1 | FastAPI project in `hackathon/reporting/backend`; mock `/datasets`, `/reports` | Running API | Frontend can call it | Nothing |
| 2 | Catalogue loader, spec validation, parameterised SQL builder, logic in words | Distribution report | Coverage by ward and cycle matches verified totals | Views, catalogue |
| 3 | Role and area checks inside the builder; restricted columns | Permission layer | Another district is refused, also by direct API call | `rpt_user_access` |
| 4 | Background jobs with chunking and progress; CSV and Excel; audit log (SQLite) | Child list and export | Progress shown; export has only ticked columns | Child view |
| 5 | Deploy with Backend 2 | Server URL | Demo runs there | Server |

Also: made-up sample rows from column types (stage 2); row estimate before running; size limits from the shared context; cancel.

Rules: bind all values as parameters; allow only catalogue columns; always filter tenant and campaign; set time and row limits; escape cells starting with `=`, `+`, `-`, `@` in exports.

Tests: spec validation, SQL output, permission refusals.
