# Submission: Agentic Reporting Layer

UnifyHack, use case 06. Licence: [MIT](LICENSE).

**Demo video (4 minutes):** [watch on Google Drive](https://drive.google.com/file/d/1rofcMAy2I8N8kZXzead35ZQlSl8zNXB7/view)

## The problem

A campaign supervisor needs numbers during a campaign and cannot write queries. Today someone else has to build the report, and by then the day it was needed is over.

## What we built

Ask for a report in plain words inside the HCM dashboard. Check a preview, get the file, share it, schedule it, or be told when a figure drops below a level.

| Part | Where |
| --- | --- |
| Report Assistant screens in the HCM dashboard | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/health-dss` |
| Report service (Java, Spring Boot) | [report-service/](report-service/README.md) |
| API contract, with an example for every call | [openapi/report-service.yaml](openapi/report-service.yaml) |
| Report templates: reports are configuration, not code | [../hcm_report_templates.json](../hcm_report_templates.json) |
| Reporting tables | [../ddl/](../ddl/) |
| Workflows for runs, schedules and insights | [../airflow/](../airflow/README.md) |

How AI is used: Claude turns a request into a proposed report, and may reword a summary. It writes no SQL, sees no rows and states no figures. The service checks each proposal against the user's role and area, runs the query and works out every number. [docs/DESIGN.md](docs/DESIGN.md) has the details.

## What works

- **Ask:** the chat proposes a report, asks when a request is unclear, and refines it ("only below 80%"). It answers which area is lowest or highest. It refuses personal data and off-topic requests.
- **Check:** a preview with the row count, the columns to choose and the query behind it. The sample rows are made up and marked so.
- **Get:** Excel, CSV and PDF files, with a short summary. Large reports ask for a confirmation or a narrower choice.
- **Reuse:** saved templates for a person or a team, found from the chat too.
- **Send:** sharing with colleagues, daily, weekly and monthly schedules, and alerts below a level, inside HCM.
- **Notice:** "Needs attention" shows areas behind target and stock to watch without being asked.
- **Stay in your area:** area and role come from the server. A request can only narrow them. Runs, shares and refusals are audited.
- **Languages:** the screens are in English, French and Portuguese.

## Against the use case outcomes

| Outcome | Status | What we did, or did instead |
| --- | --- | --- |
| Plain-language reports | Met, with a limit | Words or the setup choose columns, filters, grouping and dates, and can be refined. Derived figures (such as coverage) are those built into the templates; a user cannot define a new one. Reports cover the data in the templates, not every HCM table. |
| Find and reuse | Met | Standard and saved reports are found from the chat. Templates are saved for a person or a team. |
| Derived insights | Met | A report's summary states trends across cycles, figures below a threshold and outliers, opened from **My reports**. "Needs attention" shows gaps unasked. The summary is not written into the file. |
| Easy sharing | Met as in-app | Excel, CSV and PDF (PDF for short reports), schedules, alerts, and sharing by employee code with in-app notifications. E-mail, SMS and WhatsApp are not sent. |
| Accurate and safe | Met | "How this was calculated" shows the logic; role and area are enforced by the server. Who generated and shared what is kept in an audit table in the service's Postgres and can be read through the API. A dashboard on it, for example in Grafana, is not set up and is a deployment step. The service relies on the HCM gateway for the login check (see Gaps). |

## Gaps

- **No channel outside the app.** Reports, alerts and shares reach people as notifications inside HCM only; desktop pop-ups are being added. E-mail is written to a log, not sent. There is no SMS or WhatsApp. The use case asks for one channel beyond the app, so this part is not met.
- **No login check in the service.** It trusts the user details it is given and must run behind the HCM gateway. Do not put it on a public address without one.
- **No live link to every HCM service.** Roles and templates are read from files, not from MDMS. People, areas and campaigns are read from the HCM databases.
- **No charts.** Reports are tables.
- **Chat not scored yet.** Any score we give will be on our own test questions, not on the organisers'.
- **Stock:** older records do not say whether stock went back to a sender or is still on its way, so those two columns can be empty for them.
- **No data source yet** for the checklist, voucher gap, duplicate household and stock flow by stage reports. They are switched off.
- **Download links:** a link works until it expires, also for another signed-in user it is forwarded to.
- **Not checked:** French and Portuguese wording by a native speaker, accessibility beyond control labels, and security by a penetration test.

## Assumptions

- The top project of a project tree is the campaign, and its levels match the area levels.
- A user's area is the one in their HRMS record. Someone without one is refused.
- A user whose role is not mapped may see coverage totals, never personal data.
- The demo runs on a fixed copy of campaign data. The campaign is over, so the service replays an earlier date (`REPORT_CLOCK_START`). A real deployment leaves this empty.

The full list is in [docs/DESIGN.md](docs/DESIGN.md), section 17.

## Next steps

1. Put the service behind the HCM gateway, with a login check.
2. Send e-mail through the platform's notification service.
3. Read roles and templates from MDMS, so a new tenant needs no file on the server.
4. Explain why an area is behind, by going down area by area.
5. Offer charts, and voice or WhatsApp for field staff.

## Try it

| To | Read |
| --- | --- |
| Run everything on one machine | [compose/README.md](compose/README.md) |
| Follow the demo | [docs/DEMO.md](docs/DEMO.md) |
| Build a screen against the service | [docs/UI-INTEGRATION.md](docs/UI-INTEGRATION.md) |
| Review security and privacy | [docs/SECURITY.md](docs/SECURITY.md) |

## Who did what

From the commit history. It does not show testing, design or domain work.

| Person | Main work |
| --- | --- |
| Holash Chand | Contract, report service, report templates, local stack |
| Sahil Gupta | Schedules; reporting tables for stock, bednet households and users |
| Taniya Pushey | Notifications, workflows, reporting tables by campaign |
| Tulika Kundu | Report Assistant screens, first prototype, demo plan |
