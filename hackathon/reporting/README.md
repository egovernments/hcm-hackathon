# Agentic Reporting Layer (UnifyHack, use case 06)

Ask for a campaign report in plain language. Get the table, the logic behind it, a short summary, and ways to share it.

Status: works end to end on sandbox data, from the question in the HCM dashboard to the downloaded file. Sharing, schedules and alerts stay inside HCM: nothing is sent by e-mail or SMS yet. What works, the gaps and the roadmap are in [SUBMISSION.md](SUBMISSION.md).

| To | Read |
| --- | --- |
| Run it on one machine | [compose/README.md](compose/README.md) |
| Understand the design | [docs/DESIGN.md](docs/DESIGN.md) |
| Change the report service | [docs/RULEBOOK.md](docs/RULEBOOK.md), then [report-service/README.md](report-service/README.md) |
| Work on the screens | [docs/UI-INTEGRATION.md](docs/UI-INTEGRATION.md) |
| Review security and privacy | [docs/SECURITY.md](docs/SECURITY.md) |
| Give the demo | [docs/DEMO.md](docs/DEMO.md) |

`backend/`, `frontend/`, `plan.md` and `plan/` are the first prototype and its plan. [DEPLOY.md](DEPLOY.md) puts that prototype on the hackathon sandbox.

Licence: [MIT](LICENSE).
