# Feature inventory

Status words: **Working** (built, connected, covered by a check), **Partly** (works, with a gap named in the row),
**Screen only** (no service behind it), **Disconnected** (built, not reachable or not joined to the rest),
**Not built** (designed in the prototype, not in the product).

## Core: from the day's figures to tomorrow's plan

| # | Feature | Status | Evidence |
|---|---|---|---|
| F-01 | Read the day's figures from the campaign data | Working | `tests/test_read.py`, real-data browser flow |
| F-02 | Nine rules raise risks | Working | `tests/test_evaluate.py`, `test_rules.py` |
| F-03 | Risks ranked by what is at stake | Working | ranking check, 6 pass |
| F-04 | Suggested action and other options for each risk | Working | frame check; console deciding check |
| F-05 | Decisions saved with who, when and rule version | Working | `test_api.py`, "Recorded in the system" on the screen |
| F-06 | Follow-up: no reply, step up, came back | Working | `test_followup.py`, `test_lifecycle.py` |
| F-07 | Supervisor adds an own recommendation, to a team or upward | Partly | works; the list offers "District supervisor" to the district supervisor (B-14) |
| F-08 | Tomorrow's target for each team, with its parts | Partly | works; earlier arrears are shown but not added (B-04) |
| F-09 | Change targets, move work between teams | Working | next-day check, 16 pass |
| F-10 | Plan check before confirming (capacity, nothing left out) | Working | `test_plan.py`, next-day check |
| F-11 | Confirm the plan: a version, notices to the facility supervisor and each team | Working | extension check, recommendations check |
| F-12 | Late data after confirming: flag, compare, version 2 | Working | `test_versions.py`, frame check |
| F-13 | Arrears from earlier days, team by team | Partly | built today; unit tests only, no browser check yet |
| F-14 | Extend the campaign, targets spread over the days left | Working | `test_extension.py`, extension check 35 pass |

## Views of the day

| # | Feature | Status | Evidence |
|---|---|---|---|
| F-20 | During the day: who is sending, each team so far, people by code | Working | live flow, 0 errors |
| F-21 | Estimate "if the day continues like this" | Working | opens from one button |
| F-22 | End of day on one page with four tabs | Partly | works; headings and "Next" buttons still follow the old step order (B-07) |
| F-23 | Day summary | Partly | works; keeps the earlier look (B-12) |
| F-24 | Campaign summary | Partly | works; keeps the earlier look (B-12) |
| F-25 | Closed days are read only | Working | frame check |
| F-26 | Day 0, Preparation: plan, readiness, stock | Working | Day 0 check, 14 pass for two campaigns |
| F-27 | Team plans: one ranked card for each team | Working | frame check |
| F-28 | Morning meeting: the plan made the evening before | Working | frame check; one repeated line (B-18) |

## Rules

| # | Feature | Status | Evidence |
|---|---|---|---|
| F-30 | Rule set by campaign type, set by the administrator | Working | campaign types check, 31 pass |
| F-31 | Rules switched or tuned for one campaign | Working | `test_ruleset.py` |
| F-32 | Hourly check with alerts | Partly | works; the alerts live on the rules page, apart from the new notices list (B-09) |

## Around the core

| # | Feature | Status | Evidence |
|---|---|---|---|
| F-40 | Left menu: Day 0, days, moments of the day | Working | frame check |
| F-41 | Notices: close, put away after an action, list on top | Partly | built today; kept in the browser session only (B-16); only on the supervisor screen |
| F-42 | Health facility area list | Partly | built today; sits in different places on different pages (B-11) |
| F-43 | Campaigns list, open another campaign | Working | console navigation check |
| F-44 | Inside the HCM console, with the console login | Working | three console checks |
| F-45 | Roles: planner, viewer, administrator | Partly | works; one login holds two of the roles (B-05) |
| F-46 | Sign-in with the HCM login | Partly | works; see B-01 |
| F-47 | Demo reset of a day | Working | used by every browser check |

## Left behind or not built

| # | Feature | Status | Note |
|---|---|---|---|
| F-50 | Practice campaign | Disconnected | switched off; page and document remain (B-13) |
| F-51 | Mobile screens in `index.html` | Screen only | sample figures, hidden inside the console |
| F-52 | Wrong device dates | Not built | in the prototype; the service does not count such records |
| F-53 | Themes | Not built | prototype only |
| F-54 | Day 0 charts and suggested day | Not built | prototype only |
| F-55 | Mid-day refresh that keeps finished work | Not built | prototype only |
| F-56 | Old and new target side by side in the plan table | Not built | the comparison is in the late-data flag |
| F-57 | Health facility by name | Not built | the data names an area by its code only |

## Overlap

| What | Where it appears | Register |
|---|---|---|
| "Run again with late data" | top bar, late-data flag, each row of Teams and data, under three names | B-08 |
| Notifications | notices list on the screen; alerts on the rules page | B-09 |
| Navigation inside the console | left menu, list at the foot of the menu, links inside Day 0 and Rules | B-10 |
| The campaign plan | called "Day 0, Preparation" and "Campaign plan" | B-10 |
