# Campaign choice and team mapping

Plan row: **W1-02** ([plan.md](plan.md) §3.1). Settles concerns C1 and C2 in [spec.md](spec.md).

Status: **Proposed, 2026-12-22. Not yet agreed by the team.** Every figure is an aggregate read with the team's read-only login on 22 December. No person, login or household is named.

**What this page settles.**
- **C1, which campaign and days:** `Punjab-AZM-Camapign-2026`, Days 1 to 4 (2 to 5 July 2026).
- **C2, what a team is:** one Health Facility project. The supervisor is one Ward.
- The configuration is [../service/campaign.json](../service/campaign.json), loaded and checked by `service/campaign.py`.

## 1. The database is not what the spec assumed

| Spec §3 assumed | What the login gives |
|---|---|
| ClickHouse, database `analytics` | **Postgres**, database `ngcentralprd`, read-only, one schema per state |
| Tables `dm_targets_base`, `dm_campaign_daily_progress` and others | None of them exist. A `marts` schema holds views for the same needs |
| One query over everything | The `marts` views join every state. Filter by `tenant` first; an unfiltered query fails on the server's temp-file limit |

**The read layer (W1-04) is written against Postgres**, on the base tables of one state where a `marts` view is too slow. The service's `CLICKHOUSE_*` settings become `PG*` settings.

## 2. The campaign

| | |
|---|---|
| State schema (`tenant`) | `go` |
| Campaign | `Punjab-AZM-Camapign-2026`, type AZT |
| Campaign id | `91b8ffa1-5218-4b51-bed7-9490dda663ad` |
| Projects | 1 country · 1 state · 11 LGA · 114 wards · 581 health facilities · 6,816 communities |
| Target | 905,982 children |
| Task records | 904,518, from 2,421 worker logins |
| Staff assigned | 3,019, all at Health Facility level |
| Stock reconciliations | 971, at 248 facilities; 48 with a difference |

**Why this one:** it is recent, it runs on consecutive days, every facility has a target and staff, and its size keeps one state's queries to a few seconds.

Records by day, whole campaign:

| Date | 1 Jul | 2 Jul | 3 Jul | 4 Jul | 5 Jul | 6 Jul | 7 Jul | 8 Jul | 9 Jul |
|---|---|---|---|---|---|---|---|---|---|
| Records | 55 | 153,603 | 223,485 | 238,657 | 226,214 | 53,869 | 7,335 | 1,071 | 229 |

**Days:** Day 1 is 2 July, Day 4 is 5 July. 6 to 9 July is mop-up and is not a campaign day in the configuration.

Record statuses, whole campaign: delivered 893,317 · visited, not delivered 8,279 · ineligible 2,763 · died 51 · migrated 41 · absent 37 · refused 32.

## 3. The supervisor and the teams

**A team is one Health Facility project.** Its workers are the logins that record tasks under that project, so the mapping needs no list of logins. **The supervisor is one Ward.** The campaign has 581 facilities in 114 wards, about five to a ward, which matches "five or six teams".

**Ward `IN_PB_014_008`**, six teams, target 6,714, records 5,199 (77%):

| Team | Boundary | Target | Staff | Day 1 | Day 2 | Day 3 | Day 4 | Mop-up | Reached |
|---|---|---|---|---|---|---|---|---|---|
| Team 1 | `…_001` | 814 | 3 | 82 | 285 | 234 | 254 | 81 | 115% |
| Team 2 | `…_002` | 1,387 | 4 | 195 | 345 | 310 | 156 | 33 | 75% |
| Team 3 | `…_003` | 839 | 3 | 152 | 136 | 210 | 246 | 0 | 89% |
| Team 4 | `…_004` | 1,783 | 5 | 179 | 387 | 378 | 159 | 0 | 62% |
| Team 5 | `…_005` | 934 | 3 | 220 | 222 | 196 | 79 | 0 | 77% |
| Team 6 | `…_006` | 957 | 3 | 99 | 189 | 268 | 104 | 0 | 69% |

**Why this ward:** it has one team ahead and five behind, and real sync trouble. On Day 1, 194 of Team 2's 195 records reached the server more than 24 hours late, so a 6 PM run on Day 1 sees almost nothing from Team 2. Across the ward, 243 task records arrived more than 24 hours late.

**The daily plan is our own figure.** HCM holds one target per project, not per day. The configuration splits each team's target evenly over the four days.

## 4. What the data supports, rule by rule

| Rule | Data for this ward | Finding |
|---|---|---|
| Planned work, nothing received | Server arrival time on every record | **Supported.** Team 2, Day 1 |
| Coverage below plan | Records per team per day against the target | **Supported.** Five teams finish below target |
| Will not finish on time | The same | **Supported** |
| Person with no data | Records per login per day | **Supported.** Team 5 drops from 2 logins to 1 on Day 4; not yet checked per login |
| Stock count gap | 3 reconciliations at 2 facilities, none with a difference | **Quiet in this ward.** 48 differences campaign-wide |
| Work outside the assigned area | No records in this ward | **Quiet in this ward.** 249 records from 7 logins campaign-wide |
| Refusals | 12 visited, not delivered and 4 ineligible in this ward; 32 refusals campaign-wide | **Quiet.** Far below any threshold |
| Missed children | The `marts.missed_children_daily` view returns no rows for this campaign | **No data. Switch off, or derive from "visited, not delivered"** |
| Another team working here | Not checked | **Open** |

Four rules fire on real figures in this ward. Three are quiet and one has no data. Plan §7 already says what to do: a rule with no data is switched off and listed.

## 5. Open for the team

1. Agree the campaign, the ward and the team mapping.
2. Agree that W1-04 reads Postgres, and rename the settings.
3. Decide what the demo shows for the quiet rules: leave them quiet, or keep those cards on sample figures and say so.
4. Capacity per team per day is still the assumed 460. This ward's busiest team-day is 387.
