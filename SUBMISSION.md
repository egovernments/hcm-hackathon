# Six PM Sharp · Supervisor Next Best Action

Use case 6: Supervisor Next Best Action. Branch: `six-pm-sharp`.

Every evening a field supervisor has to close the day and set up tomorrow for five or six teams. We turn the day's data into a short list of risks, each with evidence and a suggested next action, and turn the supervisor's decisions into a checked plan for tomorrow.

## What this submission is today (22 December)

- **Works:** a clickable design mock of the supervisor's web console, plus twelve phone screens. It runs in a browser with no back end.
- **Not built yet:** the service. No rule runs against real data, and nothing is read from or written to HCM.
- **Data:** every figure in the mock is a sample value. The repo holds no campaign data and no credentials.

Details: [six-pm-sharp/PLAN.md](six-pm-sharp/PLAN.md) (plan and build order) and [six-pm-sharp/RECOMMENDATIONS.md](six-pm-sharp/RECOMMENDATIONS.md) (how recommendations, follow-up and the plan check work).

## run

```run
python3 -m http.server 8080 --directory six-pm-sharp/mock
```

Then open `http://localhost:8080/`. There is nothing to build and no environment variable is needed.

## journey

```journey
1. Open http://localhost:8080/ . The web console shows "Today so far" for Day 2: progress by team, the projection, the risk if nothing changes, and ways to finish.
2. Click the "Team 5" row. Its five people appear by code; one has sent no data for 3 days.
3. Click "Day 1" (top right). The figures change, a "view only" note appears, and the starting plan is shown.
4. Click "Day 2", then "Close the day". Click step 3 "Choose next actions".
5. On the Team 6 card click "Notify team to sync". The risk moves to Decided and shows "Waiting · check by 19:00".
6. Click "No reply" on that row. The risk comes back on top as "No reply · step 2" and now suggests "I will call the team lead".
7. Click step 4 "Plan for tomorrow". In "Move work between teams" type 500, then click "Move". Team 1 and Team 4 show "Not possible" and Confirm is blocked.
8. In "Plan check" click "Remove the moves into Team 1". The problems clear.
9. Click "Validate plan", then "Apply" on the "Better" line. Team 4 is within capacity.
10. Click "Confirm plan and notify teams". The plan shows "Version 2 · confirmed".
11. Click "Day summary" to see what went well, what went badly and the decisions taken.
12. Click "Campaign summary" to see the end-of-campaign view.
13. Scroll down to "Mobile app" for the twelve phone screens, including notifications and what a team lead receives.
```

## Plan

### Where we are and where we are going

| | Today (22 December) | Target for the demo (24 December) |
|---|---|---|
| Screen | Clickable mock with sample figures | The same screens reading from our service |
| Risks | Written by hand in the mock | Produced by rules from the day's data |
| Data | None | Aggregates from the shared ClickHouse database, read-only |
| Decisions | Kept in the browser only | Stored with run, rule version, who and when |
| Tomorrow's plan | Calculated in the browser | Calculated, checked and versioned by the service |
| HCM | Not touched | Not touched: no HCM service changes, no writes to shared data |

### Scope

**In scope**

- Today so far: progress by team and by person, projection with stated assumptions, risk if nothing changes, ways to finish in the days left.
- Close the day: data check, today's result, a next action for each risk, tomorrow's plan.
- Follow-up when an action gets no reply.
- Editable plan with a check before it is confirmed.
- Day summary and campaign summary.
- A record of every run, recommendation, decision and plan version.

**Out of scope**

- Road-aware routing and maps (the shared data has no boundary shapes).
- Machine-learned predictions.
- Automatic penalties, payment changes or reassignments. The supervisor decides.
- Household-level location in the demo.
- Sending real notifications, or changing anything in the shared HCM app.

### Phases

| Phase | What we deliver | How we know it is done | Status |
|---|---|---|---|
| 0. Understand | Problem statement, review of the brief, check of what the shared data supports | Each rule is mapped to a table that has rows | Done |
| 1. Design | Frozen mock: four web views and twelve phone screens | Click-through tests pass with no errors; team agrees the flow | Done |
| 2. Rules and daily run | Rules file with thresholds; a run that reads one campaign day from ClickHouse and lists the risks | The run gives the same result twice for the same day; figures match a hand query | Not started |
| 3. Store and API | Tables for run, recommendation, decision, plan version; endpoints to run, list, decide | A decision survives a restart and a second run with late data keeps it | Not started |
| 4. Tomorrow's plan and check | Plan built from the gap and the decisions; plan check with problems, warnings and a better split | The 500-instead-of-50 case is blocked; totals add up to the suggested plan | Not started |
| 5. Screen on the API | "Close the day" wired to the service, then "Today so far" | The journey in this file runs against real aggregates | Not started |
| 6. Follow-up and summaries | No-reply follow-up done by the next run; day summary generated from the rules | A waiting action past its time reopens at the next step | Not started |
| 7. Demo | Demo script, slides, video, this file updated | A person outside the team completes the journey unaided | Not started |

### Order of work

| When | Work |
|---|---|
| 22 December, evening | Phases 0 and 1 pushed. Agree the demo campaign, the days and the thresholds |
| 23 December, morning | Phase 2 (rules and run) and phase 3 (store and API) in parallel |
| 23 December, afternoon | Phase 4 (plan and check), then phase 5 (screen on the API) |
| 23 December, evening | Phase 6. Push before the 22:00 evaluation |
| 24 December, morning | Phase 7. Fixes only |

If time runs short we keep phases 2 to 5 on real data and show phase 6 and the campaign summary from the mock, and say so in the demo.

### Risks to the plan

| Risk | What we do about it |
|---|---|
| The chosen campaign has thin data for some rules | Pick the campaign from the row counts first; switch off a rule that has no data and say so |
| The shared database is slow or unreachable during the demo | Keep the last run's results in our store; the screen reads the store, not the database |
| Thresholds are wrong for a real campaign | Keep them in the rules file with a version, and show the version on every recommendation |
| "Team" does not exist in HCM | Hold our own mapping of team to worker logins; state it as an assumption |
| Scope grows again | The mock is frozen. New ideas go to a list for after the demo |

### Decisions still open

- Which campaign and which days we demo on.
- Whether a team is one worker login or a group of them.
- The thresholds: 5% buffer, capacity of about 460 a team a day, 30% for an unusual change.
- Where the service keeps its tables on the dev server.

## Known gaps

- No service, no API, no real data yet. The next step is the daily run against the shared ClickHouse database and the store for recommendations and decisions.
- The phone screens are pictures, not a working app.
- Thresholds (5% buffer, capacity of about 460 a team a day, 30% for an unusual change) are assumed and need agreeing.

## Team

Hari Prasad, Pradeep Kumar C M, Nikhil Mulinti
