# Integrated delivery

A service that sits above separate HCM campaigns. Each programme stays its own HCM project and posts
delivery requests. The service lines the programmes' boundaries up on an H3 grid, turns requests into
household tasks, groups them into visits, assigns each visit to a worker who can do it, and reports
coverage per programme and combined.

Status: the API and a web interface run on synthetic sample data (`DATA_SOURCE=sample`) and on a small real area read from the
hackathon sandbox database (`DATA_SOURCE=sandbox`). Saving deliveries to HCM is written but not yet run.

## Run it

```bash
cd integrated-delivery/api
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt pytest
.venv/bin/python -m pytest -q
.venv/bin/uvicorn app.main:app --port 8080
```

Open http://localhost:8080 for the web interface. Interactive API docs: http://localhost:8080/docs

One service serves both the API and the pages in `web/`, so there is one thing to deploy:
`docker build -t integrated-delivery .` from this folder.

## The web interface

Plain HTML, CSS and JavaScript in `web/`; no build step.

| Screen | Who it is for | What it shows |
|---|---|---|
| Programme desk | A programme team | Post or cancel the programme's own requests; see every request with its answer and reasons |
| Supervisor | A supervisor | All programmes or one: coverage, the shared grid, tasks, worker load and the measures |
| Worker | A field worker (phone width) | One visit list across programmes, in order, with pick-ups; record each result |
| Supply | A store keeper | Stock at each pick-up point and how much the plan has set aside |

The grid is drawn from cell outlines with counts only. No household positions are sent to the browser.

Settings come from environment variables, or from `integrated-delivery/.env` (copy `.env.example`; the file is
git-ignored). The names match the variables the hackathon sandbox gives each deployed service.

## Try the flow

```bash
for p in PRG-SMC PRG-ITN PRG-POLIO; do
  curl -s -X POST localhost:8080/requests -H "Content-Type: application/json" -H "X-Programme-Id: $p" \
    -d "{\"programme_id\":\"$p\",\"start_date\":\"2026-12-23\",\"days\":3}" > /dev/null
done
curl -s localhost:8080/requests            # each request with its feasibility answer
curl -s localhost:8080/workers/WKR-1/tasks # one task list across programmes
curl -s localhost:8080/coverage
```

## Endpoints

| Endpoint | What it does |
|---|---|
| `GET /programmes` | Programmes, their eligibility rules and boundaries |
| `GET /area` | The common grid: which programmes cover each cell, and household counts. No points |
| `POST /requests`, `PUT /requests/{id}` | A programme posts or edits its own request (`X-Programme-Id` header) |
| `GET /requests` | Every request with its feasibility answer; open to all |
| `POST /plan` | Plan again. Posting or editing a request already does this; each request is planned inside its own dates |
| `POST /reset` | Drop every request, task and visit. Only when `ALLOW_RESET=1` and HCM writing is off |
| `GET /workers/{id}/tasks` | One task list for a worker, in visiting order, with pick-up points |
| `POST /tasks/{id}/outcome` | Record the result with an HCM task status |
| `GET /coverage` | Coverage per programme and two combined figures, each with a note on how it is built |
| `GET /facilities` | Pick-up points with stock available and reserved |
| `GET /possible-same-household` | Records from different programmes in the same 20 m cell, for a person to confirm |
| `GET /telemetry`, `POST /events/view` | The five measures in the brief |

## Access

This is a prototype and has no sign-in. The `X-Programme-Id` header says which programme is calling and is
trusted as sent; in a real deployment it would come from the caller's HCM token. Until then:

- Set `ACCESS_KEY` to require the key in `X-Access-Key` on every API call. The pages ask for it once.
- With the sandbox data source a key is always required. If `ACCESS_KEY` is not set, the service makes one at
  start-up and prints it once in its log (`hack-logs` on the sandbox, the terminal or `docker logs` locally).
- Other web addresses cannot call the API unless listed in `ALLOWED_ORIGINS`.
- A task takes one result; a second attempt is refused.

## How tasks are assigned

Visits are placed hardest first. A worker can take a visit only if they are qualified for every
intervention in it, have cold chain when a task needs it, are within range of a pick-up point that holds
the stock, and have capacity left that day. When no single worker can do everything a household needs,
the planner keeps as many programmes together as it can. A task that cannot be placed gets one reason:
`NO_QUALIFIED_WORKER`, `NO_COLD_CHAIN`, `STOCK_SHORT`, `OUT_OF_RANGE`, `NO_CAPACITY` or `OUTSIDE_AREA`.

## Data

- `api/sample/area.json` is synthetic, built by `api/sample/build_sample.py`. It is not sandbox data.
- Eligibility rules use HCM's own condition strings, for example `3<=age<11`.
- Worker transport and cold chain are not recorded in HCM and are added by hand.
- Requests, tasks and visits are held in memory and are lost on restart.

## The sandbox data source

With `DATA_SOURCE=sandbox` and `DATABASE_URL` set, the service reads one small area from the hackathon
database when it starts. `api/sandbox_area.json` says which area: the state schema, the H3 cells, each
programme's own community codes, and how many households and workers to take.

| From the database | Added in `sandbox_area.json` |
|---|---|
| Programmes, their boundary hierarchy and delivery rules | A programme marked `added` (polio has no delivery history in the data) |
| Households, members and dates of birth | Worker transport, range, cold chain and daily limits, by role |
| Staff, their roles and the programme each is assigned to | Stock for the added programme |
| Pick-up points and the stock they received | |

Three things to know:

- Pick-up points have no location in the data. Each is placed at the centre of the households it serves.
- Households are planned from the primary programme's records, because they have members with dates of
  birth. Other programmes' records in the same cells are loaded only as possible duplicates.
- Rows are held in memory only. The login is read-only and the connection is opened read-only.

The default area is one cell in Bihar where a bed net campaign (`ITN` hierarchy) and an SMC campaign
(`ADMIN` hierarchy) both registered households.

## Saving deliveries to HCM

Off by default (`HCM_WRITE=0`). When on, a delivery for an individual is saved to the live HCM as an
individual, a project beneficiary and a task, and each is read back before it counts as stored. This path
follows request shapes that worked in a manual test on the sandbox, but the code itself has not been run
against HCM. Household-level deliveries such as bed nets are not written yet.

## Access control

The `X-Programme-Id` header is trusted as it is. There is no sign-in. Do not expose this service beyond a demo.
