# Niramaya: plan the campaign, then watch it happen

A health campaign goes wrong in two places. **Before** it starts, the plan is a messy spreadsheet with missing villages. **While**
it runs, problems in the field are noticed too late. We built one tool for each.

| | Smart Microplanner | Field Activity & Anomaly Flags |
|---|---|---|
| Use case | 02 | 05 |
| When | before the campaign | during the campaign day, and between rounds |
| Main user | the planner of a health zone | the team supervisor, on a phone |
| In one line | turns messy spreadsheets into a checked microplan for HCM | tells the right person what to check, and follows it until it is closed |
| Code | [`microplanner/`](microplanner/README.md), [`microplanner-web/`](microplanner-web/README.md) | [`anomaly-flags/`](anomaly-flags/README.md) |

They run on their own and do not exchange data yet (see *Next steps*).

## Team

Niramaya. Vansh Aggarwal (lead, `Vansh4664`), Krishnadev (`kdev-egov`), Shanoor (`shanoorb`), Rudra.
Contact for the bot: `Vansh4664`.

## The problem

- **Planning.** Microplans are built by hand from Excel files. Layouts differ, village names are misspelled, and totals do not add up.
- **The day itself.** A dashboard can say "84% of households visited" while one worker recorded 13 deliveries in a minute, another
  recorded deliveries 5 km from the assigned area, and 25 units of medicine are not accounted for. A supervisor cannot follow everyone.

## What is different

**This is not another dashboard.** Both tools end in a decision by a person.

- A flag is **a signal to check, not an accusation**. It opens with what to check first and possible innocent reasons, and it can only
  be closed or dismissed with a note or a reason.
- Fixed rules raise the flags, so the same data gives the same flags. AI may explain one when asked. It never raises or decides one.
- Dismissals teach the manager which rule is too strict. The tool suggests a change and never makes it by itself.
- In the microplan, every number shows its source cell or its formula. AI never writes a number into the plan.

## Run it

Needs Python 3.12 and Node 20 or newer. No database, Docker or key is needed. This starts the anomaly flags with a **simulated**
campaign day; all 13 flags are there about 40 seconds after the start.

```run
setup: pip install -r anomaly-flags/requirements.txt && cd anomaly-flags/web && npm ci && npm run build
start: cd anomaly-flags && DEMO_PIN=niramaya-demo SHOW_LOGIN_USERS=1 NIRAMAYA_ALLOW_DEMO_RESET=1 REPLAY_SPEED=1800 python -m uvicorn app.main:app --host 0.0.0.0 --port 8080
port: 8080
test: cd anomaly-flags && pip install -r requirements-dev.txt && python -m pytest -q tests/test_engine.py tests/test_rule_edges.py tests/test_campaigns.py tests/test_malformed_records.py
```

The PIN above is only for this local simulation. The Microplanner needs Docker for Postgres + PostGIS: see its
[quickstart](microplanner/README.md#quickstart). How both are deployed: [anomaly flags](anomaly-flags/docs/deploy.md),
[Microplanner](microplanner/docs/deploy.md). There is no public address yet.

## Main journey: a supervisor on a phone (360×740)

Persona: the supervisor of the South team, at the end of the day. Sign in as `S-2` with PIN `niramaya-demo`. The campaign manager is
`M-1`, with the same PIN.

```journey
start_url: http://localhost:8080
viewport: 360x740
steps:
  - say: Sign in as the supervisor of the South team
    select: S-2
    fill: PIN = niramaya-demo
    click: Sign in
    expect_text: workers to speak to
  - say: Open the flag of worker W-10
    click: 4 deliveries up to 5.1 km from the area centre
    expect_text: What to check first
  - say: Start the review
    click: Start review
    expect_text: Confirm it is real
  - say: Choose to confirm it
    click: Confirm it is real
    expect_text: Save
  - say: Write a note and save
    fill: note = Called the worker
    click: Save
    expect_text: Record the action taken
  - say: Choose to record what was done
    click: Record the action taken
    expect_text: Save
  - say: Write a note and save
    fill: note = Area corrected with the worker
    click: Save
    expect_text: Close the flag
  - say: Choose to close it
    click: Close the flag
    expect_text: Save
  - say: Write a note and save
    fill: note = Done
    click: Save
    expect_text: Go to the next flag
```

Then sign in as `M-1`: **Today** shows a child recorded by two teams, **What we learned** shows how each rule was judged, and **Rules**
changes a limit without code.

**The planner's journey** (Microplanner): upload a messy CSV, confirm what the columns mean, match villages to HCM boundaries, decide the
open issues, run the nine final checks, and download the plan and HCM's own campaign file with the targets filled in. Steps with
the sample files: [microplanner-web/README.md](microplanner-web/README.md#run).

## Messy data

| Case | Anomaly flags | Microplanner |
|---|---|---|
| GPS point without longitude, or impossible | the position is not used and nothing is placed on the map; the record still counts elsewhere | bad positions become an issue for the user |
| Duplicates | a record sent twice counts once; two different records for one child are flagged | a village listed twice becomes an issue |
| Deleted rows | left out when HCM totals are read | left out when HCM's tables are read |
| Test campaigns | only campaigns on an explicit list are read | the user chooses the area of the plan |
| Place missing from the hierarchy | **gap:** a worker without a mapped area stops the replay | the user links it, or says that HCM does not have it |
| Missing time, unknown worker, unreadable stock | the record is skipped with a reason that names no one; no claim is made from it | not applicable |

Tests: `anomaly-flags/tests/test_malformed_records.py`, `test_resent_records.py`, `test_rule_edges.py`; `microplanner/tests/`.

## Fit with HCM, and use in another state

- **Boundaries.** The Microplanner matches villages to HCM's boundary tree, from HCM's tables or from a file. The adapter for the boundary
  and localization services is built and tested, but not switched on. The anomaly flags group HCM totals by the district of the project hierarchy.
- **Another state or campaign.** The totals reader takes the state's schema, campaign and dates from a file outside Git. It was run on 8
  finished campaigns: azithromycin, bed nets and seasonal malaria. Limits, severity, alerts and who acts are changed on a page.
  The Microplanner keeps the campaign's rules in a JSON profile; one type, bed nets, is included.
- **MDMS.** Neither tool reads MDMS yet. Both already keep their settings as data, which is what would move there.

## Technical choices

- HCM is only read, never written to. The totals query is read-only with a time limit, one query at a time.
- Secrets come from environment variables. CI runs a secret scan and dependency audits. On the public sandbox neither service starts without its own PIN or password.
- Input values are bound parameters in SQL. The anomaly API limits its long lists of alerts, records and changes; the Microplanner's lists have pages.
- A flag, its history and its alerts are saved together or not at all. A restart keeps everything.
- Details: [anomaly flags](anomaly-flags/docs/architecture.md), [Microplanner](microplanner/ARCHITECTURE.md).

## Responsible data use

- **Totals, not people.** For HCM campaigns no worker is listed. Counts of 1 to 4 are shown as "few", and teams with fewer than 5 workers are not listed.
- The totals query returns only counts and running numbers that change with every run. It reads no name, phone, address, child or position. The file
  is never committed.
- The day with single workers, flags and maps is **simulated**, and labelled so on screen.
- A supervisor sees only their own team. If a child was also recorded by another team, they learn only that a match may exist.
- The Microplanner removes columns with names or phone numbers, and never returns a single household. See [SECURITY.md](microplanner/SECURITY.md).
- AI is off unless someone sets a key. It gets facts and totals, no names, and code checks its answer.

## What is real and what is simulated

| Part | State |
|---|---|
| Rules, review steps, history, access per team, rule changes | works, on simulated data |
| 13 flags of the demo day | **simulated**: 11 problems planted, all 11 caught, 1 false alarm on a look-alike. This says nothing about accuracy on real data |
| Totals of 8 finished campaigns | **real HCM totals** for 3 of the 7 rules, not reviewed by anyone. Shown only where the file is present, so not in a fresh copy |
| SMS and WhatsApp | **simulated**, no gateway |
| E-mail | built, not yet confirmed with a real delivery |
| Sign-in | **demo only**: one shared PIN, or one shared password in the Microplanner |
| Microplanner sample district and files | **synthetic** |

## Known gaps

- Not connected to a live campaign. Four rules need data that HCM totals do not give us: assigned areas, sync times, targets and stock per worker.
- The anomaly service keeps its data in one file (SQLite) and runs as one process. On the sandbox a new deployment starts the day again.
- The totals can still reveal a small number if someone subtracts everything that is shown from a total.
- Limits were chosen by us and need approval from campaign experts.

## Next steps

1. **HCM sign-in and roles** instead of the shared PIN and password.
2. **Read a live campaign** through HCM's APIs, and keep the rule limits and planning figures in MDMS.
3. **Connect the two tools:** the areas and targets of the final microplan become the areas and targets the flags check against.
4. **Pilot in one district,** and measure how many flags were worth a call.

## Video and slides

- Demo video, anomaly flags: [4 min 25 s, with voice and captions](anomaly-flags/docs/anomaly-flags-demo.mp4) (simulated day, computer voice, waiting times cut)
- Demo video, Microplanner: to be added
- Slides, anomaly flags: [the story of one campaign day](anomaly-flags/docs/anomaly-flags-story.pdf) (23 slides)
- Slides, Microplanner: to be added
