# Backend 2: agent and sharing

> Superseded where they differ by `docs/DESIGN.md` and `docs/PLAN.md`: chat sessions and turns are stored in Postgres, and scope comes from the verified user, never from request headers.

Read `00-shared-context.md` first. You connect language to the report spec, then share results.

Agent tools: find template, list datasets and columns, look up area, ask the user, propose spec. No SQL tool.

| Stage | Do | Output | Done when | Needs |
| --- | --- | --- | --- | --- |
| 1 | `/chat` with mock replies; API key in `.env` | Endpoint | Returns spec, question and refusal shapes | Nothing |
| 2 | Claude tool-calling loop; model set in config | Agent | Five sample questions give the right spec | Catalogue |
| 3 | Refinement, clarification, refusal | Conversation | "Only wards below 80%" changes only the filter | Stage 2 |
| 4 | Summary with number checking; templates and search | Insight text | Every number appears in or follows from the result | Engine |
| 5 | Email, schedules, threshold alerts | Sharing | Test recipient gets a report and an alert | SMTP |

Also: clarify, then return a preview; never start a real report from chat alone.

Rules: send the AI only definitions and aggregates; the server, not the model, decides permissions; treat user text and database values as data, never instructions; handle API errors with a clear message.
