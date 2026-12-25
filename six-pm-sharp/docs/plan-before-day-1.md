# The plan before Day 1

The supervisor screen opens on a day that has already run. The Plan tab, the first option beside the day buttons, shows what comes before that: how the campaign is meant to go, and what is not ready yet.

## What the page shows

| Part | Content |
|---|---|
| Is the campaign ready to start? | Target, children a day, teams ready, teams with an open point, teams not ready |
| Open points before Day 1 | One line for each point, most serious first, with what to do about it |
| Teams | People, campaign target, planned a day, children for each person, stock before Day 1, state, and a suggested day plan that allows for the open points |
| How the days are meant to go | The target spread over the planned days, and what the open points cost if nothing changes |
| What will watch the campaign | How many rules are on for this campaign, with a link to them |

## How a team is judged

| Check | Not ready | Uncertain |
|---|---|---|
| People | No people assigned | Each person has more than 10% above the middle team's children a day |
| Capacity | | The day plan is above what one team can do in a day |
| Stock | | Stock issued before Day 1 does not cover Day 1, or no issue is recorded |

A gap smaller than 2% of the day (at least 5 children) is not raised. When every team is short of stock, the page shows one point for the campaign, not one for each team.

The suggested plan moves what a team cannot do to the teams with most room, and says what cannot be placed. It is a suggestion to look at: nothing is changed by it.

## Where the figures come from

`GET /api/plan` (and `/api/c/<campaign>/plan`) returns the plan. Targets and people come from the campaign's teams as planned. Stock is what was issued to each team before the first day; when it cannot be read, the page says so and does not guess. Counts only: no names of people are read or shown.

The limits are in `service/planning.py` (`THIN`, `SLACK`), and each page states the assumptions it used.
