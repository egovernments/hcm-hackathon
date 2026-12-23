# System overview

Audit of 23 December 2026, on commit `1029978` of branch `six-pm-sharp`. Scope: the Six PM Sharp hackathon project only
(use case 03, Supervisor Next Best Action). Nothing in the application was changed for this audit.

## What the product is

A district supervisor ends each campaign day with a short, ranked list of what each team should do next. The service
reads the day's figures, raises risks from rules, suggests an action for each risk, and turns the decisions into
tomorrow's targets, team by team. The supervisor decides; the system never acts on its own.

## Parts

| Part | Where | What it does |
|---|---|---|
| Service | `service/` (22 Python files, about 3,000 lines) | Reads the data, runs the rules, keeps decisions, plan versions, notices and rule settings, serves the pages |
| Pages | `mock/` (8 pages, 4 shared scripts and styles) | The supervisor screen and the pages around it |
| Rules | `service/rules.json`, `service/typesets.py`, `service/ruleset.py` | Nine rules; a set per campaign type; switches per campaign |
| Console page | our copy of the HCM console | Shows the pages inside the HCM frame under "Next best action" |
| Tests | `tests/` (21 files, 193 tests) | Unit tests of the service; run in CI with the linter and a secret scan |

## Pages

| Page | File | For whom |
|---|---|---|
| Supervisor screen (During the day, End of day, Day summary, Campaign summary) | `mock/index.html` | District supervisor; view only for the health facility supervisor |
| Day 0, Preparation (campaign plan) | `mock/plan.html` | Both |
| Team plans and Morning meeting | `mock/team-plans.html` | Both |
| Rules for this campaign, with hourly alerts | `mock/rules.html` | District supervisor; read only for the other |
| Campaigns | `mock/campaigns.html` | District supervisor, administrator |
| Rule sets by campaign type | `mock/rule-sets.html` | System administrator |
| Practice campaign | `mock/practice.html` | Nobody: switched off, page left behind |

Shared: `shell.js` and `shell.css` (left menu, headline, notices, area list), `embed.js` (navigation inside the
console frame), `api-bridge.js` (connects the supervisor screen to the service).

## Data

- Figures come from the hackathon Postgres copy of the campaign data (read only), through `service/read.py` and
  `service/pg.py`. A ClickHouse reader and a sample reader exist for other set-ups.
- What people decide is kept by the service in its own store (`service/store.py`, SQLite): runs, decisions, own
  recommendations, plan changes, confirmed versions, notices, the extension, rule settings.
- Three campaigns are visible: Punjab area 014_008 (main, Day 2 of 4), Punjab area 014_007, Gujarat (Day 1 of 4).

## Who can do what

| Role in HCM | In the product |
|---|---|
| District supervisor | Decides, changes targets, confirms the plan, extends the campaign, sets rules for a campaign |
| System administrator | Sets the rule set of a campaign type |
| Health facility supervisor | Sees the confirmed plan and its notices; changes nothing |

Sign-in is the HCM login. Roles come from HCM, not from the login name.

## State of the build

- Unit tests: 193 pass. Linter clean. CI green on `1029978`.
- Browser checks on the deployed service: 16 scripts, all pass (list in the roadmap). These scripts are not in the
  repository (see the bug register, B-03).
- Deployed on the hackathon server with `hack-deploy`.

## Where to read more

`docs/spec.md` (what was to be built), `docs/plan.md` (waves), `docs/rules-catalogue.md`, `docs/hcm-integration.md`,
`docs/late-data-and-versions.md`, `docs/extension-and-handover.md`, `docs/plan-before-day-1.md`. The other six
documents of this audit sit beside this one.
