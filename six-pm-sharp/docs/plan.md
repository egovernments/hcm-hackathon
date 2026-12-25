# Plan: Supervisor Next Best Action — hackathon plan

Intent: [intent.md](intent.md) (draft, 2026-12-22).

Spec: [spec.md](spec.md) (draft). This plan assumes the recommended answers to its concerns C1–C6. If one changes, the affected rows here change with it.

Status: **Draft, 2026-12-22. Not yet agreed by the team.**

**What this plan is.**
- It cuts the work into **changes**, gives their order and what can run in parallel, and names the proof for each.
- **Wave 0 is done. Wave 1 is built and deployed** (status in §3.1, as of 23 December). Wave 2 is built; Wave 3 is in progress (§4).
- **Every row is one change:** one branch or commit set, with its proof shown before the next row that depends on it starts.
- **No owners yet.** The team assigns them when it agrees this plan.

## 1. How we work

- One owner per change. Claim it before starting, so two people never work on the same change.
- Each change touches only the files it names. Anything else is raised with the team first.
- Tests first for the rules, the plan calculation and the plan check.
- Push to `six-pm-sharp` at the end of each change. The dashboard and the 22:00 evaluator read the branch.
- The mock is frozen. New ideas go to §6, not into the build.

## 2. Wave 0: understand and design (done)

| ID | Change | Proof (how we know it is done) | Status |
|---|---|---|---|
| **W0-01** | Claim the use case and set up the branch | `teams.yml` shows the use case; `six-pm-sharp` exists | Done |
| **W0-02** | Check what the shared data supports | Each rule is mapped to a table that has rows (spec §3); what the data does not hold is written down | Done |
| **W0-03** | Team plan, version 2, and its review against the data | 42 points, each marked Mock, Build, Later, Changed or Out (`SUBMISSION.md`) | Done |
| **W0-04** | Frozen mock: four web views and twelve phone screens | Click-through tests pass with no errors; all phone screens fit their frames | Done |
| **W0-05** | Intent, spec, plan and `SUBMISSION.md` in the repo | Pushed to `six-pm-sharp` | Done |

**Wave 0 exit:** all five rows done. Met on 22 December.

## 3. Wave 1: the working slice on real data

### 3.1 The changes

| ID | Change | Depends on | Proof (how we know it is done) |
|---|---|---|---|
| **W1-01** | **Service skeleton.** Folder, `Dockerfile`, health endpoint on port 8080, settings from the environment, start-up on recorded sample data when there is no database login.<br>**Status 22 Dec: built.** The service starts and serves the screen, `/health` and `/api/rules`; tests pass. **Still open:** `docker build` has not been run, and no secret scan is set up | W0-05 | `docker build` and run work; the health endpoint answers; a secret scan passes |
| **W1-02** | **Choose the campaign and days** (C1), and write the team mapping (C2) as configuration.<br>**Status 22 Dec (owner: Pradeep): proposed.** The campaign, its four days, one ward and its six teams are in `service/campaign.json`; the row counts are in [campaign-choice.md](campaign-choice.md); the mapping loads, with tests. **Found:** the Postgres login gives a `marts` schema; the ClickHouse login gives the `dm_` tables the spec names. Both exist. **Still open:** the team has not agreed the choice | W0-02 | One page of row counts for the chosen campaign; the mapping loads |
| **W1-03** | **Rules file** with the nine rules, their thresholds and versions.<br>**Status 22 Dec: built on sample data.** The file and its validation exist; all nine rules are evaluated, with a test that all fire and one that all stay quiet. **Still open:** thresholds are assumed, not agreed | W0-05 | The file loads and is validated; each rule has a test that fires and one that stays quiet |
| **W1-04** | **Read layer.** One query per need in spec §3, aggregates only.<br>**Status 22 Dec (owner: Pradeep): built on the shared Postgres database** for the campaign in W1-02. **A second source (owner: Hari)** reads the ClickHouse `analytics` data marts for another campaign ([clickhouse.py](../service/clickhouse.py)): built at the same time, run against that database, not hand-checked. Postgres is used when both logins are set. **Decided 22 Dec:** the demo uses Postgres; ClickHouse is the fallback. Five queries: team progress and sync timing, people with no data, refusals, stock, work outside the area. The Day 2 figures for all six teams match a hand query ([read-layer.md](read-layer.md)). With a database login set, the daily run, the rules and the plan work on real aggregates. **Still open:** missed children (the view has no rows) and another team working here are not read.<br>**Status 23 Dec:** the screen's figures come from this read layer on real data (W1-10, W1-11) | W1-01, W1-02 | Each query's figure matches a hand query for one day |
| **W1-05** | **Daily run.** Read, evaluate the rules, store the run and its recommendations.<br>**Status 22 Dec: built on sample data only.** The run evaluates the rules and stores the result; the same day twice gives the same recommendations. **Still open:** it reads made-up sample facts, not the shared database (waits for W1-02 and W1-04).<br>**Status 23 Dec:** with a database login the run reads the Postgres read layer (W1-04); the deployed service runs on it. The run also ranks its recommendations: each has a rank and the number at stake, ordered by severity and then by that number | W1-03, W1-04, W1-06 | The same day run twice gives the same recommendations (S1); each has its six parts and rule version (S2) |
| **W1-06** | **Store** with the tables in spec §5.<br>**Status 22 Dec: built.** SQLite; tables are created on start; tested across a restart. **Still open:** no `team` table yet, and "who" is not recorded because there is no login.<br>**Status 23 Dec:** a decision is stored with the HCM id of the signed-in user (W1-13). Still no `team` table | W1-01 | Tables are created on start; a row written is read back after a restart |
| **W1-07** | **Decisions API.** Decide, undo, add own recommendation; refuse changes to earlier days.<br>**Status 22 Dec: built**, with tests. A payment exclusion is refused until it is confirmed. **Still open:** the no-reply follow-up and raising up or down are stored as a decision only; nothing is sent | W1-06 | A decision survives a restart; a second run keeps it (S3); a change to an earlier day is refused |
| **W1-08** | **Tomorrow's plan.** Calculation, supervisor changes, moves between teams, versions.<br>**Status 22 Dec: built**, with tests.<br>**Status 23 Dec:** every team in the plan also has a `next` list: what it does tomorrow and why, in plain words, shown in the plan step | W1-07 | Totals add up to the suggested plan before changes (S4); a confirmed plan is a version and an edit makes a new one |
| **W1-09** | **Plan check**.<br>**Status 22 Dec: built**, with tests | W1-08 | The 500-for-50 case is blocked with a fix; an over-capacity team returns a better split (S5) |
| **W1-10** | **Screen on the API: Close the day.** The mock's four steps read and write through the API.<br>**Status 22 Dec: built for real data; deployed since (W1-12).** On a database login the four steps and the Day summary draw the API's teams, figures, risks, actions and plan; the screen's targets and plan check matched the API's in a browser run on the Postgres data (Day 2, first and second run). Decisions, undo, plan changes, the second run and the plan confirmation are written through the API and restored on reload; a payment exclusion asks for confirmation first. Checked in a browser against the running service. **Still open:** on sample data the figures and wording are the mock's; own recommendations are not connected; the recommendation sentence on real data is only the first action's label | W1-05, W1-07, W1-08, W1-09 | The Close-the-day part of the `SUBMISSION.md` journey passes on real aggregates |
| **W1-11** | **Screen on the API: Today so far.** By team and by person, projection, risk, ways to finish.<br>**Status 23 Dec: built.** `GET /api/days/{day}/live` gives each team and person as of 14:00; on Postgres one read-only query counts what had reached the server by then, and people appear by a one-way code. The screen's team figures matched the API in a browser run. On sample data the screen still shows the mock's own figures, which the API matches. Not on ClickHouse | W1-04 | Figures match the read layer; people appear by code only (S8) |
| **W1-12** | **Deploy** on the dev server with `hack-deploy`; update `SUBMISSION.md` run and journey.<br>**Status 22 Dec: deployed** at `spare1.hack.digit.org` on the Postgres data, with `USE_DATABASE_URL=1` so the login comes from the platform. The Docker build ran there for the first time. The browser run of Close the day passed on the deployed address. **Still open:** the journey in `SUBMISSION.md` is written for sample data; decisions are lost on a new deploy | W1-10 | The deployed address serves the journey; the 22:00 evaluation picks up the new commit |
| **W1-13** | **The screen inside the HCM Console** (added 23 Dec; owner: Hari). A page in the console's dashboard module at `employee/dss/next-best-action`, the console's own login reused, and our build of the console deployed with this service behind the same address ([hcm-integration.md](hcm-integration.md)).<br>**Status 23 Dec: built and deployed** at `console-spare1.hack.digit.org/console/`. Checked in a browser with the team's supervisor login: the page opens inside the console on the real data with no second sign-in. The supervisor's console home shows a card that links to the page (our build only). **Still open:** the screen sits in a frame, not rewritten in console components; the console's user id is checked to exist, not proven to own the login | W1-12 | A supervisor who signs in to the console opens the page and sees the day's figures without signing in again |

### 3.2 Wave 1 exit

**Wave 1 is done when** W1-01 to W1-10 and W1-12 are done, **and** the Close-the-day journey passes on real aggregates from the deployed service.

W1-11 does not gate the exit. If it is not ready, Today so far is shown from the mock and said to be a mock.

### 3.3 Order of work and parallel streams

Three streams can run at once after W1-01:

| Stream | Rows, in order |
|---|---|
| **A. Data and rules** | W1-02 → W1-04 → W1-03 → W1-05 |
| **B. Store, decisions and plan** | W1-06 → W1-07 → W1-08 → W1-09 |
| **C. Screen and deploy** | W1-10 (starts on sample data as soon as W1-07 has an API shape) → W1-11 → W1-12 |

Streams A and B meet at W1-05. Stream C meets them at W1-10.

Target times: streams A and B by the afternoon of 23 December; W1-10 and W1-12 before 22:00 on 23 December.

## 4. Waves 2 and 3 (outline)

| Wave | Scope | Done when |
|---|---|---|
| **2. Follow-up and summaries** | **W2-01** no-reply follow-up done by the next run · **W2-02** day summary generated from the rules · **W2-03** campaign summary from stored runs · **W2-04** risk lifecycle: resolved and came back | S6 passes; the day summary matches the day's recommendations and decisions.<br>**Status 22 Dec:** W2-01, W2-02 and W2-03 are built on sample data, with tests. **W2-04 (owner: Pradeep) is built on sample data, with tests:** each risk has a state and says whether it is new today or came back, since which day, and what was decided the last time. **Still open for W2-04:** the screen does not show it yet (since 23 Dec it shows "New today" or "Came back" on each risk on real data). A decision with a check time shows "waiting", then "no reply" with the next step if the next run still raises the risk; a risk that clears is listed as resolved. Nothing is sent to a team yet. W2-04 "came back" across days is not built<br>**Status 23 Dec:** the Campaign summary view reads the API on real data and shows the campaign so far (W2-03). Its total counts records that arrived after a day's run, so its finish day equals the one in Close the day |
| **3. Demo** | **W3-01** demo script · **W3-02** slides · **W3-03** video of 3 to 5 minutes · **W3-04** final `SUBMISSION.md` · **W3-05** a run-through by a person outside the team | S7 passes; deck, video and `SUBMISSION.md` tell the same story |

Anything in Wave 2 that is not built by the evening of 23 December is shown from the mock.

**W2-05 (added 23 December; owner: Pradeep). Rules by campaign type, set per campaign, with hourly alerts.** The rules file prepares a rule set for each campaign type (`SMC`, `AZT`, `BEDNET`, `IRS`, and a default). Every prepared rule is on by default; a supervisor can switch a rule off or change a threshold for the campaign, and reset it. Rules marked hourly (refusals, work outside the assigned area, another team working here) are also checked during the day: when one reaches its threshold the supervisor gets one alert with the suggested action, once a day for each place. Page: `/rules.html`, the Settings item of the screen. Catalogue for the presentation: [rules-catalogue.md](rules-catalogue.md).<br>**Status 23 Dec: built on sample data, with 17 tests; not deployed.** The rules page was driven in a browser on sample data at desktop and phone width. On the shared database (run locally, read-only) the demo campaign gets the `AZT` set, the hourly check runs and raises nothing on Day 2, and a rule switched off leaves the next run. **Still open:** alerts show on the rules page only, not on the main screen; nothing is sent to a phone; the background hourly timer (`HOURLY_CHECK=1`) is not tested; the `BEDNET` and `IRS` sets are assumed and not run on such a campaign; the rules page is not checked in a browser on real data or on the deployed service; the proposed rules for stock returns, first-day targets and pace are listed in the catalogue and not built. **Proof:** a rule switched off is absent from the next run; the refusals alert is raised once, at the hour the threshold is reached.

**W2-07 (added 23 December; owner: Hari). The campaign extended, and each day's target and result kept together.** Done. Every run saves one row for each team in `day_ledger`: the campaign's plan for the day, the target the team was told, and what it achieved. `POST /api/campaign/extension {days, reason}` adds days from today. The target stays; each team's children still to reach are spread evenly over the days left, and tomorrow's plan starts from that share. A plan confirmed before the extension must be confirmed again. Details: [extension-and-handover.md](extension-and-handover.md).

**W2-08 (added 23 December; owner: Hari). The district supervisor prepares, the health facility supervisor sees the confirmed plan, notices go out.** Done. With `PLANNER_ROLES` set, only a signed-in user holding one of those HCM roles decides, changes and confirms the plan. Another signed-in user sees the plan as last confirmed and nothing of the one in preparation. Confirming stores one notice for the health facility supervisor and one for each team. The notices are kept in the service and shown on the screen; nothing is sent to a phone and nothing is written to HCM.

**W2-09 (added 23 December; owner: Hari). The plan before Day 1.** Done. A Plan tab is the first option beside the day buttons. It shows how the campaign is meant to go and what is not ready: a team without people, a team short of people, a day plan above what a team can do, stock not issued. Each open point comes with what to do, and the page suggests a day plan that allows for them. Details: [plan-before-day-1.md](plan-before-day-1.md).

**W2-10 (added 23 December; owner: Hari). A practice campaign for trying out each situation.** Done. With `PRACTICE_CAMPAIGN=1` the service adds one campaign on made-up data. The tester ticks what is not ready before Day 1 and what happens on a day, starts the next day, and sees the risks the supervisor gets. Every screen works on it as on a real campaign. Nothing is read from or written to HCM. Details: [practice-campaign.md](practice-campaign.md).

**Wave 3 owner: Pradeep Kumar C M**, claimed 22 December for W3-01 to W3-05.

| ID | Status 22 Dec |
|---|---|
| **W3-01** | Drafted: [demo-script.md](demo-script.md). Its `[changes]` lines are updated as Waves 1 and 2 land |
| **W3-02** | Drafted: a ten-slide deck, kept outside the repo. Its status slide is updated before 24 December |
| **W3-03** | A silent recording of the journey exists, paced to the demo script. **Still open:** the narration, and a new recording after the last change to the screen |
| **W3-04** | `SUBMISSION.md` matches the build as of 22 December. **Still open:** the last pass once Waves 1 and 2 land |
| **W3-05** | The 13 journey steps pass in an automated browser at desktop width and at 400 px. **Still open:** the run-through by a person outside the team. Only that proves S7 |

## 5. Proof: success criteria → where they are proven

| Criterion | First proven in | Then kept by |
|---|---|---|
| S1 a repeatable run on real data | W1-05 | The run test |
| S2 every recommendation explained | W1-03, W1-05 | Rule tests |
| S3 decisions stored and kept | W1-07 | The store test |
| S4 the plan adds up | W1-08 | Plan tests |
| S5 the plan check blocks mistakes | W1-09 | Plan tests |
| S6 no reply comes back | W2-01 | The follow-up test |
| S7 the journey completes unaided | W1-10, W1-12, W3-05 | The journey test; the 22:00 evaluation |
| S8 no secrets, aggregates only | W1-01, W1-04, W1-11 | The secret scan; review of every query |
| S9 another campaign by configuration | W1-02, W1-03 | Shown once by pointing the service at a second campaign, if time allows |

## 6. Explicitly later

- Maps, household markers and routes.
- Risks raised by the teams themselves.
- Real notifications through HCM's push service.
- The supervisor screen rewritten in HCM Console components. (It is a page inside the console since 23 December, shown in a frame: W1-13.)
- A working phone app. The phone screens stay as pictures.
- Planning before the campaign starts.

## 7. Risks (plan level)

| Risk | What we do |
|---|---|
| The service is not ready for a 22:00 run | W1-01 starts on sample data, so every push has something the evaluator can start |
| One stream blocks the others | Stream C starts on sample data and does not wait for A |
| The data for the chosen campaign is thin | W1-02 is first in stream A; a rule with no data is switched off and listed |
| Scope grows | The mock is frozen; new ideas go to §6 |
| Two people change the same file | One owner per change; each change names its files |

## 8. What you agree when you agree this plan

1. The changes in §3.1 and §4, and the Wave 1 exit in §3.2.
2. Their order and the three parallel streams.
3. The recommended answers to concerns C1–C6 in the spec.
4. That Wave 2 items not built by the evening of 23 December are shown from the mock, and said to be a mock.
5. The first action after agreement is **W1-01**, the service skeleton, with W1-02 and W1-06 starting right after it.
