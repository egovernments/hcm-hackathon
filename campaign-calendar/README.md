# Shared campaign calendar

One calendar for every health campaign in a district, whichever tool it was planned in. Campaigns from HCM appear on their own. Other organisations add theirs by form, or by pasting the plan they already have. When two land in the same district at the same time, the calendar says so and explains why, and a district officer who never logs in hears about it by email or in their own calendar.

## Run it

You need Node 22.13 or later.

```bash
npm install
npm start        # http://localhost:8080
npm test
```

Viewing needs no login. To add campaigns, choose **Sign in**.

With Docker: `docker build -t campaign-calendar . && docker run -p 8080:8080 -v calendar:/app/data campaign-calendar`. The volume keeps the data when the container is replaced.

Every setting is optional and explained in [.env.example](.env.example). To tell people whom to ask, set `CALENDAR_CONTACT`, for example to the coordinator's email address. Everyone who opens the page **About this calendar** can see it.

## Find the right document

| You want to | Read |
|---|---|
| Know who needs each feature, why, and whether it is built | [USE_CASES.md](USE_CASES.md) |
| See what was added, with a before and after for each | [WHATS_NEW.md](WHATS_NEW.md) |
| Present the calendar in three minutes | [DEMO.md](DEMO.md) |
| Check that a demo leaves nothing out | [DEMO_CHECKLIST.md](DEMO_CHECKLIST.md) |
| Connect another system to the calendar | [INTEGRATION.md](INTEGRATION.md) |

## Sign in

| Who | How |
|---|---|
| Partner, first time | **Join** with the organisation's name, an email and a password |
| Partner, later | The email or the organisation's name, and the password. The organisation's staff share them |
| Coordinator | The same way. The setup script creates the account with a first password; nobody can join as coordinator |

- **The email** is private: only the organisation and coordinators see it. A partner can start before confirming it. Confirming it turns on alerts.
- **Forgotten passwords:** a link by email, valid for one hour. It also works for an email that is not confirmed yet, and using it confirms the email. Without email, a coordinator opens **Partner organisations** under their name and makes a new password. There they can also remove an email that nobody confirmed.
- **HCM accounts** are not used to sign in, so nobody types an HCM password here. The connection that reads HCM's campaigns is separate.
- A sign-in lasts 7 days. For organisations that joined with an access code, the code is their password until they change it.

## Connect it to HCM

Set the `HCM_*` variables from [.env.example](.env.example) in the environment, then run `npm start`. To use a file: `node --env-file=.env server.js`.

At start and every 10 minutes the calendar reads, through HCM's APIs:

- the districts, from the tenant's boundary tree at `HCM_DISTRICT_LEVEL`
- the campaigns, from `project-factory/v1/project-type/search`

Set `HCM_EXCLUDE_NAMES` to leave out HCM campaigns by name, for example `test`.

The page header says when HCM was last read. The calendar only reads from HCM and never writes to it. Campaigns that run in HCM are created in HCM; partners add theirs here.

### What HCM knows about launched campaigns

About once an hour the calendar also reads HCM's project service (`HCM_PROJECT_PATH`, normally `health-project`): how many people or households a campaign plans to reach in each district, how many workers and which stores two campaigns share, and how far a running campaign has come. Dates changed after launch come from there too, every 10 minutes.

- Everyone sees the number to be reached. Shared workers and stores are for coordinators and the two organisations. Progress is for coordinators, the owner, and organisations whose campaigns meet it.
- Worker ids are compared in memory. Only the number is saved.
- "May run late" means that at least half of the days have gone, and the share reached is 20 points or more behind. Campaigns with several rounds of doses are left out. Visits still on a phone are not counted.
- If the HCM user may not read one of these, that part is left out.

## See every campaign

The **Calendar** tab opens to everyone, signed in or not, with every organisation's campaigns. **Month** fits one month to the window; on a computer every week is equally tall. The campaigns that do not fit are behind **+ more**, and campaigns with an undecided clash are the last to go there. **List** shows them all in date order, with those that are over folded away. The filters work on both, and the page address keeps the choice, so a view can be shared as a link.

## The shared record

Every campaign, from any source, has the same fields: name, category, districts, start and end date, organisation, status (planned, confirmed, completed or cancelled) and source system. Any category is accepted.

## Add many campaigns at once

**Import** takes the plan an organisation already has. It needs no login until something is published.

1. On the **Import** page, upload a file, Excel (`.xlsx`), CSV, Word (`.docx`) or PDF, up to 4 MB, or link a sheet or an online calendar. If an Excel or CSV file has its own column names, the calendar matches them to what it needs, and the person checks that.
2. The calendar lists the campaigns it found: first those that need an answer, then clashes with dates that are free, then the ready ones. From a Word or PDF file, "Ballari" is matched to Bellary, and "the week after" becomes dates. What was worked out is marked to be checked, and what the plan does not say is asked, not guessed.
3. A person corrects the rows in place, unticks what is not theirs, and publishes. What still needs an answer waits, also after a reload, until the tab is closed. New organisations join at that point.

Sending a plan again updates it. A row is matched to the organisation's own campaign by reference, or by name, start and districts, or by name in a shared district when the start moved by up to 60 days. The list says so ("Updates your campaign. It was 7 Mar 2027"), and the person can choose **It is a new one instead**.

**The template** (`reference, name, category, districts, start_date, end_date, status, source_system, microplan_link`, as Excel or CSV) is read without AI, and so is any other Excel or CSV table (`lib/columns.js`). Dates are day first, unless the file can only be month first. If two states have a district with the same name, write `Name (State)`. A file can hold 200 rows and an organisation 300 campaigns.

**Word and PDF files** are read by Claude, which needs the same key as [Ask AI](#ask-the-calendar). It is sent the plan, today's date, and the names of districts and campaign types, never what is in the calendar. The server does not keep the plan. Claude's list is checked by the same rules as the form, and nothing is saved until a person publishes it. It reads up to 50 campaigns, 60,000 characters or about 30 PDF pages at a time. Each plan is a paid call, limited to 8 in 10 minutes for one address and `PLAN_DAILY_LIMIT` (100) a day in total.

### Keep your own sheet

An organisation that plans in a Google Sheet, or an Excel or CSV file on the web, can link it once: choose its name at the top, then **Link a sheet**. The calendar reads it once a day and publishes what changed.

- The sheet needs the columns of the template, and anyone with the link must be able to view it. The link is shown only to its organisation.
- The first time, a summary shows what was found, which rows cannot be read and what they overlap with. Nothing is published before you agree.
- If many campaigns would change at once, nothing is published until the owner says so. A row that disappears does not cancel its campaign: the calendar tells the owner instead.
- Only public `https` addresses are read. Files over 4 MB are refused.

### Keep your own calendar

An organisation that plans in Google Calendar, Outlook or a calendar on its own site can link that instead, with **Link your calendar** on the **Import** page. It needs the calendar's address in ICS format. One sheet or calendar can be linked at a time.

- The first time, the owner chooses which events are campaigns and adds the type and the districts. `lib/events.js` suggests both from the event's text, without AI.
- Short timed events look like meetings, so they are left out unless the owner ticks them. Repeating events are never read as campaigns. What the owner does not choose is never published.
- After that the calendar follows the name and dates of those events once a day. A new event waits for the owner's answer. A cancelled event cancels its campaign, and a deleted one is only reported.
- An organisation with its own planning system can send campaigns instead. The page `/connect` shows [INTEGRATION.md](INTEGRATION.md) for its developers.

## Asking for a change

A campaign is on the calendar as soon as it is added. It waits for nobody.

When there is a real problem, a coordinator can open a partner's campaign and choose **Ask for a change** with a reason. The owner either changes the dates or chooses **Keep my dates** and says why. The coordinator sees **No reply yet**, **Keeping its dates** or **Changed**, and closes the request when it is settled. Only the owner and coordinators see a request, and only the owner can change the campaign.

An organisation with a contact email is also told when a campaign near its own moves or is cancelled.

## How overlaps are found

- Two campaigns overlap when they share a district and are at most 7 days apart (`OVERLAP_WINDOW_DAYS`). Cancelled campaigns are ignored.
- Same category: a clash, because people could be reached twice.
- Categories that are often delivered together: a chance to combine. The list is in [lib/categories.js](lib/categories.js). It is a starting point for discussion, not clinical guidance.
- Anything else: a clash over health workers and households.

These are fixed rules, not AI. The chat only reads questions; it does not decide what overlaps. The two organisations, or a coordinator, make the decision. "No problem" is cleared if the dates or districts change.

**Untangle clashes** suggests a small set of date changes that settles a month's open clashes. It takes the move that settles most first, prefers dates that are not confirmed, and picks the nearest dates that clash with nothing. Campaigns that have started or are merged stay. It changes nothing: owners save their own dates.

A district has **no time to recover** when three or more campaigns follow each other for at least four weeks without a free week.

After signing in, an organisation sees its own overlaps and meeting list first, and can choose "All" in the Organisation filter. Coordinators see all.

## Merging campaigns

Two campaigns can become one bar in the calendar, in the districts they share. Drag one bar onto the other in the month, or open a campaign and choose **Merge with…** (phones and keyboard), or choose **Merge** on an overlap.

1. **Who has to agree.** Campaigns of the same organisation merge at once, with **Undo**. Between two organisations the other side always has to agree, whoever starts. A coordinator answers for HCM campaigns, because no one can sign in as HCM. When a coordinator merges campaigns of two partners, both have to agree.
2. **What can merge.** The two must share a district and be close in time, by the same number of days as overlaps. The bar runs from the first start to the last end. The campaign that starts first is drawn at full height, and the others as slimmer bars on their own days, so each one's dates show without opening it. A campaign that runs on past the first keeps its slimmer height. With two campaigns the second is about half as high; when three or more run at the same time, the heights go down in even steps. With a district filter on, only campaigns that are together in that district are one bar.
3. **Suggestion.** Before merging, the calendar says how well the two types fit: *Good match*, *Share only some parts*, *Better kept apart* or *Check first*, with reasons and links to published campaigns. It never stops anyone. These are fixed rules in `public/fit.js`, and a health expert should confirm them. With Claude set up, an [AI suggestion](#ai-suggestion) for these two campaigns replaces them after a few seconds.
4. **Separating.** Either side can separate the bar at any time, also after the start. If one campaign moves too far away or leaves the shared district, the bar separates by itself and the others are told. It stays separate until someone merges again.

Merging changes only what the calendar shows. Each campaign keeps its own name, dates, owner and results, and nothing is written to HCM.

Joint rounds from earlier versions still work and are shown the same way. A joint round also records what is shared, the joint dates and who leads.

The optional microplan link is shown only to the campaign's owner, coordinators, and the sides that agreed to a merge. The calendar stores the link, never the file.

## Alerts and calendar feeds

- `/calendar.ics` is a feed for Google Calendar, Outlook or Apple Calendar. Add `?district=CODE` for one district with its overlaps, or `&category=NAME`. Google and Outlook on the web need a public address: set `PUBLIC_URL`.
- Email needs `SMTP_URL` and `MAIL_FROM`. Everyone confirms first, gets one message with everything new, and can stop from any email. Without these settings, email sign-up is turned off. For Gmail, use an app password and write the `@` in the address as `%40`: `smtps://name%40gmail.com:app-password@smtp.gmail.com`.

Who hears what by email:

| Who | What they are told |
|---|---|
| Follower of a district | New overlaps, campaigns starting within 14 days, and when a campaign they were told about moves or is cancelled |
| Organisation, once it adds a contact email | New overlaps with its campaigns, decisions others record about them, merge requests, answers and changes, and a reminder about plans not checked for 14 days that start within 30 |
| Coordinator, once it adds a contact email | Also a weekly list of open overlaps whose second campaign starts within 21 days |

Two pages open from an email, without a login:

- `/plans`, from the reminder about old plans: an organisation confirms or changes its dates. The link works for 30 days and only for its own campaigns. Whoever holds the email can use it, so do not forward it.
- `/reply`, from a district alert: a follower says that a campaign's dates will not work there, and why. The owner, or a coordinator for HCM campaigns, is told and changes the dates or answers. Everyone sees the reason and the note, never the address. It goes away when the dates change.

An organisation can choose to show its alert email in alerts to organisations whose campaigns overlap with it, so they can talk. It is off unless they tick it.

## Coordination meetings

On the **Overlaps** tab, **Meeting** turns the cards into an agenda: what to decide now, what to decide next, what was already decided, and which campaigns could not be checked. It says who decides and by when. What is happening now comes first, then what reaches most people. Filter it by district or organisation, then print it or save it as a PDF, for example for a donor.

## Ask the calendar

With Claude set up, the **Ask AI** button answers questions such as "Is 1 to 3 February free in Bellary for Polio?", then "and in Chitradurga?" or "tell me about the second one". It needs no login.

1. Claude turns the question into a small form: which check, district or state, dates, type, organisation and status. It is sent the question, up to five earlier questions with their forms, today's date, the district on screen, and the names of districts, states and campaign types. While you add a campaign it is also sent that draft. It is never sent the campaigns in the calendar, emails, links or the list of organisations. An organisation's name reaches it only when the conversation already names one, and "my campaigns" is sent as "me".
2. The server checks the form. Our own rules, the same as on the other pages, produce the answer. Claude's words are never shown, except the title of a [special search](#special-search).
3. Suggested next questions already carry a form, so choosing one does not use Claude.

**Questions are answered in steps.** `lib/plan.js` has a small set of building blocks: list campaigns, check dates, find clear dates (in several districts at once too), find overlaps, say which campaign to move to settle a clash, count, add up days (total, average length, days with a campaign, longest gap), and put two results together with *both*, *either* or *but not*. Claude chooses the blocks and never sees what they find. A step can use an earlier one:

> "When is the busiest district free next?" → 1. Count campaigns by district and take the first. 2. Find clear dates in **the result of step 1**.

The answer shows those steps, so that people can see how it was found. A plan has at most five steps and three answers. When two places are level, the answer says which one was used.

Three more blocks (`lib/learned.js`) answer from **Insights** and emergency alerts: how earlier campaigns went, places missed and who will cover them, and open alerts with the campaigns they touch. They show each person only what Insights shows them: an owner and coordinators see numbers, a verified organisation sees shared lessons in words, and a visitor sees sums. A question about dates in a district with an open alert starts with a warning. "Running" means that the organisation has confirmed the start; campaigns that should have started are named separately.

Lists, counts and overlaps can be narrowed by district, state, dates, type, organisation, name, status, length, and HCM or partner, and overlaps also by the campaign on the other side. "My campaigns" needs a login. Only campaigns from today on count, unless the question is about the past. Districts and months with none are counted too.

To add something to filter or count by, add a line to `FIELDS` in `lib/plan.js`, the matching field to `CHECK` in `lib/claude.js`, and the same to `mcp.js`; a test fails if the last two differ. A new kind of calculation needs a new block.

<a id="special-search"></a>**When no block fits**, as in "Which weekday do most campaigns start on?", Claude writes one SQL query and the server runs it (`lib/search.js`). If the query fails or finds nothing, Claude is told so and tries again, up to three times. The table goes to the screen, not to Claude. The answer says that it needed a special search and should be checked, because here Claude decides how to search and words the title.

- The query runs on a copy in memory, made for that question, never on the calendar's own file. The copy holds campaigns, overlaps, decisions, merges and districts' objections, which everyone can already see. It has no email addresses, workers, access codes or microplan links.
- It runs in a separate process that gets no settings or keys and is stopped after 3 seconds. Only a single `SELECT` is accepted, and at most 50 rows come back.
- The browser keeps the query for when the conversation is opened again. It is signed, so the server runs only queries it made itself. After a restart, the question must be asked again.
- Claude is told that a query failed or found nothing, and SQLite's message when the wording was wrong. It is never told what was found.

Each further try counts towards `ASK_DAILY_LIMIT`. If a question keeps coming back, add a block for it: a block is faster, and its rules are tested.

**Questions about the calendar itself**, such as "What is a clash?" or "How do I import a plan?", get a fixed text from `lib/ask.js`.

**Suggested next questions** are chosen by rule. They depend on what was found (some overlaps still open), on what was already asked, on a campaign being added, and on whether the person is planning or settling clashes, which Claude reads from the question.

When part of a question fits no field, the answer says so: *I could not take this into account: "avoiding school exams".* Claude points out the words, and the server shows them only if they are in the question. Claude can miss one, so the title of each answer also repeats what was understood.

**Adding a campaign** is a conversation. "Add a polio campaign in Bellary" is answered with the next thing that is missing: type, districts, dates, last day, or name. If other campaigns are on or near the dates, it shows them and offers clear dates, the dates of a campaign to combine with, or keeping yours. Then it shows a summary. You can correct it by typing, for example "make it 3 days" or "also Gadag". Claude only reads each message; `lib/ask-add.js` keeps the draft and decides what to ask. Only the **Create campaign** button saves: a typed "yes" shows the summary again. Whoever is not signed in does that first, and the conversation is kept. Before saving, the server checks the dates again and refuses an exact copy. **Open the form instead** is there for the other fields.

"Add polio in the quietest district" looks the district up first and shows how. It cannot change or cancel a campaign. For other subjects it suggests questions about the district you were on, or the busiest ones.

The conversation stays in the browser tab: the last 20 questions survive a refresh, and are cleared by signing in or out, **Start again**, or closing the tab. The server counts questions but does not keep their text. Anthropic's own data retention applies to what is sent to Claude.

To turn it on, set `ANTHROPIC_API_KEY`. On your own computer you can instead run `ant auth login` (ant CLI: <https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart>) and set `ASK_ENABLED=true`. An OpenRouter key (`sk-or-…`) in `ANTHROPIC_API_KEY` also works; questions then pass through OpenRouter as well. Each typed question is a paid call, limited to 20 in 10 minutes for one address and `ASK_DAILY_LIMIT` (300) a day in total. Set a spending limit on the key too. Without either setting the button is hidden and everything else works.

## AI suggestion

When you are about to merge two campaigns, Claude says in 2 to 4 short points what matters for these two, for example that vitamin A reached only 61% in Chandrapuri last time because there was no transport, and that a shared vehicle could help.

1. `lib/advice.js` lists the facts: types, dates, status, shared districts, people to reach, the number of shared workers, the rules and published results, past results, and what else runs there at the time.
2. Claude gets only these numbered facts. It gets no names of campaigns, organisations or people, no emails and no links. A campaign type, or a note on a past result, goes as it was typed.
3. The server checks the answer. A point is dropped if it names no fact, or holds a number that is not in the facts. The suggestion can be more careful than the fixed rules, never less, and what the rules say about safety always stays. If Claude fails or is not set up, the fixed rules stay on the screen.
4. **What is this based on?** lists the facts it used. It never blocks a merge.

Past results are private: an organisation gets only its own numbers, and coordinators get all. An owner can choose to share the lesson from a campaign (what was missed, what was difficult, what worked) with other verified organisations, with or without its name. The numbers are never shared. The same facts are paid for once while the server runs. Suggestions count towards `ASK_DAILY_LIMIT`, and one visitor can ask for 20 in 10 minutes.

**The past results are sample data** (`seed/results.json`). `npm run seed:results` adds them to an existing calendar. Owners enter real ones after a campaign has finished, and `lib/insights.js` turns them into the **Insights** page and reminders. Results of finished HCM campaigns are not read yet.

## Ask from an AI assistant

`mcp.js` is a Model Context Protocol server with seven read-only tools: `whats_coming` (campaigns, overlaps and open emergency alerts in a district), `check_dates` (would these dates clash or combine?), `find_free_dates` (the next clear dates), `list_open_clashes` (what still needs a decision or a date change), `emergency_alerts`, `past_results` (sums over all organisations, because the assistant is not signed in) and `run_plan` (anything else, in steps, on the same engine as **Ask AI**). To connect another system, see [INTEGRATION.md](INTEGRATION.md). For Claude Code:

```bash
claude mcp add campaign-calendar -e CALENDAR_URL=http://localhost:8080 -- node /path/to/campaign-calendar/mcp.js
```

Then ask, for example, "What is coming to Bellary in January?"

## Moved dates and the report

The calendar keeps the earlier dates of a campaign on every save, also from HCM, a file or an email link (`date_changes`). Corrections within an hour count as one change. The form asks for a reason only when the dates change; HCM gives none. Only the campaign's organisation and coordinators see this, in the campaign's details.

A finished campaign with results has a **Report** (`lib/report.js`): one page to print or save as PDF, for a funder, a ministry or a manager. It says that the organisation reported the numbers and nobody checked them independently.

## Emergency alert

A coordinator can warn a whole district at once, with no campaign needed. A person decides and writes the alert. The calendar does not detect outbreaks.

1. **Emergency alert** at the top asks what has happened, where, and what to do. Before anything is sent it shows how many health workers, organisations and emails that means. Sending takes a second press.
2. It goes by email to the health workers of these districts who have an address, to organisations with a campaign there in the next 60 days, and to people who follow the district. Each address gets it once. There is no SMS.
3. A red notice shows at the top of every page for coordinators and for organisations with a campaign there in the next 60 days. An organisation can close it for itself. Anyone else can close it too, and sees it again when they choose the district or open the calendar again. If it cancels or moves its last campaign there, the notice goes away. Everyone else sees it only while they look at the district. The message is shown only to signed-in organisations, and the number of people reached only to coordinators.
4. The coordinator chooses the last day it shows: two weeks if nothing else is set, 90 days at most. Coordinators with a confirmed email get a reminder two days before. Then it goes away by itself, which does not mean that the emergency is over, and nobody is emailed.
5. **Change** gives it a new message, more districts or another last day. Whoever closed the notice sees it again, unless the change is only an earlier last day. New districts are warned by email, and the new message can go to those already warned.
6. **Add campaign** and the campaigns in these districts show a warning while the alert is open, also after the notice was closed. It never blocks a plan.
7. Ending it can tell everyone who was warned that it is over, also those who cancelled their campaign since. Their addresses are kept only while the alert is open.

The rules are in `lib/emergency.js`. The workers are the ones described below.

## Find workers

A coordinator can open **Find workers** in the details of a campaign that is in HCM. It lists workers by the campaigns they were assigned to before. Partners see HCM campaigns, but never this button or a worker's name, and the server refuses them too. Partner campaigns do not have it, because their workers are not in HCM.

1. Nothing has to be typed: the campaign already has its districts and type. The same type of campaign comes first, then the same **kind of work**: giving medicine by mouth, giving injections, handing out items, or checking children. So someone from a malaria medicine (SMC) round is also suggested for deworming. The table is in `lib/workers.js`, and a health expert should check it.
2. Fixed rules pick the workers, and each one has a reason. Claude never sees a worker. Someone who ran the store gave no medicine, so they are listed as having managed supplies. Everyone else in the area is still listed. Workers from other districts with the same or similar work come below: nearby first, then further away, with the same type before similar work and then by distance. Nearby means within 100 km. A bar shows how many workers are within 50, 100 and 200 km, and a click changes the distance. It is a straight line between approximate map points, so roads are longer. A district without a map point shows no distance, and those in the same state come first.
3. For a campaign type the calendar does not know, such as paracetamol, Claude works out its kind of work. It is sent the campaign type and nothing else, once for each type. The heading says what was understood, such as "assigned to give medicine by mouth", and the coordinator checks the names. When Claude is not sure or not set up, everyone in the area is listed and nobody is ticked. To correct a type for good, add it to the list in `lib/workers.js`, which always wins.
4. A person ticks the names, checks the message and saves it. If the dates change later, the campaign shows how many workers have the old ones.

An assignment does not prove that someone took part, and past work does not prove training. The screen says so.

**Workers and their past campaigns are sample data.** The calendar records who was chosen and what the message says. A worker with an email address is also sent the message, when email is set up. The sample workers have none, so nothing goes out for them. An address is never shown on a page. HCM keeps assignments as project staff (`/staff/v1/_search`): a person, a project and dates. The project holds the campaign type and area. Reading them is not built yet. `npm run seed:workers` adds 30 made-up workers, their past campaigns, and approximate map points for the districts it knows, to an existing calendar. Map points are not read from HCM yet, where they are optional. Without workers, the button is hidden. Assigning workers to a campaign stays in HCM.

## What is measured

**Calendar report**, which a coordinator opens from their name at the top right, and `/api/metrics` show partner organisations with campaigns, the share of campaigns from outside HCM, the share of partner campaigns added, changed or checked in the last 14 days, overlaps acted on before the campaign date, feed downloads, email subscribers, alerts sent, imports, questions typed to the calendar, plans updated from an email, and how often a district said that dates will not work. An overlap counts as acted on when it is marked as no problem, when a joint round is agreed, or when a campaign is moved or cancelled so that the two no longer meet. Recording **Needs a date change** is not enough: the overlap stays open, on the calendar and on the meeting agenda, until the dates change.

## Who can do what

| | View | Add and edit own campaigns | Decide an overlap |
|---|---|---|---|
| Anyone | Yes, and check dates before joining | | |
| Organisation | Yes | Yes | When one of the two campaigns is theirs |
| Coordinator | Yes, and ask a partner for a change | Yes | Any |

HCM campaigns can only be changed in HCM. An organisation's own reference numbers are shown only to it and to coordinators.

## Privacy

The calendar is about campaigns, not patients. It has no fields for the people a campaign reaches, only their number. Do not type personal details into names, notes or messages: what you publish with a campaign can be seen by everyone.

| Personal data | Why it is kept | Who sees it | How it goes away |
|---|---|---|---|
| Email an organisation signs in with | Sign-in, new passwords, alerts | The organisation and coordinators | The organisation can change it. A coordinator can remove one that nobody confirmed |
| Email for alerts | Alerts | Whoever gave it. Organisations with an overlapping campaign see it only if the owner allows it | **Stop** in any alert email deletes it for that district or organisation |
| Health workers' names, districts, past campaigns and emails (sample data today) | **Find workers** and emergency alerts | Coordinators see the names. No page shows an email | No button yet, see below |
| Emails that got an emergency alert | To say when it is over | Nobody | Deleted when the alert ends |

- **Passwords** are stored only as salted scrypt hashes, and sign-in tokens as SHA-256 hashes.
- **AI** never gets the emails, workers or passwords stored here. It does get what a person types into Ask AI, and the whole text of a Word or PDF plan, so take personal details out first. See [Ask the calendar](#ask-the-calendar).
- **HCM** is only read. Worker ids are compared in memory, and only the number of shared workers is saved.
- **Example data** is made up. The sample workers have no contact details.

**Not built yet:** deleting an organisation's account or a worker from the pages, and deleting old data after a set time. Until then, whoever runs the server does this in the database. Settle both before loading real people's data.

## The calendar page inside HCM

This repo also adds a calendar page to the HCM web app, for administrators who create campaigns there. It shows HCM campaigns only. Select a campaign, or a range of days, and choose **Add campaign** to start a new HCM campaign on the same dates.

- Open it from the **Campaign calendar** card on the home page, from the side menu, or at `/workbench-ui/employee/campaign/campaign-calendar`.
- Campaign managers, microplan integrators, system administrators and super users see the link.
- The code is in `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager`: `src/pages/employee/CampaignCalendar.js`, `src/utils/campaignCalendar.js` and `src/hooks/withCampaignCalendarLink.js`.
- To run it, copy `.env.example` to `.env` in `DIGIT-Frontend/health/micro-ui-react19/web`, set `REACT_APP_PROXY_URL` to an HCM server, then run `yarn install`, `yarn build` and `yarn start`.

## Known limits

- Anyone can join under a new organisation name. A real rollout needs someone to approve organisations.
- Coordinators are created by the seed script only. Overlaps between two HCM campaigns need one, because nobody signs in as HCM. A coordinator who forgets the password needs an email on the account.
- **Find workers** uses sample workers and sample past campaigns. Before real ones are loaded, check that every coordinator may see HCM staff.
- Districts come from one HCM boundary hierarchy (`HCM_HIERARCHY_TYPE`). A campaign or worker recorded in another hierarchy cannot be matched to them yet.
- Staff of one partner share one password. There are no personal accounts for them.
- Unfinished HCM campaigns without a boundary appear on the calendar but cannot be checked for overlaps.
- If HCM has other dates for one district only, they are shown in the campaign's details, but overlaps use the campaign's own dates.
- Anyone who confirms an email address can follow a district and say that dates will not work there.
- Everything is stored in one SQLite file, so run one server. Behind a reverse proxy, set `TRUST_PROXY=true`.
- The interface is in English only.

## Example data

`npm run seed` fills an empty calendar with made-up districts and organisations, adds the sample workers for **Find workers**, and prints a password for each one, once. In a container, run `node seed/seed.js`. With HCM settings it uses the real districts, and only the partner campaigns are made up.

### A short tour

1. Open **Calendar**. HCM and partner campaigns are side by side: each type has its own colour and icon, **H** marks HCM and **P** a partner, and a red line marks the days that clash.
2. Join as a new organisation and choose **Add campaign**. Pick a district and dates that are already taken: the overlap, its reason and the nearest clear dates appear before you save.
3. Open **Overlaps** and choose **Merge**, or record that a date must change or there is no problem.
4. Open **My district**, choose **Get alerts for** that district, and hear about changes by email or calendar feed.
5. On **Overlaps**, switch to **Meeting**. Then open **District load**.
6. As the coordinator, open a partner's campaign and ask for a change. As the partner, change the dates or say why they stay.

[DEMO.md](DEMO.md) has a timed script for presenting.

## Origin

Built by team The Outliers for hackathon use case 01, Shared Health Campaign Calendar.

## Licence

[MIT](LICENSE)
