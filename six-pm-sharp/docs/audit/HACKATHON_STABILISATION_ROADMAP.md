# Master roadmap: stabilisation and product-wide UI/UX improvement

This is the one tracker for all remaining work on the Supervisor Next Best Action project. The UI/UX audit and
improvement mission is part of it, not a second plan. The bug register feeds it; the team's progress page shows the
same items and is updated from this file.

Plan written on 23 December 2026, 20:10 IST; state kept in "State of each unit" below. The countdown ends on 24 December at 18:00 IST.
Phases 1 to 3 are done. The plan and decisions D-2 and D-4 to D-7 were approved by Hari on 23 December as recommended.

## Where we stand

- Every core journey passes: 197 unit tests, 17 browser checks in `tests/browser/`, CI green.
- Bug register: 27 found; 10 fixed since the audit (B-03, B-04, B-06, B-07, B-08, B-14, B-18, B-19, B-26, B-27).
- Open: 17. 3 P1 (B-01, B-02, B-05), 8 P2, 6 P3.
- The supervisor screen was redesigned from the agreed prototype. The other pages (summaries, Day 0, rules, rule
  sets, campaigns, team plans) were not, and each carries its own styles. That is the main UI/UX gap.

## The nine phases

| Phase | What it covers | State |
|---|---|---|
| 1 | System and feature discovery | Done (`HACKATHON_SYSTEM_OVERVIEW.md`, `HACKATHON_FEATURE_INVENTORY.md`) |
| 2 | Screen connectivity and user journey audit | Done (`HACKATHON_SCREEN_CONNECTIVITY.md`, `HACKATHON_USER_JOURNEYS.md`) |
| 3 | Functional and integration bug audit | Done (`HACKATHON_BUG_REGISTER.md`, `HACKATHON_INTEGRATION_REVIEW.md`) |
| 4 | UI/UX and design system audit | Waits for approval |
| 5 | Shared component standardisation | Waits for approval |
| 6 | Screen-by-screen redesign | Waits for approval |
| 7 | Functional integration and remediation | Partly done; the rest waits for approval |
| 8 | Visual regression and end-to-end testing | Partly done; the rest waits for approval |
| 9 | Final release-readiness review | Waits for approval |

## Master tracker

One row per unit of work. "Was" gives the step number of the earlier roadmap, so nothing is counted twice.

### Phases 1 to 3: discovery and audit (done)

| ID | Unit | State | Commit |
|---|---|---|---|
| M-01 | System overview and feature inventory (57 features) | Done | `a33965e3` |
| M-02 | Sitemap, connectivity matrix, nine user journeys | Done | `a33965e3` |
| M-03 | Bug register (27), integration review | Done | `a33965e3` |

### Phase 4: UI/UX and design system audit

| ID | Unit | Depends on | Size | Done when |
|---|---|---|---|---|
| M-10 | Inventory of what the pages use today: colours, type sizes, spacing, and every variant of button, pill, card, table, notice, form field and empty state, page by page | none | 1.5 hours | `HACKATHON_UI_AUDIT.md` lists each variant with the pages that use it and a screenshot per page at 1400 px and 390 px |
| M-11 | Findings per page against a short list: hierarchy, wording, consistency, contrast, keyboard focus, phone width, empty and error states | M-10 | 1 hour | each finding has an ID (U-01…), a page, a severity and a proposed fix, in the same document |
| M-12 | The design system on one page: tokens (eGov palette, DM Sans scale, spacing, radius, status colours) and the component list with one agreed form each | M-10, M-11 | 1 hour | `HACKATHON_DESIGN_SYSTEM.md` is approved by Hari before M-20 starts |

### Phase 5: shared component standardisation

| ID | Unit | Fixes | Depends on | Size | Done when |
|---|---|---|---|---|---|
| M-20 | One shared stylesheet with the tokens and components; pages keep working with their own styles until they are moved | none | M-12 approved | 1.5 hours | the stylesheet is loaded by every page and no page looks different yet |
| M-21 | One page frame for every page: left menu, top line with campaign, area and notices; one name for Day 0 (was step 5) | B-09 (list on every page), B-10, B-11 | M-20 | 2 hours | the walk finds each destination once on a page |
| M-22 | Shared notice, empty state and error state | part of B-09 | M-20 | 1 hour | each of the three has one form on every page |

### Phase 6: screen-by-screen redesign

The supervisor screen keeps its agreed design; it only moves onto the shared styles. One page per commit, checks
after each. Order is by what a judge sees in the demo.

| ID | Page | Fixes | Depends on | Size | Done when |
|---|---|---|---|---|---|
| M-30 | Supervisor screen onto the shared styles (no change in look) | none | M-21 | 1 hour | frame, rank, next and joins checks pass; screenshots match the baseline |
| M-31 | Day summary and campaign summary (was step 7) | B-12 | M-20 | 2 hours | live flow and real-data flow pass; reviewed by eye |
| M-32 | Team plans and Morning meeting | U findings | M-20 | 1 hour | frame check passes |
| M-33 | Day 0, Preparation | U findings | M-20 | 1 hour | plan check passes on both campaigns |
| M-34 | Rules for this campaign | U findings | M-20 | 1 hour | standard set check passes |
| M-35 | Rule sets and Campaigns, including phone width | B-15, U findings | M-20 | 1.5 hours | types check passes; the walk at 390 px finds no overflow |
| M-36 | Pages inside the console frame | U findings | M-30 to M-35 | 1 hour | the three console checks pass |

### Phase 7: functional integration and remediation

| ID | Unit | Fixes | Depends on | State or size | Done when |
|---|---|---|---|---|---|
| M-40 | End of day reads as one page (was step 3) | B-06, B-07, B-08 | none | Done, `a7f9392f` | joins check |
| M-41 | Small joins between pages (was step 4) | B-14, B-18, B-19, B-26, B-27 | none | Done, `a7f9392f` | joins check |
| M-42 | Arrears in tomorrow's target (was step 6, decision D-1) | B-04 | none | Done, `4dd4f520` | unit tests, next-day check |
| M-43 | Sign-in required on the deployed demo (was step 2) | B-01 | Hari's yes | 1 hour | console checks pass; a visitor without a login gets the sign-in page |
| M-44 | Remove the practice page and its document, the empty folder, the missing site icon (was step 9, decision D-3) | B-13, B-21 | none | 1 hour | the walk finds no orphan page and no 404 |
| M-45 | Future days refused; sign-in limit per login (was part of step 12) | B-23, B-24 | none | 1 hour | unit tests |
| M-46 | Notices kept per person in the service (was step 8) | B-16 | M-22 | 3 hours | closing a notice holds in a second browser |
| M-47 | Store on the server database (was step 11, decision D-4) | B-02 | decision D-4 | half a day | a redeploy keeps decisions, versions and rule changes |
| M-48 | Documents in line with the screens (was step 10) | B-17 | phase 6 | 2 hours | no document uses a label that is gone |
| M-49 | A login that is only district supervisor; then the administrator lands on Rule sets (decision D-2) | B-05 | the organisers | not in our hands | the login exists |

### Phase 8: visual regression and end-to-end testing

| ID | Unit | Depends on | State or size | Done when |
|---|---|---|---|---|
| M-50 | Browser checks in the repository, two of them in CI (was step 1) | none | Done, `5466109e` | CI run "Six PM Sharp browser checks" |
| M-51 | Screenshot baseline: every page at 1400 px and 390 px, framed and unframed, taken before M-20 | none | 1 hour | a script in `tests/browser/` takes them and compares two sets |
| M-52 | Comparison after each page of phase 6: a change outside the page being worked on is a failure | M-51 | part of each M-3x | the comparison is clean for the pages not touched |
| M-53 | The five checks that fail on sample data: find out whether the sample mode is wrong or only the checks | none | 1 hour | each is fixed or the reason is written down; more checks join the CI run |
| M-54 | Full run of all 17 checks on the deployed service, including the ones that sign in | phases 6 and 7 | 1 hour | every check passes; results recorded here |

### Phase 9: final release-readiness review

| ID | Unit | Depends on | Size | Done when |
|---|---|---|---|---|
| M-60 | Walk of the nine journeys by a person, in the console, with the demo logins | M-54 | 1 hour | each journey is marked pass or has a bug ID |
| M-61 | Accessibility pass: contrast, keyboard focus, labels | phase 6 | 1 hour | no failure on the supervisor screen and the plan page |
| M-62 | Security and hygiene: no secret or deployment address in the repository, CI green, README and SUBMISSION.md current | M-48 | 1 hour | checklist in this file is ticked |
| M-63 | Freeze: last deploy, both demo days reset, nothing deployed after | all | 15 minutes | recorded here with the commit |
| M-64 | Hub submission | M-63 | Hari | done by Hari, not by Claude |

## State of each unit

Updated 23 December, 23:00 IST, commit `a6043a08`. This table is the one place where state is kept.

| Unit | State | Commit |
|---|---|---|
| M-01 to M-03 | Done | `a33965e3` |
| M-10, M-11 UI/UX audit | Done: `HACKATHON_UI_AUDIT.md`, 18 findings | `a63ecc6c` |
| M-12 Design system | Done: approved by Hari on 23 December | `a63ecc6c` |
| M-20 Shared stylesheet | Done: `mock/ui.css`, loaded by every page | `507c574f` |
| M-21 Page frame | Partly: the breadcrumb is gone from Day 0 and Rules (U-08), Day 0 has one name everywhere (B-10). The notices list is still on the supervisor screen only (B-09) | `803399b1`, `8f4239b5` |
| M-22 Shared notice and empty state | Not started: each page keeps its own form, now in the shared colours | |
| M-30 Supervisor screen | Done: the prototype around the screen is gone (U-01, U-02), the type scale is the shared one (U-03) | `35c9de90`, `f16debe6` |
| M-32 Team plans, Morning meeting | Done (U-05, U-13) | `a43c9b77` |
| M-31 Day summary, Campaign summary | Done with the type scale; they name the moment End of day | `f16debe6`, `1889b89c` |
| M-33 Day 0, Preparation | Done (U-08, U-09) | `803399b1` |
| M-34 Rules | Done: actions as chips, the set named once per rule (U-10) | `8f4239b5` |
| M-35 Rule sets, Campaigns | Done: both fit a 390 px screen (B-15, U-11), plain labels (U-15) | `8a459bbf`, `636ade16` |
| M-36 Pages inside the console | Checked: frame, navigation and read-only checks pass inside the console | `7aa357a0` |
| From the team's notes of 23 December | A suggestion of your own can be sent during the day and reaches the team and the health facility supervisor as a notice at once; no Decide button for the read-only login | `7aa357a0`, `8b85cb4a` |
| M-40, M-41 | Done | `a7f9392f` |
| M-42 Arrears in tomorrow's target | Done; the plan table starts from target today less done today; day figures say "of today's plan" and a team's card shows what it owes | `4dd4f520`, `bae17728`, `b3ee6ce5` |
| M-43 Sign-in required | Approved; to be done with the freeze | |
| M-44 Practice page removed | Done (B-13, B-21). The API stays as a testing tool behind its setting | `a45d649a` |
| M-45 | Future days refused: done (B-23). Sign-in limit per login: not started (B-24) | `a45d649a` |
| M-46, M-47 | Left out unless time is over | |
| M-48 Documents | Partly: README, service README and spec name the screens as they are. The demo script and SUBMISSION.md are Pradeep's and still say Close the day and Today so far | `a6043a08` |
| M-49 | Waits for the organisers | |
| M-50 | Done | `5466109e` |
| M-51 Screenshot baseline | Done: `tests/browser/shots.js`, 27 pictures, two runs equal within 0.31% | `a63ecc6c` |
| M-52 | Runs with each page of phase 6 | |
| M-53 Checks on sample data | Looked at, no fault: on sample data the screen shows the frozen mock's figures by design, so the checks that compare the screen with the API (frame, next, rank, campaign flow, joins) only hold on real data. Plan and standard-set checks run on sample data in CI | |
| M-54, M-60 to M-64 | Not started | |

## What depends on what

```mermaid
flowchart LR
  P4[4 UI/UX and design system audit] --> A{Design system approved}
  A --> P5[5 Shared styles and page frame]
  M51[M-51 Screenshot baseline] --> P5
  P5 --> P6[6 Pages, one at a time]
  P6 --> M48[M-48 Documents]
  P5 --> M46[M-46 Notices in the service]
  P7[7 Fixes that touch no styles: M-43, M-44, M-45] --> M54
  P6 --> M54[M-54 Full run on the deployed service]
  M48 --> P9[9 Release-readiness and freeze]
  M54 --> P9
```

The rule that keeps design and fixes from colliding: a fix that changes how a page looks waits for that page's turn
in phase 6 and is done in the same commit. Fixes that touch only the service or remove files (M-43, M-44, M-45) can
run at any time.

## Order of execution

About 22 hours remain, of which perhaps 10 are working hours. The order below fits that; the sizes add up to about
19 hours for everything, so not everything fits.

| Slot | Work | Why here |
|---|---|---|
| Tonight | M-51 baseline, M-10 to M-12 audit and design system, then stop for approval of the design system | nothing on the live service changes before the 22:00 evaluation |
| Tonight, no approval needed beyond this plan | M-44, M-45, M-53 | they touch no styles |
| 24 Dec, morning | M-20, M-21, M-22, M-30, then M-31 to M-35 in order | the pages a judge sees first come first |
| 24 Dec, by 13:00 | M-36, M-48, M-54 | whatever of phase 6 is not finished by 12:00 is left as it is |
| 24 Dec, 13:00 to 14:00 | M-60 to M-63: review and freeze | four hours stay free for the video, the slides and the submission |

Left out unless time is over: M-46 (notices in the service) and M-47 (database store). With a freeze after the last
deploy, neither is needed for the demo.

## Decisions needed

| ID | Decision | Recommended |
|---|---|---|
| D-2 | Where the administrator lands | unchanged: the supervisor screen until a district-supervisor-only login exists |
| D-4 | Store on the server database, or freeze deploys | freeze (M-63); the database store only if phase 6 finishes early |
| D-5 | How far the redesign goes | the supervisor screen keeps its look; the other pages move to the same look; no new layouts |
| D-6 | When the freeze is | 24 December, 14:00 IST |
| D-7 | Sign-in required on the deployed demo (M-43) | yes, done together with the freeze so the demo is rehearsed in that form |

Decided earlier: D-1 (arrears spread and capped, built) and D-3 (practice page removed, M-44).

## Rules for the work

- One unit at a time; the browser checks run after each unit, against a local service first, then the deployed one.
- The design system is approved before any page is moved to it.
- Completed features stay: a unit that removes or changes one needs its own approval.
- No new feature unless it completes a journey that is already there.
- Only the team branch; nothing to `main` without a pull request and approval.
- Pradeep and Nikhil push to the same branch: fetch and rebase before every push. Their work on the demo script,
  slides and video is not touched.
- After the freeze, both demo days are reset and nothing else is deployed.

## Test results

On the deployed service, 23 December, commit `4dd4f52`:

| Check | Result |
|---|---|
| Joins between pages | 10 pass |
| Frame, team plans, versions | 28 pass |
| Day 0 plan, two campaigns | 14 and 14 pass |
| Ranking | 6 pass |
| Next-day plan | 16 pass |
| Campaign flow | 15 pass |
| Standard rule set | 14 pass |
| Adding a recommendation | 9 pass |
| Unit tests | 197 pass |

Not rerun on this commit: extension, campaign types and roles, unsynced teams, and the three console checks. They
passed on `c49b796` and `1029978`.
