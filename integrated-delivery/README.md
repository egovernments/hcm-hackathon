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

### Checks

| What | Where | Command |
|---|---|---|
| API tests | `api/` | `.venv/bin/python -m pytest -q` |
| Python lint | `api/` | `.venv/bin/ruff check .` |
| Python static analysis | `api/` | `.venv/bin/bandit -c pyproject.toml -r app` |
| Module unit tests (Node 22 or newer) | `console-module/` | `npm test` |
| Module lint | `console-module/` | `npm run lint` |

Install the Python tools with `.venv/bin/pip install -r requirements-dev.txt` and the module's with
`npm install --legacy-peer-deps --no-package-lock` in `console-module/` (the option skips the console's own
packages, which the lint and tests do not need). Settings: `api/pyproject.toml` and
`console-module/.eslintrc.json`, which uses the console's own `react-app` rule set. One rule is switched off,
in one file: ruff's S311 in `sample/build_sample.py`, which uses seeded random numbers to make the synthetic
sample.

## Two services

| Service | What it is | Built from |
|---|---|---|
| `app` | The API, and the plain pages in `web/` that it serves itself | `Dockerfile` in this folder |
| `console` | A copy of the HCM console with these screens added as a console module. Its nginx forwards `/idel/` to `app` and everything else to the sandbox HCM | `console/` and `console-module/` |

`app` works on its own. `console` needs `app` for the data and the sandbox HCM for sign-in, labels and the
rest of the console. The plain pages stay as the fallback: they need nothing but `app`.

Build `app` with `docker build -t integrated-delivery .` from this folder.

## The web interface

Plain HTML, CSS and JavaScript in `web/`; no build step.

| Screen | Who it is for | What it shows |
|---|---|---|
| Programme desk | A programme team | Post or cancel the programme's own requests; see every request with its answer and reasons |
| Supervisor | A supervisor | All programmes or one: coverage, the shared grid, tasks, worker load and the measures |
| Worker | A field worker (phone width) | One visit list across programmes, in order, with pick-ups; record each result |
| Supply | A store keeper | Stock at each pick-up point and how much the plan has set aside |

The grid is drawn from cell outlines with counts only. No household positions are sent to the browser.

## The screens inside the HCM console

`console-module/` holds the same four screens as a console module (React, DIGIT components). In the console
copy they are at `/console/employee/project/integrated-delivery/programme`, `.../supervisor`, `.../worker`
and `.../supply`, with a card on the home page and a group in the side menu.

How it fits into the console without changing anything shared:

- The console shell shows a module only when its code is enabled both in the build and for the tenant. The
  tenant already enables the code `Project`, which the console build does not use, so the module registers
  itself as `ProjectModule`. No master data is added.
- The home card and the side menu entries are added in the browser, by wrapping the hook the shell reads
  them from (`src/menu.js`). They exist in this copy only, and are added for every signed-in user: they do
  not depend on HCM returning any entries for the user's roles.
- Labels are written in the code. No translation records are added.
- All calls go to `/idel/...` on the console copy's own address.

### Assemble, build, run

`console/assemble.sh` copies `DIGIT-Frontend/health/micro-ui-react19` and `console-module/` into
`console/build/` (git-ignored) and edits the copy's console variant: the module is added to
`builds/console/package.json` (workspace, dependency, build step) and started from `builds/console/index.js`.
The snapshot folder is only read.

```bash
cd integrated-delivery/console
./assemble.sh                                  # makes build/, with the Dockerfile and nginx files at its top
docker build -t idel-console build             # about 5 minutes
docker run --rm -p 8081:8080 --add-host host.docker.internal:host-gateway \
  -e HCM_URL=<address of the HCM to sit in front of> \
  -e IDEL_UPSTREAM=http://host.docker.internal:8080 idel-console
```

Open http://localhost:8081 and sign in with a console login.

No address is built into the image. At start-up it reads:

| Setting | From | Used for |
|---|---|---|
| `HCM_URL` | the environment (the sandbox gives it to every service) | the HCM that everything except `/console/` and `/idel/` is forwarded to. Required: without it the container stops with a message |
| `PORT` | the environment; 8080 when not set | the port nginx listens on |
| `IDEL_UPSTREAM` | the environment, else `console/defaults.env` | where `/idel/` is forwarded: the API service |
| `CONSOLE_FIXES_SCRIPT`, `CONSOLE_CONFIG_SCRIPT` | the environment, else `console/defaults.env` | the two settings scripts the live console page loads |

The API takes its HCM address from `HCM_URL` and its tenant from `HCM_TENANT` or, when that is not set,
from `hcm.tenant` in `api/sandbox_area.json`.

### Deploy on the sandbox

Run `assemble.sh` on the server, or copy `console/build/` to it, then from inside that folder:
`hack-deploy console`. `hack-deploy` needs the Dockerfile at the top of the folder it runs in, which is how
`assemble.sh` lays it out. Deploy `app` first (`hack-deploy` in this folder): the console's nginx does not
start until the name `app` resolves. `hack-deploy` cannot pass settings, so the `app` image switches
console sign-in on itself (see Access) and the console image takes the API's address from
`console/defaults.env`.

Settings come from environment variables, or from `integrated-delivery/.env` (copy `.env.example`; the file is
git-ignored). The names match the variables the hackathon sandbox gives each deployed service.

## The visit plan in the field worker app

`field-app/` adds a "My visits" card to the HCM field worker app (Flutter). It shows the worker one list of
planned visits across every programme, taken from this service, and lets them record each result.

- **Works without a connection.** The plan (every planned day for the chosen worker) is kept on the phone
  when it is loaded. A result recorded without a connection waits on the phone and is sent the next time
  the screen can reach the service; the list shows it as "Waiting to send" until then.
- **What is kept on the phone:** household ids, grid cells, member counts and the tasks. No coordinates.
  The plan is kept in the app's encrypted store, which the app empties at sign-out and reset. Results
  still waiting to be sent (task id, status, date) are kept apart so that signing out does not lose them.
- **Sign-in:** the app sends the worker's HCM session in `X-Console-Token`, so the service must run with
  `CONSOLE_SIGNIN=1`. The limits in [Access](#access) apply: any valid session of the tenant is accepted.
- **Which worker:** the service does not link HCM users to its workers, so the screen has a worker picker,
  as the web Worker screen does. The choice is remembered on the phone.
- **A result already recorded** (for example the same one sent twice after a lost answer) is treated as
  sent. A result for a task that no longer exists is dropped and the worker is told.

The snapshot of the app is not changed. `field-app/` holds:

| Path | What |
|---|---|
| `overlay/` | New files: `lib/integrated_delivery/` (plan logic, the copy on the phone, service calls, the screen), `lib/utils/local_flow_samples.dart`, and the tests |
| `app.patch` | Changes to four existing files (below) |
| `assemble.sh` | Copies the snapshot, the overlay and the patch into `field-app/build/` (git-ignored) |
| `env.example` | The names the app reads from its `.env`; `IDEL_API_URL` is this service's address |

What `app.patch` changes, and why:

- `pages/home.dart`: the "My visits" card, shown only when `IDEL_API_URL` is set.
- `utils/environment_config.dart`: reads `IDEL_API_URL`.
- `blocs/project/project.dart`: lets the app open a project that was not made through the console.
  Such a project has no flow configuration published for it, so the app falls back to the flows bundled
  with it, picked by project type. If the project does not carry its project type, the type is read from
  the project type master. A failed attendance fetch no longer stops project selection.
- `blocs/localization/app_localization.dart`: where a per-project-type label is missing, the base label is
  shown instead of the raw code.

```bash
./field-app/assemble.sh
cd field-app/build/apps/health_campaign_field_worker_app
# add .env (see ../../../env.example) and android/app/google-services.json
flutter pub get
flutter test test/integrated_delivery        # 14 tests of the plan logic
flutter build apk --debug                    # Flutter 3.22.2, Java 17
```

Checked on an Android emulator against the sandbox service: the plan loads, a result recorded with the
network off stays on the phone, and it is sent after reconnecting. Not checked: a physical phone, the
release build, and the app's own registration and delivery flows for these projects.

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

This is a prototype and has no sign-in of its own. The `X-Programme-Id` header says which programme is calling and is
trusted as sent; in a real deployment it would come from the caller's HCM token. Until then:

- Set `ACCESS_KEY` to require the key in `X-Access-Key` on every API call. The pages ask for it once.
- With the sandbox data source a key is always required. If `ACCESS_KEY` is not set, the service makes one at
  start-up and prints it once in its log (`hack-logs` on the sandbox, the terminal or `docker logs` locally).
- With `CONSOLE_SIGNIN=1`, a call without the key is also accepted when it carries the token of a signed-in
  HCM console user in `X-Console-Token`. The console module sends it; the plain pages keep using the key.
  HCM has no call that says who a token belongs to, so the service confirms the token by making one
  protected HCM call with it: a user search (`/user/_search`) for a fixed id that matches nobody. Every
  signed-in role may make that call, and HCM refuses it without a valid token. Only the status is used:
  200 is accepted, 401 or 403 refused, anything else answers 503 and is not remembered. An accepted token is
  remembered for 5 minutes and a refused one for 30 seconds, by its SHA-256; the token itself is never
  stored or logged.
  **Limit:** this proves only that the caller holds a valid session for the tenant. It does not say who
  they are. Anyone with a login for the shared tenant who opens the console copy can use this service,
  whatever their role, including recording results on the worker screen.
- A console session cannot clear all requests. `POST /reset` needs the access key and `ALLOW_RESET=1`, so
  the console screens show "Clear all requests" only where the service asks for no key at all.
- Console sign-in needs `HCM_URL`. If it is missing, or HCM cannot be reached, token checks answer 503.
  `/health` shows `hcm_url_set` (true or false, never the address) and explains in `console_signin_note`.
- The image built from `Dockerfile` has `CONSOLE_SIGNIN=1` and `HCM_WRITE=0` as its defaults, because the
  sandbox cannot pass settings to a service. Run from source, both are off unless set.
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

Writes go to HCM under the service's own login (`HCM_USERNAME`), not the login of the person who recorded
the result. That holds for console users too: with `CONSOLE_SIGNIN=1` and `HCM_WRITE=1`, any signed-in
console user can record a delivery on the worker screen and HCM will show the service's login as its author.

## Access control

The `X-Programme-Id` header is trusted as it is: any caller who gets in can act as any programme. Getting in
needs the access key or, when switched on, any valid console session (see Access). Do not expose this service
beyond a demo.
