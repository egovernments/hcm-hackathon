# How recommendations work

This describes the design shown in the mock ([mock/index.html](mock/index.html)). It is not implemented yet. Thresholds marked "assumed" are for the team and the SMEs to agree.

## 1. What a recommendation is

Every recommendation has the same six parts, so the supervisor reads each one the same way:

| Part | Example |
|---|---|
| Where and what | Village 12 · Missed children |
| What happened | 96 children were missed today, 31% of those visited |
| Evidence | 96 missed · 31% of visited · 2 days running |
| If nothing changes | These children stay unprotected for this cycle |
| Suggested next action | Revisit tomorrow morning with Team 4 (Team 4 target +96) |
| Other choices | Give the revisit to Team 2 · Leave open for tomorrow |

Each has a severity (Critical, High, Medium) and a tag: "New today" or "Came back, day N".

## 2. From data to recommendation

1. **Run.** After the day's data arrives, a run reads the aggregates for the supervisor's teams. Runs are numbered. A second run with late data keeps the decisions already made and marks what changed.
2. **Rules.** Each rule compares the day's figures with the plan and with a threshold. A rule that fires creates one recommendation with its evidence.
3. **Rank.** Every recommendation states what is at stake if nothing is done, as one number with its unit (for example "173 children short today"). The list is numbered: Critical first, then High, then Medium, and within each group the one with the most at stake first. An action that got no reply goes to the top of its group.
4. **Decision.** The supervisor taps the suggested action or another choice. A remark is optional. Medium risks can be accepted in bulk; High and Critical cannot.
5. **Effect.** The decision changes tomorrow's plan at once: a team's target, its capacity, or what it is told.
6. **Record.** The run, the rule version, the recommendation, the decision, who took it and when are all stored.

## 3. The rules

| # | Rule | Fires when | Severity | Suggested action | Data |
|---|---|---|---|---|---|
| 1 | Planned work, nothing received | A team had a target and no records arrived | Critical | Notify the team to sync | `dm_targets_base`, `dm_user_sync` |
| 2 | Missed children | Children outstanding in a village above a share of those visited | High | Revisit the next morning | `dm_missed_children_daily_by_node` |
| 3 | Coverage below plan | A team is more than 5% under its day target and the gap does not fit into its next day. Also, at lower priority, a team under 60% of its day even when the gap fits (both assumed) | High; Medium when the gap fits | Move part of its area to a team that is ahead; when the gap fits, call the team lead to find the cause | `dm_targets_base`, `dm_campaign_daily_progress` |
| 4 | Work outside the assigned area | Records fall in a village not on the team's list | High | Ask the team first, then refer for enquiry | task records by boundary |
| 5 | Refusals | Refusals cluster in one place | Medium | Send the community mobiliser | `project_task_entity` status |
| 6 | Stock count gap | Issued minus returned differs from doses recorded | Medium | Recount before the next issue | `dm_stock_reconciliation` |
| 7 | Another team working here | Records in a village come from a different supervisor's team | Medium | Agree who covers it | task records by boundary and user |
| 8 | Will not finish on time | At the pace so far the work runs past the planned end | High | Request one more day, raise targets within capacity | `dm_targets_base`, `dm_campaign_daily_progress` |
| 9 | Person with no data | One person has sent nothing for several days while the team has | High | Call or message the person | `dm_user_sync` |

Three sync states are used, because they are what the server can see: received on time, received late (after the run), nothing received.

## 4. When an action gets no reply

Actions that contact someone (notify, message, call) carry a time to check by.

1. The decided risk shows "Waiting · check by 19:00".
2. If the time passes with no reply and no new data, the risk reopens at the top, tagged "No reply · step 2", showing what was already tried.
3. The suggestion steps up: notify the team, then call the team lead, then stand the team down and share its work or raise it to the district supervisor.

In the mock the supervisor taps "No reply". In the service the next run does this itself.

## 5. Recommendations up and down

- **Down:** each decision can carry an instruction to a team ("Revisit Village 12 before 09:00"). The team lead sees the target and instructions and replies "Got it".
- **Up:** some actions go to the district supervisor or the campaign manager ("Request: one more day"). The end date changes only after they approve.
- The supervisor can add a recommendation of their own in either direction.

## 6. Tomorrow's plan

For each team: planned target, plus today's gap if it is outside the 5% buffer, minus work done ahead, plus the effect of each decision. The supervisor can then change any target, move children from one team to another, and add instructions. Each change is marked "by you".

**What each team does next.** Every team gets a short list for tomorrow, also a team with no risk. The first line is its target and the reason, for example "Reach 327 children: 210 planned and 117 not reached today." A change from a decision or from the supervisor follows in plain words ("Then hand over 47"), and after it the instructions from the decisions taken, in the order the risks are ranked. A team with no data today is told to sync before starting.

After the plan is confirmed, "Edit plan" reopens it as a new version. The old version is kept.

## 7. Plan check before it goes out

Every edit is checked at once, and "Validate plan" shows the full result on the same screen.

| Check | Result |
|---|---|
| A team's target would go below zero | Problem, blocks confirm |
| A team gets more than 1.5 times what a team can do in a day (assumed capacity about 460) | Problem, blocks confirm |
| The whole plan is more than all teams together can do | Problem, blocks confirm |
| A team is above capacity | Warning |
| A team is more than 30% away from the suggested figure (assumed) | Warning, "Unusual change" |
| Children are left out of the plan | Warning, with "Put them back" |
| More work is given to a team that sent no data | Warning |
| A critical risk has no decision | Warning |

The check also shows the most the teams can do, and a better split with an Apply button (for example "Move 73 children from Team 4 to Team 1, which has room for 112").

## 8. Guardrails

- The supervisor decides. Penalties, payment exclusions and reassignments are suggestions that need the supervisor's confirmation.
- Outputs are aggregates. People are shown by code. Household locations are not shown.
- Missing data never stops the supervisor; the plan is labelled as based on incomplete data.
- Rules and thresholds are versioned, and each recommendation records the version that produced it.
