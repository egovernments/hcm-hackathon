# Read layer: what it reads and how it was checked

Plan row: **W1-04** ([plan.md](plan.md) §3.1). Code: `service/read.py`, `service/pg.py`. Campaign: [campaign-choice.md](campaign-choice.md).

Status: **Built, 2026-12-22.** Read-only, aggregates only. Figures below were read on 22 December.

## 1. The queries

| Query | Need | Reads | Returns |
|---|---|---|---|
| `team_days` | Daily progress, sync timing | `<state>.project_task` | Per team and day: delivered, delivered that had arrived by the run, last arrival time |
| `worker_days` | A person with no data | `<state>.project_task` | Per team, login and day: records that had arrived by the run |
| `refusals` | Refusals | `<state>.project_task`, `<state>.address` | Per team and locality: refused and all records |
| `outcomes` | What happened at the day's visits | `<state>.project_task` | Records of the day by status: delivered, refused, door closed, visited only, not eligible, other. The status names for a closed house are assumed: the data has none yet |
| `stock` | Stock count gap | `marts.stock_reconciliation` | Per facility: the difference, where there is one |
| `outside` | Work outside the assigned area | `marts.outside_assigned_area` | Per team and locality: records, people, minutes |

**Not read:** missed children (`marts.missed_children_daily` has no rows for this campaign) and another team working here (not checked). Both come back empty and are listed in the facts under `not_read`, so those two rules stay quiet.

**Rules for every query.**
- It is limited to the six team projects and the campaign days in `campaign.json`.
- It returns counts. Logins are read only to count people; a person leaves the module as a code made from a one-way hash.
- The connection is set read-only, with a 60-second limit per query.
- The two task queries read one state's tables directly, because the `marts` task views join every state and are too slow.

## 2. What "by the run" means

A run on a campaign day sees only records that had reached the server by 18:00 India time that day. A team with records that arrived later shows **received late**; a team with none shows **nothing received**. A second run with late data counts everything that has arrived since.

## 3. The check against a hand query

Day 2 (3 July 2026). The hand query counts delivered records per facility with `marts.ms_to_ist`, a different route from the read layer's own date arithmetic.

| Team | Delivered, read layer | Delivered, hand query | By 18:00, read layer | By 18:00, hand query |
|---|---|---|---|---|
| Team 1 | 284 | 284 | 190 | 190 |
| Team 2 | 345 | 345 | 318 | 318 |
| Team 3 | 130 | 130 | 93 | 93 |
| Team 4 | 387 | 387 | 385 | 385 |
| Team 5 | 222 | 222 | 192 | 192 |
| Team 6 | 189 | 189 | 189 | 189 |

All twelve figures match. **Not hand-checked:** the people, refusals, stock and outside-area queries, which return nothing or one row for this ward on Days 1 and 2.

## 4. What the service says on real data

Day 2, first run: five of six teams are **received late**; two risks are raised, "Team 4 reached 385 of 446 today" and "At the pace so far the work runs to Day 7, past the planned end on Day 4". Both also fired on Day 1, so they show as came back. Since 23 December a third, lower-priority risk is raised: "Team 3 reached 93 of 210 today" (44%), whose gap fits into the next day.

Reading one day takes about 5 seconds.

## 5. Running it

```
pip install -r requirements.txt
PGHOST=… PGDATABASE=… PGUSER=… PGPASSWORD=… python -m service
```

`/health` then shows `"data_source": "postgres"`. With no login the service starts on sample data as before and needs nothing installed.
