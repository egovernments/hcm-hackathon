# Setup and operations

Commands are run from the `anomaly-flags` folder. Branch described: `niramaya-final-release` (code commit `f22203a1`).

The commands here are derived from the code and configuration files. They were **not executed while writing this document**;
the Docker and sandbox steps have no recorded run at all.

## 1. Requirements

| Need | For |
|---|---|
| Python 3.12 (the version in the Docker image) | the engine |
| Internet access from the browser | Leaflet and map tiles; without it the map cannot load |
| `pytest`, `httpx` | tests; both are in `requirements-dev.txt` |
| Node.js (optional) | dashboard renderer tests |
| Playwright and Chrome or Chromium (optional) | browser tests |
| Docker (optional) | container run |

## 2. Run locally

PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:DEMO_PIN = "<choose a pin>"
$env:NIRAMAYA_ALLOW_DEMO_RESET = "1"     # only for a demo: enables the Reset day button
uvicorn app.main:app --port 8080
```

bash:

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
DEMO_PIN='<choose a pin>' NIRAMAYA_ALLOW_DEMO_RESET=1 uvicorn app.main:app --port 8080
```

Open `http://localhost:8080`. Without `DEMO_PIN` the built-in PIN `niramaya` applies and the server logs a warning.

| User | Role | Sees |
|---|---|---|
| `S-1` | supervisor | Team North |
| `S-2` | supervisor | Team South |
| `M-1` | campaign manager | all teams; edits rules; controls the replay |

The app does **not** read `.env` files. Set variables in the shell or the container.

### React dashboard

```
cd web
npm ci
npm run build
```

The app serves `web/dist` as soon as it exists; no restart is needed. Without it, the `static/` page is served.

### AI explanations (optional)

```
pip install -r requirements-ai.txt
```

Set `NIRAMAYA_AI_ENABLED=1` and give the server Anthropic credentials through its environment (`ant auth login` on your own machine,
or `ANTHROPIC_API_KEY`); never put a key in the repository. Derived facts about the flag are then sent to Anthropic, and each request
costs money. The default model, Claude Opus 5.6, requires 30-day data retention.

## 3. Environment variables (engine)

| Variable | Default | Meaning |
|---|---|---|
| `DB_PATH` | `data/niramaya.db` | SQLite file, relative to the working directory |
| `DEMO_PIN` | `niramaya` | one PIN shared by all accounts |
| `NIRAMAYA_ALLOW_DEMO_RESET` | off | exactly `1` allows the demo reset; anything else is off |
| `SHOW_LOGIN_USERS` | `0` | `1` lists accounts on the sign-in page to anonymous visitors |
| `SESSION_TTL_SECONDS` | `28800` | token lifetime |
| `LOGIN_MAX_FAILURES` | `5` | failed sign-ins per client address and user |
| `LOGIN_USER_MAX_FAILURES` | `30` | failed sign-ins per user from any address |
| `LOGIN_WINDOW_SECONDS` | `300` | window and lockout length |
| `TRUST_PROXY` | `0` | `1` takes the client address from `X-Forwarded-For`; only behind a proxy that sets it |
| `REPLAY_SPEED` | `150` | simulated seconds per real second |
| `INVESTIGATION_ENABLED` | `1` | `0` stops processing; stored results stay readable |
| `INVESTIGATION_COOLDOWN_SECONDS` | `30` | minimum gap between runs for one flag |
| `INVESTIGATION_QUEUE_MAX` | `1000` | waiting jobs before new ones are refused or dropped |
| `PUBLIC_BASE_URL` | empty | prefix of the link in alerts; empty gives a relative link |
| `NIRAMAYA_AI_ENABLED` | off | exactly `1` offers AI explanations on request; synthetic databases only |
| `NIRAMAYA_AI_HCM_TOTALS` | off | exactly `1` also allows AI reviews of HCM campaign totals. Set it only with the approval of the data owner |
| `NIRAMAYA_AI_MODEL` | `claude-opus-5-6` | model used |
| `NIRAMAYA_AI_DAILY_TOKENS` | `200000` | limit per process and sliding 24 hours; a restart starts it again |
| `NIRAMAYA_AI_MAX_TOKENS`, `NIRAMAYA_AI_TIMEOUT_SECONDS` | `8000`, `60` | limits for one answer |
| `NOTIFY_RETRY_SECONDS` | `60` | minimum wait before an unsent alert is retried |
| `NOTIFY_POLL_SECONDS` | `2` | how often the delivery thread looks for due alerts |
| `NOTIFY_BATCH` | `20` | alerts attempted per delivery pass |
| `NOTIFY_WORKERS` | `4` | alerts sent in parallel, so one slow gateway call does not hold the others |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | unset (port `587`) | real e-mail over STARTTLS |
| `NIRAMAYA_DEMO_ALERT_EMAIL` | empty | with a **synthetic** database only, all e-mail alerts go to this inbox instead of the made-up addresses; the API shows it as "demo inbox" |
| `ALERT_WEBHOOK_URL` | empty | `http(s)` URL that receives each non-in-app alert as JSON |

A non-numeric value in a numeric setting stops the service at start-up. Never commit secrets.

## 4. Alert delivery

| Configuration | `in_app` | `email` | `sms`, `whatsapp` |
|---|---|---|---|
| Nothing set | delivered | simulated | simulated |
| `SMTP_HOST` set | delivered | sent by SMTP | simulated |
| `ALERT_WEBHOOK_URL` set | delivered | POSTed to the webhook (after SMTP, if set) | POSTed to the webhook |

An alert is stored as `pending` with its flag. Detection never sends: a separate delivery thread (started with the service)
sends it within about `NOTIFY_POLL_SECONDS`. One left `failed`, or `pending` after a restart, is retried no sooner than
`NOTIFY_RETRY_SECONDS` after its last attempt (a first attempt is immediate), while its flag is open or in review. Delivery is at
least once. The database lock is never held during a gateway call.

To show a real e-mail in a demo, set the `SMTP_*` values, `NIRAMAYA_DEMO_ALERT_EMAIL` and `PUBLIC_BASE_URL` (the address people open
the dashboard at) before the day is replayed. An alert already stored as `simulated` is not sent again, so use *Reset day*. By
default only `LOAD_MISMATCH` uses e-mail; the manager can add it to other rules. For a Google account the host is `smtp.gmail.com`,
the port `587` and the password an app password.

With both SMTP and a webhook set, an e-mail is attempted by both, but the stored status and detail are **the webhook's only**:
an SMTP failure is hidden if the webhook succeeds, and the reverse.

The webhook body is `{"channel", "to", "text"}`. "Sent" for a webhook means the URL answered, not that a phone received
anything. No real e-mail or gateway delivery has been verified. The demo accounts use placeholder numbers and `example.org`
addresses.

## 5. Data, restarts and reset

Run **one server process** and leave `WEB_CONCURRENCY` unset.

**Do not put real data in this database.** The reset deletes real rows added to a database marked synthetic, and an empty
database at `DB_PATH` is seeded and marked synthetic. A database that has rows in any table but no marker is kept as it is.
See [known limitations](level-2-status.md#known-limitations).

A restart **keeps every record**. An empty database is seeded once. After a restart the replay resumes at the last released
event, everyone must sign in again, and queued investigations are lost (regenerate them from the flag).

**Demo reset** wipes all records, including audit history and rule changes, and reloads the synthetic day. It needs
`NIRAMAYA_ALLOW_DEMO_RESET=1` and a database marked synthetic. Use the manager's *Reset day* button or
`POST /api/replay` with `{"action": "reset"}`.

**Fresh local database without the reset:** stop the server, then delete `data/niramaya.db` and any `niramaya.db-wal` or
`niramaya.db-shm` beside it. This permanently deletes the history in that file.

There is no backup tool for the SQLite file. To keep a copy, stop the server and copy all of `data/niramaya.db*`. The backup
tool in `data-platform/` covers only its PostgreSQL database.

## 6. Docker

[docker-compose.yml](../docker-compose.yml) runs the engine only, bound to `127.0.0.1:8080`, with the database on the named
volume `niramaya_engine_data`.

```powershell
$env:DEMO_PIN = "<choose a pin>"                  # required; compose refuses to start without it
$env:NIRAMAYA_ALLOW_DEMO_RESET = "1"              # demo only
docker compose -f docker-compose.yml up -d --build
docker compose -f docker-compose.yml stop         # keeps data
```

Every compose command reads the file, so `stop` and `down` also need `DEMO_PIN` set in that shell.

**Never run `docker compose down -v` or `docker volume rm` for this project: that deletes the history.**

The compose file passes only `DB_PATH`, `DEMO_PIN` and `NIRAMAYA_ALLOW_DEMO_RESET` into the container. `SHOW_LOGIN_USERS`,
SMTP, webhook and the other variables set in your shell **do not reach it** unless the compose file is changed. The image runs
as root and serves plain HTTP.

### HCM sandbox (unverified)

The documented sandbox command is `hack-deploy niramaya --port 8080`, run from this folder (the Dockerfile is used). It has
not been run or checked while writing this. Open questions: does `hack-deploy`
keep a volume at `/data` between deployments, how are environment variables such as `DEMO_PIN` set there, and is TLS
terminated in front of the service?

## 7. Tests

These lines work in PowerShell and bash, run one at a time:

```
pip install -r requirements-dev.txt
python -m pytest tests -q          # engine tests
python -m pytest -q                # engine and data-platform tests together
cd data-platform
python -m pytest tests -q          # data-platform tests only
cd ..
```

- Running `python -m pytest -q` from `anomaly-flags` collects **both** suites, so it needs `requirements-dev.txt`.
- Engine tests use in-memory SQLite and replay the synthetic day there.
- Browser tests start a local server and load Leaflet and map tiles from the internet. They skip without Playwright and a browser.
- Data-platform database tests skip unless their disposable-instance variables are set. See
  [data-platform/README.md](../data-platform/README.md) before setting any of them.
- A `StarletteDeprecationWarning` about `httpx` has been seen with newer installed packages; it is harmless.
- Recorded result for this branch: engine suite 525 passed, 0 skipped; data-platform suite 689 passed, 137 skipped (those need
  disposable PostgreSQL and similar, and were not run). Details are in [Level 2 status](level-2-status.md#test-evidence).

A scripted check of the demo flow can be run against a throwaway database (never in the repository): set `DB_PATH` to a file in
a temporary folder, start the app, and follow the demo script in the [README](../README.md).

## 8. PostgreSQL data platform

Not needed to run or demonstrate the application. Its setup, migrations, backup and restore are documented in
[data-platform/README.md](../data-platform/README.md). Migrations, imports and volume operations each need separate approval.

## 9. Troubleshooting

| Symptom | Cause and action |
|---|---|
| Start-up fails with `ProvenanceError` | The database at `DB_PATH` has a `data_class` other than `synthetic`, or unexpected metadata. (A database with records and no marker is kept, not refused.) Point `DB_PATH` elsewhere; do not edit the marker |
| No *Reset day* button | `NIRAMAYA_ALLOW_DEMO_RESET` is not exactly `1` |
| Log line "no tz database found" | The machine has no time-zone data; the engine uses the equivalent fixed UTC+05:30 for `Asia/Kolkata`. Results are the same |
| *Reset day* does nothing, or 403 on reset | The reset is disabled, or the database is not marked synthetic. The button shows no error message |
| Flags already present at start, or "day complete" | An existing database was resumed. Reset the day, or use a fresh database |
| 429 at sign-in | Too many failures; wait for the time shown, or restart the server |
| Map area is blank | The browser cannot reach `unpkg.com` or OpenStreetMap |
| Alerts inbox empty for `M-1` | Expected: alerts go only to supervisors. Sign in as `S-1` or `S-2` |
| Investigation not available after restart | Use regenerate on the flag as its supervisor |
