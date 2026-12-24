# Known gaps, in full

The short list is in [SUBMISSION.md](../../SUBMISSION.md). This is every limit we know of on 24 December.

- **Delivery.** Notices are stored and shown on the supervisor's side. Nothing is pushed to a phone or sent by SMS. The supervisor still briefs the teams.
- **Acknowledgement.** A team cannot reply, accept, reject or mark a task done. Only the health facility supervisor's "read" is counted.
- **No writes to HCM.** Targets, instructions and notices stay in our store.
- **MDMS and boundaries.** Not used. Campaigns, teams and boundary codes come from files we prepared by hand.
- **Follow-up has no scheduler.** An action is checked when the day is run again. The only background job is the optional hourly check for three rules (`HOURLY_CHECK=1`); its alerts are shown on the rules page and not sent.
- **Mop-up days** are in the campaign file and not used. Work not done goes to the next days.
- **History.** A changed decision overwrites the earlier one and an undo removes it. Each confirmed plan version keeps the decisions as they stood.
- **Two of nine rules have no real data.** Missed children and another team working here run on sample and practice data only.
- **A silent team counts as zero in the campaign pace** until it syncs, so a "will not finish" risk on such a day may come from missing data alone.
- **Thresholds are assumed**: 5% buffer, about 460 a team a day for every team, 30% for an unusual change, small counts below 5. A planner can loosen a rule for her own campaign without approval.
- **Ranking** compares numbers in different units (children, households, doses).
- **Stock.** Only the count gap is checked. There is no "will run short tomorrow" rule.
- **Access.** Every user sees the one demo area. Inside the console the user id is taken as the console states it. Sessions are in memory. No locking: the last decision stands.
- **The store is a file in the container.** A new deploy clears decisions.
- **Console.** The page sits in a frame, and the home-page link exists in our build only.
- **ClickHouse source.** A fallback that was run and not hand-checked. "During the day" is not built on it.
- **Not tested.** No load test, no field use, no run-through by a person outside the team.
- **No scheduled run.** The day is run by the supervisor's button or by the API. There is no timer for the evening run and no log that says the run finished before the meeting.
- **Risks are kept by team and day, not by boundary code.** A second run of a day stores its own rows. The area of a risk is in its evidence, not in its key.
