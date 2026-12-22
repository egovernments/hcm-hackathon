# Shared campaign calendar

One calendar for every health campaign in a district, whichever tool it was planned in. Campaigns from HCM appear on their own. Other organisations add theirs by form or spreadsheet. When two land in the same district at the same time, the calendar says so and explains why, and a district officer who never logs in hears about it by email or in their own calendar.

Hackathon use case 01, team The Outliers.

## Run it

You need Node 22.13 or later.

```bash
npm install
npm run seed     # made-up data; prints one access code per demo organisation, once
npm start        # http://localhost:8080
npm test
```

Viewing needs no login. To add campaigns, choose **Sign in or join** and enter an organisation name, or use a demo organisation and its code.

With Docker: `docker build -t campaign-calendar . && docker run -p 8080:8080 -v calendar:/app/data campaign-calendar`. The calendar starts empty; run `node seed/seed.js` in the container for demo data.

## Connect it to HCM

Set the `HCM_*` variables from [.env.example](.env.example) in the environment, then run `npm run seed` on an empty database and `npm start`. To use a file: `node --env-file=.env server.js` (and `node --env-file=.env seed/seed.js`).

| | Without HCM settings | With HCM settings |
|---|---|---|
| Districts | 8 made-up districts | The tenant's boundary tree, at `HCM_DISTRICT_LEVEL` |
| HCM campaigns | `seed/hcm-sample.json`, in the shape HCM returns | Read from `project-factory/v1/project-type/search` at start and every 10 minutes |
| Partner campaigns | Made-up | Made-up, until partners add their own |

The page header always says which one you are looking at. The calendar only reads from HCM and never writes to it.

## A demo in three minutes

1. Open **Calendar**. HCM and partner campaigns are side by side, in different colours.
2. Join as a new organisation and choose **Add campaign**. Pick a district and dates that are already taken: the overlap, its reason and the nearest clear dates appear before you save.
3. Open **Overlaps** and record a decision: combine, treat as a clash, or no action needed.
4. Open **My district**, choose **Tell me about changes**, and follow by email or calendar feed.
5. Open **District load** and **Impact**.

## The shared record

Every campaign, from any source, has the same fields: name, category, districts, start and end date, organisation, status (planned, confirmed, completed or cancelled) and source system. Any category is accepted.

Spreadsheet import reads CSV, which Excel and Google Sheets both save. Columns: `reference, name, category, districts, start_date, end_date, status, source_system`. Rows with errors are listed and skipped. Importing the same references again updates those campaigns; without references, the name, start date and districts identify a campaign. If two states have a district with the same name, write `Name (State)`. A file can hold 200 rows and an organisation 300 campaigns.

## How overlaps are found

- Two campaigns overlap when they share a district and are at most 7 days apart (`OVERLAP_WINDOW_DAYS`). Cancelled campaigns are ignored.
- Same category: a clash, because people could be reached twice.
- Categories that are often delivered together: a chance to combine. The list is in [lib/categories.js](lib/categories.js). It is a starting point for discussion, not clinical guidance.
- Anything else: a clash over health workers and households.

These are fixed rules, not AI. The two organisations, or a coordinator, make the decision. "No action needed" is cleared if the dates or districts change.

## Alerts and calendar feeds

- `/calendar.ics` is a feed for Google Calendar, Outlook or Apple Calendar. Add `?district=CODE` for one district with its overlaps, or `&category=NAME`. Google and Outlook on the web need a public address: set `PUBLIC_URL`.
- Email needs `SMTP_URL` and `MAIL_FROM`. Subscribers confirm first, get one message with everything new for their district, and can stop from any email. Without these settings, email sign-up is turned off. For Gmail, use an app password and write the `@` in the address as `%40`: `smtps://name%40gmail.com:app-password@smtp.gmail.com`.

## What is measured

The **Impact** tab and `/api/metrics` show partner organisations with campaigns, the share of campaigns from outside HCM, the share of partner campaigns added or updated in the last 14 days, overlaps acted on before the campaign date, feed downloads, email subscribers, alerts sent and imports. An overlap counts as acted on when someone records a decision, or when a campaign is moved or cancelled so that the two no longer meet.

## Who can do what

| | View | Add and edit own campaigns | Decide an overlap |
|---|---|---|---|
| Anyone | Yes | | |
| Organisation | Yes | Yes | When one of the two campaigns is theirs |
| Coordinator | Yes | Yes | Any |

HCM campaigns can only be changed in HCM.

## The calendar page inside HCM

This repo also adds a calendar page to the HCM web app, for administrators who create campaigns there. It shows HCM campaigns only. Select a campaign, or a range of days, and choose **Add campaign** to start a new HCM campaign on the same dates.

- Open it from the **Campaign calendar** card on the home page, from the side menu, or at `/workbench-ui/employee/campaign/campaign-calendar`.
- Campaign managers, microplan integrators, system administrators and super users see the link.
- The code is in `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager`: `src/pages/employee/CampaignCalendar.js`, `src/utils/campaignCalendar.js` and `src/hooks/withCampaignCalendarLink.js`.
- To run it, copy `.env.example` to `.env` in `DIGIT-Frontend/health/micro-ui-react19/web`, set `REACT_APP_PROXY_URL` to an HCM server, then run `yarn install`, `yarn build` and `yarn start`.

## Known limits

- Anyone can join under a new organisation name. A real rollout needs someone to approve organisations.
- A lost access code cannot be recovered.
- HCM drafts without a boundary appear on the calendar but cannot be checked for overlaps.
- Dates changed later on an HCM project, not on the campaign itself, are not read.
- Everything is stored in one SQLite file, so run one server. Behind a reverse proxy, set `TRUST_PROXY=true`.
- The interface is in English only.

## Licence

[MIT](LICENSE)
