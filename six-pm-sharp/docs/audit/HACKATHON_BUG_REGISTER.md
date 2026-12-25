# Bug register

Audit of 23 December 2026, commit `1029978`. "Confirmed" means reproduced during the audit; "Suspected" means seen in
the code or reasoned, not reproduced. No P0 was found: every core journey passes its checks.

Severity: P0 blocks a core journey or risks data. P1 breaks or disconnects a major journey. P2 is an inconsistency
or a confusing step. P3 is minor.

## P1

| ID | Problem | Where | Evidence | State | Proposed fix |
|---|---|---|---|---|---|
| B-01 | Access on the deployed demo | deployment | tracked with the team, outside the repository | Confirmed | a deployment setting; no code |
| B-02 | Decisions, plan versions, the extension and rule changes are lost on every redeploy | deployment, `service/store.py` | the store is a file inside the container; each `hack-deploy` starts a new one | Confirmed | keep the store on the server's database (`hack-db`) or on a kept volume |
| B-03 | The 16 browser checks are not in the repository and not in CI | tests | CI runs the linter, a secret scan and `unittest` only (`.github/workflows/six-pm-sharp.yml`) | Confirmed | move the scripts into `tests/browser/`, with logins from the environment; run the ones that need no login in CI |
| B-04 | Earlier arrears are shown but not part of tomorrow's target | `service/plan.py`, End of day | Day 2, main campaign: 1,197 children in arrears; tomorrow carries today's gap only | Confirmed; needs a decision (D-1) | see roadmap, D-1 |
| B-05 | Administrator and district supervisor are one login; the administrator lands on the supervisor screen | roles, console entry | `spare1_admin` holds both roles; HCM refused creating a second login (two routes, 400) | Confirmed; outside our control | ask the organisers for a district-supervisor-only login; then open Rule sets first for administrators |

## P2

| ID | Problem | Where | Evidence | State | Proposed fix |
|---|---|---|---|---|---|
| B-06 | A database table name is shown to the supervisor: "marts.missed_children_daily has no rows" | End of day, Teams and data | reproduced on the main campaign | Confirmed | say "Missed children: no figures for this campaign yet" |
| B-07 | Tabs read Decide, Change the plan, Teams and data, Today; the headings inside still say Step 1, 2, 4 and the "Next" buttons follow the old order | End of day | heading "Step 1 · Is the data complete?" under the tab "Teams and data" | Confirmed | drop the step numbers; "Next" follows the tab order |
| B-08 | One action under three names: "Refresh with late data" (top bar), "Run again with the late data" (flag), "Refresh to include" (each row) | End of day | seen together on the main campaign, Day 2 | Confirmed | one name, "Run again with late data"; keep the flag's button, remove the row buttons |
| B-09 | Two notification places: the notices list on the screen, the alerts on the rules page; the notices list is missing on Day 0, Team plans and Rules | screen, rules page | walk of the pages | Confirmed | show the hourly alerts in the notices list; put the list on every page with the menu |
| B-10 | Navigation repeated: left menu, a second list at the foot of the menu, links inside Day 0 and Rules; one page has two names ("Day 0, Preparation", "Campaign plan") | inside the console | walk: 13 links on Day 0, 3 of them repeats | Confirmed | one list; one name |
| B-11 | The area list sits in the top bar on the screen, in the menu on other pages, and nowhere on the administrator pages | all pages | walk | Confirmed | one place for all pages with the menu |
| B-12 | Day summary and Campaign summary keep the earlier look (tiles, longer text) | supervisor screen | `#sumv .kp` still drawn | Confirmed | same headline, table and tone as End of day |
| B-13 | Practice campaign page is left behind: nothing links to it, the service answers 404, four buttons do nothing | `mock/practice.html`, `docs/practice-campaign.md` | walk: `404 /api/practice` | Confirmed | remove the page and the document, or switch the feature back on; needs a decision (D-3) |
| B-14 | "Add your own recommendation" offers "District supervisor" to the district supervisor | End of day, Decide | first option of the list | Confirmed | offer only the levels above the person signed in |
| B-15 | Campaigns and Rule sets are wider than a phone screen | administrator pages | walk at 390 px | Confirmed | let the tables scroll inside their panel |
| B-16 | A closed notice is remembered in the browser tab only; it comes back in another tab and for another person | notices | `sessionStorage` in `mock/shell.js` | Confirmed | keep it per person in the service, beside "notices seen" |
| B-17 | Seven documents still use labels that are gone ("Close the day", "Today so far", "Step 3") or describe the practice campaign | `README.md`, `service/README.md`, `docs/demo-script.md`, `docs/spec.md`, `docs/plan.md`, `docs/hcm-integration.md`, `docs/practice-campaign.md` | search of the documents | Confirmed | one pass over the documents after the screen names are settled |
| B-18 | A team card repeats one figure in two lines ("149 not reached on Day 1", then "149 children were not reached") | Team plans, Morning meeting | Team 1, main campaign | Confirmed | drop the second line when the first says it |
| B-19 | Outside the console, Rule sets has no way back to the supervisor screen | `mock/rule-sets.html` | walk: one link on the page | Confirmed | the same "Back to the supervisor screen" link as inside the console |
| B-26 | "Go to End of day to decide and confirm" lands on During the day | Team plans | reproduced | Confirmed | open the screen on End of day |
| B-27 | "Back to the supervisor screen" returns to the main campaign, not the campaign you were in | Rule sets, Campaigns | the link carries no campaign | Confirmed | remember the campaign for the way back |

## P3

| ID | Problem | Where | State | Proposed fix |
|---|---|---|---|---|
| B-20 | The 14:00 cut-off and the field-day hours are fixed in the code | During the day | Confirmed | settings of the campaign |
| B-21 | Every page asks for a site icon that is not there (404 in the browser log); an empty folder `mock/screens` | pages | Confirmed | add an icon; remove the folder |
| B-22 | Long campaign and area names are cut in the area list | top bar | Confirmed | wider list, full name on hover |
| B-23 | The service answers for a day that has not started (`/api/days/3` while today is Day 2) and marks it editable | `service/server.py` | Confirmed that it answers; writing to it was not tried | refuse days after today |
| B-24 | Five sign-ins a minute for one address: a team behind one office address can be locked out during a demo | `service/hcm_auth.py` | Suspected; the browser checks hit it when run back to back | count per login name and address |
| B-25 | The phone screens in `index.html` show sample figures | `mock/index.html` | Confirmed | mark them as a design sample, or remove them from the product page |

## Not bugs: built in the prototype, not in the product

Wrong device dates, themes, Day 0 charts and suggested day, mid-day refresh that keeps finished work, old and new
targets side by side in the plan table, health facilities by name. See the feature inventory, F-52 to F-57.

## Fixed since the audit (23 Dec)

| Bug | Fixed in | Checked by |
|---|---|---|
| B-03 | browser checks are in `tests/browser/`, two of them run in CI | the CI run "Six PM Sharp browser checks" |
| B-04 | an equal share of earlier arrears goes into tomorrow for each day left, up to team capacity; what does not fit is raised as needing more days | `tests/test_arrears.py`, `tests/browser/next-check.js` |
| B-06, B-07, B-08, B-14, B-18, B-19, B-26, B-27 | wording and links | `tests/browser/joins-check.js` |
