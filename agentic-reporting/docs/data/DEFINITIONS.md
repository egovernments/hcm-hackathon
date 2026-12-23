# How each number is counted

What every number means, which limits we use and where they come from, what the tables hold, and what is planted in our made-up campaigns. **All data in this repository is made up:** places, codes, people and results.

One meaning per name, and the formula always beside the number: "coverage" is easily used for several different things. The working list of all 225 measures, with formulas, is `app/catalogue/catalogue.json`; the calculation is in `app/packs/campaign/pack.yaml`.

"Official" below means taken from [DIGIT's public dashboard settings](https://github.com/egovernments/health-campaign-config/blob/ac324e16c69159a58f02701bd7bc472284981f79/egov-dss-dashboards/dashboard-analytics/ChartApiConfig.json). "Expert" means our campaign expert said so. **Ours** means we chose it: ask a campaign expert before real use.

## The words

| Word | Meaning |
|---|---|
| Record | One visit row, whatever the result. Bed nets: one per household. SMC (seasonal malaria medicine): one per child per cycle, or per dose |
| Treated | SMC: a child given medicine. Bed nets: a household given nets. Visit result `ADMINISTRATION_SUCCESS`. **Duplicates are included**; "Treated, without duplicates" is beside it |
| Target | The number the campaign aims to reach, from the plan |
| Day's target; target so far | Target ÷ campaign days; that × days gone. DIGIT rounds the day's target down, so many small areas lose a little each |
| Whole campaign's target | The target for all days together. For SMC, one whole cycle (a monthly round) |

## Coverage: SMC and bed nets differ

| | SMC (medicine for children, monthly) | Bed nets (once) |
|---|---|---|
| Who is counted | Children of 3 to 59 months | Households, then their members |
| Compared with | The cycle's target | The target so far, while running |
| Main figure | **Target achievement** = treated ÷ target | **Net coverage** = nets given ÷ target nets |
| Reached at all | **Population coverage** = records ÷ target | **Household coverage** = visited households ÷ target households |
| Beside it | **Treatment coverage** = treated ÷ records | **People covered** = members of households given nets ÷ target population |
| Products | SPAQ 1 for 3 to 11 months, SPAQ 2 for 12 to 59 months | One net per 1.8 people. Official: at most 3 per household. Our made-up data rounds up and goes to 5 |
| Adding up | Never add children across cycles: the same child returns | Can be added across days |

**"Coverage so far" alone is not allowed.** Print one of these two names.

| Name to print | Formula | Example: Day 1 of 4 |
|---|---|---|
| **Coverage of the day's target** (`coverage_of_day_target`) | treated that day ÷ that day's target | 81.5% of 24,600 |
| **Coverage of the whole campaign's target so far** (`coverage_of_whole_target_so_far`) | treated from Day 01 to this day ÷ target for all days | 20.4% |

- Day 01 to Day N gives a third number, treated ÷ target so far. Don't show it under either name.
- **"Population coverage" clashes.** For SMC it is records ÷ target, treated or not; for bed nets people say it for people in covered households. Never put the two in one chart, and never add SMC and bed nets together.
- **Only facilities with a target count in a percentage of target**, above and below the line. The rest is `treated_without_target`. A place with a target and no records stays below the line; `target_without_records` says how much that is. Show both beside the percentage.
- **Coverage where started** leaves out places that are postponed, not started or starting later, in both parts. A place without login information stays in.
- **Over 100%** usually means a low target or duplicates. Show it; don't cap it.
- **DIGIT's own dashboard** counts SMC children as distinct enrolments with a successful result. For nets it adds up quantities, and some of its charts keep only delivered lines while others don't, so two official charts can disagree.

### No records is not 0%

- A place with a target but no visit records has no coverage of its own. Show "No records", never 0%, and never say that it fell. A real 0% is a place with records but no treatments.
- Its target still counts in every area above it, as not reached. Check syncs before blaming the area.
- The data service answers with nothing, not 0, for `target_achievement`, `target_achievement_once`, `population_coverage`, `coverage_of_day_target`, `coverage_where_started`, `net_coverage`, `household_coverage`, `people_coverage` and `achievement_cycle_1` to `_3`.
- **Still 0 without records:** `coverage_of_whole_target_so_far` and `net_coverage_of_whole_target_so_far`. Ask for `records` in the same question: empty or 0 means no records.
- `achievement_change` and the `dropoff_…` measures are empty if either cycle has no records; `full_course_rate` if any cycle has none. Say "No records in Cycle 3", never a loss.
- An empty share has two possible reasons, no records or no target. Ask for `records` and `target` to say which. The answer's own `count` counts table rows, not visits.

**Why a place has no records** (`app/catalogue/place-state.mjs`, for every screen and message). The rule is our expert's: a login from a place means the campaign has started there. States: started, no data synced yet · postponed · not started yet, as far as we can tell · starts later (ours) · reason unknown. Without login information we never say "not started". Never say how many people signed in where fewer than 5 are assigned.

## Status of an area

| Status | Rule |
|---|---|
| Not reported | No records |
| Low activity | Fewer than 10 records |
| No target | Records, but no target |
| Low | Under 70%. A setting |
| Moderate | 70% to under 95% |
| High | 95% or more. **Ours**: agree it with the campaign |

Check in this order; the first that fits wins. SMC uses treated ÷ target, bed nets use nets ÷ target nets. The three limits are in `report_setting` (`app/sql/facts.sql`); the report writer has its own copy in `platform/writer/writer/checkers/recompute.py` and `find.py`, so change them together.

**Area needs a look (ours):** a ward is worse than its whole campaign by at least 3 standard errors **and** 10 points, with 30 or more households or visits. Checked for households not visited, visits refused and visits without success (`app/sql/area-checks.sql`). Smaller wards say "Too few to judge".

**The problem log** (`app/sql/issues.sql`) uses fixed rules, no AI, and all its limits are ours: coverage fell by 10 points or more from the first to the last cycle · over 105% of target · 10% or more duplicates in a facility on a day with 30 or more records · half of the nets or more without a scanned code · a facility at zero stock on any day. "Known on" is when a rule could first see the problem; the finding's own numbers describe the whole cycle.

## Everything else

| Measure | Formula | Notes |
|---|---|---|
| Successful, refused visits | visits with that result ÷ all visits | Per visit, not per child. Show the count too |
| Never visited; never treated | enrolled households with no visit in any cycle ÷ enrolled households; the same for children not treated | Misses people who were never registered. Don't say "zero-dose": it has a strict meaning in vaccination |
| Drop-off | treated in one cycle and not in the later one ÷ treated in the first | Needs the same child ID across cycles |
| Stock left | received + returned in − sent − used − returned out − lost or damaged | Per store and product |
| Stock does not add up | counted differs from expected by more than 5% of the stock handled (**ours**) | A gap may be a late sync, not a loss |
| Sync rate | days with a sync ÷ (distributors × campaign days) | Someone who did no work also counts as not synced |
| Synced by 17:00, by end of day | phones with a sync by then ÷ phones expected | Never "synced" alone: say which, with the count and the number expected |
| Stopped syncing | no sync for 3 campaign days or more (**ours**) | "Low sync" is under half the days (**ours**) |
| Sync delay | time arrived − time recorded | Median: one lost phone distorts an average |
| Duplicates | records after the first for the same person or household and cycle | Shown apart. Say whether coverage includes them |
| Days of stock left | stock left ÷ average used per day, over the last 3 days (**ours**) | Not in our data. "Not known" when nothing was used |
| Attendance; referral completion | staff present ÷ enrolled, per day; referrals seen at a facility ÷ referrals | Not in our data. DIGIT counts exit marks; referral codes may be blank |

### Procedure checks

**A result is a reason to ask, never proof.** One row is one distributor in one cycle (a round), without duplicates, by the phone's clock. All limits are in `app/sql/procedure-settings.sql`; change them there and rebuild.

| Check | Limit | Source |
|---|---|---|
| Not possible live | More than 3 records in any 60 seconds, even once | Expert |
| Too fast, worth checking | Exactly 3 in 60 seconds, on 2 occasions or more in the round | 3 expert; 2 occasions **ours**, not answered yet |
| Crowded spot | More than 3 records within 5 m; where GPS is worse than 5 m, read the 10 m figure | Expert |
| Possible shared handover point | Half of the located records on one spot, on 3 days or more. Otherwise location gives a note at most | Ours |
| No location; outside working hours | 20% of the records or more. Working hours are 07:00 to 17:00 | Hours expert; 20% ours |
| Too few to judge on shares | Under 10 records | Ours |

## Always

- Percentages for a bigger area are total ÷ total, never the average of the smaller areas. An average per day divides by campaign days: SMC has idle weeks.
- State the dates, "data up to", and the clock. We use the time of the work, not of its arrival; the two can fall on different days.
- A written conclusion must pass the rules in `platform/writer/claims/src/claims/claims.ts` before it is sent.

### Place names

- **One place, one name.** Match by code. With no code, compare names without capitals, accents, punctuation or extra spaces, inside the area above. Add the variants together before working out percentages, and show the official spelling.
- A different spelling ("Ogu") is only a suggestion to a person, never merged automatically. Two places in different districts can share a name: show the district.
- **Never "Unknown" alone.** Say "Place not recorded: 120 records did not say where they were made. They count in the total but in no area." That row has no target and is never the best or worst area. `app/catalogue/validate.mjs` fails on a bare "Unknown" and on two spellings of one place.

## What partners may see

`platform/access/policy.yaml` decides; `app/packs/campaign/visibility.json` is generated from it with `node scripts/make-visibility.mjs packs/campaign`. A key the policy doesn't know is hidden. Some held-back figures can still be worked out from the ones shown: see [PRIVACY.md](../../PRIVACY.md).

- **Yes:** coverage and targets, records, treated, not treated, products given, and reasons such as absent, refused or migrated, as totals for the levels the policy allows.
- **No:** duplicates, missing or wrong fields, sync, anything per staff member, stock that was lost or doesn't add up, side effects, and records of a single home.
- **Small groups:** "1 death in this community" can identify a family. Say "Not shown to partners", with no number and no reason beside it.

## The tables, in short

Our made-up tables copy the shape of [DIGIT's public health services](https://github.com/egovernments/health-campaign-services/tree/7176989a28ae3932fbcd22562e2e7a22ab6754e7). A campaign (`project`) is split into areas. Teams register households and people, enrol them, and visit them.

| Table | One row is | Links |
|---|---|---|
| `project`, `project_target` | A campaign or its share in one place; a target | `parent`; `projectid`, `beneficiarytype` |
| `household`, `household_member`, `individual` | A household; a person in it; a person | `householdid`, `individualid`. Names and phones are personal data |
| `project_beneficiary` | An enrolment | `beneficiaryid` is a household for bed nets and a person for SMC |
| `project_task`, `task_resource` | A visit; a product line on it | `projectbeneficiaryid`; `taskid` |
| `stock`, `stock_reconciliation_log` | One side of a movement; a count | `senderid` and `receiverid` can be a facility or a person |
| `side_effect`, `referral`, `hf_referral` | A report; a person sent on; that person seen | `taskid`; `referralcode`, may be blank |

Our reporting tables start with `fact_` (`app/sql/facts.sql`). Traps in real data, each handled there or to be handled when real data is loaded:

- **Two clocks.** `clientcreatedtime` is when the work was done, `createdtime` when it arrived, both in UTC milliseconds. Use the first and convert to the campaign's time zone before cutting into days.
- **Counting twice.** Joining visits to items or households to members repeats rows. Targets repeat at each place level, so add up one level only. A stock transfer has two rows: take one store's view.
- **Rows that shouldn't count.** Deleted rows stay with `isdeleted = true`: filter every table in a join. The database declares almost no foreign keys: count rows that link to nothing. Records made offline link by `…clientreferenceid`; the server `id` can be empty.
- **No sync table.** DIGIT works out who synced from what arrived, so a person who did nothing and a phone that never synced look the same.
- **ClickHouse.** `ReplacingMergeTree` keeps old versions until it merges: count with `FINAL`. In flattened tables, find what one row is before adding up. In DIGIT's visit index one document is one product line, not one visit.
- **Ids can show the order of visits.** Never show an id where the time is hidden, and keep a real source's random ids.
- **Free text** (checklist answers, comments, `additionaldetails`) can hold names. Never show it raw. Work out age on the visit date, not today.

## The made-up campaigns

Version `demo-1`, frozen. Coordinates are a random scatter, not a real country; people are codes such as `CDD-0412`. **"Now" is `2026-09-01T00:00:00Z` and the data ends on 31 August 2026.** Always send `now`, or the last days look empty. For the last day use Day 05 of Cycle 3 or `{"last":"1d"}`; `{"period":"day"}` is empty. The clock is UTC. Ask many questions in one call with `POST http://127.0.0.1:8510/api/campaign/query`: up to 40 named queries, each with its own answer or refusal.

| | SMC 2026 | Bed nets 2026 |
|---|---|---|
| Rounds | From 2 July, 30 July and 27 August, 5 days each | 22 to 31 August, 10 days |
| Treated | 44,287 / 43,643 / 40,629 children | 21,006 households, 68,205 nets |
| Target | 49,680 children a cycle | 23,730 households, 71,190 nets |
| Achievement | 88% / 87% / 81%; 85.2% overall | 89% of households, 96% of nets |

It has 15 LGAs or districts, 60 wards, 135 facilities, 1,086 distributor codes and 161,742 visit records, 597 of them repeats. `app/scripts/check-stories.mjs` runs in every build and fails if a planted story can't be found or a clean area is flagged; `app/scripts/test-coverage.mjs` tests the coverage rules at every place level.

| Planted | Where | What to see |
|---|---|---|
| Behind target | LGA Dovavimi | Low on every day of Cycle 3, worse each cycle |
| Refusals | Ward Bruagale | Refusal rate far above other wards |
| Stock-out | Galeridor Primary Health Centre | Out of stock from Day 02 of Cycle 3; coverage 86%, 86%, 39%. Its ward Belozu is flagged as a result |
| Team stopped syncing | TEAM-037, Wexunarno Health Post | Silent from Day 03 of Cycle 3, known on Day 05 |
| Over target | Kraolugale Primary Health Centre | 138%, 135%, 130% |
| Duplicates | Velunatte Clinic, 2 August | A burst of repeated records |
| Not reported | Fliezu Primary Health Centre, Cycle 3 | Target 550, no records: 6 communities not started, 2 (Tovidor, Mavunalla) postponed to 5 September |
| Low activity | Kraarazu Clinic | Fewer than 10 records; 4 communities started without data. One more each at Dovuxa and Lumugale |
| No target | Triumbo Health Post | 1,577 treated without a target. With them LGA Kraitte would show 99.5%; right is 88.1%, Moderate |
| Net codes not scanned; stock does not add up | Umbunami Clinic; Dreeritte Primary Health Centre | Codes typed in or missing; counted differs from expected |
| Never synced | CDD-0351, CDD-0360 | Expected, but nothing arrived |
| Not possible live | TEAM-039 (Dovoluka Clinic), TEAM-075 (Pluarami Health Post) | Bursts; a batch typed in later. "Three in a minute, twice" also marks 67 of 2,608 rounds, some of them ordinary |
| Other procedure checks | TEAM-207 (Ravavek), TEAM-095 (Velunaka), TEAM-139 (Griolurno) | Shared handover point; no location; evening work |
| Innocent lookalikes, a note at most | CDD-0011 and CDD-0111 (nomadic camps), CDD-0026 and CDD-0173 (seven children), CDD-0039 (synced late) | Must not be flagged |

- **Coverage where started**, SMC: 85.5% overall against 85.2%; Cycle 3 81.6% against 80.7%. Logins and moved dates are made up too.
- **Bed nets 2025** (`fact_past_day`) has coverage only, for five districts. Dreador, Tovaranda and Yarerisho did better in 2026, Pluaka and Quoirno worse. Quoirno had a smaller target; Tovaranda had 8 days and 45 field users, not 10 and 60. Compare with `app/catalogue/compare-years.mjs`: same campaign day, same definition.
- **Limits:** no attendance, complaints, supervision visits, referral completion or days of stock. States and next steps of problems come from rules; nobody typed them. A model trained on this data would prove nothing.

### Rebuild the data

```sh
cd app && node scripts/build-data.mjs                 # writes data/reporting.new.duckdb and runs every check; THREADS=2 on a busy machine
```

The same code and seed give the same data. `scripts/lib/fingerprints.json` holds a hash per area, and a build that moves an area names it. If that is meant, raise `VERSION` in `scripts/lib/version.mjs` and add `--accept`.
