# Six PM Sharp · Supervisor Next Best Action

Use case 03: Supervisor Next Best Action. Branch: `six-pm-sharp`.

Every evening a field supervisor has to close the day and set up tomorrow for five or six teams. We turn the day's data into a short, ranked list of risks, each with its evidence and a suggested next action, and turn the supervisor's decisions into a checked plan with one card for each team. The system suggests. The supervisor decides.

## What this submission is today (24 December)

- **One screen with a left menu.** Day 0 "Preparation", then each day. Today has the moments "Morning meeting", "During the day", "End of day" and "Day summary". Below them: "Campaign summary", "Team plans", "Rules for this campaign", "Rule sets by campaign type" and "Campaigns".
- **The service behind it.** Nine rules in one versioned file, the daily run, stored decisions, tomorrow's plan, a plan check, follow-up, late data with plan versions, extension of the campaign, an hourly check for three rules, and both summaries. Python standard library only. 235 unit tests and 25 browser scripts in `six-pm-sharp/tests/`.
- **Three kinds of data.** Started with no settings it runs on **made-up sample figures**. With `PRACTICE_CAMPAIGN=1` it adds a **practice campaign** (simulated, one day at a time). With a read-only database login it reads **counts from the shared HCM Postgres data** for one campaign and one supervisor's area.
- **Which day is today.** On HCM data, today comes from the campaign's dates and the calendar (India time): Day 1 before the start, the last day after the end. `TODAY` names a day for a demonstration on a campaign that is over. With `DEMO_RESET=1` the left menu shows a "Demonstration" box with "Go to Day N" and "Back to Day N"; it moves today only and changes no data. On sample data today is fixed at Day 2 and the box is not shown.
- **Deployed.** `spare1.hack.digit.org` runs this branch on the shared Postgres data. On 24 December its `/health` answered `postgres` with four campaign days, and the demonstration box was on. It was deployed again at 13:10 on 24 December with the late-plan change; anything pushed after that reaches it only with a new deploy. The same screen is also a page inside our build of the HCM Console (`console-spare1.hack.digit.org/console/`, checked on 23 December): [six-pm-sharp/docs/hcm-integration.md](six-pm-sharp/docs/hcm-integration.md).
- **Not built, in one line.** Nothing reaches a team's phone, a team cannot acknowledge, and nothing is written to HCM. The full list is under "Known gaps".

| Document | What it settles |
|---|---|
| [six-pm-sharp/service/README.md](six-pm-sharp/service/README.md) | Every route and every setting |
| [six-pm-sharp/docs/rules-catalogue.md](six-pm-sharp/docs/rules-catalogue.md) | The nine rules, thresholds, rule sets by campaign type, the hourly check |
| [six-pm-sharp/docs/read-layer.md](six-pm-sharp/docs/read-layer.md) | What is read from the shared data, and how |
| [six-pm-sharp/docs/late-data-and-versions.md](six-pm-sharp/docs/late-data-and-versions.md) | Late data and plan versions |
| [six-pm-sharp/docs/whole-campaign-check.md](six-pm-sharp/docs/whole-campaign-check.md) | One simulated campaign walked from Day 0 to the last day, and the three faults it found |
| [six-pm-sharp/docs/intent.md](six-pm-sharp/docs/intent.md), [spec.md](six-pm-sharp/docs/spec.md), [plan.md](six-pm-sharp/docs/plan.md) | Why, what and how, as written on 22 and 23 December |

## run

```run
cd six-pm-sharp && python3 -m service
```

Then open `http://localhost:8080/`. Nothing to install and no environment variable is needed. `PORT` changes the port. With Docker: `docker build -t six-pm-sharp six-pm-sharp && docker run -p 8080:8080 six-pm-sharp`. Tests: `cd six-pm-sharp && python3 -m unittest discover -s tests`.

## journey

This runs on the made-up sample day (six teams, Day 2 of 5). On 24 December every step was run in a browser at 1366 by 900 and at 360 by 740, on a service started as above. On a phone, press "Days and pages" first to open the left menu.

```journey
1. Open http://localhost:8080/?reset=1 (the `reset=1` starts the sample day again). The left menu shows "Day 0 Preparation", "Day 1 Closed" and "Day 2 Today". The screen is "During the day, Day 2 of 5" and says "One team has sent nothing today. Call it."
2. Click the "Team 5" row. Its five people appear by code. D-21 shows "no data for 3 days".
3. In the left menu click "End of day". The headline says "Day 2 is not complete: 5 of 6 teams have synced". Under "Decide before you leave" there are nine numbered risks. The first is "Team 6 · Planned work, nothing received".
4. On that card click "Why this is here", then "Notify team to sync". The risk moves to "Decided" and shows "Waiting · check by 19:00".
5. Click "No reply" on that row. The card comes back on top with "Already tried, no reply and nothing changed". Click the new suggestion, "I will call the team lead".
6. On the card "Village 12 · Missed children" click "Revisit tomorrow · Team 4". In the plan on the right, Team 4 gains "+96 Village 12" and the line "Revisit Village 12 before 09:00".
7. Click the step "Change the plan". In "Move work between teams" type 500, then click "Move". Team 1 shows "Not possible", Team 4 shows "Unusual change", and the confirm button reads "Fix 1 problem to confirm".
8. In "Plan check" click "Remove the moves into Team 1". Click "Validate plan", then "Apply" on the "Better" line. Part of Team 4's work moves to Team 1.
9. Click "Confirm plan and write the notices". The plan shows "Version 2 · confirmed".
10. In the left menu click "Team plans for Day 3". There is one card for each team with "Confirmed" and "Notice written for the team lead". The menu of this page also shows "Morning meeting".
11. In the left menu click "Day 2", then "Day summary": what went well, what went badly, and "What you did about it" with the two decisions.
12. Click "Day 1". A note says "Day 1 is closed: view only".
13. Click "Campaign summary". On sample data it is marked "Sample result" and "Days 3 to 5 are invented figures".
14. Click "Day 0 Preparation". It says "Not ready: 1 team cannot start" and lists the open points before Day 1.
15. Click "Rules for this campaign". Under "Alerts to the supervisor" choose 16:00 and click "Run the hourly check". Three alerts appear, for Village 7, Village 3 and Village 9.
16. Open http://localhost:8080/?prototype and scroll to "Mobile app". These twelve phone screens are pictures of a design. They are not a working app.
```

## What a judge may look for

### Messy data

- **A team sends nothing.** It is shown as "no data", unknown and not zero. Its target stays as planned and the plan says "Based on incomplete data". The plan can still be confirmed.
- **Data arrives late.** "Run again with the latest data" counts it under the day the work was done and keeps the decisions. A confirmed plan is flagged and compared, never changed silently.
- **The evening was not finished.** If no plan was confirmed for today (the screen was not opened, or she waited for teams to sync), today's screen says "No plan for Day N was confirmed" with a button. The "Morning meeting" page then makes the plan from the day before, can count what synced overnight, and confirms it; the notices say it was confirmed a day late. If the plan check refuses the plan (a team far above what it can do in a day), the page offers to move the extra work to teams with room; what no team can take stays owed for the later days. On Day 1 the same page confirms the plan of the Day 0 preparation. Only yesterday stays open. Decisions on yesterday's open risks are accepted by the API but are not offered on that page.
- **Duplicate and odd records (shared Postgres data).** A record synced twice is counted once, by its client reference id. Deleted records are left out. A record with no area stays in its team's total and the day says how many there are. A status the service does not know is counted as "other". The two campaigns we read had no such records, so this is proven by unit tests (`tests/test_read.py`), not by real cases. Stock and out-of-area figures come from prepared views whose own handling is not checked.
- **A wrong number in the plan.** The plan check blocks a team below zero or above one and a half times the daily limit, and warns above the limit (steps 7 and 8).
- **A wrong campaign file.** The file is checked when it is loaded. Days out of order, repeated teams or a target of zero are refused.
- **Not handled.** Tally sheets are not compared with synced data. "Missed" is not split into absent, closed house and refused.

### Another state, HCM boundaries and MDMS

- **We built the solution first; the port to HCM standards comes next.** In three days the time went into the supervisor's decision and the plan. What the service needs from the platform is kept in a form that moves into HCM without a redesign.
- **What already comes from HCM.** Each campaign is named by HCM's own campaign id, project ids and boundary codes. The day's figures are counts from the shared HCM data. Sign-in and roles come from HCM, and the page opens inside the HCM Console.
- **A campaign is a configuration file**: state, campaign id, the supervisor's boundary code and type, the days with dates, and each team's HCM project id, boundary code and target. Three files exist: the demo ward in Punjab, a second Punjab ward and a campaign in Gujarat. The last two are offered on the "Campaigns" page when the database login is set. Their figures are not hand-checked.
- **Rule sets by campaign type** (SMC, AZT, bed nets, spraying) are versioned JSON keyed by campaign type, the same form as MDMS master data. Today they live in our rules file and our store; **MDMS is not read yet**. The sets for bed nets and spraying are assumed and were never run on such a campaign.
- **Boundaries.** The codes are HCM's own, copied into the campaign file. The boundary service is not read yet, so the screen shows codes, not names, and there is no map.
- Fixed to India: the time zone and the field day of 08:00 to 18:00. Only the evening run time is a setting.

### HCM APIs, secrets and SQL

- **Why counts by SQL.** The supervisor's evening needs totals for a whole campaign day. One query for counts gives them and brings no record about a person out of HCM. The HCM search APIs return records page by page, which the service would then have to hold and count. So the read is a design choice for this solution. The source of the figures is one setting (sample, practice, Postgres, ClickHouse), and an HCM API source can be added the same way.
- **The SQL.** The session is read-only with a 60 second limit. Values go in as named parameters. The one name put into the text is the state schema, which the campaign file check limits to letters and digits.
- **Paging.** No query returns rows about records: each returns counts grouped by team, day or place for one campaign. So there is nothing to page.
- **HCM API.** Sign-in uses the HCM API: HCM checks the login and the service keeps the user id, name and roles in memory. No password or token is stored. Sign-in attempts are limited to five a minute for each address.
- **Secrets.** All settings come from environment variables ([six-pm-sharp/.env.example](six-pm-sharp/.env.example) has names only). The build runs a secret scan, a dependency scan and a linter with security checks.
- **Writes.** None to HCM. Decisions, plans, notices and alerts go to our own SQLite store.

### Totals, not rows about people

- No child or household is read or shown. Queries return counts.
- A field worker appears as a code made from a one-way hash of the login. The login never leaves the read layer.
- **Small counts.** In "During the day", a person's count above 0 and below 5 is not sent to the screen, which shows "fewer than 5". So that it cannot be worked out from the team total, the counts of the other people of that team show "not shown". The estimate for a silent person follows the same limit. A count of 0 stays, because "nothing received" needs action. Limits: team totals are always exact, so a team with one active person still shows that person's count. Counts by village in the evening risks (for example 11 households refusing) are not suppressed. The sample day has no count under 5, so this is proven by unit tests (`tests/test_live.py`).
- The HCM user id of the supervisor who decided is stored with each decision.

### On a phone (360 by 740)

- The left menu is shut behind a "Days and pages" button, so the headline and the work come first.
- At 360 wide no page of the journey scrolls sideways, and every button in "End of day" is at least 40 px high (`tests/browser/phone-check.js`).
- The main task (steps 3 to 9: decide, check the plan, confirm) was completed at 360 by 740 by a script. We have not timed a person.
- Limit: in "End of day" the first risk card starts about two and a half screens down, below the headline, the late-data notice and the step buttons.

### Video, deck and this file

- **Video:** [next-best-action-story-v6-cut4.mp4 on Google Drive](https://drive.google.com/file/d/1_hb2zcYQ4hV8Ks7Zd9eHjstIDcL5c4J0/view?usp=sharing), 4 min 42 s, open to anyone with the link. The same video plays on the last slide of the deck.
- All three use the same screen names and the same line on limits: notices are **written** and kept in our service, not sent.
- The video in the deck (4 min 42 s) opens with drawn scenes of the problem and then follows one supervisor through "End of day" and "Team plans" on the **practice campaign**. Its situations are chosen through the API (`/api/practice`), which has no page. So the video shows three risks and this journey, on the sample day, shows nine.
- A later cut of the video (4 min 56 s) adds one scene: the evening that was not finished, and the plan made the next day. The deck has no slide for that case; it is described above under "Messy data".
- The video names no test count. The deck's notes say 235 tests, the count on 24 December.
- No real field data is in the video. We claim no gain in coverage or time: nothing was measured in the field.

## Plan

### Status

| Part | Status | Data it was checked on |
|---|---|---|
| Day 0 "Preparation": open points and a suggested day plan | Works | Sample, practice |
| "During the day": teams and people so far, hourly check for three rules | Works | Sample, practice, Postgres |
| "End of day": ranked risks, decide, own instruction, undo | Works | Sample, practice, Postgres |
| Plan for tomorrow, plan check, confirm as a version | Works | Sample, practice, Postgres |
| Follow-up of an action with no result | Works when the day is run again. No timer | Sample (button), practice and unit tests (by the run) |
| Late data and plan versions | Works | Sample, practice |
| Plan made the next day when the evening was not finished; Day 1 from the Day 0 preparation | Works. The banner shows on real and practice data, not on the built-in sample | Unit tests (`tests/test_late_plan.py`), practice in a browser |
| Extension of the campaign, last day | Works | Practice |
| "Team plans" and notices | Works on the supervisor's side. Written, not delivered | Sample, practice |
| Rules for a campaign, rule sets by type | Works | Sample |
| Today from the campaign's dates, demonstration box | Works | Unit tests, and the deployed service through its API |
| Sign-in with an HCM account, roles | Works | A stand-in for HCM in tests; the console login on the deployed service |
| Missed children, another team working here | Rules exist. **Not read from the shared data** | Sample and practice only |
| Notice on a team's phone, acknowledgement, task done | **Not built.** Design pictures only | |
| Writing targets or tasks to HCM, MDMS, boundary names, map | **Not built** | |

### Mocked parts, marked

- **Sample figures** are made up (`service/sample.py`). On sample data the supervisor screen shows the figures and wording frozen in the page; decisions and the plan are still stored through the API. So the screen says "Version 2" and "Rules v3" where the service and "Team plans" say version 1 and rules version 4.
- **The sample "Campaign summary"** is invented for Days 3 to 5 and says so. Its line about a list "handed over for mop-up" is not a feature.
- **"Waiting · check by 19:00"** is a label. There is no timer.
- **The phone screens** (`/?prototype`) are pictures.
- **The practice campaign** is simulated data inside our service.

### Next steps

1. Deliver the notice to the team lead's phone, with "got it" and a tick for each instruction.
2. Read missed children and other teams' work from the shared data. Send leftover work to the mop-up days the campaign already defines.
3. Take campaigns, boundaries and rule sets from HCM and MDMS in place of our files. Limit each supervisor to their own area.
4. Keep a full history of changed decisions, and ask for approval before a threshold is loosened.
5. Pilot in one district and measure how long the evening takes.

## Known gaps

The five that matter. The full list is in [six-pm-sharp/docs/known-gaps.md](six-pm-sharp/docs/known-gaps.md).

- **Delivery.** Notices are written and shown on the supervisor's side. Nothing reaches a team's phone, and a team cannot acknowledge.
- **No writes to HCM.** Targets, instructions and notices stay in our store.
- **MDMS and the boundary service are not read yet.** Campaigns and rule sets come from our files, in a form meant to be ported.
- **Two of nine rules have no real data.** Missed children and another team working here run on sample and practice data only.
- **Not tried in the field.** Thresholds are assumed, and there was no load test and no run-through by a person outside the team.

## Team

Hari Prasad, Pradeep Kumar C M, Nikhil Mulinti.

We worked as one team from the first day. The three of us collected the requirements on 22 December, agreed the plan in waves ([six-pm-sharp/docs/plan.md](six-pm-sharp/docs/plan.md)) and reviewed the screens and the edge cases together each day. The unfinished evening, the work owed from earlier days and the extension of a campaign all came out of those reviews.

In the code, Pradeep built the read layer on the shared database, the campaign mapping, the history of a risk and the rule sets by campaign type, hardened the service and tested each build on the deployed service. Hari built the supervisor screens, the plan and the plan check, the console page and the deploys. Most of the code was written with an AI coding assistant running on one laptop, so most commits carry one name.
