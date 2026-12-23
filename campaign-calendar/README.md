# Shared campaign calendar

One calendar for every health campaign in a district, whichever tool it was planned in. Campaigns from HCM appear on their own. Other organisations add theirs by form or spreadsheet. When two land in the same district at the same time, the calendar says so and explains why, and a district officer who never logs in hears about it by email or in their own calendar.

## Run it

You need Node 22.13 or later.

```bash
npm install
npm start        # http://localhost:8080
npm test
```

Viewing needs no login. To add campaigns, choose **Sign in or join** and enter an organisation name.

With Docker: `docker build -t campaign-calendar . && docker run -p 8080:8080 -v calendar:/app/data campaign-calendar`. The volume keeps the data when the container is replaced.

## Connect it to HCM

Set the `HCM_*` variables from [.env.example](.env.example) in the environment, then run `npm start`. To use a file: `node --env-file=.env server.js`.

At start and every 10 minutes the calendar reads, through HCM's APIs:

- the districts, from the tenant's boundary tree at `HCM_DISTRICT_LEVEL`
- the campaigns, from `project-factory/v1/project-type/search`

Set `HCM_EXCLUDE_NAMES` to leave out HCM campaigns by name, for example `test`.

The page header says when HCM was last read. Reading changes nothing in HCM. The only thing the calendar ever writes there is a draft that a coordinator chooses to create, described next.

### Create a draft in HCM

A partner that decides to run its campaign in HCM does not have to type it again.

1. The owner opens its campaign and chooses **Ask to run this in HCM**. This is offered for categories HCM has a project type for: bednets, seasonal malaria chemoprevention, polio and mass drug administration. The campaign must start after today and last at least two days.
2. A coordinator sees the request on the **Meeting** tab with any undecided overlaps, and chooses **Create draft in HCM**, or declines with a reason the owner can read.
3. HCM gets a draft with the name, type, dates and districts. The calendar cannot start it: someone completes the setup in HCM.
4. The calendar still shows one campaign, owned by the partner and marked **HCM** on its bar. The Source filter shows it under both HCM and Partners. Its name, dates and districts now follow HCM, and joint rounds and decisions stay with it. The owner can still change its microplan link, which HCM does not hold.

If the draft is removed in HCM, the partner's own entry comes back. If HCM had already started the campaign, it is shown as cancelled. If HCM does not answer, nothing changes and the coordinator can try again; a second try finds the first draft instead of making another.

The HCM user in `HCM_ADMIN_USERNAME` must be allowed to create campaigns.

## See every campaign

The **Calendar** tab opens to everyone, signed in or not, with every organisation's campaigns. **Month** fits one month to the window, so a larger screen shows more campaigns in each week. The rest are behind **+ more**, and campaigns with an undecided clash are the last to go there. **List** shows them all in date order, with those that are over folded away. The filters work on both, and the page address keeps the choice, so a view can be shared as a link.

## The shared record

Every campaign, from any source, has the same fields: name, category, districts, start and end date, organisation, status (planned, confirmed, completed or cancelled) and source system. Any category is accepted.

Spreadsheet import reads CSV, which Excel and Google Sheets both save. Columns: `reference, name, category, districts, start_date, end_date, status, source_system, microplan_link`. Rows with errors are listed and skipped. Importing the same references again updates those campaigns; without references, the name, start date and districts identify a campaign. If two states have a district with the same name, write `Name (State)`. A file can hold 200 rows and an organisation 300 campaigns.

## How overlaps are found

- Two campaigns overlap when they share a district and are at most 7 days apart (`OVERLAP_WINDOW_DAYS`). Cancelled campaigns are ignored.
- Same category: a clash, because people could be reached twice.
- Categories that are often delivered together: a chance to combine. The list is in [lib/categories.js](lib/categories.js). It is a starting point for discussion, not clinical guidance.
- Anything else: a clash over health workers and households.

These are fixed rules, not AI. The chat only reads questions; it does not decide what overlaps. The two organisations, or a coordinator, make the decision. "No problem" is cleared if the dates or districts change.

After signing in, an organisation sees its own overlaps and meeting list first, and can choose "All" in the Organisation filter. Coordinators see all.

## Joint rounds

A joint round links campaigns in the districts you choose. It never merges them, moves their dates or writes to HCM.

1. One side proposes: districts, what is shared, joint dates, who leads, and a reply date.
2. The other side accepts or declines with a reason. A coordinator answers for HCM campaigns, because no one can sign in as HCM.
3. Once agreed, the overlap is settled in those districts only. Other campaigns can be invited.

HCM is still read every few minutes, and our copy of a campaign is updated whether or not it is in a joint round. If one no longer covers the agreed dates, changes category or drops a district, the round becomes "Needs another look" and the others are told. Covering the agreed dates again clears it. Any side can leave until the joint dates start.

The optional microplan link is shown only to the campaign's owner, coordinators, and the sides that accepted a joint round. The calendar stores the link, never the file.

## Alerts and calendar feeds

- `/calendar.ics` is a feed for Google Calendar, Outlook or Apple Calendar. Add `?district=CODE` for one district with its overlaps, or `&category=NAME`. Google and Outlook on the web need a public address: set `PUBLIC_URL`.
- Email needs `SMTP_URL` and `MAIL_FROM`. Everyone confirms first, gets one message with everything new, and can stop from any email. Without these settings, email sign-up is turned off. For Gmail, use an app password and write the `@` in the address as `%40`: `smtps://name%40gmail.com:app-password@smtp.gmail.com`.

Who hears what by email:

| Who | What they are told |
|---|---|
| Follower of a district | New overlaps, campaigns starting within 14 days, and when a campaign they were told about moves or is cancelled |
| Organisation, once it adds a contact email | New overlaps with its campaigns, decisions others record about them, joint round proposals, replies and changes, what became of a request for an HCM draft, and a reminder about plans not checked for 14 days that start within 30 |
| Coordinator, once it adds a contact email | Also requests for a draft in HCM, and a weekly list of undecided overlaps whose second campaign starts within 21 days |

An organisation's contact email appears only in alerts to organisations whose campaigns overlap with it, so they can talk.

## Coordination meetings

The **Meeting** tab is an agenda: what to decide now, what to decide next, what was already decided, and which campaigns could not be checked. It says who decides and by when. Filter it by district or organisation, then print it or save it as a PDF, for example for a donor.

## Ask the calendar

With Claude set up, the **Ask AI** button answers questions such as "Is 1 to 3 February free in Bellary for Polio?", then "and in Chitradurga?" or "tell me about the second one". It needs no login.

1. Claude turns the question into a small form: which check, district, dates and type. It is sent the question, up to five earlier questions with their forms, today's date, the district on screen, and the names of districts and campaign types. It is never sent campaigns, organisations, emails or links.
2. The server checks the form. Our own rules, the same as on the other pages, produce the answer. Claude's words are never shown.
3. Suggested next questions are chosen by rule and already carry a form, so choosing one does not use Claude.

It can list campaigns, check dates, find clear dates, find overlaps, and open a campaign from the last list. It compares up to three at a time. Asked to add a campaign, it opens the form with the district, dates and type you gave; you check it and save it yourself. It cannot change anything. For other subjects it suggests questions about the district you were on, or the busiest ones.

The conversation stays in the browser tab: the last 20 questions survive a refresh, and are cleared by signing in or out, **Start again**, or closing the tab. The server counts questions but does not keep their text. Anthropic's own data retention applies to what is sent to Claude.

To turn it on, set `ANTHROPIC_API_KEY`. On your own computer you can instead run `ant auth login` (ant CLI: <https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart>) and set `ASK_ENABLED=true`. An OpenRouter key (`sk-or-…`) in `ANTHROPIC_API_KEY` also works; questions then pass through OpenRouter as well. Each typed question is a paid call, limited to 20 in 10 minutes for one address and `ASK_DAILY_LIMIT` (300) a day in total. Set a spending limit on the key too. Without either setting the button is hidden and everything else works.

## Ask from an AI assistant

`mcp.js` is a Model Context Protocol server with two read-only tools: `whats_coming` (campaigns and overlaps in a district) and `check_dates` (would these dates clash or combine?). For Claude Code:

```bash
claude mcp add campaign-calendar -e CALENDAR_URL=http://localhost:8080 -- node /path/to/campaign-calendar/mcp.js
```

Then ask, for example, "What is coming to Bellary in January?"

## What is measured

The **Impact** tab and `/api/metrics` show partner organisations with campaigns, the share of campaigns from outside HCM, the share of partner campaigns added, changed or checked in the last 14 days, overlaps acted on before the campaign date, feed downloads, email subscribers, alerts sent, imports, and questions typed to the calendar. An overlap counts as acted on when someone records a decision, or when a campaign is moved or cancelled so that the two no longer meet.

## Who can do what

| | View | Add and edit own campaigns | Decide an overlap | Draft in HCM |
|---|---|---|---|---|
| Anyone | Yes | | | |
| Organisation | Yes | Yes | When one of the two campaigns is theirs | Ask, for its own campaigns |
| Coordinator | Yes | Yes | Any | Create or decline |

HCM campaigns, and partner campaigns that are now in HCM, can only be changed in HCM.

## The calendar page inside HCM

This repo also adds a calendar page to the HCM web app, for administrators who create campaigns there. It shows HCM campaigns only. Select a campaign, or a range of days, and choose **Add campaign** to start a new HCM campaign on the same dates.

- Open it from the **Campaign calendar** card on the home page, from the side menu, or at `/workbench-ui/employee/campaign/campaign-calendar`.
- Campaign managers, microplan integrators, system administrators and super users see the link.
- The code is in `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager`: `src/pages/employee/CampaignCalendar.js`, `src/utils/campaignCalendar.js` and `src/hooks/withCampaignCalendarLink.js`.
- To run it, copy `.env.example` to `.env` in `DIGIT-Frontend/health/micro-ui-react19/web`, set `REACT_APP_PROXY_URL` to an HCM server, then run `yarn install`, `yarn build` and `yarn start`.

## Known limits

- Anyone can join under a new organisation name. A real rollout needs someone to approve organisations.
- Coordinators are created by the seed script only. Overlaps between two HCM campaigns need one, because nobody signs in as HCM.
- A lost access code cannot be recovered.
- HCM drafts without a boundary appear on the calendar but cannot be checked for overlaps.
- Dates changed later on an HCM project, not on the campaign itself, are not read.
- Everything is stored in one SQLite file, so run one server. Behind a reverse proxy, set `TRUST_PROXY=true`.
- The interface is in English only.

## Example data

`npm run seed` fills an empty calendar with made-up districts and organisations, and prints an access code for each one, once. In a container, run `node seed/seed.js`. With HCM settings it uses the real districts, and only the partner campaigns are made up.

### A short tour

1. Open **Calendar**. HCM and partner campaigns are side by side, in different colours.
2. Join as a new organisation and choose **Add campaign**. Pick a district and dates that are already taken: the overlap, its reason and the nearest clear dates appear before you save.
3. Open **Overlaps** and choose **Plan a joint round**, or record that a date must change or there is no problem.
4. Open **My district**, choose **Tell me about changes**, and follow by email or calendar feed.
5. Open **District load**, **Meeting** and **Impact**.

[DEMO.md](DEMO.md) has a timed script for presenting.

## Origin

Built by team The Outliers for hackathon use case 01, Shared Health Campaign Calendar.

## Licence

[MIT](LICENSE)
