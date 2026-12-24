# SUBMISSION

**Niramaya: plan the campaign, then watch it happen.** Two tools, one for before the campaign and one for the days it runs.

| | Part 1: Smart Microplanner | Part 2: Field Activity & Anomaly Flags |
|---|---|---|
| Use case | 02 | 05 |
| When | before the campaign | during the campaign day, and between rounds |
| Main user | the planner, and the person in the field who knows the villages | the team supervisor, on a phone |
| In one line | messy files or answers from the field go in, a checked microplan for HCM comes out | tells the right person what to check, and follows it until it is closed |
| Code | [microplanner/](microplanner/README.md), [microplanner-web/](microplanner-web/README.md) | [anomaly-flags/](anomaly-flags/README.md) |
| Video and slides | [Part 1](#demo-video-and-deck) | [Part 2](#flags-video-and-slides) |

Both end in a decision by a person, not in a dashboard. They run on their own and do not exchange data yet.

## Team

- Team name: Niramaya
- Use cases: 02, Smart Microplanning, and 05, User/Field Activity & Anomaly Flags
- Branch: `niramaya`
- Members (GitHub handle): `Vansh4664` (lead), `kdev-egov`, `shanoorb`, and one member whose handle is still to be added to `hackathon/teams.yml`
- Contact for the bot (GitHub handle): `Vansh4664`
- Code: [microplanner/](microplanner/README.md) (service) and [microplanner-web/](microplanner-web/README.md) (screens), under the [MIT licence](microplanner/LICENSE); [anomaly-flags/](anomaly-flags/README.md) (service and screens), under the [MIT licence](anomaly-flags/LICENSE)

## Where each criterion is answered

| # | Criterion | Part 1, Microplanner | Part 2, Anomaly flags |
|---|---|---|---|
| 1 | Innovation | Approach, "What is different" | Flags: what is different |
| 2 | Working solution | How to run, Primary user journey, Tests | Flags: how to run, main journey |
| 3 | User-centric design | Primary user journey (on a phone) | Flags: main journey (on a phone) |
| 4 | Real-world applicability | Messy data | Flags: messy data |
| 5 | Platform thinking | HCM parts used, Another state or country | Flags: fit with HCM |
| 6 | Future readiness | What is real and what is not, Assumptions and gaps, Next steps | Flags: what is real, gaps, next steps |
| 7 | Technical soundness | Technical choices | Flags: technical choices |
| 8 | Collaboration | The Git history of the branch | The Git history of the branch |
| 9 | Responsible data use | Responsible data use | Flags: responsible data use |

---

# Part 1: Smart Microplanner

## Problem

Before a bed net campaign, every district makes a microplan: which villages, how many people, how many nets, which site, how many teams
and trips. Today it comes as Excel files from many offices. Titles sit above the header, totals sit between the rows, names are misspelled,
and villages are missing. Somebody repairs this by hand. A village that is forgotten gets no nets, and nobody notices until the team is there.

## Users

- **The planner** of a district or health zone, at a desk. Makes the plan and answers for it.
- **The person in the field** who knows the villages of one health area, on a phone. Fills in one form behind a link.

## Approach

1. **Get the numbers.** Upload the files as they are, or send a form to each health area and collect them. Both end in the same plan.
2. **Understand them.** The tool finds the header, reads what each column means, and leaves out totals and personal data.
3. **Match every village with HCM's boundaries,** also when it is spelled differently. Only the unclear ones are asked.
4. **Calculate.** Nets, bales, teams, trips and cost. Every number shows the cell of the file or the formula it comes from.
5. **Compare** with the last campaign's households in HCM, with WorldPop, and with buildings seen from satellites.
6. **Ask, with the consequence next to the question.** "Add the village Tikem Sud? +470 people, +235 nets, +$558." The planner decides.
7. **Finish.** Nine checks run, and then the plan is final: Excel, JSON, and HCM's own campaign file with the targets filled in. The screen says how long it took from the first file.

**What is different.** This is not a dashboard: every finding is a question with a suggested answer, its cost, and an undo. The plan is searched
for what is *not* in it: villages the last campaign reached, and groups of houses in no village. AI only helps to read the words of the files.
It never writes a number, and everything here runs without it.

## How to run

You need Git and Docker with Compose. No key, no login and no other file. All data of this demo is invented and in the repository.

```run
setup: cd microplanner && docker compose -f docker-compose.demo.yml build
start: cd microplanner && docker compose -f docker-compose.demo.yml up
port: 8080
```

Then open <http://localhost:8080/demo/index.html>. It has three links: the form of the field, the answers for the planner, and a messy file.
If port 8080 is taken: `DEMO_PORT=8090` before the command. To start again from the beginning, run
`docker compose -f docker-compose.demo.yml down -v` and start it again.

To work on the code instead, see the [quickstart](microplanner/README.md#quickstart).

## Primary user journey

- **Persona:** the person who knows the villages of the health area HA Alpha, on a phone (360×740). Then the planner.
- **Goal:** send the numbers of three villages in a few minutes, and let the planner catch a mistake before it is in the plan.
- **Start URL:** `http://localhost:8080/demo/index.html`
- **Test login:** none. The link of the form is the key.

```journey
start_url: http://localhost:8080/demo/index.html
viewport: 360x740
steps:
  - say: Open the form of the field
    click: Fill in the form
    expect_text: Please send this form by
  - say: Say where people get their nets
    fill: Name of a site = Alpha school
    click: Add the site
    expect_text: Vehicle that brings the goods to the site
  - say: Go to the villages
    click: "Next: villages"
    expect_text: People living there
  - say: Answer for the first village, Dembé
    fill: People living there = 590
    click: Alpha school
    expect_text: 1 of 3 villages done
  - say: Go to the second village
    click: "Next: Kalgoa 1"
    expect_text: 2 required answers left
  - say: Answer for it
    fill: People living there = 1040
    click: Alpha school
    expect_text: 2 of 3 villages done
  - say: Go to the third village
    click: "Next: Kalgoa 2"
    expect_text: 2 required answers left
  - say: Answer for it
    fill: People living there = 845
    click: Alpha school
    expect_text: 3 of 3 villages done
  - say: Check
    click: "Next: check and send"
    expect_text: Ready to send
  - say: Send
    click: Send my answer
    expect_text: Your answer is sent
  - say: Now the planner. Both health areas have answered
    goto: /demo/index.html
    click: Look at the answers
    expect_text: 2 of 2 health areas answered
  - say: Look at the first one, HA Alpha
    click: Look at it
    expect_text: no number is far from the last campaign
  - say: Accept it
    click: Accept this answer
    expect_text: This answer is accepted
  - say: Go back to the list
    click: All answers
    expect_text: Answers from the field
  - say: Look at HA Beta. Somebody typed one digit too many
    click: Look at it
    expect_text: 900% more than the last campaign
```

"Send it back…" asks the person to correct it: the same link opens again, with the planner's comment on top.

**The second journey, with a messy file** (a computer is nicer, a phone works too). Open the start page again:

1. **Read a messy file**, then **Read my files**. The file has a title above its header, a total between the villages and a column with a person's name.
2. **Confirm this sheet.** 6 rows are used, 5 are left out, and the column with personal data is removed.
3. **Next: match places with HCM.** 7 of 8 places are matched on their own. For *New Settlement*, choose **Yes, it is a new village**.
4. **Build my first plan.** 2,141 nets for 4,281 people, $5,135.
5. **Review 8 topics.** The first one: the last campaign registered 470 people in *Tikem Sud*, and the file does not have it. Choose **Yes, add it with 470 people**.
6. **Finish the plan.** Now 2,376 nets for 4,751 people, $5,693, next to the first plan. **Make the plan final** runs the nine checks.

## HCM parts used

- [x] **HCM tables**, read only: boundaries, their hierarchy and names, households, facilities, and which staff works where.
- [x] **Boundaries.** Every village of the plan is linked to its HCM boundary code, or is marked as unknown to HCM.
- [x] **HCM's campaign file.** The planner downloads it from the HCM console, and gets it back with the targets of the plan filled in.
- [ ] **HCM APIs.** The client for the boundary service and localization is built and tested, but not switched on. The tables are read instead.
- [ ] **MDMS.** Not used yet. The rules of the campaign and the standard figures are versioned JSON files, which is what would move there.

### Another state or country

The tenant, the hierarchy, the language and the database schema with HCM's tables are settings. The levels are not fixed: a plan says which HCM level is its health area and which
is its village. We ran it with the invented district, and outside this repository with places of a health zone in DR Congo. Another campaign
type needs a new profile ([app/profiles](microplanner/app/profiles)); only bed nets has one today.

## Messy data

| Case | What happens |
|---|---|
| GPS point without a longitude, or impossible | The village is planned without a position, and the planner is told which one |
| Latitude and longitude swapped, or far away | Not used. The planner can turn them around with one click |
| Duplicates: the same file or village twice | The file is marked, the village becomes a question |
| Totals, empty rows, titles, merged cells | Recognised and left out; the number of rows left out is shown |
| Village missing from HCM's hierarchy | The planner links it or keeps it as a new village |
| Village in HCM but missing in the file | A question that must be answered before the plan can be final |
| Deleted households and facilities in HCM | Left out |
| Households of earlier campaigns | Only those of the last campaign count |
| Test campaigns in HCM | **Gap:** households do not say which campaign registered them, so a test one could be counted |

Tests: [test_l6_data_quality.py](microplanner/tests/test_l6_data_quality.py), [test_l1_readers.py](microplanner/tests/test_l1_readers.py),
[test_l3_names.py](microplanner/tests/test_l3_names.py), [test_l6_compare.py](microplanner/tests/test_l6_compare.py).

## Technical choices

- Python, FastAPI and Postgres with PostGIS; React for the screens. One calculation engine makes every number, also those of "What would change".
- Secrets come from environment variables. A server set to `MP_ENV=prod` does not start without a password.
- SQL has bound parameters only. HCM's tables are only read. Long lists have pages, and every file and list has a size limit.
- Every change is written to a history that the database refuses to change.
- The CI runs the tests, linting, types, a secret scan and an audit of the dependencies.
- More: [ARCHITECTURE.md](microplanner/ARCHITECTURE.md), [the database](microplanner/docs/database.md).

### Tests

```bash
cd microplanner && cp .env.example .env && docker compose up -d db && uv run pytest
cd microplanner-web && npm ci && npm test
```

## Responsible data use

- **Totals, not people.** No screen and no API shows a single household, only the sum of a village.
- **Small counts are hidden.** A village with fewer than 5 households in the last campaign shows no number and no position from them, and is left out of the sums of its health area.
- HCM's tables about individuals are never read. Of the staff, only the id, name and role are read, to say who can answer for a health area.
- Columns with names or phone numbers are recognised and their cells removed. The AI never sees them, nor village names or numbers.
- A link of the field opens one health area and can be switched off. Answers with a phone number or an e-mail address are refused.
- The data in this repository and in the demo is invented; the video and the deck also show open data of a real place, and [no real person](#demo-video-and-deck). The households and buildings are drawn by a random generator,
  [invented_points.py](microplanner/scripts/invented_points.py), so the repository has no list of them. More, with the known gaps: [SECURITY.md](microplanner/SECURITY.md).

## What is real and what is not

| Part | State |
|---|---|
| Reading files, matching, calculating, comparing, review, finish, collecting from the field | Works |
| District, people, households, buildings and files of the demo | **Invented** |
| AI | Off in the demo. With a key, Claude reads unusual column names and words |
| Sending the links to the field | **Not built.** The planner copies the message and sends it |
| Sign-in | **Demo only.** One shared password, if the server has one; no HCM login yet |
| Photos and PDF files | **Not built.** Only Excel and CSV |

## Deployed URL

<https://web-niramaya.hack.digit.org>

It opens without a password. It can be older than this branch, and its database starts empty after a new deployment. To see the
tool with data, use [How to run](#how-to-run). How it is deployed: [microplanner/docs/deploy.md](microplanner/docs/deploy.md).

## Demo video and deck

- **Demo video** (3:29, captions, no sound): [demo_video.mp4](microplanner/docs/submission/demo_video.mp4). Three messy files become a final plan.
- **Slide deck** (25 slides): [slide_deck.pdf](microplanner/docs/submission/slide_deck.pdf)

Both show Kimpangu, a health zone in DR Congo, and not the invented district of the demo in this repository. What is real in them and what is not:

| Part | State |
|---|---|
| Names and positions of health areas, villages and health facilities; population estimate; buildings | Real open data: GRID3, WorldPop, Google Open Buildings, Microsoft |
| Households of "the last campaign (2023)" | **Invented.** Their number follows WorldPop, so how well the sources agree says nothing about the real zone |
| The messy files, with their mistakes, contact names and phone numbers | **Invented** |
| Amani, the planner of the story | **Invented** |

## Assumptions and gaps

- Only bed net campaigns. The figures for teams, vehicles and costs are our starting values, and a campaign expert must approve them.
- There are no accounts yet: everybody who can open a server can open every plan on it.
- If a plan misses a village with fewer than 5 registered households, nothing says so. That is the price of hiding small counts.
- Each plan says how long it took, but we have no time of a plan made by hand to compare it with. How accurate the plan of a real
  district is, we did not measure.
- Distances are straight lines, not roads.

## Next steps

1. **HCM login and roles,** so that every planner sees only their own area.
2. **Rules and standard figures in MDMS,** and boundaries through HCM's service.
3. **Polio** as the second campaign type.
4. **Send the links** by e-mail or SMS.
5. **A pilot in one district,** next to a plan made by hand.

## What changed since last feedback

- New: collecting the data from the field, with a form for each health area.
- Shorter: the way from the files to the final plan has seven steps, and the questions are grouped in topics.
- New: this file, the demo with one command, hidden small counts, and a better layout on phones.
- After the first feedback: health areas and districts are listed by the largest gap in %, each plan says how long it took, the
  schema of HCM's tables is a setting, and the invented positions are no longer stored as files.

---

# Part 2: Field Activity & Anomaly Flags

## Flags: the problem

A dashboard can say "84% of households visited" while one worker recorded 13 deliveries in a minute, another recorded deliveries 5 km from the
assigned area, and 25 units of medicine are not accounted for. A supervisor cannot follow everyone, and next week is too late.

## Flags: what is different

- A flag is **a signal to check, not an accusation**. It opens with what to check first and possible innocent reasons, and it can only
  be closed or dismissed with a note or a reason.
- Fixed rules raise the flags, so the same data gives the same flags. AI may explain one when asked. It never raises or decides one.
- Dismissals teach the manager which rule is too strict. The tool suggests a change and never makes it by itself.

The seven rules: too many deliveries in one minute, out of area, outside working hours, medicine unaccounted for, same child twice,
phone not syncing, coverage behind plan.

## Flags: how to run

Needs Python 3.12 and Node 20 or newer. No database, Docker or key. It uses port 8081, so it can run next to Part 1. From the root of the repository:

```bash
pip install -r anomaly-flags/requirements.txt
cd anomaly-flags/web && npm ci && npm run build && cd ../..
cd anomaly-flags && DEMO_PIN=niramaya-demo SHOW_LOGIN_USERS=1 NIRAMAYA_ALLOW_DEMO_RESET=1 REPLAY_SPEED=1800 python -m uvicorn app.main:app --host 0.0.0.0 --port 8081
```

Then open <http://localhost:8081>. It replays a **simulated** campaign day; all 13 flags are there about 40 seconds after the start.
The PIN is only for this local simulation. How to deploy it: [anomaly-flags/docs/deploy.md](anomaly-flags/docs/deploy.md). It has no public address yet.

Tests: `cd anomaly-flags && pip install -r requirements-dev.txt && python -m pytest -q tests/test_engine.py tests/test_rule_edges.py tests/test_campaigns.py tests/test_malformed_records.py`

## Flags: main journey

**Persona:** the supervisor of the South team, at the end of the day, on a phone (360×740).

| # | Do this | You see |
|---|---|---|
| 1 | Choose `Supervisor B` (`S-2`), type the PIN `niramaya-demo`, **Sign in** | 6 workers to speak to |
| 2 | Open **4 deliveries up to 5.1 km from the area centre** (worker W-10) | What to check first |
| 3 | **Start review** | Confirm it is real |
| 4 | **Confirm it is real**, write a note, **Save** | Record the action taken |
| 5 | **Record the action taken**, write a note, **Save** | Close the flag |
| 6 | **Close the flag**, write a note, **Save** | Go to the next flag |

Then sign in as the campaign manager (`M-1`, same PIN): **Today** shows a child recorded by two teams, **What we learned** shows how each
rule was judged, and **Rules** changes a limit without code.

## Flags: messy data

| Case | What happens |
|---|---|
| GPS point without a longitude, or impossible | The position is not used and nothing is placed on the map; the record still counts elsewhere |
| Duplicates | A record sent twice counts once; two different records for one child are flagged |
| Deleted rows | Left out when HCM totals are read |
| Test campaigns | Only campaigns on an explicit list are read |
| Place missing from the hierarchy | **Gap:** a worker without a mapped area stops the replay |
| Missing time, unknown worker, unreadable stock | The record is skipped with a reason that names no one |

Tests: [test_malformed_records.py](anomaly-flags/tests/test_malformed_records.py), [test_resent_records.py](anomaly-flags/tests/test_resent_records.py),
[test_rule_edges.py](anomaly-flags/tests/test_rule_edges.py).

## Flags: fit with HCM

- **Boundaries.** HCM totals are grouped by the district of the project hierarchy.
- **Another state or campaign.** The totals reader takes the state's schema, campaign and dates from a file outside Git. It was run on 8
  finished campaigns: azithromycin, bed nets and seasonal malaria. Limits, severity, alerts and who acts are changed on a page.
- **HCM APIs and MDMS.** Not used yet. The rule settings are already data, which is what would move to MDMS.

## Flags: technical choices

- Python and FastAPI, one SQLite file, and React for the screens. HCM is only read, with a time limit, one query at a time.
- Secrets come from environment variables. CI runs the tests, a secret scan and dependency audits.
- Input values are bound parameters in SQL. The long lists of alerts, records and changes are limited.
- A flag, its history and its alerts are saved together or not at all. A restart keeps everything.
- More: [architecture](anomaly-flags/docs/architecture.md), [API](anomaly-flags/docs/api-reference.md).

## Flags: responsible data use

- **Totals, not people.** For HCM campaigns no worker is listed. Counts of 1 to 4 are shown as "few", and teams with fewer than 5 workers are not listed.
- The totals query returns only counts and running numbers that change with every run. It reads no name, phone, address, child or position. The file is never committed.
- The day with single workers, flags and maps is **simulated**, and labelled so on screen.
- A supervisor sees only their own team. If a child was also recorded by another team, they learn only that a match may exist.
- AI is off unless someone sets a key. It gets facts and totals, no names, and code checks its answer.

## Flags: what is real and what is not

| Part | State |
|---|---|
| Rules, review steps, history, access per team, rule changes | Works, on simulated data |
| 13 flags of the demo day | **Simulated:** 11 problems planted, all 11 caught, 1 false alarm on a look-alike. This says nothing about accuracy on real data |
| Totals of 8 finished campaigns | **Real HCM totals** for 3 of the 7 rules, not reviewed by anyone. The file is not in the repository, so a fresh copy does not show them |
| SMS and WhatsApp | **Simulated**, no gateway |
| E-mail | Built, not yet confirmed with a real delivery |
| Sign-in | **Demo only.** One shared PIN |

## Flags: video and slides

- **Demo video** (4:25, computer voice and captions, waiting times cut): [anomaly-flags-demo.mp4](anomaly-flags/docs/anomaly-flags-demo.mp4)
- **Slide deck** (23 slides): [anomaly-flags-story.pdf](anomaly-flags/docs/anomaly-flags-story.pdf)

Both show the simulated day. Meera, the supervisor of the story, is **invented**.

## Flags: gaps

- Not connected to a live campaign. Four rules need data that HCM totals do not give us: assigned areas, sync times, targets and stock per worker.
- The data is in one file and one process. On the sandbox a new deployment starts the day again.
- The totals can still reveal a small number if someone subtracts everything that is shown from a total.
- Limits were chosen by us and need approval from campaign experts.

## Flags: next steps

1. **HCM sign-in and roles** instead of the shared PIN.
2. **Read a live campaign** through HCM's APIs, and keep the rule limits in MDMS.
3. **Connect the two tools:** the areas and targets of the final microplan become the areas and targets the flags check against.
4. **A pilot in one district,** to measure how many flags were worth a call.
