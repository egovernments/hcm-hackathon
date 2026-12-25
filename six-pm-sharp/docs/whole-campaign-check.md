# One campaign, start to finish: what was checked and what it showed

This is the record of walking a whole campaign through the service, from Day 0 to the day after the planned end,
with made-up data arriving the way teams send it: some on time, some late, some never.
The aim was to see whether the product does what use case 03 asks:
*turn tonight's dashboard into tomorrow's game plan, a short ranked list of what each team should do next.*

## How to repeat it

The walk uses the practice campaign, which lives only in our own service. Nothing is read from or written to HCM.

| Check | Command | What it covers |
|---|---|---|
| Service walk | `python -m unittest tests.test_whole_campaign` | Every stage through the API, with the figures asserted |
| Screen walk | `PRACTICE_CAMPAIGN=1 python -m service`, then `node tests/browser/whole-campaign.js http://localhost:8080 <out-dir>` | The same campaign on the screens, 20 checks and 12 screenshots |

The campaign: five days, six teams, 360 children a team a day, 10,800 in all.

## The walk, stage by stage

| Stage | What the teams did (simulated) | What the supervisor gets | Result |
|---|---|---|---|
| Day 0, preparation | One team is short of people, stock is short | Two open points, each with what to do. The suggested plan moves work from the short team to teams with room | Works |
| Day 1, during the day | Team 6 sends nothing, one village refuses | The table shows Team 6 as "no data", not as zero. The hourly check raises one alert for the refusals | Works |
| Day 1, end of day | Same | Three risks, ranked: nothing received, will not finish on time, refusals. One click stores a decision with name, time and rule version | Works |
| Day 1, message to a team | The supervisor writes "Go to Village 7 with the mobiliser first" for Team 1 | The team gets it as a notice at once, and it is on the team's card for the morning | Works |
| Day 1, confirm | The supervisor confirms the plan for Day 2 | Seven notices: six teams and the health facility supervisor | Works |
| Day 2 | Team 6 never sent Day 1. Team 3 syncs late. One team is far behind | Day 1 of Team 6 is counted as owed, and the plan says why. Work moves only to a team with room | Works after fix 2 |
| Day 2, late data | Team 3's records arrive after the plan was confirmed | The confirmed plan is not changed silently. The screen offers "Run again with the latest data"; confirming again makes version 2 | Works |
| Day 3 | Every team is slow. Stock count gap. One person silent | Moving work is not suggested, because no team has room. The cards suggest a person or an extra team | Works after fix 1 |
| Day 3, extension | The supervisor adds one day | The targets are worked out again from what is left. The earlier version is marked as made before the extension | Works |
| Day 4 | Records from outside the area, work done by another team | Excluding from payment is offered as a choice with a confirmation, never as the suggested action | Works |
| Day 6, last day | Normal day | The screen says it is the last day and what is still to reach. No plan, no targets and no "Day 7" are shown; the service refuses a plan for a day after the end | Works after fix 3 |
| Campaign summary | | All six days, target and achieved, day by day and team by team | Works |

## What the walk found, and what was changed

1. **Work was moved to a team that had no room.** On a day when every team was behind, the rule still suggested
   "move part of its area to a team that is ahead". Now a team receives work only if it has room, and only as much as it can take.
   When no team has room the card says so and suggests a person for the team or an extra team.
2. **A day that never arrived was forgotten.** If a team never sent a day's data, that day dropped out of the arrears once
   the next day started. It is now counted as owed in full, and the plan says "Day 1 counted as not reached: its data never arrived".
3. **The last day offered a plan for a day that does not exist.** The service now refuses it, and the screen shows what is
   still to reach and that only more days can plan it. The left menu no longer lists a day after the end.

## Does it answer the problem statement?

| Question | Answer | Evidence |
|---|---|---|
| Is the list short and ranked? | Yes | Three to nine cards a day in the walk, ordered by children at stake and severity |
| Does each item say what to do next? | Yes | One suggested action and one to three other choices on every card |
| Is it per team? | Yes | Each team gets a target and actions for tomorrow; the Team plans page is the morning sheet |
| Does the supervisor stay in charge? | Yes | Nothing changes without a click. Targets can be edited, own recommendations added, suggestions refused |
| Is "no data" kept apart from "no work"? | Yes | Unsynced teams are shown as unknown, never as zero; late data raises a new version instead of rewriting the plan |
| Does it work at every level? | Mostly | See the table below |

| Level | What they get | Limit today |
|---|---|---|
| Team | Tomorrow's target, the actions for it and the supervisor's own message | Shown on the Team plans page and kept as notices. Not sent to the phone |
| Health facility supervisor | The confirmed plan and the notices, read-only | Cannot decide; that is by design |
| District supervisor | Day 0 preparation, the day's progress, the ranked decisions, tomorrow's plan, extension | |
| Campaign manager | Requests that go up ("one more day", "extra team") and the campaign summary | The request is recorded. Approval happens outside the system |
| System administrator | Rule sets by campaign type, rules switched on or off per campaign | |

## What is not done

- Notices are stored and shown. They are not pushed to the teams' phones.
- "Request one more day" is a recorded decision. It does not extend the campaign by itself; the supervisor uses "Extend the campaign".
- Follow-up of an action is tracked across the runs of one day, not across days.
- On the last day a card can still suggest moving work "tomorrow". The plan for it cannot be confirmed, so nothing wrong is sent, but the wording should follow the end date.
- Nothing is written back to HCM. The service reads HCM and keeps its own decisions.
- The walk uses made-up figures. The same rules run on the sandbox campaigns, but no real campaign has been run end to end.
