# Integration review

How the parts work together, what is duplicated, and what should be simpler. Audit of 23 December 2026.

## What is joined well

| Join | How it is checked |
|---|---|
| Campaign data to the rules to the ranked risks | unit tests on real-shaped figures; real-data browser flow |
| Decisions to tomorrow's targets to the confirmed version to the notices | next-day check, recommendations check, extension check |
| Late data to the confirmed plan (flag, compare, new version) | `tests/test_versions.py`, frame check |
| Rule set of a type to the rules of a campaign to the risks raised | campaign types check: the same risks before and after the test |
| HCM login to the role in the product | three console checks, as two different logins |
| Pages to each other inside the console frame | console navigation check; the walk found no broken link |

## Where the joins are weak

| # | Weak join | Effect | Register |
|---|---|---|---|
| 1 | The service's own store lives inside the container | a redeploy empties decisions, versions, extension and rule changes | B-02 |
| 2 | The supervisor screen keeps its own copy of the day (`S`) and the service keeps another; `api-bridge.js` copies between them | every new feature needs code in three places (`index.html`, `api-bridge.js`, `shell.js`); the flag went stale once for this reason | architecture note below |
| 3 | Arrears are counted by the service and shown by the page, but the target sum does not use them | two numbers on one screen that do not add up for the reader | B-04 |
| 4 | Notices: "seen" is kept by the service, "closed" by the browser | the two can disagree | B-16 |
| 5 | Alerts of the hourly check and notices of the plan are separate lists on separate pages | a supervisor has to look in two places | B-09 |
| 6 | Team plan lines: some written by the service (`next`), some by the page | the notice a team lead receives has fewer lines than the card on the page | F-27 |
| 7 | The browser checks live outside the repository | a change can break a journey and CI stays green | B-03 |
| 8 | One login holds two roles | administrator and district supervisor cannot be shown apart | B-05 |

## Architecture note

The pages grew in three layers:

1. `index.html`: the first screen, with sample data and its own state.
2. `api-bridge.js`: replaces the sample data with the service's and sends actions back.
3. `shell.js`: the menu, headline, notices and area list, added around the screen without touching it.

This kept every earlier feature working through two redesigns, which was the right trade for a three-day build.
The cost: a view's text can come from any of the three files, and styles for one element sit in `index.html` and
again in `shell.css`. For stabilisation this is acceptable. Merging the layers is a larger piece of work and is not
proposed before the deadline.

## Duplicates to consolidate

| Duplicate | Keep | Remove or fold in |
|---|---|---|
| Three controls for the late-data run | the button in the flag | top-bar button, row buttons (B-08) |
| Status pills and the "data received" line | the line | the pills are already hidden |
| Left menu, foot list, links inside pages | the left menu | foot list, in-page links (B-10) |
| "Day 0, Preparation" and "Campaign plan" | "Day 0, Preparation" | the other name |
| Notices list and alerts list | notices list | alerts fold into it (B-09) |
| "Request one more day" (option) and "Extend the campaign" (notice) | both, they differ | name the difference: one asks, one does |
| Practice campaign page | none, unless D-3 says otherwise | page and document (B-13) |

## What should be simpler for the user

1. The evening user should land on End of day when a run exists for today; the daytime user on During the day.
2. End of day should read top to bottom without step numbers: who has synced, what to decide, tomorrow's plan.
3. One word for one thing: "run again" (not "refresh"), "arrears" (not "carried", "not reached", "gap" in turn),
   "area" for the health facility area.
4. The two summaries should look like the rest of the screen.
5. Every page with the menu should have the same top line: campaign, area, notices.

## Terms that vary today

| Idea | Words in use |
|---|---|
| Late-data run | refresh, run again, run 2 |
| Shortfall | arrears, carried, not reached, gap, short |
| The planning page | Day 0, Preparation; Campaign plan; Plan |
| The person | district supervisor, supervisor, planner, you |
| Area | area, ward, health facility area |
