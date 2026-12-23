# How each number is counted

One meaning per name. Always print the formula beside the number: today's reports use "coverage" for several different things.

**Checked against:** [DIGIT's public dashboard settings](https://github.com/egovernments/health-campaign-config/blob/ac324e16c69159a58f02701bd7bc472284981f79/egov-dss-dashboards/dashboard-analytics/ChartApiConfig.json) (`ChartApiConfig.json`). Items marked **ours** are our choice: ask a campaign expert.

## The words

| Word | Meaning |
|---|---|
| Record | One visit row, whatever the result. Bed nets: one per household. SMC: one per child per cycle, or per dose |
| Treated | SMC: a child given medicine. Bed nets: a household given nets. Visit result `ADMINISTRATION_SUCCESS`. **Our data counts every record, duplicates included**, as today's field reports do; "Treated, without duplicates" is beside it |
| Covered | A household, or its members, that got nets |
| Enrolled | On the campaign's list. May not have been visited |
| Target | The number the campaign aims to reach, from the plan |
| Day's target | The target for one campaign day: target ÷ campaign days |
| Target so far | Target ÷ campaign days × days gone |
| Whole campaign's target | The target for all days together. For SMC, one whole cycle |
| Cycle | One monthly SMC round. Bed-net campaigns have none |

## Coverage: SMC and bed nets differ

| | SMC (medicine for children, monthly) | Bed nets (once) |
|---|---|---|
| Who is counted | Children of 3 to 59 months | Households, then their members |
| Compared with | The cycle's target | The **target so far**, while running |
| Main figure | **Target achievement** = treated ÷ target | **Net coverage** = nets given ÷ target nets |
| Reached at all | **Population coverage** = records ÷ target | **Household coverage** = visited households ÷ target households |
| Quality of visits | **Treatment coverage** = treated ÷ records | **Population covered** = members of households given nets ÷ target population |
| Products | SPAQ1 for 3 to 11 months, SPAQ2 for 12 to 59 months | Nets. DIGIT's public settings use one net per 1.8 people, at most 3 per household. The campaign's own rule may differ |
| Adding up | Never add cycles together: the same child returns | Can be added across days |

### Two coverages, never one label

"Coverage so far" alone is not allowed. The two are easy to mix up.

| Name to print | Formula | Example: Day 1 of 4 |
|---|---|---|
| **Coverage of the day's target** | treated that day ÷ that day's target | 81.5% of 24,600 |
| **Coverage of the whole campaign's target so far** | treated from Day 01 to this day ÷ target for all days | 20.4% |

- They agree with each other: 81.5% of one day out of four is 20.4% of the whole. Neither passed its target.
- Today the first is Target achievement with one campaign day chosen. The second is **not connected yet**: choosing days also shrinks the target.
- Choosing Day 01 to Day N gives a third number, treated so far ÷ **target so far**. Don't show it under either name.

### No records is not 0%

- **No records:** a place with a target but no visit records in the chosen dates has no coverage of its own. Show "No records", never 0%, and never say that it fell to 0%.
- **Its target still counts** in the totals above it.
- **A real 0%:** a place that has records but no treatments.
- **What the data service answers** (8510 and 8535, since 22 December 2026, 16:12 CET): nothing, not 0, for these eight shares when there are no visit records: `target_achievement`, `target_achievement_once`, `population_coverage`, `coverage_of_day_target`, `coverage_where_started`, `net_coverage`, `household_coverage` and `people_coverage`. A real 0% is still 0.
- **Still 0% without records:** `achievement_cycle_1`, `achievement_cycle_2`, `achievement_cycle_3`, `coverage_of_whole_target_so_far` and `net_coverage_of_whole_target_so_far`. For these, ask for `records` in the same question: empty or 0 means no records.
- **Cycle comparisons still treat no records as 0:** for Fliezu, drop-off from Cycle 2 to 3 answers 100%, and `achievement_change` answers a fall of 93.3 points. Show "No records in Cycle 3" instead.
- **An empty share has two possible reasons:** no records, or no target. Ask for `records` and `target` to say which. Don't use the answer's own `count` for this: it counts table rows, not visits.
- **Example:** Fliezu Primary Health Centre, SMC 2026, Cycle 3 has a target of 550 and no records. `target_achievement` and `records` are both empty. National coverage for Cycle 3 is 80.73%, with that target counted.

### Other notes

- **"Population coverage" clashes.** For SMC it means records ÷ target, treated or not. For bed nets it means people in covered households. Never put the two in one chart.
- **DIGIT's own dashboard** counts SMC children treated as distinct enrolments with a successful result, over the individual target. For nets it adds up the quantity on household visits, over the product target. Some of its net charts keep only delivered lines and others don't, so two official charts can disagree.
- **DIGIT's daily target** is the target ÷ campaign length, rounded down ([code](https://github.com/egovernments/health-campaign-services/blob/6540137ca853ef58f8daef6c26f738fbd4b86a13/health-services/transformer/src/main/java/org/egov/transformer/transformationservice/ProjectTransformationService.java)). Many small areas lose a little each.
- **After the campaign**, use the full target for both. The target so far equals it by then.
- **Do not add SMC and bed nets together.** One target counts children, the other households.
- **Check syncs before blaming an area.** A facility whose phones never synced has no coverage to show, but the data service still answers 100% drop-off for it. That is not a result: see [No records is not 0%](#no-records-is-not-0).
- **Average per day:** divide by campaign days, not calendar days. SMC has idle weeks between cycles.
- **Over 100%** usually means a low target or duplicates. Show it; don't cap it.

## Status of an area

| Status | Rule |
|---|---|
| Not reported | No records |
| Low activity | Fewer than 10 records |
| No target | Records, but no target |
| Low | Under 70%. A setting |
| Moderate | 70% to under 95% |
| High | 95% or more. **Ours**: agree it with the campaign |

Check in this order; the first that fits wins.

## Place names

- **One place, one name.** Match places by their code. With no code, compare names without capitals, accents, punctuation or extra spaces, inside the area above.
- Show the name as the official place list spells it, and add the variants' numbers together **before** working out percentages.
- Two places in different districts can share a name. Keep them apart and show the district.
- A different spelling ("Ogu") is only a suggestion to a person. Never merge it automatically.
- **Never show "Unknown" alone.** Say: "Place not recorded: 120 records did not say where they were made. They count in the total but in no area." (120 is an example.)
- That row has no target, so it has no coverage and is never the best or worst area.
- `validate.mjs` fails if two spellings of one state, LGA, ward, facility or community appear, or a bare "Unknown".

## Everything else

| Measure | Formula | Notes |
|---|---|---|
| Successful visits | visits with success ÷ all visits | Per visit, not per child |
| Refused visits | visits refused ÷ all visits | Real reports give the count: show both |
| Never visited | enrolled households with no visit in any cycle ÷ enrolled households | Misses people who were never registered |
| Never treated | children treated in no cycle ÷ children enrolled | "Zero-dose" has a strict meaning in vaccination, so don't use it for SMC |
| Drop-off | treated in one cycle and not in the later one ÷ treated in the first | Needs the same child ID across cycles |
| Redose | visits marked as a second dose after vomiting | Uses extra stock |
| Referral completion | referrals seen at a facility ÷ referrals | Matched by referral code, which may be blank |
| Stock left | received + returned in − sent − used − returned out − lost or damaged | Per store and product |
| Days of stock left | stock left ÷ average used per day | Average over the last 3 days (**ours**). Say "not known" when nothing was used |
| Stock gap | counted − expected | "Does not add up" is more than 5% of the stock handled (**ours**). A gap may be a late sync, not a loss |
| Sync rate | days with a sync ÷ (distributors × campaign days) | Over several days. Someone who did no work also counts as not synced |
| **Synced by 17:00** | phones with a sync by 17:00 that day ÷ phones expected | **Not connected yet**: needs the time of each sync |
| **Synced by end of day** | phones with a sync by midnight that day ÷ phones expected | Sync rate with one campaign day chosen |
| Sync delay | time arrived − time recorded | Use the median: one lost phone distorts an average |
| Attendance | staff marked present ÷ staff enrolled, per day | DIGIT counts exit marks |
| Duplicates | records of a child or household already treated in that cycle, or the same result entered again on the same day | Shown apart. Say whether coverage includes them. A second visit after "absent" or "refused" isn't a duplicate. **Known limit:** if there are two real visits on one day with the same result, the second is marked as a duplicate |
| Not treated | visits that ended without giving anything | Visits, not children: a child treated on a later visit still counts here for the earlier one |
| Area needs a look | worse than its campaign by 3 standard errors **and** 10 points, with 30 or more records | **Ours** |

## Always

- "Synced" alone is not allowed for one day: say by 17:00 or by end of day, with the count and the number expected.
- Percentages for a bigger area are total ÷ total, never the average of the smaller areas.
- State the dates, "data up to", and which clock was used. We use the time of the work, not of its arrival.
- `createdtime` on the server and the phone's own time can fall on different days.

## What partners may see

`partnerSafe` in the catalogue. See `docs/ux/ROLES.md`.

- **Yes:** coverage and targets, records, treated, not treated, products given, and reasons such as absent, refused or migrated, as totals for a facility or larger.
- **No:** duplicates, missing or wrong fields, sync, anything per staff member, stock lost or that doesn't add up, and records of a single home.
- **Still to decide:** refusals and deaths are partner columns today, but `ROLES.md` wants a decision on refusals. Side effects are "no" until someone decides.
