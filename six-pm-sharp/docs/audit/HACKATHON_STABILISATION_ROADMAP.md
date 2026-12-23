# Stabilisation roadmap

Audit of 23 December 2026, commit `1029978`. The countdown ends on 24 December at 18:00 IST. Nothing below has been
started: it waits for approval.

## Where we stand

- No P0. Every core journey passes: 193 unit tests, 16 browser checks on the deployed service, CI green.
- 5 P1, 17 P2, 6 P3 in the bug register.
- The work is integration and wording, not new features.

## Decisions needed first

| ID | Decision | Options | Recommended |
|---|---|---|---|
| D-1 | What happens to arrears from earlier days in tomorrow's target | (a) show only, as now; (b) add all to tomorrow; (c) spread over the days left, capped at what a team can do, the rest raised as "needs more days" | (c): it is what the extension already does, and it never gives a team a target it cannot reach |
| D-2 | Where the administrator lands | (a) supervisor screen, as now; (b) Rule sets first for accounts with the administrator role | (b), once a district-supervisor-only login exists; until then (a) |
| D-3 | Practice campaign | (a) remove the page and its document; (b) switch it back on | (a): it was switched off on request and nothing links to it |
| D-4 | Keep what people decided across redeploys | (a) server database; (b) leave as is and avoid redeploying before the demo | (a) if there is half a day; otherwise (b) with a freeze |

## Order of work

Ordered by what depends on what, not by label alone. Each unit is one commit or a few, with its own check.

| Step | Unit | Fixes | Depends on | Size | Done when |
|---|---|---|---|---|---|
| 1 | Bring the browser checks into the repository (`tests/browser/`), logins from the environment | B-03 | none | half a day | the scripts run from the repository against a local service; the no-login ones run in CI |
| 2 | Deployment settings for access; freeze rule for redeploys | B-01, part of B-02 | none | 1 hour | agreed with the team; the console checks still pass |
| 3 | End of day reads as one page: no step numbers, "Next" follows the tabs, one name and one button for the late-data run, no table names | B-06, B-07, B-08 | step 1 | 2 to 3 hours | frame check and next-day check pass; a new check reads the headings and counts one late-data button |
| 4 | Small joins: Team plans link opens End of day; own recommendation offers only the levels above; team card without the repeated line; way back keeps the campaign; way back outside the console | B-14, B-18, B-19, B-26, B-27 | step 1 | 2 hours | one check for each; console navigation check passes |
| 5 | One navigation: left menu only, one name for Day 0; same top line (campaign, area, notices) on every page with the menu | B-09 (list on every page), B-10, B-11 | step 3 | 3 hours | the walk finds each destination once on a page |
| 6 | Arrears as decided in D-1, in the service, with the plan check | B-04 | D-1, step 1 | 3 to 4 hours | unit tests for the rule; planned + arrears = target on the screen; confirming is never blocked by arrears alone |
| 7 | Summaries in the same look | B-12 | step 3 | 2 to 3 hours | live flow and real-data flow pass; reviewed by eye |
| 8 | Notices kept per person in the service; hourly alerts in the same list | B-09, B-16 | step 5 | 3 hours | closing a notice holds in a second browser; unit tests |
| 9 | Remove what is left behind: practice page and document, empty folder, site icon | B-13, B-21 | D-3 | 1 hour | the walk finds no orphan page and no 404 |
| 10 | Documents in line with the screens | B-17 | steps 3, 5, 9 | 2 hours | no document uses a label that is gone |
| 11 | Store on the server database | B-02 | D-4 | half a day | a redeploy keeps decisions, versions and rule changes |
| 12 | Phone-width pass on the administrator pages; future days refused; sign-in limit per login | B-15, B-23, B-24 | none | 2 hours | the walk at 390 px; unit tests |

Not scheduled before the deadline: B-05 (needs the organisers), B-20, B-22, B-25, and merging the three page layers.

## What depends on what

```mermaid
flowchart LR
  S1[1 Checks in the repository] --> S3[3 End of day as one page]
  S1 --> S4[4 Small joins]
  S1 --> S6[6 Arrears rule]
  D1[D-1] --> S6
  S3 --> S5[5 One navigation]
  S3 --> S7[7 Summaries]
  S5 --> S8[8 Notices in the service]
  D3[D-3] --> S9[9 Remove leftovers]
  S3 --> S10[10 Documents]
  S5 --> S10
  S9 --> S10
  D4[D-4] --> S11[11 Store on the database]
```

## If only half a day is left

Steps 1 to 4 and step 10 for the pages touched. They remove what a judge would notice in a walkthrough and carry the
least risk: no change to how targets are worked out, no change to the data store.

## Rules for the work

- One unit at a time; the browser checks run after each unit, against a local service first, then the deployed one.
- No new feature unless it completes a journey that is already there.
- Only the team branch; nothing to `main` without a pull request and approval.
- Pradeep and Nikhil push to the same branch: fetch and rebase before every push.
- After the last deploy before the demo, both demo days are reset and nothing else is deployed.

## Test results this audit rests on

On the deployed service, 23 December:

| Check | Result |
|---|---|
| Frame, team plans, versions | 28 pass |
| Day 0 plan, two campaigns | 14 and 14 pass |
| Ranking | 6 pass |
| Next-day plan | 16 pass |
| Campaign flow | 15 pass |
| Standard rule set | 14 pass |
| Extension | 35 pass |
| Campaign types and roles | 31 pass |
| Adding a recommendation | 9 pass |
| Unsynced teams | 10 pass |
| Console: deciding, navigation, viewer | 10, 15, 11 pass |
| Live flow, real-data flow | 0 errors each |
| Unit tests | 193 pass |

The last deploy (a wording fix on the Morning meeting page) came after the first twelve rows were run; the three
console checks ran after it.
