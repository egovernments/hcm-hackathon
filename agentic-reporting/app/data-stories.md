# The made-up campaigns, and what is planted in them

Everything here is **synthetic**. Places, codes and numbers are invented; coordinates are a random scatter, not a real country.
People appear only as counts or codes such as `CDD-0412`. No real person, place or campaign is described.

- **Version** `demo-1`, frozen for the demo. The app shows it in the pack's description, at the foot of each lenspack board and as the dimension `data_version`.
- **Now** is `2026-09-01T00:00:00Z`. The data ends just before it, on 31 August 2026. Always send `now`, or the last days look empty.
- For the last day use campaign day 05 of Cycle 3, or `{"last":"1d"}`. `{"period":"day"}` means 1 September, which is empty.
- The made-up country is on UTC. A real deployment must set its own time zone before using the working-hours check.

## What is in it

| | SMC 2026 (malaria medicine) | Bed nets 2026 (ITN) |
|---|---|---|
| Rounds | Cycle 1 from 2 July, Cycle 2 from 30 July, Cycle 3 from 27 August; 5 days each | Single round, 22 to 31 August; 10 days |
| Treated | 44,287 / 43,643 / 40,629 children | 21,006 households, 68,205 nets |
| Target | 49,680 children a cycle | 23,730 households, 71,190 nets |
| Achievement | 88% / 87% / 81% (85% overall) | 89% of households, 96% of nets |

15 LGAs or districts, 60 wards, 135 facilities, 1,086 distributor codes, 161,742 visit records before the 597 repeats are removed.

- `treated`, `target` and coverage count children in SMC and households in bed nets. Do not add the two campaigns together.
- **Only facilities with a target count in a percentage of target**, in the top and the bottom. The rest is `treated_without_target`:
  1,577 children, all at Triumbo Health Post. With them, Kraitte would show 99.5% (High); without them it is 88.1% (Moderate).
- **A place with a target and no records stays in the bottom.** `target_without_records` says how much of the target that is: 915 children in SMC.
- Show both beside the percentage. `scripts/test-coverage.mjs` tests both cases at state, LGA, ward and facility level.
- SMC repeats its target each cycle. Choose one cycle, or read the three side by side.
- The keys `state` and `lga` hold each campaign's own levels. Label them State and LGA, County and District, or the country's own names.
- Bands: Low under 70%, Moderate from 70%, High from 95%. Under 10 records is "Low activity". These are in `report_setting`.
- `*_so_far` and `*_whole*` are for one cycle and one chosen day: from Day 01 to that day, against the target for all days.

## Planted stories

`scripts/check-stories.mjs` runs inside every build. It fails the build if a story can't be found, or if a clean area is
flagged by the area checks. The speed rule may mark some ordinary teams: see the procedure checks below.

| Story | Where | What to see |
|---|---|---|
| Behind target | LGA Dovavimi | Low on every day of Cycle 3 |
| Refusals | Ward Bruagale | Refusal rate far above other wards |
| Stock-out | Galeridor Primary Health Centre | Out of stock from Day 02 of Cycle 3; coverage 86%, 86%, then 39%. Ward Belozu is flagged as a result |
| Team stopped syncing | TEAM-037, Wexunarno Health Post | Silent from Day 03 of Cycle 3; known on Day 05 |
| Over target | Kraolugale Primary Health Centre | 138%, 135%, 130%: the target is probably too small |
| Duplicates | Velunatte Clinic, 2 August | A burst of repeated records |
| Not reported | Fliezu Primary Health Centre | No records |
| Low activity | Kraarazu Clinic | Fewer than 10 records |
| No target | Triumbo Health Post | Records but no target |
| Net codes not scanned | Umbunami Clinic | Codes typed in or missing |
| Stock does not add up | Dreeritte Primary Health Centre | Sent and received differ |
| Never synced | CDD-0351, CDD-0360 | Expected, but nothing arrived |

## Procedure checks (the SOP anomaly report)

A result is **a reason to ask, never proof** of wrongdoing. Limits are in `sql/procedure-settings.sql`.

| Planted team | What they do | Expected result |
|---|---|---|
| TEAM-039, Dovoluka Clinic (CDD-0082, 0083, 0625, 0626) | Records rushed in bursts | Not possible live |
| TEAM-075, Pluarami Health Post (CDD-0154, 0155, 0697, 0698) | Records typed in as a batch | Not possible live |
| TEAM-207, Ravavek Primary Health Centre (CDD-0416, 0417, 0959, 0960) | Households called to one spot, bed nets | Possible shared handover point |
| TEAM-095, Velunaka Clinic (CDD-0191, 0192, 0734, 0735) | GPS off | No location |
| TEAM-139, Griolurno Health Post (CDD-0275, 0276, 0818, 0819) | Records entered in the evening | Outside working hours |

Innocent lookalikes, which get at most a note about their location or late sync: nomadic camps (for example CDD-0011, CDD-0111), families with seven children
(CDD-0026, CDD-0173), and CDD-0039, who worked normally but synced only on the last day.

- One row is one distributor in one cycle, because the same children return each cycle. Repeated records are left out.
- More than 3 records in any 60 seconds is "not possible live", even once. Exactly 3 is "worth checking" only from the second occasion in the
  same round. That is our own setting until the campaign expert answers; both limits are in `sql/procedure-settings.sql`. The count is in
  `sop_fast_times` either way. Phone clock, never sync time.
- Three in a minute on two occasions or more marks 67 of the 2,608 distributor rounds, some of them ordinary; another 492 had it once and are only counted.
- 5 m percentage = most records within 5 m ÷ records with a location. Where GPS accuracy is worse than 5 m, read the 10 m figure.
- Working hours are 07:00 to 17:00. Location alone gives at most a note, unless half the records share one spot on 3 days or more.
- `sop_coordinates` lists exact places. It is internal and off by default.

## What is not in it

Attendance, complaints, supervision visits, referral completion and days of stock left are not in this data. An issue's state at the end
and its next step come from fixed rules; nobody typed them. "Known on" is when a rule could first see the issue, but the
finding's own words and numbers describe the whole cycle.

## Asking many questions at once

`POST http://127.0.0.1:8510/api/campaign/query`, up to 40 named queries. Each answers with `data` or its own refusal.

```json
{"now": "2026-09-01T00:00:00Z",
 "queries": {
  "coverage": {"kind": "breakdown", "dimension": "lga", "measure": "target_achievement", "limit": 50,
               "filters": [{"dimension": "campaign", "op": "eq", "value": "SMC 2026"}, {"dimension": "cycle", "op": "eq", "value": "Cycle 3"}]},
  "issues": {"kind": "rows", "entity": "issues", "columns": ["issue_place", "issue_theme", "issue_known_day"], "limit": 50}}}
```

- Answers are in `results.<name>`. Use this rather than `/export`, which runs one at a time per person.
- In a CSV export the last column, "Records", is the number of source rows behind the line, not visit records.
- `issues` can be filtered by `campaign_day`: it means the day the issue became known.
- Adding `"compute": {"steps": [{"op": "peers", "minCount": 30, "minDiff": 0.05}]}` to a breakdown compares each place with the others.
  On SMC refusal rate by LGA it marks Kelodor high. It complements the area checks; it does not replace them.

## Rebuild and swap

```sh
node scripts/build-data.mjs                    # writes data/reporting.new.duckdb and runs every check; THREADS=2 on a busy machine
scripts/release.sh FOLDER --live --go FILE BRANCH   # puts the commits of BRANCH and the data file live; needs the go in FOLDER/data/GO
scripts/release.sh FOLDER --live --back             # undo: a git revert and the data file from before
```

The same code and seed give the same data. `scripts/lib/fingerprints.json` holds a hash of the raw records, targets, syncs and stock
per area. A build that moves an area fails and names it. If a move is meant, raise `VERSION` in `scripts/lib/version.mjs` and add `--accept`.
`--copy UNIT URL` instead of `--live` rehearses on a copy; the head of the script says how. Work in a temporary checkout (`git worktree add`), never in the live folder. `scripts/data.json` holds the md5 of the data file the commits
belong to (`to`) and of the one they follow (`from`); `release.sh` refuses any other file. `data/released` exists until a release is confirmed.
`issue_finding_own` and `check_reason_own` are the notes without the whole campaign's figure, for people who see one area only.
 `packs/campaign/visibility.json` says which keys partners may see. It is generated from `platform/access/policy.yaml`, which decides:
`node scripts/make-visibility.mjs packs/campaign`. A key the policy doesn't know is hidden.

## The additions (columns and one table; no earlier figure changes)
- **Has the campaign started?** `fact_sync_cycle` has `start_date`, `start_moved_to`, `first_login`, `logins_known` and `place_state` per community and cycle. The logins and moved dates are made up. The rule is in `catalogue/place-state.mjs`, for every screen and message. In SMC cycle 3, 14 communities have a target and no records:

| State | Where |
|---|---|
| Started, no data synced yet | Kraarazu Clinic (4), Dovuxa and Lumugale Primary Health Centres (1 each) |
| Not started yet, as far as we can tell | Fliezu Primary Health Centre (6) |
| Postponed to 5 September | Fliezu Primary Health Centre: Tovidor and Mavunalla |

- **Coverage where started** leaves out places that are postponed or not started, in both parts. National SMC: 85.2% overall, 85.5% where started; cycle 3: 80.7% and 81.6%. A place without login information stays in.
- **Bed nets 2025** (`fact_past_day`) is made up, coverage only, in a table of its own. Quoirno had a smaller target. Tovaranda was planned for 8 days and 45 field users, not 10 and 60. Dreador, Tovaranda and Yarerisho did better in 2026, Pluaka and Quoirno worse. Compare with `catalogue/compare-years.mjs`: same campaign day, same definition.
- **Field users assigned** are the distributors on the list of a place. **Field users who sent records** are fewer: 754 of 768 in cycle 3.
- **Share of rounds worth checking** per facility is on `fact_facility_cycle`. A facility has about eight rounds in a cycle, so it says where to look first, no more.

Released on 22 December. `scripts/rollback-addition.sh` belongs to it and goes once the next release is confirmed.
