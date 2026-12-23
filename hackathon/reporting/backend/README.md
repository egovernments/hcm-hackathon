# Backend (stage 1)

Chat, preview and these reports, with Excel or CSV download. Needs Docker.

- Coverage and distribution by area and cycle
- SPAQ stock in hand, by health facility or by user
- Lists: children, stock transactions, registered households, user sync

## Settings (outside the repository)
In `~/.config/unifyhack/`:

| File | Keys |
| --- | --- |
| `clickhouse.env` | `CLICKHOUSE_HOST`, `CLICKHOUSE_PORT`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` (read-only account) |
| `app.env` | `TENANT_ID`, `CAMPAIGN_NUMBER`; optional `SHOW_PERSONAL_DATA`, `CLAUDE_MODEL`, `BOUNDARY_LOCALE`, `ALLOWED_HOSTS` |
| `anthropic.env` | `ANTHROPIC_API_KEY` |

Write one `KEY=value` per line, without quotes around the value.

`SHOW_PERSONAL_DATA=true` shows names (including children's names), user names and locations in full, on screen and in
downloads. Without it they are masked. It applies to everyone who can reach the server, so use it only on your own
machine and share downloads only with people allowed to see those details.

## Tenant and campaign
The screen sends `X-Tenant-Id` and `X-Campaign-Number`; `app.env` gives the default. There is no sign-in yet,
so anyone who can reach the server can pick any campaign. Take both from the signed-in user before deploying.

## Run
From the repository root: `git checkout unifyhack && git pull`, then `cd hackathon/reporting/backend`.
```
./run.sh        # http://127.0.0.1:8100
./run.sh test
ruff check app tests && ruff format --check app tests
```
`./run.sh` also builds the screen in `../frontend`, and `./run.sh test` lints and tests it. The first build downloads
the Node image and packages, so it takes a few minutes.

Without an API key, "Start without chat" still previews and generates the report.

## Testing the reports
Open the page, enter a tenant, pick a campaign, then ask for example:

- "Coverage by LGA for cycle 1"
- "SPAQ stock in hand by health facility"
- "All stock transactions for the last 7 days"
- "List all registered households", then "all dates, all areas"
- "User sync for the last 7 days, all areas"

In review points, give the question asked, the figure or column that looks wrong and the query you compared it with.
Leave names, campaign numbers and real figures out of anything written in this public repository.
`docker logs unifyhack-reporting` shows server errors.

## Layout
| File | Role |
| --- | --- |
| `app/report_map.yaml` | The list reports: tables, columns, filters and what is personal. Add a report here |
| `app/lists.py`, `app/lookups.py` | One engine for every mapped report, and the values it looks up |
| `app/catalog.py` | Allowed columns |
| `app/spec.py` | Report spec and validation |
| `app/report.py` | SQL builder, run, logic, preview sample |
| `app/stock.py` | Stock in hand by health facility or user |
| `app/export.py` | CSV and Excel files |
| `app/agent.py` | Claude chat: ask, refuse or propose |
| `app/main.py` | API, and serves the screen built from [`../frontend`](../frontend/README.md) |

## Not done yet
Sign-in and area permissions, background jobs, templates, summary, audit, email.
Do not expose it beyond localhost until permissions exist.

## Next improvement
The report reads the existing `dm_` tables. When the data engineer's `rpt_` views are ready, only `app/report.py` changes.
