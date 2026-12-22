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

## Known gaps

- No service, no API, no real data yet. The next step is the daily run against the shared ClickHouse database and the store for recommendations and decisions.
- The phone screens are pictures, not a working app.
- Thresholds (5% buffer, capacity of about 460 a team a day, 30% for an unusual change) are assumed and need agreeing.

## Team

Hari Prasad, Pradeep Kumar C M, Nikhil Mulinti
