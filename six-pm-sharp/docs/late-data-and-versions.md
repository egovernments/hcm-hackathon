# Late data and plan versions

A team can sync after the evening run, or the next morning. The plan must not wait for it, and must not change behind the supervisor's back.

## What the service does

| Moment | What happens |
|---|---|
| A record arrives late | It is counted under the day the work was done (the device time), not the day it synced. |
| The plan is confirmed while a team has no data | The team keeps its planned day. The version stores which teams had not synced (`plan.published.not_synced`). |
| A new run changes a target after the plan was confirmed | The plan is no longer reported as confirmed. `plan.new_data` lists each team with the target it was sent (`was`) and the target the figures now give (`now`). |
| The district supervisor confirms again | A new version is stored and a notice goes out. It says which version it replaces. |
| The district supervisor leaves it | The teams keep the version they have. |
| The health facility supervisor opens the plan | They see the version that was sent: its targets and the lines each team got. |

Nothing is overwritten: every version stays in the store.

## On the screen

- The headline says when a day is not complete and how many teams have synced.
- "New data available" appears under the headline when teams synced after the run, with a button to run again.
- After that run, a table compares the confirmed version with the new figures, team by team.
- The team plans page says when it was built on fewer teams than the campaign has.

## Not built yet

- A refresh after the teams have started work that keeps what is done and only spreads the rest.
- A count of records whose device date is in the future or before the campaign start. Today such records are left out without a message.
- A second late run on the same day from the screen: the button allows one.
