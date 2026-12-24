# Microplanner (team Niramaya)

Turns messy microplanning spreadsheets into a clean, explained, reviewable microplan for eGov DIGIT HCM.

* **How we work, layer by layer → [TEAM_PLAN.md](TEAM_PLAN.md)**
* **The database, one table at a time → [docs/database.md](docs/database.md)** (diagram: [docs/database.dbml](docs/database.dbml))
* Architecture and decisions → [ARCHITECTURE.md](ARCHITECTURE.md)
* Deploy it on a server → [docs/deploy.md](docs/deploy.md)
* Security, privacy and known gaps → [SECURITY.md](SECURITY.md)
* Engineering standard every change follows → [agent_quality.md](agent_quality.md)
* Licence → [MIT](LICENSE)

## Quickstart

Needs Docker (for Postgres + PostGIS) and [uv](https://docs.astral.sh/uv/). On a minimal Linux image (`-slim`), also
`apt-get install libexpat1`: the library that reads WorldPop's grid needs it.

**Only to see it.** Docker is enough: this builds the API and the screens, and starts them with an invented district.

```bash
cd microplanner
docker compose -f docker-compose.demo.yml up --build        # http://localhost:8080/demo/index.html
docker compose -f docker-compose.demo.yml down -v           # stop it and forget the data
```

**With all demo data, in one step.** Ask the team for `kimpangu_seed.zip` (real villages, buildings and population
of a health zone in DR Congo, invented households, staff and files; it stays out of Git), and start Docker Desktop:

```bash
cd microplanner
uv run python scripts/seed.py <path to kimpangu_seed.zip>
```

It starts the database, creates the tables, loads the data, writes the settings into `.env`, and ends with the
commands that start the backend and the screens. It is safe to run again: your microplans stay.

**By hand, with the small invented district of the tests:**

```bash
cd microplanner
uv sync
cp .env.example .env              # sets MP_DATABASE_URL to the local Docker database

docker compose up -d db          # Postgres + PostGIS on localhost:5433
uv run alembic upgrade head      # create the tables
uv run python scripts/load_hcm_tables.py --boundaries tests/fixtures/boundaries.json   # HCM's tables, see below

uv run pytest                    # uses its own database, microplanner_test
uv run python scripts/demo_L8.py # the current layer's demo (its own database, microplanner_demo)

uv run uvicorn app.api.main:app --reload   # http://localhost:8000/docs
```

Uploaded files are kept in `var/uploads/` (`MP_STORAGE_DIR`). Upload a file and read its rows:

```bash
curl -H "X-User-Id: u_91c2" -F "file=@tests/fixtures/messy_microplan.csv" \
    http://localhost:8000/microplans/<plan id>/files
curl "http://localhost:8000/microplans/<plan id>/sheets/<sheet id>/rows?limit=100"
```

Then let the tool propose what the columns and values mean, change what is wrong, and confirm the sheet:

```bash
API=http://localhost:8000/microplans/<plan id>
curl -X POST -H "X-User-Id: u_91c2" $API/mapping                # propose; answers with the mapping screen
curl -X PATCH -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"field": "population"}' $API/sheets/<sheet id>/columns/D
curl -X POST -H "X-User-Id: u_91c2" $API/sheets/<sheet id>/confirm   # builds the clean rows
```

When every sheet is confirmed or ignored, link the places to HCM boundaries. Clear matches are made by the tool,
the rest is yours: pick a boundary, or say with `null` that HCM does not have it.

```bash
curl -X POST -H "X-User-Id: u_91c2" $API/boundaries             # match; answers with the open places first
curl "$API/boundaries/search?level=settlement&q=tikem"          # search the HCM tree
curl -X PATCH -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"boundary_code": null, "note": "New village"}' $API/boundaries/<place id>
```

When every place is decided, build the plan. Change a number or a rate and the rest is recalculated; accepting an
issue runs its suggested fix, and can be looked at first and taken back later.

```bash
curl -X POST -H "X-User-Id: u_91c2" $API/plan                   # build; answers with the totals
curl "$API/plan/locations?level=site"                           # places with their numbers
curl $API/plan/locations/<location id>                          # each number with its cell or formula
curl -X PATCH -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"value": 1040, "reason": "Counted again"}' $API/plan/locations/<location id>/values/population
curl -X PATCH -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"value": 40}' $API/rates/nets_per_bale
curl -X POST -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"decision": "accepted"}' $API/issues/<issue id>/preview  # what the answer would change
curl -X POST -H "X-User-Id: u_91c2" $API/issues/<issue id>/undo # take a decision back
curl -X POST -H "X-User-Id: u_91c2" -H "Content-Type: application/json" $API/issues/ask-team \
    -d '{"issue_ids": ["<issue id>"]}'                          # the field team checks it; the plan stays as it is
curl -X DELETE -H "X-User-Id: u_91c2" $API/issues/<issue id>/ask-team   # the team is done
curl -OJ $API/field-checks                                      # Excel list of what to check on the ground
curl $API/story                                                 # what people changed and what came of it
curl -X POST -H "X-User-Id: u_91c2" $API/plan/reopen            # back to the mapping; build again after it
```

Add a village the file missed, or let another site serve one. A rebuild keeps these changes.

```bash
curl -X POST -H "X-User-Id: u_91c2" -H "Content-Type: application/json" $API/plan/settlements \
    -d '{"name": "Tikem Sud", "health_area_id": "<id>", "served_by_id": "<site id>", "population": 470,
         "reason": "Missing in the file"}'                       # /plan/sites adds a site
curl -X PATCH -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"served_by_id": "<site id>", "reason": "Closer"}' $API/plan/locations/<village id>
```

The build compares the plan with last campaign's households, which it takes from HCM by itself. Villages that are
missing or far off become issues, and accepting one corrects the plan. With WorldPop's
GeoTIFF of the country on the server (`MP_WORLDPOP_FILE` and `MP_WORLDPOP_YEAR`, from
[worldpop.org](https://www.worldpop.org)), the totals of the health areas are checked too.

```bash
curl $API/comparison                                            # every source next to our numbers
curl $API/comparison/without-past-data                          # villages HCM has no households of
# HCM does not have them? Upload a CSV; it then counts instead of HCM's:
uv run python scripts/invented_points.py var/invented           # invented households, to try it
curl -H "X-User-Id: u_91c2" -F "file=@var/invented/households.csv" -F "label=LLIN 2025 (synthetic)" \
    -F "data_year=2025" $API/reference-datasets/golden-set
curl $API/dashboard                                             # per health area: the plan, every source, what needs a look
```

`scripts/demo_L6_score.py` plants errors in an invented district and counts how many the comparison finds.

Every plan is checked against buildings too: villages the plan missed, and where a camp reaches more people. It needs a file
of [Google Open Buildings](https://sites.research.google/open-buildings/) on the server: cut out your district with
`scripts/cut_buildings.py` and set `MP_BUILDINGS_FILE` and `MP_BUILDINGS_YEAR`. Other makers' buildings can be added
to the same file; leave `confidence` empty if they give none (Microsoft). Outlines make it more exact: they come from
HCM, or from a GeoJSON file with HCM codes, which then counts instead.

```bash
curl -H "X-User-Id: u_91c2" -F "file=@tests/fixtures/shapes.geojson" -F "label=Outlines (synthetic)" \
    -F "data_year=2026" $API/reference-datasets/boundary-shapes
curl -X POST -H "X-User-Id: u_91c2" $API/buildings              # on again after DELETE; counts them by status
curl -X PATCH -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"located_in_id": "<village id>", "reason": "Said by the health area"}' $API/plan/locations/<site id>/position
curl $API/plan/earlier-places                                   # HCM's facilities, to choose a place from
curl -X POST -H "X-User-Id: u_91c2" -H "Content-Type: application/json" $API/issues/decide-all \
    -d '{"rule": "last_site_place", "decision": "accepted"}'     # every site where it was in the last campaign
curl $API/camps                                                 # what 0, 1, 2 ... extra camps would bring
```

For a map, the frontend reads `$API/buildings/points` (each building with its status; `?around=<village id>&km=3`
for one village, in the same colours), `$API/boundary-shapes` (outlines as GeoJSON), `$API/plan/locations` and
`$API/issues` (gaps and camps have their position in `evidence`). Show "Google Open Buildings,
CC BY 4.0" on it. The meaning of each status is in [docs/database.md](docs/database.md), 10.9.

`scripts/demo_L7_score.py` measures all of this on an invented district.

Finalise when nothing blocking is open. The answer says which of the nine checks failed, or lists the files.

```bash
curl -X POST -H "X-User-Id: u_91c2" $API/finalise
curl -OJ $API/outputs/<output id>/file                          # the package (JSON) or the Excel file
curl -X POST -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"reason": "Two villages were counted again"}' $API/reopen-review   # change it; makes version 2
```

Put the targets of a final plan into HCM's campaign file: download the file from HCM's admin console, look at the
preview, fill it, and upload the result to HCM. Only the target cells change. The file is not kept on our side,
because it also has the campaign's users.

```bash
curl -H "X-User-Id: u_91c2" -F "file=@campaign.xlsx" $API/hcm-export/preview   # what goes where, what is left out
curl -OJ -H "X-User-Id: u_91c2" -F "file=@campaign.xlsx" $API/hcm-export       # the filled file
# A column is suggested wrongly? Add: -F 'columns={"HCM_ADMIN_CONSOLE_TARGET": "target.households"}'
```

`scripts/demo_L8.py --file campaign.xlsx` shows the target columns of a real file and nothing else of it.

## Collecting data from the field

Instead of files a plan can ask one person for each health area, by a personal link. Set `MP_LINK_SECRET` in `.env` first
(see `.env.example`; the seed script makes one). Then, with `API` as above:

```bash
curl -X POST -H "X-User-Id: u_91c2" -H "Content-Type: application/json" \
    -d '{"name": "LLIN 2026", "campaign_template_id": "<id>", "boundary_code": "TST_DIST", "data_source": "collect"}' \
    http://localhost:8000/microplans
curl -H "X-User-Id: u_91c2" $API/form/templates            # the forms of the campaign, and what can be asked
curl -X PUT  ... $API/form                                  # choose the questions; POST $API/form/finish locks them
curl -X PUT  ... $API/collection                            # the deadline and a message for everybody
curl -X PUT  ... $API/collection/areas/<area id>            # {"person_name": "..."}: the answer has the token of the link
curl -H "X-Fill-Token: <token>" http://localhost:8000/fill  # what the person sees; PUT saves, POST /fill/submit sends
curl -X POST ... $API/collection/areas/<area id>/answer/accept     # or .../send-back with a comment
curl -X POST ... $API/collection/build                      # the plan, from every accepted answer
```

The people are filled in when HCM or an earlier plan knows them: `GET $API/collection/candidates` shows who could
answer, and `POST $API/collection/people/fill` fills in the health areas without anybody.

The app sends no messages: the screens give the planner a text with the link to copy. The design is in
[docs/database.md](docs/database.md), Chapter 14.

## HCM's tables

The app reads HCM's own tables, in the schema `hcm` of the same database (`MP_HCM_SCHEMA`): boundaries with their names and outlines,
the households of the last campaign, and facilities. It only reads them, and it does not start without them. A computer
without HCM gets a copy:

```bash
uv run python scripts/load_hcm_tables.py --help                 # which files it takes
uv run python scripts/load_hcm_tables.py --boundaries tests/fixtures/boundaries.json   # the sample tree
uv run python scripts/demo_staff.py                             # invented staff for its health areas
```

A plan that collects its data starts with the people HCM knows for each health area. It needs HCM's staff tables in the
same schema; without them the planner types the names. Which rights to give is in [SECURITY.md](SECURITY.md).

Which area a plan is about is found by name or code: `GET /boundaries/search?q=kimpangu`. With
`MP_HCM_BOUNDARY_FILE` the app reads only boundaries, from a JSON file, and no HCM tables: the first deployment does so.

Keep files with HCM data, also anonymised, outside this repository.

Claude proposes the mapping when `MP_LLM_PROVIDER=claude` and `ANTHROPIC_API_KEY` are set in `.env`. Without it,
code alone proposes what it is sure of. `scripts/demo_L2.py --live` tries it on synthetic files and prints the cost.

With the same key, Claude answers questions about a plan (`POST /microplans/{id}/ask`, [Chapter 15](docs/database.md)).
Without it, the common questions are still answered.

## Before every push (CI runs the same)

```bash
uv run ruff format . && uv run ruff check . && uv run mypy app tests migrations scripts && uv run pytest
uv run alembic check             # models and migrations agree
uv build                         # the package builds
```

Security scans (CI runs them too; Docker for gitleaks):

```bash
uv export --no-hashes --no-emit-project --format requirements-txt > requirements.audit.txt
uvx pip-audit -r requirements.audit.txt --disable-pip --no-deps && rm requirements.audit.txt
docker run --rm -v "$PWD:/scan" zricethezav/gitleaks:v8.30.1 dir /scan --no-banner --redact   # flags in .venv/ are third-party code
```

## Database changes

Every table change is an Alembic migration, one per layer, in `migrations/versions/`:

```bash
uv run alembic revision --autogenerate -m "l1 upload"   # draft it from the models, then review by hand
uv run alembic upgrade head
uv run alembic downgrade -1                             # must work too
```
