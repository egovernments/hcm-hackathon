# The Outliers: one calendar, one campaign, one visit

When two health campaigns reach the same families, we show the clash on a shared calendar, work out
which villages are the same on their two maps, merge the campaigns, and let one field worker serve the
family in one visit.

Everything shown runs on made-up data. Nothing here has been run on a phone against a live HCM server.

## Team

| Name | GitHub | Worked on |
|---|---|---|
| Varun Reddy (lead) | `varunreddy-egov` | Boundary crosswalk, match to merge |
| Anish Sharma | `anishEgov` | Shared campaign calendar |
| Mithun Hegde | `mithunhegde-egov` | Integrated campaigns in project-factory and the field app |
| Aaradhya Sahu | `aaradhya-egov` | Integrated campaigns, demo web app |
| Kavi | `kavi-egov` | Problem statement, solution approach, implementation |

Use cases: 07 Integrated Health Campaigns (main), 01 Shared Health Campaign Calendar.

## The problem

A polio campaign and a malaria campaign are planned for the same district by different organisations,
each on its own map with its own village names and codes. Nobody can easily see that they clash, or
tell which villages are the same. The same family gets two visits, and teams, vehicles and supplies
are duplicated.

## What we built

| Step | What it does | Where |
|---|---|---|
| See the clash | One calendar for every campaign in a district, from HCM and from partners. It flags two campaigns in the same district within 7 days and says why | `campaign-calendar/`, and a month view inside campaign-manager |
| Match | Lays each village's shape from both maps on one grid. Confidence = cells in both ÷ cells in either. Labels: Same (0.8 or above), Close (0.5 to 0.8), Weak (below 0.5). A person decides | `boundary-crosswalk/` |
| Merge | Project-factory makes one campaign from several. Every boundary gets the tasks of exactly the campaigns that selected it. The originals are only read | `health-campaign-services/health-services/project-factory/` (`INTEGRATED_CAMPAIGNS.md`) |
| Deliver | The field app shows one list of tasks from all merged campaigns. One registration, one visit; each delivery is saved under its own campaign, so reports need no change | `health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/integrated_campaign/` |
| Try it without a backend | A demo web app of the visit screen with its own demo server | `integrated-campaign-app/` |

## What is different

- Villages are matched by the overlap of their shapes, so two maps need no shared names or codes.
- Hard cases are shown, not guessed: a village that is one on one map and two on another scores Weak
  on both halves and is shown side by side, not joined.
- The merge refuses instead of guessing: a village outside the hierarchy, matched twice or left
  unmatched stops it with a message.
- Each campaign keeps its own records after the merge.

## Run it

```bash
# Boundary crosswalk (Python 3.10+), seed data, http://localhost:8080
cd boundary-crosswalk
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --port 8080
.venv/bin/pytest && npm test

# Shared campaign calendar (Node 22.13+), http://localhost:8080
cd campaign-calendar
npm install && npm run seed && npm start
npm test && npm run lint

# Demo web app of the visit, http://localhost:5180
cd integrated-campaign-app
npm install && npm run dev
npm test && npm run lint && npm run build
npm run e2e          # needs Chrome and a freshly started `npm run dev`

# Project-factory merge
cd health-campaign-services/health-services/project-factory
yarn install && npx jest src/server/__tests__ && yarn lint
```

Results on 24 December 2026, on the branch `the-outliers`:

| Part | Result |
|---|---|
| Boundary crosswalk | 474 Python tests and 83 page tests pass; ruff and bandit clean |
| Campaign calendar | 127 tests pass; ESLint clean |
| Demo web app | 8 tests pass; ESLint clean; builds; 10 of 10 browser checks pass |
| Project-factory | 69 suites, 1,056 tests pass; ESLint clean on the files it covers |
| Field app | Not run for this document. CI runs `dart analyze` and `flutter test` on the feature folder |

## Main journey on a phone (360x740)

A field worker delivers everything due to one family, in about 5 taps:

1. Home: tap the Integrated Visit tile. The app added it because two campaigns cover this boundary.
2. Pick the boundary.
3. Pick the family. One list shows the tasks of every campaign, each with its own dates.
4. Tap **Deliver all due**.
5. Confirm.

Measured at 360x740 on the three web pages:

| Page | Sideways scroll | Tap targets under 44px | Lighthouse accessibility |
|---|---|---|---|
| Demo web app | none | 0 of 10 | 100 |
| Campaign calendar | none | 6 of 57 | 100 |
| Boundary crosswalk | none | 23 of 34 | 100 |

The crosswalk page is built for a planner at a desk. On a phone its buttons are 32 to 40px high and its
maps scroll sideways inside their frame.

## Messy data

| Case | What happens |
|---|---|
| Latitude or longitude missing | Crosswalk leaves the record out of every count. Off-globe, not-a-number and (0, 0) positions are counted as "not located" |
| Deleted rows | Crosswalk, calendar and field app skip rows marked deleted |
| Duplicates | Crosswalk counts distinct addresses and reports a repeated boundary code. Calendar updates a campaign by organisation and reference, and rejects duplicate rows in an import. The field app re-plans before saving, so nothing is delivered twice |
| Test campaigns | Calendar leaves out HCM campaigns by name when `HCM_EXCLUDE_NAMES` is set. Not filtered elsewhere |
| Boundary missing from the hierarchy | Crosswalk reports a project it cannot place. The merge refuses a village that is not in the hierarchy. A calendar import rejects an unknown or ambiguous district |
| Campaign gone from HCM | Calendar cancels it only after two reads in a row, and keeps the last good district tree if HCM answers empty |
| No network on the phone | The field app keeps its stored copy of the tasks |

## Fit with HCM, and use in another state

- No tenant, host, hierarchy type or boundary name is in code. Each part takes them from settings.
- Boundaries are read from the boundary service by the crosswalk, the calendar and project-factory.
- Campaigns are read from project-factory; projects, staff, facilities and tasks from the project service.
- Project types are read from MDMS by project-factory. The crosswalk and the calendar do not use MDMS:
  the calendar's campaign types are a list in its code.
- The crosswalk forwards the caller's own HCM sign-in and keeps no login of its own. It only reads.
- Each boundary's tasks are stored on its project (`additionalDetails.interventions`), so the field app
  needs no new service.
- To use it elsewhere: set the HCM address, tenant, hierarchy type and district level. The calendar's
  defaults (`Asia/Kolkata`, `ADMIN`, `LGA`) need changing; its interface is English only.

## Technical choices

- SQL is parameterised everywhere. The crosswalk's database connection is read-only with a time limit.
- Secrets come from the environment only. CI runs gitleaks and Semgrep.
- Calendar reads from HCM are paged, 100 at a time, with a 30 second limit.
- The crosswalk's own lists are paged with a cap of 100.
- The merge runs inside project-factory's existing create and update route, and only when the request
  names source campaigns.

## Responsible data use

- The crosswalk never reads rows about people: SQL returns a count per boundary code per rounded
  position. A count below 5 is dropped before anything is summed, and a household count is also
  withheld where the rest of the cell is below 5.
- The calendar compares HCM worker ids in memory and keeps only the number. Sums are shown to partners
  only when 3 or more organisations contribute. Worker names are for coordinators only.
- The field app and the demo web app show people by name, as a worker at the door needs. They show no
  totals across families.
- Every name, place and count in fixtures and seeds is made up, with one exception: the calendar's seed
  uses real district names of Karnataka with made-up campaigns.
- More detail: `integrated-campaign-data/PRIVACY.md` and the README of each part.

## What is real and what is simulated

| Part | State |
|---|---|
| Crosswalk by shared codes, projects, campaigns, records | Built. Reads a live HCM when `HCM_URL` is set |
| Crosswalk by shape, `/match`, locate by position | Built. Seed data only |
| Calendar reading campaigns and districts from HCM | Built |
| Calendar "Find workers" | Sample workers and sample past campaigns |
| Merge of campaigns planned on one map | Built and recorded |
| Merge of campaigns from different maps, through the villages block | Built, covered by tests only |
| Field app screens | Built into the real app. Recorded from test runs, not from a phone |
| Demo web app | Runs against its own demo server only |

## Known gaps

- Match, merge and deliver have not been run as one chain on one dataset.
- The field app copies a household's position onto the task as it is, including an empty latitude or
  longitude, and does not look for duplicate households or people.
- `similarVillageUtils.ts` is named in project-factory's lint command but not in its ESLint settings,
  so it is not checked.
- The crosswalk reads hierarchy definitions and projects as one page each, and a tree as a whole.
- The calendar's own list addresses are public and not paged. Anyone can join under a new organisation
  name and publish at once.
- The crosswalk's minimum count can be set as low as 1.
- The match thresholds 0.8 and 0.5 are fixed in code.
- The field app loads every household on the phone and then filters by village.

## Next steps

1. Run the whole chain on a phone against a live server, on one dataset.
2. Check positions and look for duplicate households in the field app.
3. Read campaign types from MDMS in the calendar, and leave out test campaigns by default.
4. Make every button on the crosswalk page at least 44px, and fit its maps to a phone.
5. Add a screen in the console to review a match before the merge.

## Video and slides

- Demo video, 3 minutes 56 seconds, narrated: `integrated-campaign-data/integrated-health-campaigns-demo.mp4`,
  with captions in `integrated-campaign-data/integrated-health-campaigns-demo.srt`. It follows match,
  merge and deliver in that order.
- Slides (9): https://docs.google.com/presentation/d/1TOKUO3Be0mnnpkBRik8x2hdTlGaRyYK5dshfCFIcpeM/edit
- Field app recordings: `integrated-campaign-data/integrated-visit-demo.mp4`,
  `integrated-campaign-data/integrated-visit-demo-part2.mp4`, and
  `health-campaign-field-worker-app/apps/health_campaign_field_worker_app/test/integrated_campaign/recording/`.
- The video and the slides do not cover the calendar; `campaign-calendar/DEMO.md` is its
  three-minute walkthrough.
