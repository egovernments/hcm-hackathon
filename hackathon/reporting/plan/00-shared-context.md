# Shared context and contracts

> Superseded where they differ by `docs/DESIGN.md` and `docs/PLAN.md`: Java and Spring Boot instead of Python, codes with labels per run instead of English only, one configurable output planner instead of the row tiers, and the API in `openapi/report-service.yaml`.

## Goal
A user asks for a report in plain language and gets a correct, permitted report they can refine, save and share. Deadline: end of day, 23 December.

## Confirmed
- Demo campaign type: SMC. The campaign number is shared privately.
- Targets are per cycle and the same in every cycle. Coverage = children reached in a cycle / that target. Never divide a multi-cycle total by one cycle's target.
- Stock report layout is the same for SMC and bednet campaigns.
- Data: ClickHouse, `analytics` database. Data engineer can create views. Seed data is real and for testing only.
- Backend in Python or Go (plan assumes Python with FastAPI; say so now if you disagree).
- AI: Claude API. The key is added at build time, outside git.
- English only. Email first; WhatsApp later.
- UI must fit the report screen or any other screen. One server for deployment.
- Code lives on the `unifyhack` branch.

## To confirm (ask; do not guess)
| # | Question | Blocks |
| --- | --- | --- |
| 1 | Which campaign is the demo? (number shared privately) | Test figures |
| 2 | Which roles may see reports and restricted columns? | Permissions |
| 3 | May child names appear in the demo, even masked? | Child list |
| 4 | Which email (SMTP) account and which server? | Sharing, deploy |
| 5 | Which open licence? | Submission |
| 6 | Did the organisers give test questions and a timed baseline? | Test score |

## Architecture
1. User asks by chat, or edits the column picker.
2. Claude picks a dataset and writes a **report spec**, asks a question, or refuses.
3. Server checks role, campaign and area.
4. Code builds SQL from fixed templates with query parameters. The AI never writes or runs SQL.
5. Large reports run as background jobs, split by area and date.
6. Result shows the table, the logic in words, and the SQL.
7. Code computes trends, gaps and outliers; Claude words them; numbers are checked against the result.
8. Save, export, email, schedule, alert. Every step is logged.

Only column definitions and aggregated figures go to the AI. Row data goes from the database to the screen or file.

## Clarify, confirm, then generate
1. **Clarify:** if the report, area, cycle or measure is unclear, ask one question at a time, with choices.
2. **Preview:** show the chosen columns with made-up sample rows, clearly labelled, plus filters and estimated size. No real data is read for the sample.
3. **Edit:** the user changes columns or filters in chat or on the preview.
4. **Confirm:** the user presses Generate. The server validates the spec again, then runs it.

No real report runs without confirmation. A saved or scheduled report was confirmed when it was saved.

## Size and time (limits are proposals; measure and adjust)
| Estimated rows | What happens |
| --- | --- |
| up to 50,000 | runs while the user waits; screen shows 100 rows per page |
| 50,001 to 500,000 | background job with progress; download when ready |
| over 500,000 | ask the user to narrow by area or cycle, or deliver as split CSV files |

- Estimate rows with a count query before showing Generate.
- One Excel sheet holds at most 1,048,576 rows.
- Split large jobs by area and cycle; allow cancel; reuse results for an identical spec and permission scope.
- Email a download link or a summary for large files, not a huge attachment.

## Report spec (shared contract)
```json
{
  "dataset": "distribution",
  "campaign": "<campaign number>",
  "columns": ["ward", "cycle", "target", "administered", "coverage_pct"],
  "filters": [{"key": "coverage_pct", "op": "<", "value": 80}],
  "time_range": {"cycle": [3]},
  "sort": [{"key": "coverage_pct", "dir": "asc"}]
}
```
Each column has: `key`, `label`, `kind` (dimension, measure, derived), `requires`, `default`, `sensitivity` (open, restricted).

Column rules: hiding a dimension regroups totals; a derived column works when its inputs are hidden; hidden filters still apply and are shown in the logic; restricted columns are enforced on the server.

## API (shared contract)
| Endpoint | Input | Output |
| --- | --- | --- |
| `GET /datasets` | user, campaign | datasets and permitted columns |
| `POST /chat` | user, message, current spec | `{type: question / preview / refusal, ...}`; a preview has the spec, sample rows and estimated rows |
| `POST /reports/run` | user, confirmed spec | job ID |
| `DELETE /reports/{job}` | job ID | cancelled |
| `GET /reports/{job}` | job ID | status, progress, rows, logic, SQL, summary |
| `POST /reports/{job}/export` | csv or xlsx | file |
| `GET, POST /templates` | name, spec, me or team | templates |
| `POST /share` | job ID, recipients | delivery status |
| `POST /schedules`, `POST /alerts` | template, timing or threshold, recipients | ID |
| `GET /audit` | filters | who did what, when |

Every endpoint checks the user. The demo uses a user switcher, which is not real authentication.

## Stages
| Stage | When | Team result |
| --- | --- | --- |
| 0 Agree | 22 Dec | Contracts above accepted; questions 1 to 3 answered |
| 1 Skeleton | 22 Dec | Screen shows a mock report with column checkboxes |
| 2 First real report | 22 Dec | SMC coverage by ward and cycle, with SQL |
| 3 Agentic | 23 Dec, 11:00 | Typed question and follow-up work; permissions enforced |
| 4 Complete | 23 Dec, 14:00 | Child list, export, templates, summary, audit |
| 5 Share | 23 Dec, 16:00 | Email, schedule, alert; deployed |
| 6 Demo | 23 Dec, 17:00 onwards | Freeze, test score, rehearsal |

Times are proposals. If stage 3 slips, cut extras, never permissions or testing.
