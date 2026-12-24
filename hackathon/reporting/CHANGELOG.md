# Changelog

All notable changes to the reporting layer. Newest first. Add an entry with every change.

## Unreleased

### The sandbox runs images built by GitHub Actions
- The workflow "UnifyHack images" builds Airflow, the report service and the dashboard on every push to `unifyhack` and pushes them to the GitHub registry, tagged with the commit. The server builds nothing.
- Each `deploy.sh` takes the commit to run: `SANDBOX_SSH=<login> hackathon/reporting/report-service/deploy.sh <commit>`. Settings stay in the `.env` on the server.
- The dashboard is a service of its own, `app`: it passes `/report-service/v1/` to the report service and every other request to HCM.
### Errors name the support team
- An error on the screen says "Reference for support: DST Team" instead of the request id. Pointing at it shows the id, which finds the request in the service's log. The name is the text `HCM_RA_SUPPORT_TEAM`, so a deployment can change it in HCM's localisation.

### Demo video linked in the submission
- Added: `SUBMISSION.md` links the demo video.

### The calendar opens from a date box
- Fixed: in Chrome and Edge the calendar of a date box (schedule dates, report dates) did not open. The health stylesheet places the calendar icon with `position: absolute`, and the Report Assistant's date boxes gave it no positioned box, so the icon sat on the panel's edge, away from the box. The date boxes now hold their icon in their own layout, centred like the clock of a time box.

### A chat answer lost on the way is fetched again
- When the connection drops before a chat answer arrives, the screen sends the message once more with the same key. The service returns the answer it already saved, so the user no longer sees "The report service could not be reached" for a message that was answered.

### Every report has its own icon
- The reports for one campaign type, and the newer shared ones such as stock transactions and unsynced devices, showed the same document icon. Each now has its own icon and colour, on the report cards and in the chat.

### Insights for every campaign with a finished report
- `/internal/insights/_refresh` no longer needs `tenantId`. Without it, the service refreshes every campaign that has at least one completed report run.
- The report service refreshes those campaigns one by one; a campaign that fails is logged and the others go on. A report run that completes refreshes the insights of its own campaign in the background, without delaying or failing the run.
- The DAG `insight_refresh` makes one call without a tenant. `REPORT_INSIGHT_TENANTS` is gone from Airflow, the local stack and the deploy notes.

### Reports shared with you stay in your list
- Run search takes `includeShared`: with `mine`, it also returns runs shared with the caller in that campaign, only while the caller's current areas still cover them (the same check as opening the run). It needs `contextId`.
- New index on shares by recipient.
- The Reports list asks for shared runs too, so a report shared with you is still there after a page refresh. A shared report opened from a notification is no longer counted twice.

### The submission says how each outcome is met
- `SUBMISSION.md` has a table of the use case outcomes: what is met, what is partly met and what was done instead. It also names Portuguese among the screen languages.

### The tags of the report window open their own list
- Dates and Area at the top of the report window are now lists: an answer is picked right there, and custom dates are filled in right under the tag. The chat no longer asks the question again. While the chat asks for a report's choices, what is picked on a tag counts as the answer there.

### The screen has the new summary wording
- The screen's copy of the service's report wording includes the period and area sentences.

### Log in straight to the Report Assistant
- The "Older reports" link is gone from the Report Assistant: that page is not set up.
- After login the dashboard opens the Report Assistant, where a report service is set up. A link to another page still opens that page.
- The banner that asked to turn on desktop messages when a page loaded is gone. The report window still offers them.

### No more resize error over the screen
- The Report Assistant now reacts to a change of size one frame later, so the browser no longer reports "ResizeObserver loop completed with undelivered notifications".

### Period and areas in the report summary
- The summary of a finished report now says the period it covers (its dates and number of days, or the whole campaign) and its areas by name, right after the row count.
- At most 10 area names are listed and the rest are counted; `REPORT_SUMMARY_MAX_AREAS` changes the number. The French and Portuguese wording needs checking by a speaker.
### ClickHouse outage
- After the scope source fails for a user, it is not asked again for that user for one minute (`REPORT_SCOPE_CACHE_FAILURE_BACKOFF`). Meanwhile the last known scope is served, or 503 when there is none. Only one request per user asks the source at a time, so a polling page no longer sends a query on every call.
- With the label source down, area and column labels fall back to their codes and the service's own wording, instead of failing the request.

### ClickHouse outage
- While the campaign list cannot load, the page still shows the error with Try again, the notification inbox and the user's reports of every campaign, with download only.

### Your templates and team templates have their own sub-tabs
- Create a report has three sub-tabs, each with its count: Default templates, Your templates and Team templates. A template of a kind the page does not know is shown with the default templates, so it is not lost.
### The chat suggests a grouping or a filter
- After the required questions the chat asks what else fits this report, such as "One row for each of which area type?" or "Only the areas that are behind?": at most three, one at a time, each with a Skip. The questions and their wording come from the service (`questions` of a preview); without any the summary comes at once, as before.
- What was picked is listed in the summary. A tap asks it again, where it can also be dropped. An answer that switches to another report, such as totals instead of a list, moves the window beside the chat to that report too.
- A cycle the report must cover in full can no longer be tapped in the summary.
- The file type and the columns chosen in the chat are carried to the panel beside it.

### Your templates and team templates have their own tabs
- The page has four tabs: My reports, Create a report, Your templates and Team templates. Create a report shows only the default reports. A template of a kind the page does not know is shown there too, so it is not lost.
- Reports and templates are always cards; the dropdown on the page is gone. The chat keeps its dropdown.
- An empty sub-tab says how a template gets there and has a button that opens the default templates.
- A template just saved is on its sub-tab at once, without a reload of the page.
### Reports that were waiting for Airflow
- Fixed: a report created while Airflow was down waited for ever unless someone opened it. The schedule dispatcher's call now also hands waiting reports over, and ends one whose workflow failed.

### Questions that fit the report
- A template carries `filterRules`: which filters it needs, their defaults and the area types it takes, so a screen can ask before the report runs.
- A preview carries `questions`: at most three things the user could still choose for this report, best first, worked out from its own filters and groups, the role and the areas. No model call. Send the keys already asked back in `askedQuestions`.
- Asked where they fit: dates, area type, cycle, listed statuses, product, role, hours without a sync, only the areas below 80%, one total per area, or a summary instead of a list. Every option is checked before it is offered. Users and facilities are never listed.
- Settings: `REPORT_QUESTIONS_MAX`, `REPORT_QUESTIONS_MAX_OPTIONS` and `REPORT_QUESTIONS_BEHIND_PERCENT`.
- Questions, starter questions and next steps have several wordings and move on with every new chat. A chat does not offer the same one twice. What the insights raise still comes first.
### A report opens with a question
- The window of a report no longer starts with "I have filled in the usual choices". A card asks something the report answers, such as "Who is falling behind?", and shows what the service found as small bars. Without a finding there are no bars and no figures.
- Tiles such as "Only below 80%", and "Surprise me", start the questions in the chat with that choice made. Nothing is created before the summary there.
- The question and the tiles change from one opening to the next, and the same finding is not told twice in a row, also in a new chat and beside the chat button. The browser remembers only codes, for each user and campaign.
- The tags at the top of the window follow what is chosen in the chat, and a tapped tag asks there.

### The chat asks its questions in the chat
- "Create report" in any chat no longer opens a window. The chat says what the report shows and what is already clear, then asks for the rest one question at a time: area, period, cycle, other required filters and file type.
- The last step lists every choice with the number of rows. A tap changes a choice. Only "Create now" and "Confirm schedule" there create anything; a schedule asks how often, which day, what time and until when.
- A large report, one too long for PDF and one without rows are explained in the chat too.
- Something typed in between goes to the assistant with the choices so far, and the questions go on from its answer.
- The chat stays open after a report was created or scheduled, and asks there about a weekly schedule. "Run again" in My reports keeps its window.

### Every required choice is made by the user
- Nothing is created or scheduled until the file type, area, dates and cycle are chosen, as far as the report has them. "All areas", "Whole campaign" and "All cycles" are choices like any other, and custom dates need both From and To. What the question already said counts as chosen.
- A schedule starts empty: how often, date, time and end date are for the user to choose.
- Each open choice is marked "Required", and the buttons name what is still missing.
- "Run again" and the weekly question keep the earlier report's choices, now with its file type.
- The window tells what the report contains: what it is, what it covers, its row limit, order and columns, and a few made-up rows.

### Chat: questions and next steps from the data
- The starter questions follow the insights of the session: the findings after the first bring their question first, and the question the screen already asks about the first one is left out. At most three.
- An answer offers one next step: look inside the area it named, or compare with the cycle before. Picking it needs no model call.
- Fixed: the user performance and daily distribution reports listed a cycle filter that their data cannot serve, so choosing a cycle was refused. The filter is gone; dates still work.
### Creating a report always asks first
- Fixed: "Create report" under an answer still created the report at once in the window of a template, and beside an open report in the chat. Every chat now opens the window with the area, cycle, dates and file type first.
- Escape closes only the window on top.

### Summary in My reports
- A finished report has a "Summary" button that opens the service's own summary under its row.

### Pages in My reports
- My reports is split into pages. The number of rows follows the height of the window, with at least five.
- Every report can be reached, not only the newest 50. Older ones load as the pages are turned, and a search looks through all of them.
- The numbers on the filters count every report. A new report, or one from a notification, opens on its own page.
### Findings in the chat
- A new chat opens with one thing the service noticed in the campaign, with "Look closer", which asks the chat about it, and "Create report", which opens the window to check the choices first. "Show me another" goes on to the next one, then to what others ask for.
- A finding that was dismissed, or that the greeting already told, is not told again. Without a finding the chat opens as before.
- After a report is created from the chat, the chat button asks once whether to schedule it every week, when the role may schedule and that report has no schedule yet. "Yes" opens the schedule form with every week chosen; nothing is scheduled before it is confirmed there.

### Check a report before the chat creates it
- "Create report" under an answer of the chat opens a window with the report's area, cycle, dates and file type, to run now or schedule. Nothing is created before the user confirms there.
- Run again can change the cycle too. An empty cycle means all cycles.
- Where the choices hold no rows, the window says so and does not create an empty report; it can still be scheduled.
### Fewer failed checks
- Each commit is checked once, not twice, and a newer commit on a pull request stops the older check.
- Maven waits and tries again up to 10 times when its registry refuses a download, and the image build reuses what the tests downloaded.

### Pinned headers
- The tabs, the filters with search and "New report", and the column names stay in view while the reports scroll. On a phone only the tabs stay.

### More room for the reports
- The title, campaign, dates, "Older reports" and notifications share one row, and "Needs attention" is one line that opens and closes. The browser remembers the choice.

### Keyboard and greeting fixes
- Fixed: Escape did not close the chat window. Over a report opened from the chat it still closes only the report.
- Fixed: closing a report window or the chat lost the keyboard's place. It goes back to what opened the window, or to the chat when that is gone.
- Fixed: the greeting covered report buttons until it was dismissed. It folds away into the chat button when the user scrolls, presses Escape or leaves it alone; the button then shows a "1", and the chat still has the greeting and its choices.
- Fixed: Tab left an open report window for the page behind it.
- Fixed: answering a question of the chat lost the keyboard's place. It goes to the message box.
### Findings panel fixes
- Fixed: a finding about a lower area could not be dismissed ("no longer available"). An area outside the user's own is still refused.
- Fixed: the "Stock to watch" sentence stayed in English on a French or Portuguese screen.
### Keyboard and contrast
- Fixed: "Create a report" could not be reached with the keyboard. The arrow keys, Home and End move between the tabs, and "New report" takes the keyboard along.
- Fixed: the file type and template choices did not show where the keyboard is.
- "Older reports" looks like a link.
- Tabs, counts, the "running" status, chat tags and placeholders are darker, for a contrast of at least 4.5 to 1.
### Transaction type filter of the stock reports
- Fixed: "Issued", "Received", "Lost" and "Damaged" found nothing, and "Returned" missed older records. Each choice now finds the movements it names.
- Returned, lost and damaged stock is found only under its own name, not also under "Received" or "Issued", as in the stock reconciliation. A dispatch that was accepted is found under both "Issued" and "Received", because newer campaigns keep one record for both ends.
- The transaction type column says "Issued" instead of `ISSUED`, in English, French and Portuguese.
### Listed values in words
- Fixed: report files, sheet names and preview rows showed codes such as `BENEFICIARY_REFUSED`. Values listed in the template file now read as words in the user's language. A code that is not listed stays as it is.
### Report names and columns in the user's language
- Fixed: the screen showed report names, column headings and "How this was calculated" in English words made from the codes. It now carries the service's English, French and Portuguese wording, and a test fails when the two differ. Wording from HCM still comes first.

### Browser pop-ups
- Every dashboard page offers to turn on notifications until the user answers; "Not now" is remembered in the browser. A desktop message now has an icon and stays until it is clicked, closed or dealt with on the page.

### The chosen campaign stays after a reload
- Fixed: reloading the Report Assistant went back to another campaign. The choice is now kept in the page address.
- Fixed: yes/no columns showed `1` or `0` in report files and `true` or `false` in some previews. They now read Yes or No in the user's language.
- Fixed: the delivery status filter of the household reports found no rows, because the column holds a flag and not the listed code.

### Opening a shared report
- Fixed: "Open" on a "shared with you" notification did not show the report. It now opens in its own campaign, listed and ready to download, or the screen says that the user cannot open it.

### Usage insights on the screen
- The findings panel shows what others ask for, and opens that report.

### AI usage and limits
- Dashboard: an "AI usage" button beside the notifications, for roles with `AUDIT`, opens the usage in a compact window (30-day totals, a table with a total row, readable user, task and day names), and a clear chat message when an AI limit is reached.
- Contract: `AI_QUOTA_EXCEEDED` (429) on chat messages, `meta/usage/_search` for roles with `AUDIT`, and the caller's `budget` on a chat answer.
- Usage log: every model call writes one `llm_call` row with tokens, cost estimate, latency and status, and no prompt or chat text.
- Limits: daily tokens per user, turns per chat session and monthly model cost per tenant, all configuration.
- Usage search: totals by user, session, day, model or task, for cost checks.
- Usage totals count calls refused by a limit apart (`refusedCalls`), not as calls or failures. A fallback call writes one row per model tried, each priced at its own rate. A failed usage write no longer breaks the answer.
- One chat turn in flight per user: a second message waits up to `REPORT_CHAT_TURN_WAIT` (default 2 s), then answers 409 `CHAT_TURN_IN_PROGRESS` (retryable). The dashboard says the assistant is still answering.
- Docs: design, threat model and rulebook cover usage, limits and cost.
### Usage insights
- `insights/_search` returns `usage`: the most requested reports for the caller's areas, and what others with the caller's role use. It names nobody and needs at least `REPORT_INSIGHTS_MIN_USERS` different people (default 3).
### Report Assistant in Portuguese
- The Report Assistant has Portuguese wording for every `pt_*` language. A text missing in French or Portuguese reads English. A native speaker has not checked it yet.

### The chat button speaks up
- The closed chat button can say one useful thing: a report is ready, areas are behind, or a report made often could be scheduled. "Yes" leads straight there.
- At most once per visit, never over a window or while the user types, and closed with "No, thanks" or Escape. With nothing useful to say it stays quiet.
### Chat screen: the report window
- The Create a report window talks to the real assistant, which is told the area, period and columns set there. It no longer matches keywords.
- Where the chat is off for the role, the window says so and keeps the tags.

### Straight to the Report Assistant
- "View reports" on a campaign opens the Report Assistant. "Older reports" there leads to the campaign reports page, which stays as it was.
- Fixed: a link carries the campaign's number, but the screen compared it with another id and opened the first campaign without a word. It now matches the number and asks the user to choose when none fits.

### Clear results after sharing and saving
- Sharing tells, by employee code, who did not get the report and which codes are not known. The form stays open with those codes until everyone has it.
- "Saved" shows only after the service has saved the template. A template can be saved for the user alone or, for a role that may share, for the team.
- Share is not offered to a role that may not use it.
### Chat screen: new chat
- A small icon button in the chat header starts a new chat.
- When the service has closed a chat after a break, the screen opens a new one, keeps the old lines and sends the message once more with the last report.
- A form sent in the chat shows what was filled in, not the word "Send".

### Chat screen: window
- The chat window can be resized from its top left corner, by dragging or with the arrow keys, and has a bigger/normal size button. The browser remembers the size.
- The last report stays on show after a reply without one, and the chat beside it scrolls to the newest line.
- Fixed: Escape did not close a report window whose report had been replaced by a newer one.

### Chat screen: choices
- More than three options are a drop-down instead of a wall of buttons: opening reports and questions, the choices of a reply, the area and period questions, and the Create a report tab. A question that takes several answers has tick boxes.
- A chat button that carries `formats` asks for the file type first. The report window starts with a file type only when the user has settled on one.

### Report notifications across the dashboard
- A new notification shows by itself on every dashboard page, and as a desktop message where the user allowed it. Several at once are one summary; none names a report or a figure.
- Desktop messages are asked for only after a click: once under "report started", and in the notification list.
- What was there on the first load is not announced. The list is asked for at the interval the service gives, and more often while a report just asked for is being made.
- "Open" on a notification leads to its report.
### Submission
- `SUBMISSION.md`: what works, the gaps, assumptions, next steps and who did what.
- MIT licence for this folder, and a README that describes the current state.
### Test questions
- `evaluation/`: 24 questions with the expected reply, a script that scores the chat for each kind of user, and queries for the time to share a report and the number of people by role.
### Create screen
- No file type is chosen for the user any more: a report is created or scheduled only after they pick one.
- My reports shows each report's file type.
- Fixed: the screen offered PDF for up to 500 rows whatever the service allowed; it now uses the service's limit.
- Fixed: leaving out the column a report was filtered, sorted or split by made the service reject the report.
- One line under the query explains its placeholders.
- A report can be scheduled after its campaign has ended. A repeating one then needs an end date, and the last date the service allows is shown.
- Where no alert or schedule can be set, the screen says why.
- Fixed: the schedule form was emptied when the service rejected it.
- Run again opens a form with the last run's area and dates and asks for a file type, then runs now or schedules. A large report is no longer accepted on the user's behalf.
- Fixed: the share form of a report just created could not be closed, and a second one appeared.
- Fixed: a report that needs the Cycle column was refused without a reason. The screen now says what to change, in the user's language.
- Fixed: scheduled reports showed DAILY or ONCE; they now say how often in the user's language.
- Fixed: an old error stayed on screen after the next action worked.
### Report wording in three languages
- Column headings, sheet names, report titles, summaries and the chat's answers have English, French and Portuguese wording in the service (`messages/`). Wording from HCM still comes first.
- A preview gives each column its heading in the language of the report (`label`), which the screen uses when HCM has no wording. Filter names and listed values have wording too.
- A native speaker has not checked the French and Portuguese yet.
### Change per cycle
- Coverage by area has an optional column, the change in coverage from the cycle before, in percentage points. It needs the cycle column, is empty in the first cycle shown, and works with sorting, row filters and alerts.

### Stock totals
- Fixed: stock reconciliation was all zeros for a campaign whose stock records carry no entry type and status. The service now counts from `rpt_stock_movements`: such a record counts for the holder who made it, by event type and reason. Other campaigns are counted as before.
- Those older records do not say what was sent back or is in transit, so the two columns stay 0 for them.
- `ddl/17` counts the same way at its next build; no rebuild is needed for the report.

### Unsynced devices
- Fixed: the unsynced devices report listed every user. It now lists those who never synced or did not sync in the last `not_synced_hours` (24 unless the user picks another number). The sync status report still lists everyone and no longer offers that filter.

### Campaign days
- Fixed: the user performance and daywise reports cover the campaign's own dates unless the user picks others. A device with a wrong clock no longer adds day columns outside the campaign.

### Names in another language
- Fixed: an area or column with no wording in the user's language shows its name in the default language, not its code.

### Report summaries
- The summary names the largest gap to the target and counts the areas far from the rest.
- Fixed: a report filtered on a figure no longer claims an "overall" value, a threshold count or a trend.
- Fixed: a model reply that asks a question or only repeats the numbers is no longer used as the summary.

### Report file names and PDF heading
- File names carry the campaign's name and the date of the request instead of the campaign's id.
- A PDF says under its title which campaign, areas, filters and date it covers, on every part.

### Report file values
- CSV and PDF files show percentages with two decimals; coordinates are not rounded.
- Date-times inside a list cell read `yyyy-MM-dd HH:mm` in the report's timezone.
- Excel columns fit their content, and decimals such as coordinates show up to six decimals.

### Notification channels
- Fixed: a channel that is not available or fails no longer stops the in-app notification, and a failure for the owner no longer stops a schedule's other recipients.
- A share is `SENT` when at least one channel sent it, with the status of every channel. A message that was only logged does not count.
- Only the in-app channel is offered until e-mail and SMS can really be sent.
- A share answer names the failure code of each channel that failed.

### Contract for the next features
- Contract only, for the features that follow: `SESSION_CLOSED` with a session's `expiresAt` and `status`, `formats` on a chat button, repeating schedules after the campaign end (`latestEndDate`), `failureCode` per channel, `usage` and the rule `AREA_RANK` in insights, `label` on a preview column.
- The context answer carries `campaignNumber`, so a page can open the right campaign.
- English and French wording for the next screens: file type question, run again, new chat, desktop messages, greetings, sharing, usage insights.
- The Report Assistant's own tests now run in the pull request checks.

### Chat: one step at a time
- The chat no longer picks Excel by itself: until the user names a file type, its buttons carry the types to choose from (`formats`).
- A chat opens with an insight about the areas below when there is none for the user's own area.
- Fixed: "Which area has the lowest coverage?" named the user's whole area when only one area lies directly below the top. The next level with several areas is compared; the same holds for the highest.
- A question about progress is answered with the overall coverage.
- A report without rows, a very large report and a refusal each come with choices for what to do next. `REPORT_CHAT_LEVEL_TRIES` caps the search for an area type that has rows.
- "Who has not synced their device?" is offered for the report of unsynced devices.
- The chat's own sentences are in English, French and Portuguese.
- A preview offers two actions at most: create it, and schedule it (or save it as a template when the role cannot schedule).

### Chat: past reports by asking
- The chat finds and opens reports created before in the campaign (`REPORT_CHAT_PAST_REPORTS`, newest 20). A private report of somebody else is never among them.
- Fixed: asked for a saved report when there was none, the chat said it could not check. It now says none is saved and offers to make one.

### Chat: closing unused sessions
- A chat nobody used for five minutes is closed: a new message answers `SESSION_CLOSED`, its messages stay readable. `REPORT_CHAT_IDLE_TIMEOUT` sets the time.
### Schedules after the campaign ended
- Every schedule type works for a campaign that has ended. A repeating one needs an end date, at most `REPORT_SCHEDULE_AFTER_END_DAYS` (30) days ahead, and stops there. Alerts still stop at the campaign end.

### Demo gaps
- A sheet can keep only rows above or below a number (`rowFilter`), from the chat or the editor.
- A preview carries the query behind it, with placeholders and no values.
- The chat finds and opens the reports a user or their team saved.
- `REPORT_CLOCK_START` runs the service as if it began at a given time, to show schedules and alerts on a campaign that is over. Leave it empty in any real deployment.
- Fixed: a report summary showed a column's code where it had no wording.

### Demo plan
- `docs/DEMO.md`: self-score against the judging criteria, demo script and what not to claim.

### Chat: narrowing large reports, one sheet per area
- The chat now asks the user to narrow a large report down, with the row count.
- The chat can put each area on its own sheet (`split_by` on a sheet of a proposal).
- Fixed: area names and headings fell back to codes when a report had many areas, because one label query was too long for the store. The default `REPORT_LOCALIZATION_BATCH_SIZE` is now 200.
- Fixed: an area type with no wording headed its column with the code; it now reads as words.

### Report file names and PDF heading
- File names carry the campaign's name and the date of the request instead of the campaign's id.
- A PDF says under its title which campaign, areas, filters and date it covers, on every part.

### Report file values
- CSV and PDF files show percentages with two decimals; coordinates are not rounded.
- Date-times inside a list cell read `yyyy-MM-dd HH:mm` in the report's timezone.
- Excel columns fit their content, and decimals such as coordinates show up to six decimals.

### File names in words, time zone in files
- File names held template and area codes. They now read report title, campaign, area names and date, in the report's language. An area with no name is left out.
- Fixed: files showed times in UTC while the screen showed local time. The screen now sends the user's time zone with every preview and report, also when one runs again, and the PDF heading names the zone.

### Readable report headings
- Files no longer show message codes as column headings or sheet names when a message is missing.

### Query test
- A test checks that a preview's query holds no tenant, campaign, area code or filter value.

### Reporting marts by root project
- Marts fill empty level codes from the project tree (views `rpt_src_*` in 15a).
- New `ddl/19a_reporting_campaign_label.sql`: writes a root's `reference_id` as `campaign_number` on its rows. Only for a service without the `rootColumn` filter.
- New `ddl/15a_reporting_project_roots.sql`: `rpt_project_roots`, the root project of every project. It is the one mart file that reads `stg_project`.
- Marts 16-19 carry `root_project_id`, can build one campaign tree (`--param_root`) and take the tree from `rpt_project_roots`, no staging table.

### Report Assistant in the HCM dashboard
- A report asked for in the chat opens in the same window as one picked from the templates: the conversation on the left, and the same preview, columns, file type, scheduling and alert on the right.
- On screen: the query behind a preview, sharing by employee code, a threshold alert, and a demo start time.
- "Needs attention": the service's findings in a compact strip, with a look inside the area furthest behind, its report, and dismiss.
- Fixed: creating a large report from the chat was rejected.
- Translation keys with English and French wording; messages from HCM's localisation service take priority.
- Made-up data, a stand-in for the conversation API and sample Excel, CSV and PDF files, with tests. The real APIs will replace these.
- Hooks for the report list and the conversation, the two places that will call the APIs.
- Reports table, report tiles, accessible drop-down and styles in HCM colours.
- Chat button, assistant window with live preview, column editing, download and scheduling.
- New page at dss/report-assistant with its breadcrumb.
- A Report Assistant button on the campaign reports page, carrying the campaign over.
- A note on the code layout, languages, how to run and test it, and what is not done: `docs/report-assistant-dashboard.md`.
- Reports the service has switched off are no longer listed.
- Report cards have their own icon, colour and a line on what each report holds.
- The preview shows its made-up areas as words, not codes.
- Areas without a readable name are no longer offered as choices.
- The reports table is hidden when there is nothing to list.
- The chat button talks to the report service's conversation API, with the report choices still on offer when it is unavailable.
- Notifications have readable titles in English and French.
- Reports that are variants of another, such as registration anomalies, run as themselves.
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
- A client for the report service: one place for calls, the caller's identity and error codes.
- With REPORT_SERVICE_URL set, the screen uses the service for campaigns, areas, templates, preview, creation, history, cancel and download.
- The connected screen lists reports under the same headings and tiles as the sample screen.
- On the report service the screen uses the sample assistant's components: chat, preview beside it, reports table, schedules and notifications.
- The area question skips single-area levels and shows names.
- Saved templates preview and run; scheduling is offered only while a campaign runs.

### Report service on Java
- Chat: sessions and messages. The model proposes in one strict call per step; the server checks scope, works out every figure and audits every turn.
- The service reads only `unifyhack_workspace` tables. Only campaigns loaded with `ddl/20` are listed.
- Rows are matched to a campaign by its top project; empty areas are filled from the row's project, or with the campaign's top area.
- Coverage comes from the child report table; a date range uses the first visit day of each cycle.
- Platform project types (`MR-DN`, `LLIN`, `AZT`) are read as campaign types, so the SMC, ITN and AZM reports can run.
- Projects, areas, targets and person details of a campaign can be copied to `unifyhack_workspace` (`ddl/20`, `ddl/21`).
- Every ClickHouse query is sent read-only, whatever the account may do.
- A chat session closes when its owner's area or role changes, so answers made under the old scope are no longer shown.
- Run summaries are worded by a model when a key is set; if a number differs, the template text is kept.
- Threshold alerts: create, search and cancel. They fire once per crossing and only tell recipients who may see the area.
- Insights: three rules, cards per area, acknowledge and mute, and the `insight_refresh` DAG. A card's button opens its report through `specRef`.
- Sharing, and notifications when a report is ready, failed or shared, or a schedule is suspended. Only the owner may share a private report.
- The end-to-end check covers insights, alerts, sharing and chat.
- `report-service/`: the new service, Java 25 and Spring Boot 4.2. Models and API interfaces are generated from the contract at build time; an operation that is not built yet answers 501. Public and internal operations have separate base paths, both from configuration.
- One error handler: every failure answers in the contract's error shape, with the status read from the contract's error catalogue. An unexpected failure answers `INTERNAL_ERROR` with a correlation id and no detail.
- CI: a `report-service` job builds and tests on Java 25 and scans the dependencies; the image job also builds the service container.
- Report templates are loaded at start from a configured path: presets inherit from their base, defaults fill the rest, every reference is checked, and every table and column name must have a safe shape. A bad file stops the service.
- `report-service/config/`: role mapping, limits and the boundary hierarchy as MDMS-shaped files, behind one `ConfigPort`. A role's templates are its mapping narrowed by each template's own roles; an unmapped role gets nothing.
- Guarded analytics client: every query binds tenant, campaign and scope codes from the resolved scope and is refused without them; rows are streamed; a store failure answers `ANALYTICS_UNAVAILABLE`.
- Identity comes only from `RequestInfo.userInfo`; a missing user or another tenant is denied.
- Scope source: staff assignments and boundary paths from the analytics store, with an optional assignment fixture that fills a missing boundary and never creates access.
- Scope resolver: a role on the token counts only when a staff row names it; a request can only narrow; anything else is denied. Scope matrix test for national and district users.
- Scope cache with a configured lifetime; when the source is down and there is no entry, the caller is denied with `SCOPE_SOURCE_UNAVAILABLE`.
- `meta/context/_search` answers with the caller's role, boundary roots, features, limits and allowed templates.
- File store: one port (`put`, `open`, `delete`, each with a tenant id) and an S3-compatible adapter that works against any endpoint set in configuration; uploads retry with backoff and end in `FILESTORE_UNAVAILABLE`. Tests run against a MinIO container.
- File store: the `egov-filestore` adapter (multipart upload, streamed download) behind the same port, chosen with `report.filestore.adapter=egov`; the standard service has no delete, so `delete` does nothing there. Tests run against WireMock.
- `report-service/`: Postgres metadata store with Flyway and `JdbcClient`; the `report_run` table and repository with idempotent create, unique scheduled runs, guarded status changes and tenant-bound visibility.
- `audit_event`: append-only audit store, enforced by a database trigger, with tenant-and-context-bound search.
- `report_template`: store for user and team templates saved from a system template, idempotent on create and visible by owner or team scope key.
- `report_schedule`: schedule store with idempotent create, tenant-bound visibility, `FOR UPDATE SKIP LOCKED` due selection, guarded advance, and guarded cancel, end and suspend.
- Design and rulebook: the scope rule now says a role on the token counts only when a staff assignment names it; assumptions A-7 and A-8 added.
- Contract: an internal call with a missing or wrong service credential answers `NOT_FOUND`; the two internal paths that did not list 404 now do.
- A request for a boundary outside the caller's scope writes a `SCOPE_REFUSED` audit row with the same correlation id as the response.
- `meta/audit/_search` answers for roles with the `AUDIT` feature, with events of the caller's own scope key only.
- Internal endpoints require the service credential (`report.internal.credential`, no default); a missing or wrong one answers `NOT_FOUND`.
- Design and rulebook: a caller's area comes from their HRMS jurisdiction and the campaign they select; project staff rows no longer give or limit access. Rule S-13 added; assumptions A-2, A-3, A-7 and A-8 replaced.
- Contract: `campaignName` on a resolved context and `meta/boundaries/_search` for the area picker; `contextId` is documented as opaque.
- User directory: active HRMS jurisdictions and roles of a login, read from the platform database (`report.platform-db.*`) with a small read-only pool; the schema is the tenant of the verified user and an unknown or unsafe one finds nothing.
- Project tree: one query gives the boundary path of every project below a campaign's root project, for one tenant (`report.tree.*`).
- Workflow port: `trigger` (idempotent on the run key), `state` and `cancel`, with an Airflow 3 adapter; DAG ids, token lifetime, timeouts and retries come from configuration, the trigger carries ids only, and an unreachable engine answers `WORKFLOW_UNAVAILABLE`. Tests run against WireMock.
- Schedule timing: one table of next-run functions for `NOW`, `ONCE`, `DAILY`, `WEEKLY` and `MONTHLY`, computed in the schedule's own timezone and returned in UTC, with the daylight-saving, month-end and end-date rules covered by tests.
- Spec resolution: a template, an inline dataset or a template with overrides becomes one checked spec; columns, sort, split, filters, boundary level and timezone are validated against the catalog and the caller's scope.
- Query builder for list sheets: SQL from catalog identifiers only, every value bound, tenant, campaign and scope on every table including joins, name lookups for rows in scope, a total order for stable parts, and a count for the estimate.
- Aggregate sheets: grouping at the chosen boundary level, totals per column, and `ratio`, `sum` and `diff` measures with empty values on division by zero.
- Pivot, split and repeated columns: one column per boundary level, cycle or campaign day, adjacent repeated columns expanded together, and one result per split value read under scope first.
- Dataset builder registry and the coverage builder: targets per area and cycle against the unique children reached, scoped on every table it reads.
- Household coverage builder: households, people and nets registered against those delivered, per area.
- Registration anomalies builder: per-user bursts above a threshold and the busiest location square, scoped on both tables.
- Test: every enabled template resolves, builds and runs on the synthetic schema for a national and a district role, split and pivot values included.
- `meta/datasets/_search` lists the datasets, columns and filters the caller's roles may use, with personal-data and masking flags, codes only.
- Export: a writer registry chosen by format, and a CSV writer with a UTF-8 mark and a formula guard on string values and header labels.
- Export: a streaming XLSX writer with a frozen header, a filter, inline strings and safe sheet names.
- Export: an output planner (parts, sheets, size estimate) and a writer that starts a new file or sheet at the row limit; the plan equals what is written.
- Export: a zip packager with safe entry names, and a per-run temp directory that deletes only run folders directly under its root.
- `docs/PLAN.md`: Phase 2 is split; the building blocks are done and the wiring of the report operations is next.
- Query engine: a sheet may be split or pivoted into at most `report.query.max-slices` values, and a filter never binds to a personal-data column.
- Tests: the scope resolver tests no longer close the analytics client that the cache tests share, so the suite passes in any class order.
- Scope from HRMS and the selected campaign: a top-level jurisdiction gives the whole campaign, a lower one gives its area in the campaigns that contain it; a role used above its own level never sees personal data. The staff-table source and its settings are gone.
- Role mapping: a default entry (`*`) for users none of whose roles is mapped: coverage only, no personal data, own history. A user with no role at all is still denied.
- Analytics client: at most `report.analytics.max-concurrent` queries at once; a query that finds no free slot in time answers `ANALYTICS_UNAVAILABLE`.
- Labels: area names come from the analytics store per tenant and locale (`report.localization.*`); the newest text wins and a code without one is its own label.
- `meta/boundaries/_search` answers with the labelled areas below a boundary, always inside the caller's scope.
- Airflow DAGs: `report_generate` sends the tenant and reads the run id as the contract's `internal/runs/_execute` defines them.
- `compose/`: the local stack (service, its Postgres, Airflow) as project `hcm-report`, on loopback ports, with settings from a file outside the repository.
- `compose/`: Airflow has a health check, and the report service starts only once Airflow answers.
- `compose/`: passes the download link secret to the service.
- `compose/check_e2e.py`: end-to-end check of the running stack, from the campaign list to the downloaded files and the refusals; totals are compared with Postgres.
- File store: a `db` adapter keeps report files in the service's own Postgres in chunks, bound to the tenant and chosen with `report.filestore.adapter=db`.
- `reports/_preview` answers with the resolved spec, the columns, made-up sample rows, the row count, the file plan and, for a large report, ranked suggestions.
- `reports/_create` stores a queued run once per idempotency key, asks for an acknowledgement above `warnRows`, audits both, and starts the `report-generate` workflow; with the workflow engine down the run stays queued.
- `internal/runs/_execute` runs a report in the background: the owner's scope is resolved again, personal data is masked before the writer, files are zipped and stored, and a run survives a lost instance through a lease; failures end with a catalogue code.
- `templates/_search` and `templates/_get` answer with the system templates the caller's role may run; any other code answers `NOT_FOUND`.
- `reports/_search`, `_get` and `_cancel` answer for the runs a caller may see; a stuck run is checked against the workflow and started again or failed; only the owner cancels.
- `reports/_download` gives a short-lived signed link per part (`report.download.link-secret`, no default), and `GET files/<link>` checks access again and streams the part.
- An opened download link uses the roles its user has now, so a role taken away stops the link.
- Coverage is built from the project tree and the base target, task and resource tables instead of the prepared marts, for any tenant and depth; delivered statuses, beneficiary type, cycle field and table names are settings (`report.query.coverage.*`).
- A repeated `reports/_create` whose run is still `QUEUED` starts its workflow again, so a run made while the workflow engine was down is not lost.
- At startup, run directories and `db` store files left behind by an instance that died are deleted once they are older than `report.run.leftover-age`.
- Each claim of a run writes an attempt id that every later change needs, so a worker that lost its claim can no longer change or finish the run.
- Fix: datasets on the marts filter on the campaign number, which is the root project's reference id, not on `contextId`; the server binds both ids from the resolved scope.
- `templates/_create` saves a report setup as a user or team template; `_search` and `_get` return the caller's own and team templates while the caller may still run the base template. The idempotency hash and conflict answer are shared by both create calls.
- Every completed run carries a short summary: row count, overall value, rows past the alert threshold, lowest and highest area, and the trend between cycles. All figures are computed from the rows of the file; no model is used yet.
- A run's summary is shown only to callers whose present scope is the one the report was made in, the same rule as for downloads.
- Reports can be downloaded as PDF (OpenPDF): a landscape table with the header and page number on every page, one file per sheet or split value, within the template's PDF row limit.
- Fix: a filter sent back at its template default is treated as the default, not as the user's choice, so reports such as `USER_PERFORMANCE` no longer fail with `INVALID_SPEC` when their stored spec runs or a previewed spec is sent back. A test does this for every enabled template.
- `notification`: one row per recipient and event, with each channel's send status; reads and acknowledgements are bound to the tenant and the recipient (migration V7).
- `notifications/_search` returns only the caller's own rows in their tenant, newest first, filtered by `unreadOnly`, `since` and `eventTypes`, paged, with `totalCount` and an `unreadCount` that ignores the filters.
- `notifications/_acknowledge` marks only the caller's own rows in their tenant as read and keeps the first read time; other users' ids, other tenants' ids and unknown ids are ignored.
- `NotificationService.notify`: checks a send before writing, stores one row per recipient and event so a repeated event is not sent again, and sends through a channel registry with `IN_APP` always first; channels, recipient limit and retries come from configuration.
- Notification channels: `EMAIL` logs one line with ids and codes; each channel is retried on its own, and a channel that still fails is recorded as `FAILED` with `NOTIFICATION_FAILED` while the others still go out.
- `schedules/_create`: checks scope, spec, the `SCHEDULE` feature, the template's schedule types and channels, and the timing, then stores the first run time and the effective end. The same key and body return the first schedule; another body is `IDEMPOTENCY_KEY_CONFLICT`; a key older than `report.idempotency.window` is released (V8) and starts a new one. Audited as `SCHEDULE_CREATED`.
- `schedules/_search`: the caller's schedules, and those with the same scope key when the role's `historyVisibility` is `SCOPE`; without `contextId` it covers every campaign the caller can resolve. Paged.
- `schedules/_cancel`: owner only. A schedule the caller cannot see is `NOT_FOUND`; one they can see but do not own is `FEATURE_NOT_ALLOWED`; a cancelled or ended schedule is returned unchanged. Audited as `SCHEDULE_CANCELLED`.
- `internal/schedules/_dispatch`: each due schedule becomes one `QUEUED` run, unique per schedule and due time, in its own savepoint so one failure leaves the others alone. The owner's scope and the campaign end are read again: no scope gives `SUSPENDED` (audited as `SCOPE_REFUSED`), past the end gives `ENDED`, and a scope source outage leaves it due. Missed due times give one run for the latest. The owner's roles come from the user directory at each due time; an owner with no roles is suspended.
- A schedule in a format its report does not offer is refused with `INVALID_SPEC` when it is created, instead of failing at every run.
- `compose/`: the local stack now runs `schedule_dispatcher`, so schedules fire there.

### Contract and mock for the UI developer
- `openapi/report-service.yaml`: the API contract, DIGIT style, with a named example on every request and response and a fixed error-code catalogue. `openapi/redocly.yaml` makes a wrong example a lint error.
- `mocks/`: a Prism mock of the contract, started with one command, and `check_mock.py`, which checks that every call returns each of its named examples.
- `docs/UI-INTEGRATION.md`: which screen calls what, the chat action contract, the run status lifecycle and the error codes.
- Design: preview returns the chosen columns and a few made-up sample rows; a report request carries an ordered column list; a repeating schedule stops at the campaign end or at an earlier date the user sets; a chat button `ref` travels as `spec.specRef`.
- Contract security: download links are bound to the user and hide the file store id; a failed share recipient shows no channel detail; request sizes are bounded; internal calls have their own base path.
- Contract shape: preview answers `{ResponseInfo, preview}`; the list of boundary codes is `boundaryCodes`; a run always carries its `spec`; repeated enums are named.
- A preview carries the resolved `spec` and `explainCode`; a chat message can send back the spec the user edited.
- Threshold alerts: `alerts/_create`, `_search`, `_cancel` and the `ALERT_FIRED` notification.
- Checks: lint rejects unknown fields in examples; `check_mock.py` compares every named example of every status and reads the operations from the contract.
- Review outcomes recorded: open items in `docs/PLAN.md`, new threats and open items in `docs/SECURITY.md`.
- Schedules: each dispatched item carries `tenantId`; only the owner may cancel a schedule (a caller who can see it but does not own it gets `FEATURE_NOT_ALLOWED`); dispatch makes one run for the latest missed due time, and `NOW` and `ONCE` schedules end with their run.

### Shared documents for the report service
- `docs/RULEBOOK.md`: rules for security, data, API, configuration, LLM, mocks, tests, git and scoring, with the assumptions register.
- `docs/SECURITY.md`: threat model and privacy note.
- `CLAUDE.md` points to the rulebook; the older plan files say where the design replaces them.

### Airflow DAGs for report runs and schedules
- `../airflow/dags/report_generate.py`: starts one report run in the report service and waits until it ends (PLAN.md step 2.8). Triggered with the run id; checks the request, starts the run, then reads its status without holding a worker slot. Completed ends it, cancelled skips, failed fails, and a retryable failure is started again while attempts remain.
- `../airflow/dags/schedule_dispatcher.py`: every 5 minutes asks the service for due runs and triggers `report_generate` once per run. The DAG run id is the run's workflow run id, so a repeated dispatch never starts a run twice.
- `../airflow/dags/report_service.py`: the client both DAGs use: settings from the environment, POST calls with `RequestInfo`, retries with backoff only for timeouts, lost connections, 5xx and 408/425/429, and errors that keep only the catalogue code. Airflow receives run ids and times only, no report data.
- The internal endpoint paths and bodies are a proposal in `../airflow/README.md` until the OpenAPI contract defines them; the paths are settings. `insight_refresh` is not built yet (step 2.10).
- `../airflow/FLOW.md`: the flows (generate now, scheduled, cancel), what each run status and failure leads to, and what the service must provide.
- Tests with a stand-in for the service: the client and rules, and both DAGs end to end in the Airflow image. Also run in `airflow standalone` with the REST calls the service will make.
- Replaces an earlier, uncommitted Airflow draft that queried ClickHouse and wrote Excel itself, which did not follow the design.
- `../airflow/dags/report_service.py`, `schedule_dispatcher.py`: dispatch sends `dueBefore` (the current time) and reads the contract's `dispatched`, `ended` and `suspended` lists; each dispatched run is triggered with its `runId` and `tenantId`. The docs no longer promise that dispatch lists stranded `QUEUED` runs again.

### Generic report templates
- `../hcm_report_templates.json` is now version 2.0: 10 generic base templates and the 19 known reports as presets that extend them, with shared libraries for columns, filters, value sets and datasets.
- Area columns are one `boundary` column repeated per hierarchy level; derived figures are structured measures; templates carry access, output, schedule, delivery, alert and insight settings.
- `../hcm_report_templates.schema.json`: JSON Schema for the file. `../scripts/check_report_templates.py`: checks the schema and every reference.
- Beneficiary and individual IDs are personal data; holder, sender and receiver names are masked when the holder is a person. The household dataset join includes the tenant, and the check rejects a join without it.
- Checked against the 19 sample reports in use today. The cohort report now has the sample's columns and order; the stock reconciliation report has one sheet per leg again; voucher serial numbers are text; the XLSX row limit is per sheet.
- Six templates are disabled until their dataset has a source. Localization messages for the label codes are not written yet.
- `docs/DESIGN.md` section 8 and `docs/PLAN.md` step 2.2 describe the template file.

### Report service design and build plan
- `docs/PLAN.md`: Phase 3 (integration with live DIGIT services) is out of scope. Open items no longer list the sandbox address, workspace mart access or the recipient scope check for schedules and alerts, which are settled.
- `docs/DESIGN.md`: high-level design of the new report service: components, ports and adapters, API resources, flows, access control, data model, configuration, LLM task profiles, insights, large reports, export and scale, failure handling. Nothing is built yet.
- `docs/PLAN.md`: build plan in three phases (contracts for the UI, working demo on Java, integration) with the demo cut line and verification checks. It replaces `plan.md` and `plan/` where they differ.
- `docs/DESIGN.md`, `docs/PLAN.md`: added in-app and desktop notifications: a notification feed the UI turns into browser notifications, with web push when the page is closed as design only.

### Sandbox deploy guide
- `DEPLOY.md`: how to deploy this service on the hackathon sandbox by hand: SSH access, getting the code, the `.env` settings, the `hack-deploy` commands and common faults. Nothing is deployed yet.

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
