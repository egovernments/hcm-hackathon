# Campaign extension and the handover of the plan

Two additions of 23 December. Both are in the service (`service/days.py`, `service/plan.py`, `service/store.py`) and on the supervisor screen.

## 1. Each day's target and result, kept together

Table `day_ledger`, one row for each day and team, written at every run of the day:

| Column | Meaning |
|---|---|
| `planned` | the campaign's plan for the team that day |
| `target` | what the team was told: the confirmed plan of the day before when there is one, else the day's plan |
| `achieved` | children reached, as the day's latest run counted them |
| `basis` | where the target comes from: `campaign plan`, `plan of Day N, version V`, or `recalculated after the extension` |

`GET /api/campaign/summary` returns it as `schedule`: every day of the campaign with target and achieved, and the target of the days still to come.

## 2. The campaign is extended

`POST /api/campaign/extension {"days": 2, "reason": "..."}` adds days from today (1 to 14 in all, assumed limit). `DELETE` takes back an extension decided today.

What changes:

- **The target does not change.** It is fixed at what was planned: each team's daily plan times the days first planned.
- **The end moves.** `total_days` grows; the finish rule measures against the new end.
- **Tomorrow's targets are worked out again.** For each team: children still to reach, divided by the days left, rounded up. Today's gap is no longer put on tomorrow alone.
- **Decisions are kept.** Changes the supervisor makes (moves, more or fewer for a team) apply on top of the new share.
- **A plan confirmed before the extension no longer counts as confirmed.** The screen says so and asks to confirm again.
- **Later days** read the recalculated share as their plan for the day.

Example on the demo campaign (Day 2 of 4, six teams): 1,995 children planned for Day 3 before; after two more days 1,220, spread over four days.

Known limit: a team's reach so far is counted as each day's run saw it. Records of an earlier day that arrived after that day's run are in the campaign total, not in the team's share, so the shares add up to slightly more than is left.

## 3. Who prepares, who sees, who is told

Set `PLANNER_ROLES` to the HCM role of the one who prepares the plan (on the hackathon HCM: `DISTRICT_SUPERVISOR`).

| | District supervisor (holds the role) | Health facility supervisor (signed in, without it) |
|---|---|---|
| Risks and today's figures | sees | sees |
| Decide, move work, confirm, extend, reset | yes | no (403) |
| Plan in preparation | sees | does not see |
| Confirmed plan | sees | sees, view only |

On confirmation the service stores one notice for the health facility supervisor and one for each team with what the team does tomorrow. `GET /api/days/{day}/notices?to=facility` or `?to=team:T4` reads them; `POST /api/days/{day}/notices/seen` marks them read.


A message the district supervisor addresses to a team (`POST /api/days/{day}/own` with `team`) does not wait for the confirmation: it is stored at once as a notice for that team and for the health facility supervisor, with version 0. Removing the message removes its notices.
Not done: the notices are not sent by SMS or push, and nothing is written to HCM. A team's notice is addressed to the team, not to each member by name; the service holds no personal data. Without `REQUIRE_LOGIN=1`, a visitor who is not signed in counts as the one who prepares the plan, so the open demo address keeps working.
