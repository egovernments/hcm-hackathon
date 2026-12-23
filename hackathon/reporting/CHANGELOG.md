# Changelog

All notable changes to the reporting layer. Newest first. Add an entry with every change.

## Unreleased

### Report Assistant in the HCM dashboard
- Translation keys with English and French wording; messages from HCM's localisation service take priority.
- Made-up data, a stand-in for the conversation API and sample Excel, CSV and PDF files, with tests. The real APIs will replace these.
- Hooks for the report list and the conversation, the two places that will call the APIs.
- Reports table, report tiles, accessible drop-down and styles in HCM colours.
- Chat button, assistant window with live preview, column editing, download and scheduling.
- New page at dss/report-assistant with its breadcrumb.
- A Report Assistant button on the campaign reports page, carrying the campaign over.
- A note on the code layout, languages, how to run and test it, and what is not done: `docs/report-assistant-dashboard.md`.
- The Report Assistant opens with a campaign already selected and shows the tenant's localised name.
- A preview shows as soon as a report is picked, with the usual choices filled in; tags change them, and chat answers say what they answer.
- The chat button shrinks to its icon after a few seconds and opens up when pointed at.
- My reports has a New report button, and suggests reports when the list is empty.
- A report just asked for is highlighted in the table, with a moving bar while it is made.
- The new report's highlight now shows, and the chat button stays small after a report is closed.
- The tenant is no longer shown: there is only one, and the top bar already names it.
- The campaign dates are level with the middle of the campaign drop-down.
- A notification bell with an unread count and a list: a report that finishes or fails appears there, opens the report when clicked, and can raise a desktop alert. Sample data, shaped like the report service contract.
- Notifications is now a labelled button at the right of the campaign card.
- A deployment can set REPORT_TENANT_ID to ask for another tenant's reports than the signed-in user's.
- The campaign list comes from the report service's context search when REPORT_SERVICE_URL is set.

### Report Assistant prototype (for UI and UX review)
- The assistant now shows chat and preview side by side, takes a whole request in one sentence, shows what it understood as tags, changes the preview by chatting, shows progress steps and "How this was calculated", and fills the screen on a phone.
- A stand-in for the conversation API (`frontend/src/assistant/mockConversation.js`) with simple phrase matching and tests; no AI is called.
- Made-up data and questions (`frontend/src/assistant/mockApi.js`, the one file the real backend will replace), and sample Excel, CSV and PDF files (PDF for reports up to 500 rows), with tests.
- A second page, `/static/assistant.html`: demo sign-in, tenant and campaign choice, a table of scheduled, running and past reports, default reports and saved templates, a floating chat button, and an assistant that asks questions, shows an editable preview, then downloads or schedules. Nothing is saved after a reload.
- A note on the prototype, what the backend needs to provide and proposed next steps: `docs/report-assistant-prototype.md`.

### Checks
- CI builds and tests the backend, the screen and the container, and scans with bandit, pip-audit, npm audit and gitleaks.
- Test runner updated to clear two critical advisories.
- The backend tests no longer need the screen to be built first.

### Added (frontend)
- React project in `frontend/`, set up with the DIGIT UI components, lint, formatting and tests. See `frontend/README.md`.
- One API client and hooks for the campaign and the conversation, with tests.
- Reusable table (50 rows a page), column picker, progress bar, calculation panel and download buttons.
- Animations for new messages, suggestions, table rows, typing and report generation; off when reduced motion is asked for.
- On phones the column tick boxes sit two to a row, and a half-typed campaign number is no longer cleared.
- The backend serves the built screen; the old test page is removed. Docker builds both, and `./run.sh test` also lints and tests the screen.
- New chat screen: campaign summary, suggested questions, preview and report cards, and a fixed question box.

### Added (data)
- Draft reporting marts in `hackathon/ddl/17`–`19`, built once per campaign: stock movements and holder totals (same rules as the stock in hand report), bednet household registration and distribution, users, work per user per day, last sync per user, and registrations per minute and per 5 m square for the anomalies report. Checked on an empty local ClickHouse with tables made from the data dictionary; not yet built on the server.

### Security
- The server answers only to the host names in `ALLOWED_HOSTS`, which blocks DNS rebinding, and sends a strict content policy. The page's script and styles moved to their own files.
- Typed questions and database error text are no longer written to the logs.
- The container runs read-only, with no extra privileges.

### Fixed
- `rpt_household_distribution` (`ddl/18`) no longer reads the whole of `project_task_campaign_field` with `FINAL`: it reads only the campaign's household tasks, without `FINAL`, and takes the largest value per field so duplicate rows are not counted twice. Same result on the server, with far less data read and under half the time.
- Reports added to the report map can be chosen in chat and generated; two places still had a fixed list.
- Request fields and chat length are limited.
- Large children lists no longer exceed the database's query size limit.

### Changed
- Tests are split into one file per module, with new tests for the database client, scope and lookups.
- List reports (children, stock transactions) are described in `report_map.yaml` and built by one engine, so a new report is a new entry in the map.
- Code is formatted and linted with Ruff (`backend/pyproject.toml`).
- The screen follows DIGIT's colours and is light only; the dark theme of the test page is gone.
- Data notes: prefer `*_entity` tables for detail reports, and link stock to a campaign through its project.
- Moved the reporting layer from `reporting/` to `hackathon/reporting/`.

### Added
- Lists of registered households and of user sync, added as entries in the report map.
- List of stock transactions, one row per record, filtered by dates or area. The screen shows the first 5,000; the download has them all.
- Animated progress bar with the time taken while a report is generated.
- Columns of a generated report can be shown or hidden in place, as well as rearranged.
- Entering a tenant lists its campaigns that have delivery data, shown as name (number), to pick from.
- Choice of download format for a report: Excel or CSV. The Excel file has a second sheet saying how the figures were worked out.
- SPAQ stock in hand to date, by health facility or by user, through chat or the column picker. User details are masked unless `SHOW_PERSONAL_DATA=true`.
- Coverage and distribution report by area and cycle, with its SQL and a plain-language explanation.
- Children list, one row per child and dose. Personal details are masked unless `SHOW_PERSONAL_DATA=true`.
- Chat with Claude: asks until report type, area and period are settled, previews with made-up data, refuses what it cannot answer.
- Column selection and arranging (drag, arrows or chat), including country and state in the children list.
- CSV download of the rows on screen.
- Tenant and campaign selection per request.
- Stage-wise team plans and data context.

### Known limitations
- No sign-in or area permissions: run on localhost only.
- SMC campaigns only. Stock and registration reports are not built.
- At most 5,000 rows; no background jobs yet.
- Reads `dm_` and entity tables; moving to `stg_` or prepared tables is pending.
