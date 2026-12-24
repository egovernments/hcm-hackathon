# Demo plan and self-score

Scores are our own estimate against the judging criteria, not a judge's result.

## Self-score

| Criterion | Now | Evidence to show | Three next steps |
| --- | --- | --- | --- |
| 1 Innovation | 3 | A sentence becomes a report preview. The assistant answers "which area is lowest" with figures the server works out, not the model. It refuses personal and off-topic questions. | The "Needs attention" strip is on the screen: show it first. Say why AI is needed: no report skills required. Name the "why is this area low" drill-down as roadmap. |
| 2 Working solution | 3 | Runs end to end on sandbox data: real queries, real Claude calls, file downloads, automated tests on service and screen. | Merge the screen changes. Run the whole demo once from a clean start. Record a backup video. |
| 3 User-centric design | 3 | For campaign supervisors: preview before creating, plain wording, narrowing for large files, English and French, fits a phone width with no sideways scroll of the page. | Name the user and their task in the first 20 seconds. Run a proper accessibility check (only control labels were checked). Show the phone view once. |
| 4 Real-world applicability | 2 | Large reports are handled. Personal columns are masked. | State how test campaigns, duplicates and half-filled GPS are handled, or list them as gaps. The duplicate households report has no data source yet. Write the adoption path (DEPLOY.md is the start). |
| 5 Platform and reuse | 3 | Reports, roles and limits are configuration. Area names come from HCM. No tenant code is hard-coded in the service or screen. | Run one report for a second tenant (project data exists for several) and show it. Show the template file. Explain how a new state is added. |
| 6 Completeness | 2 | Assumptions are recorded in DESIGN.md, section 17. | Add SUBMISSION.md with "what works, gaps, assumptions, roadmap". Update the README status line. Add the deck. |
| 7 Technical soundness | 3 | Secret scan of recent history is clean. Previews and limits protect the database. Every run is audited. | Say plainly that there is no login check in the service yet: it trusts the user details sent to it, and production needs the HCM gateway. Use a read-only database account. Show the architecture on one slide. |
| 8 Collaboration and story | 3 | Commits over several days from the whole team. | Commit the remaining screen work. Make the deck, video and SUBMISSION.md tell the same story. Say who did what. |
| + Responsible data use | 3 | Previews use made-up rows. Personal columns are masked. Downloads are audited. | Demo summary reports, not row lists. Turn username unmasking off unless you can justify it. Never put a downloaded file in the repo or slides. |

## Demo script (about 6 minutes)

The story: a campaign manager needs numbers during a campaign and cannot write queries. They ask, check what they will get, send it on, and ask to be told when something slips.

| Time | Do | Say |
| --- | --- | --- |
| 0:00 | Nothing yet | Who the user is and what takes them hours today. The campaign is over, so the service is replaying 15 February 2025. |
| 0:30 | Chat: "Show coverage by ward, lowest first" | There is no "ward" here, so it asks. It does not guess. |
| 1:00 | "Show coverage by district, lowest first" | A preview before anything is made. Open "How this was calculated" to show the query. |
| 1:45 | "Only districts below 80%" | Refined by talking. |
| 2:15 | Create report; open the file from My reports | A real file in seconds, with the district figures. |
| 2:45 | "Needs attention" strip: **Look inside** the district furthest behind | It points at the problem before anyone asks, and leads into it. Press **×** only in the real demo: the finding stays dismissed. |
| 3:00 | Share, with your own employee code; open Notifications | Sent to a colleague inside HCM. |
| 3:30 | Create a report, Coverage by boundary: "Alert me when below" 80, then "Schedule it" | It watches and sends for you. |
| 4:15 | Back to the chat: "Is there a district coverage report saved?" | Found by asking. |
| 4:45 | "List of all beneficiaries for the whole campaign" | It asks to narrow instead of handing over a huge file. Do not create it. |
| 5:15 | "How many children will we miss next month?" | It says it cannot. |
| 5:45 | One slide: architecture, what is left, roadmap | |

## Before the demo

- [ ] Save a team or personal report first, named "District coverage", for the 4:15 step.
- [ ] Set the alert and the schedule at least 10 minutes early: the schedule is checked every 5 minutes. Alerts are checked by a daily job, so start it by hand: `docker exec hcm-report-airflow-1 airflow dags trigger insight_refresh`.
- [ ] Run the script twice on the demo machine and record the backup video.
- [ ] Do not ask for "the last three days" of coverage: earlier cycles then show 0%.
- [ ] At the 4:45 step, do not tick the box that allows the large file, so it is not created.
- [ ] No password, key or database address on screen.

## Not to claim

- Trend lines or charts: reports are tables.
- Email, WhatsApp or SMS: sharing, alerts and schedules stay inside HCM.
- A district user being refused another district, on this tenant: it was checked on another tenant through the API.
- A score on the organisers' test questions: the repository has none.
- The audit trail on screen: it is recorded and read through the API.

## Replaying a finished campaign

Set `REPORT_CLOCK_START` for the report service and the same value as `REPORT_CLOCK_START` in the screen's global configuration. Leave both unset in any real deployment.
