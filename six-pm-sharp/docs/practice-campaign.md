# The practice campaign

A campaign of our own for testing: six teams, five days, made-up figures. The tester decides what goes wrong and moves the campaign forward one day at a time. Nothing is read from HCM and nothing is written to it.

It is a testing tool, off by default and not part of what a supervisor sees. Switch it on with `PRACTICE_CAMPAIGN=1`. The page is then `/practice.html` (no navigation entry points to it), and the campaign is in the campaigns list.

## How to use it

1. **Before Day 1.** Tick what is not ready and press "Set the plan". The Plan tab of the practice campaign shows the open points.
2. **The day.** Tick what happens and press "Apply to Day N". Open the supervisor screen to decide and to plan the next day.
3. **Next day.** Tick the situations for the next day and press "Start Day N+1 with these". The day before is closed and kept.
4. **Start again** clears the practice campaign back to a clean Day 1.

The campaign has five days. To go further, extend it on the supervisor screen; the practice page then offers the added days.

## Situations before Day 1

| Situation | What it sets up |
|---|---|
| A team has no people | Nobody is assigned to Team 6 |
| A team is short of people | Team 4 has 4 people, the others 5 |
| Stock covers part of Day 1 | Team 3 was issued 200 doses for a day of 360 |
| No stock issued to a team | No stock issue for Team 5 |
| A day plan above what a team can do | Team 2 is planned for 480 a day |

## Situations on a day

| Situation | Rule it raises |
|---|---|
| A team sends nothing | Planned work, nothing received |
| A team's data arrives late | Coverage below plan, until "Refresh with late data" |
| A team is far behind | Coverage below plan |
| The whole campaign is slow | Will not finish on time |
| Children missed in a village | Missed children |
| Many refusals in a village | Refusals |
| Records from outside the area | Work outside the assigned area |
| Stock does not add up | Stock count gap |
| One person is silent | Person with no data |
| Another team works in the area | Another team working here |

A day with nothing ticked is a day where every team reaches its plan: no risk is raised. A situation ticked on two days in a row counts as running for two days.

## Limits

- The picks are kept in memory: a restart of the service starts the practice campaign again.
- Only the user who prepares the plan can change it (`PLANNER_ROLES`).
- The situations are fixed to named teams and villages. They can be combined, not edited.
