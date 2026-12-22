# Backend (stage 1)

Chat, preview and these reports: coverage and distribution by area and cycle, the children list, and SPAQ stock in hand by health facility or user. Needs Docker.

## Settings (outside the repository)
In `~/.config/unifyhack/`:

| File | Keys |
| --- | --- |
| `clickhouse.env` | `CLICKHOUSE_HOST`, `CLICKHOUSE_PORT`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` (read-only account) |
| `app.env` | `TENANT_ID`, `CAMPAIGN_NUMBER`; optional `CLAUDE_MODEL`, `BOUNDARY_LOCALE`, `ALLOWED_HOSTS` |
| `anthropic.env` | `ANTHROPIC_API_KEY` |

## Tenant and campaign
The screen sends `X-Tenant-Id` and `X-Campaign-Number`; `app.env` gives the default. There is no sign-in yet,
so anyone who can reach the server can pick any campaign. Take both from the signed-in user before deploying.

## Run
```
./run.sh        # http://127.0.0.1:8100
./run.sh test
ruff check app tests && ruff format --check app tests
```
Without an API key, "Start without chat" still previews and generates the report.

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
| `app/main.py` | API |

## Not done yet
Sign-in and area permissions, background jobs, export, templates, summary, audit, email.
Do not expose it beyond localhost until permissions exist.

## Next improvement
The report reads the existing `dm_` tables. When the data engineer's `rpt_` views are ready, only `app/report.py` changes.
