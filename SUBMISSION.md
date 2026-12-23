# Six PM Sharp · Supervisor Next Best Action

Use case 6: Supervisor Next Best Action. Branch: `six-pm-sharp`.

Every evening a field supervisor has to close the day and set up tomorrow for five or six teams. We turn the day's data into a short list of risks, each with evidence and a suggested next action, and turn the supervisor's decisions into a checked plan for tomorrow.

## What this submission is today (23 December)

- **The supervisor's screen, inside the HCM Console.** Four views: Today so far, Close the day, Day summary and Campaign summary. It is a page of the console's dashboard module (`/console/employee/dss/next-best-action`) and reuses the console login. Our build of the console is at `console-spare1.hack.digit.org/console/`. Checked on 23 Dec in a browser with the team's supervisor login. The supervisor's console home shows a Dashboard card that links to it. Details and limits: [six-pm-sharp/docs/hcm-integration.md](six-pm-sharp/docs/hcm-integration.md).
- **The service behind it.** Nine rules, the daily run, the store, decisions, tomorrow's plan, the plan check, no-reply follow-up, the risk lifecycle and both summaries, all through one API, with 134 tests. The list is ranked: each risk states what is at stake as one number, and the most severe with the most at stake comes first. Tomorrow's plan tells every team what to do next, also a team with no risk: its target, why, and what the decisions add. Python standard library only.
- **Rules set per campaign, with hourly alerts.** The rules file prepares a rule set for each campaign type; every prepared rule is on by default, and a supervisor can switch one off or change a threshold for the campaign, and reset it. Three rules (refusals, work outside the assigned area, another team working here) are also checked every hour: when one reaches its threshold the supervisor gets one alert with the suggested action. The page is `/rules.html`, the Settings item of the screen. Built and tested on sample data; run once on the real data, where the demo day raises no alert; not on the deployed address yet. Alerts are stored and shown on that page; nothing is sent to a phone. Details: [six-pm-sharp/docs/rules-catalogue.md](six-pm-sharp/docs/rules-catalogue.md).
- **Real data.** With database settings in the environment, the service reads shared HCM data (read-only, counts only) for one campaign and one supervisor's area. The demo source is Postgres (Day 2 hand-checked against a separate query); a second source on ClickHouse exists as a fallback (run, not hand-checked). All four views draw the service's figures on real data; in browser runs the figures on screen equalled the API's.
- **Deployed.** `spare1.hack.digit.org` runs this branch on the real Postgres data. Its store lives in the container, so a new deploy clears the decisions; `/?reset=1` starts the demo day again.
- **How the evaluator sees it.** Started with no settings, the service runs on built-in sample figures and serves the same screen, plus twelve phone screens that are a design mock. The journey below is written for that.
- **Sign-in on the service's own address.** A sign-in box that asks HCM to check the name and password; the service keeps no password and stores which HCM user made each decision. Tested against a stand-in for HCM only. Inside the console this box is not used.
- **Not built.** Nothing is written to HCM: targets, instructions and notifications stay in our store. On real data two of the nine rules (missed children, work by another team) are not read.
- **Data.** The repo holds no campaign data and no credentials. Sample figures are made up.

Programme documents, in reading order:

| Document | What it settles |
|---|---|
| [six-pm-sharp/docs/intent.md](six-pm-sharp/docs/intent.md) | Why: problem, outcome, constraints, success criteria S1 to S9, open questions, decisions |
| [six-pm-sharp/docs/spec.md](six-pm-sharp/docs/spec.md) | What: requirements R1 to R16, architecture, data, store, API, plan check, tests |
| [six-pm-sharp/docs/plan.md](six-pm-sharp/docs/plan.md) | How: changes W0-01 to W3-05, each with its proof, order of work, proof of each criterion |
| [six-pm-sharp/RECOMMENDATIONS.md](six-pm-sharp/RECOMMENDATIONS.md) | How recommendations, follow-up and the plan check work |
| [six-pm-sharp/docs/rules-catalogue.md](six-pm-sharp/docs/rules-catalogue.md) | The rules: sets by campaign type, the nine rules with thresholds and actions, the hourly alert, rules proposed and not built |
| [six-pm-sharp/docs/demo-script.md](six-pm-sharp/docs/demo-script.md) | Demo: the 4-minute walk-through, what we say and do not say, the video shot list, the run-through sheet |

## run

```run
cd six-pm-sharp && python3 -m service
```

Then open `http://localhost:8080/`. The service uses the Python standard library only, so there is nothing to install and no environment variable is needed. With Docker: `docker build -t six-pm-sharp six-pm-sharp && docker run -p 8080:8080 six-pm-sharp`.

## journey

```journey
1. Open http://localhost:8080/?reset=1 (the `reset=1` starts the sample day again, so the steps below always begin from a clean day). The web console shows "Today so far" for Day 2: progress by team, the projection, the risk if nothing changes, and ways to finish.
2. Click the "Team 5" row. Its five people appear by code; one has sent no data for 3 days.
3. Click "Day 1" (top right). The figures change, a "view only" note appears, and the starting plan is shown.
4. Click "Day 2", then "Close the day". Click step 3 "Choose next actions".
5. On the Team 6 card click "Notify team to sync". The risk moves to Decided and shows "Waiting · check by 19:00".
6. Click "No reply" on that row. The risk comes back on top as "No reply · step 2" and now suggests "I will call the team lead".
7. Click step 4 "Plan for tomorrow". In "Move work between teams" type 500, then click "Move". Team 1 shows "Not possible", Team 4 shows "Unusual change", and Confirm is blocked.
8. In "Plan check" click "Remove the moves into Team 1". The problems clear.
9. Click "Validate plan", then "Apply" on the "Better" line. Team 4 is within capacity.
10. Click "Confirm plan and notify teams". The plan shows "Version 2 · confirmed".
11. Click "Day summary" to see what went well, what went badly and the decisions taken.
12. Click "Campaign summary" to see the end-of-campaign view.
13. Scroll down to "Mobile app" for the twelve phone screens, including notifications and what a team lead receives.
```

## Plan

### Our plan, point by point

This is the team's working plan (version 2, 38 points, plus 4 added after we checked it against the shared data), in campaign order. Status key: **Mock** = shown in the frozen mock · **Build** = to build on real data · **Later** = only if time allows · **Changed** = changed after the data check · **Out** = not in this hackathon.

**Before the campaign: rules and work plan**

| # | Point | Status |
|---|---|---|
| 1 | Define the rule set from microplanning data: campaign type, wards, health facility, campaign days, teams | Build (rules file; targets read from the microplan data) |
| 2 | Split the target across teams and days, by ward, target and team size | Mock (Day 1 starting plan) · Build |
| 3 | Let the supervisor rearrange the proposed plan at the start | Mock (editable plan) |
| 4 | Share the agreed plan with all teams | Mock (illustrative; nothing is sent) |

**During the day: field data**

| # | Point | Status |
|---|---|---|
| 5 | Use record statuses as inputs: delivered, refused, absent, closed household, missed | Build (the data has these statuses) |
| 6 | Capture work done ahead of plan | Mock · Build |
| 7 | Capture risks raised by teams | Later |
| 8 | Detect the same boundary worked by different teams | Mock · Build |

**Device sync**

| # | Point | Status |
|---|---|---|
| 9 | Show each device's sync state | Changed: three states the server can see (received on time, received late, nothing received) |
| 10 | Show who holds the device and when it was reassigned | Out: the data has one user per device and no reassignment |
| 11 | Make sync mandatory before the day is closed | Changed: warn, do not block. The plan is labelled "based on incomplete data" |
| 12 | Next action for an unsynced device: alert the team, then call, run with what we have, update when the sync arrives | Mock (follow-up steps and refresh with late data) · Build |

**Map and markers**

| # | Point | Status |
|---|---|---|
| 13 to 16 | Households as map markers with a status; tap to update; supervisor map of what is left | Out: no boundary shapes in the shared data, and household location is restricted |
| 17 to 19 | Plan by markers from Day 2, a route per team, marker data into next-day planning | Out: no routing in this hackathon |

**At 6 PM: the daily run**

| # | Point | Status |
|---|---|---|
| 20 | Run daily at 6 PM, time configurable | Build |
| 21 | Compare planned against completed work, per team and boundary | Mock · Build |
| 22 | Generate risks and recommendations from that comparison and from anomalies | Mock · Build |
| 23 | Alert teams that have not synced data for planned work | Mock (illustrative) |

**End-of-day review by the supervisor**

| # | Point | Status |
|---|---|---|
| 24 | Show progress and target achieved per team and ward | Mock · Build |
| 25 | Show the day's generated risks and recommendations | Mock · Build |
| 26 | Let the supervisor add or edit items, with a separate flag | Mock ("Added by you") |
| 27 | Recommend an action for records outside the team's area | Mock (a suggestion the supervisor confirms) |
| 28 | Record remarks and decisions in the system | Mock · Build |

**Planning the next day**

| # | Point | Status |
|---|---|---|
| 29 | Build tomorrow's target from the plan plus today's shortfalls and anomalies | Mock · Build |
| 30 | Carry incomplete work forward | Mock · Build |
| 31 | Allow deferral to a later day | Mock ("Leave open for tomorrow") |
| 32 | One screen with today's progress beside tomorrow's plan | Mock |
| 33 | Send remarks and action items to team members as notifications | Mock (phone screens; nothing is sent) |

**Dashboards**

| # | Point | Status |
|---|---|---|
| 34 | Progress and completion per boundary against target | Mock (Today so far, by team) · Build |
| 35 | Planned against completed per team and day | Mock · Build |
| 36 | Overlap of boundaries worked by more than one team | Mock (as a risk) |
| 37 | Device sync view | Changed: the data check step, with the three sync states |
| 38 | Map view of remaining markers and routes | Out |

**Added after the data check**

| # | Point | Status |
|---|---|---|
| 39 | Estimate when the campaign will finish at the current pace | Mock · Build |
| 40 | Give each risk a lifecycle: open, decided, resolved, came back | Mock (new today, decided, came back) · Build |
| 41 | Make runs numbered and repeatable; a later run keeps earlier decisions | Mock (Run 1 and Run 2) · Build |
| 42 | Keep our own mapping of wards and worker logins to each team | Build |

**Added while designing the screens**

- A person who has sent no data for several days is a risk of its own, with contact options.
- An action that gets no reply comes back with the next step up.
- Recommendations go down to teams and up to the district supervisor or campaign manager.
- The plan is checked before it goes out; an impossible figure blocks confirm.
- A day summary and a campaign summary: what went well, what went badly, what was done about it.
- Day 1 shows the starting plan; earlier days are view only.

### Where we are and where we are going

| | 22 December | 23 December |
|---|---|---|
| Screen | Clickable mock with sample figures | The same screens reading from our service, shown inside the HCM Console |
| Risks | Written by hand in the mock | Produced by rules from the day's data |
| Data | None | Counts from the shared Postgres database, read-only |
| Decisions | Kept in the browser only | Stored with run, rule version, who and when |
| Tomorrow's plan | Calculated in the browser | Calculated, checked and versioned by the service |
| HCM | Not touched | A page added to the console's dashboard module, in our own build. No HCM service changes, no writes to shared data |

### Scope

**In scope**

- Today so far: progress by team and by person, projection with stated assumptions, risk if nothing changes, ways to finish in the days left.
- Close the day: data check, today's result, a next action for each risk, tomorrow's plan.
- Follow-up when an action gets no reply.
- Editable plan with a check before it is confirmed.
- Day summary and campaign summary.
- A record of every run, recommendation, decision and plan version.

**Out of scope**

- Road-aware routing and maps (the shared data has no boundary shapes).
- Machine-learned predictions.
- Automatic penalties, payment changes or reassignments. The supervisor decides.
- Household-level location in the demo.
- Sending real notifications, or changing anything in the shared HCM app.

### Waves

The full plan, with every change, what it depends on and its proof, is in [six-pm-sharp/docs/plan.md](six-pm-sharp/docs/plan.md). In short:

| Wave | Changes | What it delivers | Done when | Status |
|---|---|---|---|---|
| 0. Understand and design | W0-01 to W0-05 | Use case claimed, data check, the 42-point plan reviewed, frozen mock, intent, spec and plan | All five changes pushed | Done, 22 December |
| 1. Working slice on real data | W1-01 to W1-13 | Service skeleton, rules file, daily run, store, decisions, tomorrow's plan, plan check, the screen on the API, deployment, the page inside the HCM Console | The Close-the-day journey passes on real aggregates from the deployed service | Done, 23 December: built, tested, deployed on the real Postgres data and shown inside the HCM Console. Open: thresholds are assumed; two rules are not read from real data |
| 2. Follow-up and summaries | W2-01 to W2-04 | No-reply follow-up by the next run, generated day summary, campaign summary, risk lifecycle | An unanswered action reopens by itself; the day summary matches the day's decisions | Built, with tests. Day summary and Campaign summary are drawn from the API on real data |
| 3. Demo | W3-01 to W3-05 | Demo script, slides, video, final `SUBMISSION.md`, a run-through by someone outside the team | That person completes the journey unaided | Started 22 December (owner: Pradeep): demo script and slides drafted; the 13 journey steps pass in an automated browser at desktop and phone width; a silent recording of the journey exists. Not done: the narrated video, the run-through by a person outside the team, and the last pass on this file once Waves 1 and 2 land |

Wave 1 ran as three streams in parallel: data and rules; store, decisions and plan; screen and deploy.

Risks, open questions and decisions are kept in one place each: risks in [plan.md](six-pm-sharp/docs/plan.md) §7, open questions and dated decisions in [intent.md](six-pm-sharp/docs/intent.md).

## Known gaps

- Nothing is written back to HCM. Tomorrow's targets, instructions to teams and notifications are stored by our service and shown on screen; nothing is sent.
- The screen sits inside the console page in a frame. It is not rewritten in the console's own components.
- The home-page link exists in our build of the console only. In HCM's own console it needs an entry in the shared access settings, which we have not made.
- Inside the console, HCM confirms the login is live, but the user id is the one the console states (see the integration document).
- On real data, missed children and work by another team are not read, so seven of the nine rules can fire. On demo Day 2 three risks are raised: the campaign will not finish on time, Team 4 is short by more than it can catch up, and Team 3 reached 44% of its day (lower priority: its gap fits into tomorrow, the cause is not known).
- Today so far counts only what had reached the server by 14:00, so it can show a later finish day (Day 8 on the demo data) than the evening run (Day 7). The screen says so.
- Records arrive late. Close the day and the Campaign summary totals count what the latest run knows, so they agree (on the demo data: finish on Day 7). The summary's columns and team rows show each day as of its own evening run and say how many children arrived later. Today so far is a 14:00 estimate and can differ (Day 8 on the demo data).
- On sample data the screen's wording is the mock's and differs from the service in places (for example the first confirmed plan is "Version 2" on screen and version 1 in the service).
- The supervisor's area is not taken from their HCM account: every user sees the one demo ward.
- The store is a file in the container. A new deploy clears the decisions.
- The phone screens are pictures, not a working app.
- Thresholds (5% buffer, capacity of about 460 a team a day, 30% for an unusual change) are assumed and need agreeing.

## Team

Hari Prasad, Pradeep Kumar C M, Nikhil Mulinti
