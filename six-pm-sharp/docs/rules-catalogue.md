# Rules catalogue: what the supervisor is told, and when

For the final presentation. Rules file: [../service/rules.json](../service/rules.json), version 4. Live page: `/rules.html` on the service (the **Settings** item of the supervisor screen).

Status: **23 December 2026.** Nine rules are built and tested. The rule sets by campaign type, the on/off switch, the thresholds per campaign and the hourly alerts are built and tested on sample data. Section 5 lists rules that are **proposed, not built**. All thresholds are assumed values for the programme team to agree.

## 1. How it works

1. **A rule set is prepared for each type of campaign.** The rules file names the rules that apply to a type and any threshold that differs for it.
2. **Every prepared rule is on by default.** Nobody has to set anything up before Day 1.
3. **The supervisor switches off what does not apply, or changes a threshold,** for their campaign. The change is kept with who made it and when, applies from the next run and the next hourly check, and can be reset to the default: one rule, or all.
4. **Two moments of checking.**
   - **At the daily run** (18:00): all rules that are on. The result is the ranked list of risks with suggested actions, which becomes tomorrow's plan.
   - **Every hour** during the field day (08:00 to 18:00): the rules marked *hourly*. When one reaches its threshold the supervisor gets **one alert** with the first suggested action. It is not repeated at the next check.
5. **The supervisor decides.** A rule only suggests. Nothing is written to HCM and nothing is sent to a phone: alerts are kept in our store and shown on the screen.

## 2. Rule sets by campaign type

| Campaign type | Rules prepared | Differs from the default |
|---|---|---|
| Seasonal malaria chemoprevention (`SMC`) | all nine | nothing |
| Azithromycin mass drug administration (`AZT`) | all nine | nothing |
| Bed net distribution (`BEDNET`) | eight: no *Missed children* | stock count gap raised at 1% instead of 2% |
| Indoor residual spraying (`IRS`) | eight: no *Missed children* | refusals raised at 5% instead of 10% |
| Any other type (`DEFAULT`) | all nine | nothing |

The demo campaign (Punjab AZM 2026) is type `AZT`. The sample campaign is type `SMC`. The sets for `BEDNET` and `IRS` are assumed and have not been run on a campaign of that type.

## 3. The nine rules that are built

| # | Rule | Raised when (default threshold) | Suggested actions, first is the default | Checked |
|---|---|---|---|---|
| 1 | **Planned work, nothing received** · critical | A team had a target and no record reached the server | Notify team to sync · Call the team lead · Stand down the team and share its work · Raise to district supervisor | Daily run |
| 2 | **Missed children** · high | 20% or more of those visited in a village are missed, and at least 20 children | Revisit tomorrow with the same team · Give the revisit to another team · Leave open | Daily run |
| 3 | **Coverage below plan** · high | A team is more than 5% under its day and the gap does not fit tomorrow (capacity 1.28 × plan). Under 60% of its day it is raised at medium even when the gap fits | Move part of its area to a team that is ahead · Add a person · Keep with the team · Escalate for an extra team | Daily run |
| 4 | **Work outside the assigned area** · high | 10 or more records by a team in a village not on its list | Refer for enquiry · Accept as valid help · Suggest excluding from payment (needs confirmation) | **Hourly** and daily run |
| 5 | **Refusals** · medium | 10% or more of households refuse in one place, and at least 5 households | Send the community mobiliser · Escalate to district | **Hourly** and daily run |
| 6 | **Stock count gap** · medium | Issued minus returned differs from doses recorded by 2% or more | Recount before the next issue · Leave open | Daily run |
| 7 | **Another team working here** · medium | 10 or more records in a village from another supervisor's team | Agree with the other supervisor who covers it · Leave open | **Hourly** and daily run |
| 8 | **Will not finish on time** · high | At the pace so far the work ends one day or more late | Request one more day · Keep the end date | Daily run |
| 9 | **Person with no data** · high | One person has sent nothing for 3 days while the team has | Call the person · Send a message to sync · Ask the team lead to bring the phone · Raise to district supervisor | Daily run |

Every recommendation has the same six parts: what happened, where, the evidence (three figures), the risk if nothing is done, the suggested actions, and the rule id and version that raised it.

## 4. The hourly alert, with the refusals example

On the sample day, refusals in Village 7 build up through the day to 11 households (14%).

| Check | Households refused | Rate | Result |
|---|---|---|---|
| 10:00 | 2 | 3% | nothing |
| 14:00 | 6 | 8% | nothing: under 10% |
| 16:00 | 8 | 11% | **Alert:** "8 households refused in Village 7. Suggested: send the community mobiliser." |
| 17:00 | 9 | 13% | nothing new: the alert was already raised today |

With the threshold lowered to 5% for the campaign, the same alert is raised at 14:00. With the rule switched off, no alert is raised. The sample build-up is made up: the day's figure spread evenly over the hours.

On the shared database the hourly check counts the task records that had reached the server by that hour. It runs there and raises nothing on the demo day: see section 6.

## 5. Proposed rules, not built

These follow from the same data. None is in the rules file yet.

| Group | Rule | Raised when (proposed) | Suggested action for tomorrow |
|---|---|---|---|
| Target setting, before Day 1 | Starting target | Campaign target, days and team sizes are known | Split each team's target over the days, capped at what its staff can do; the supervisor can rearrange |
| | Target above capacity | A team's daily target is above staff × daily rate | Move part of its area or add a person before Day 1 |
| | Day 1 reset | Most teams end Day 1 under 70% or over 120% of plan | Re-split the remaining target on the Day 1 rate: the plan was wrong, not the teams |
| Progress | Team ahead of plan | Over 115% of its day for two days | Offer it work from a team that is behind |
| | Falling pace | A team's daily count drops two days running | Call the team lead before changing the target |
| Stock | Stock not returned | Fewer doses used than issued, and nothing returned | Return or declare the balance at the morning issue |
| | High returns | Over 30% of the issue comes back | Cut tomorrow's issue to target plus a buffer; check coverage |
| | Will run short | Stock on hand is under tomorrow's target plus 10% | Request a top-up tonight, or move stock from a team with surplus |
| | Wastage | Doses used exceed children reached by more than 5% | Ask the team lead for the reason |
| Data | Late sync | Over 20% of a team's records arrive after the run | Ask the team to sync at midday and before leaving the field |

## 6. What was checked, and what was not

- **Checked:** 134 unit tests pass, 17 of them for this part: sets by type, on/off, thresholds, reset, refused values, the alert raised once at the threshold, the API. The rules page was driven in a browser on sample data at desktop and phone width with no page errors: switch a rule off, change a threshold, run the hourly check, run the day again, reset.
- **Checked on the shared database** (read-only, run locally, Day 2 of the demo campaign): the campaign gets the `AZT` set with nine rules on; the hourly check runs as of 14:00 and 18:00 and raises no alert, because that ward has no refusal cluster and no out-of-area records on that day; with *Coverage below plan* switched off the run raises one risk instead of three, and three again after a reset.
- **Not checked:** the rules page in a browser on the shared database, and anything on the deployed service. No real alert has been seen. The background hourly timer (`HOURLY_CHECK=1`) is not tested; on the screen the check is started by hand for a chosen hour.
- **Not built:** an alert does not appear on the main supervisor screen, only on the rules page. Stock and out-of-area figures on the shared database come from daily views and are not cut to the hour.

## 7. API

| Call | What it does |
|---|---|
| `GET /api/rules/config` | The rules prepared for this campaign's type, each with on/off, default and current thresholds |
| `PUT /api/rules/config/{rule}` | `{"enabled": false}` or `{"thresholds": {"refusal_rate": 0.05}}` for this campaign |
| `POST /api/rules/config/reset` | Back to the default: `{"rule": "refusals"}` for one, `{}` for all |
| `POST /api/days/{day}/check` | The hourly check as of `{"hour": 14}`; returns the new alerts and all of today's |
| `GET /api/days/{day}/alerts` · `POST /api/days/{day}/alerts/seen` | Today's alerts; mark them as seen |
