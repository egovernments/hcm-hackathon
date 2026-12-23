# reconcile: does every place show the same figures?

A measure is defined once, in `app/packs/campaign/pack.yaml`. The data service (8535) works it out, and every other place should show that result. This command checks it.

```
node platform/reconcile/reconcile.mjs                     # everything, about 3 to 5 minutes
node platform/reconcile/reconcile.mjs --only page,writer --scopes smc,nets # a part
node platform/reconcile/small.mjs                         # needs no service and no data; made for GitHub
```

It reads only. It ends with 1 when anything is red, and each line names both sides.

## What it compares

| Place | What | How |
|---|---|---|
| Data file | every measure of the catalogue's reports, 175 | formulas from the pack, on the file behind 8535 |
| ClickHouse | the same | the same formulas, in ClickHouse's spelling |
| Superset | the measures its dashboards use | its own saved formulas (`metrics.json`) on its own copy of the data |
| Report page | headline, cycles, places inside | read off the finished page |
| Excel | all measures, full precision | read from the sheet "Data" |
| PDF, Word | about 20 main figures | read from the text, as printed |
| Writer | every figure it collects; health facilities: every sixth | its first step, which saves nothing and asks no model |
| Engine | visits on the days that are over in its replay | for four people with different areas |

For 13 choices: both campaigns as a whole, a state, two districts, a ward, a range of dates, and one clinic without records in cycle 3.

Besides figures it compares:
- **the data in each copy** (ClickHouse, Superset, chat): for all 27 tables the number of rows, the sums of numbers, and the count and length of words. An old copy shows even when the report figures happen to agree. Days and times alone are not compared
- **rounding**: 85% in one place and 85.2% in another
- **names**: every measure against its name in the catalogue, and "Coverage" standing alone
- **the time of the last data**, as printed in the PDF

## Result on our own system, at one moment

This is a record of one run on the team's live system. Your run will show other numbers.

**Result of 23 December 2026, 19:26 CET, live system, made-up data: 9,433 figures compared, 5 different.**

| Place | Compared | Different |
|---|---|---|
| Data file behind the data service | 2,092 | 0 |
| ClickHouse | 2,092 | 0 |
| Superset, its formulas on its own copy of the data | 91 | 0, and 2 on purpose |
| Finished report page | 102 | 0 |
| Excel | 2,099 | 1 |
| PDF | 229 | 2 |
| Word | 229 | 2 |
| Report writer | 2,495 | 0 |
| Rule engine (Campaign live) | 4 | 0 |

It covers the 175 measures of the report templates, for 13 choices: both campaigns as a whole, a state, districts, a ward, a range of dates, and one clinic without records. ClickHouse and Superset hold the same data as the data service in all 27 tables.

### What differed

| Finding | Example | State in this folder |
|---|---|---|
| Rounded up over a limit | Household coverage 94.96% printed as 95.0%, which would be "High" | Fixed |
| "No records" shown as 0 | One measure for a clinic without records | Open |
| Rounding | 25 shares: 85% on the report page, 85.2% in the files | Fixed |
| Names | "Coverage" and "Target achievement" for the same share | Open, accepted until the date in `known.json` |
| Time of the last data | 5 of 12 PDFs named the last visit of the whole campaign instead of the report's own place | Fixed |

### The rules

- **Names:** "Target achievement" (treated ÷ target) and "Net coverage" (nets given ÷ target nets). Never "Coverage" alone, because there are three kinds.
- **Shares:** always one decimal. A share under a limit (70, 95, 100) never rounds up to it: 94.96% is written 94.9%.
- **No records** is not 0%. The share then has no figure.
- **Time of the data:** "Data up to 31 August 2026, 5 to 6 pm" is the hour of the last visit in the report's own campaign and place. It isn't the time the data arrived, which the data doesn't hold. Partners see the day only.

The check runs before and after every release that touches figures.

## Limits
- "Not comparable" counts what has no single matching question, such as the writer's text labels and stock levels. Those are not checked.
- The report page is checked without dates: a page for some dates belongs to a saved report, and this command saves nothing.
- The dashboards are checked through their formulas and data, not in a browser. `platform/superset-dashboards/test/figures.mjs` does that.
- Emails are not checked here, because a test would send one.
- Files come from a private copy of the export service, started from the code in this folder. `RECONCILE_EXPORT=http://…` checks a running one.
- The chat's copy is compared only when `RECONCILE_CHAT_FILE` names its file.
- `small.mjs` compares Superset's formulas only where lenspack, a separate project, is installed. Without it, it says so.
- Other addresses: `RECONCILE_DATA`, `RECONCILE_APP`, `RECONCILE_WRITER`, `RECONCILE_ENGINE`.

Tests: `node --test test/reconcile.test.mjs`. They plant a difference of each kind and expect it to be found.
