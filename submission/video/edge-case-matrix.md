# Edge-case coverage matrix

Written by the team to answer "what happens when something goes wrong?". Fourteen cases from the brief and one the team raised on 24 December (case 15), checked against the code on 24 December 2026.

Count: 5 handled, 8 partly handled, 2 not built. "Handled" means the supervisor's screen and the service deal with it. In no case does a team see or do anything in the product.

| # | Case | Status | What the supervisor sees | What is missing | Video scene  |
|---|---|---|---|---|--- |
| 1 | No recommendations | Handled | "Nothing to decide today". The plan can still be confirmed. | It does not say whether the day is quiet because all is well or because a rule had no data to read. | Not shown  |
| 2 | Multiple recommendations | Handled | Numbered cards, most severe first, then by what is at stake. Medium risks can be accepted together; high and critical cannot. | The units at stake differ between rules, so order inside one severity compares unlike things. | "cards"  |
| 3 | Duplicate recommendations | Partly | One card for each rule and place. The same risk on a later day is tagged "Came back, day N" with what was decided before. | Related risks from different rules about the same children are not merged. | Not shown  |
| 4 | Stale recommendations | Partly | The latest run is always shown. A decided risk that is no longer raised moves to "resolved". Earlier days are view only. | No card has an age or an expiry. New records are seen only when the supervisor runs the day again. | "day2"  |
| 5 | Team unavailability | Partly | Before Day 1 a team with no people is "not ready". During the campaign it is seen only as a silent team, with the choice "Stand down the team and share its work". | No way to mark a team or person absent for tomorrow. | Not shown  |
| 6 | Assignment failure | Not built at team level | Nothing, because there is no assignment record. What can fail is the plan: confirm is refused when a team would go below zero or far above capacity. | Delivery, a failed-delivery state, a retry, a "team cannot do this" reply. | "status" names the gap  |
| 7 | Rejected recommendations | Handled, with limits | The supervisor picks a "keep as it is" choice, another action, or leaves the card open. The choice is stored. If the risk returns, the card says what was decided last time. | No reject state and no required reason. Three rules have no "keep as it is" choice. | "other" (the supervisor keeps the end date)  |
| 8 | Unacknowledged instructions | Not built | Nothing. No team can acknowledge, so nothing can be unacknowledged. | A team screen, a reply, a time limit, a reminder. | "status", "phones" (marked not built)  |
| 9 | Incomplete visits | Partly | The gap is carried into tomorrow ("+N carried"). Older gaps are "Arrears", spread over the days left. | A count for each team, not a list of households or villages. | "allslow"  |
| 10 | Unsuccessful household visits | Partly | A card for a place with many refusals; a card for a village with many missed children. | Counted by place, never by household. On the shared HCM data the missed-children figures are not read. | "why" (Village 12, practice data)  |
| 11 | Offline operation | Partly, field side only | A team that cannot sync shows "no data", never zero. The plan can still be confirmed on 5 of 6 teams. | The supervisor's own page needs a connection. | "verdict"  |
| 12 | Delayed data | Handled | "New data available": run again, decisions are kept, and version 2 of the plan shows what moved. | Nothing runs by itself; the supervisor must run the day again. | "day2"  |
| 13 | Conflicting supervisor actions | Partly | The last decision stands, with the user and time. Other open pages reload within about 15 seconds. | No lock and no "someone else changed this" warning. | Not shown  |
| 14 | Insufficient resources | Partly | If every team is behind, no move is offered: the card offers a person or an extra team. Work that cannot fit gives "extend the campaign", and targets are worked out again. | No check that a person, stock or a vehicle really exists. Approval happens outside the system. | "allslow", "extend"  |
| 15 | Evening not finished (the supervisor did not open the screen, or did not confirm because teams had not synced) | Handled | The next day: "No plan for Day N was confirmed", with a button. The Morning meeting page makes the plan from the figures of the day before, can count what synced overnight, and confirms it; the notices say it was confirmed a day late. If the plan check refuses the plan (a team far above its capacity), the page offers to move the extra work to teams with room. On Day 1 the same page confirms the plan of the Day 0 preparation. | Decisions on yesterday's open risks cannot be taken on that page: for those the teams keep their planned day (the service accepts such decisions; the screen does not offer them). Only yesterday stays open, not older days. | "missed"  |

## Which cases are in the video, and why those

The video shows the cases with full evidence in the product: late data (12), a silent team shown as unknown (11), every team behind (14), an evening that was not finished (15), a declined suggestion (7), several risks ranked (2), and the follow-up told honestly as a data check. The two cases that are not built (6 and 8) are named on screen in the "status" and "phones" scenes, which carry the words "not built yet".

## Two faults found by this audit, fixed today

Both are in commit `f611582e`, with tests.

1. Two findings with the same rule and place in one run used to stop the run with a database error. The second card now gets its own key (`service/evaluate.py`, `_own_keys`).
2. A stored decision used to be kept as an action number only. After a new run that changed the list of actions, it could point at a different action. A decision is now dropped when its action is no longer the one at that position (`service/days.py`, `_standing`; `tests/test_standing.py`).

Neither fix is on the deployed service yet. They go out with the next deploy.
