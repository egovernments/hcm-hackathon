# Deploying to the HCM hackathon sandbox

Team **Exception Handlers** · sandbox team handle **`exceptionhandlers`** · source: the HCM Hackathon Hub docs ("Deploy your service on the HCM sandbox").

Each service's public address is `https://<service>-exceptionhandlers.hack.digit.org`, where `<service>` is its name below. Check its health after every deploy.

| Service | Folder | Path on its public address | From other services |
|---|---|---|---|
| `console` | `console/` | `/console/`, the shared calendar view at `/shared-calendar/`, Kalenda (the chat) at `/kalenda/` and its usage dashboard at `/kalenda/dashboard/` | `http://console:8080` |
| `calendar` | `Backend/campaign-calendar-service/` | `/campaign-calendar/` (health: `/campaign-calendar/actuator/health`) | `http://calendar:8080` |
| `assistant` | `assistant/` | `/assistant/` (health: `/assistant/v1/health`) and the usage page `/assistant/usage/` | `http://assistant:8080` |
| `teamdb` (holds `shared_calendar_db`) | set up by the organisers (Postgres 16, permanent 5 GB disk) | none (database only) | `teamdb:5432/shared_calendar_db` |

**Calendar backend** (`calendar`, Ritik's Java service) and its database (`shared_calendar_db`):

```bash
./deploy.sh Backend/campaign-calendar-service calendar --cpu 2     # builds what is pushed; Maven takes a few minutes
ssh hcm-sandbox hack-teamdb                                         # SQL prompt; then type: \c shared_calendar_db
```

- Its settings are on the server in `~/secrets/calendar.env` (made there, readable only by the team user; the database password comes from the organisers and `CALENDAR_ADMIN_KEY` is generated, so read them with `./deploy.sh ssh`, never copy them into git or chat). It runs with `SPRING_PROFILES_ACTIVE=demo`, and `CALENDAR_TIMEZONE=Asia/Kolkata`. AI is on (`CALENDAR_AI_ENABLED=true` with `ANTHROPIC_API_KEY`), but only to match place names written differently (for example "Jamaare" and "Jama'Are"): only place names go to the Claude API, never anything about people, and usage is billed to the key's account. `?explain=true` on a clash check is still accepted and adds nothing. To turn AI off, set `CALENDAR_AI_ENABLED=false` and redeploy `calendar`. `MANAGEMENT_HEALTH_MAIL_ENABLED=false` keeps the mail server out of `/actuator/health`, so a mail problem does not make the service report DOWN.
- **Email is on and real** (`CALENDAR_MAIL_ENABLED=true`, Gmail SMTP on port 587, the `MAIL_*` settings). Use only your own or made-up addresses in demos, and do not run the Postman collection against the sandbox: it creates campaigns and sign-ups that send emails. Links in emails use `CALENDAR_PUBLIC_BASE_URL`. To stop emails, set `CALENDAR_MAIL_ENABLED=false` and redeploy `calendar`.
- **Google sign-in for partners is on.** `GOOGLE_CLIENT_IDS` in `calendar.env` and `GOOGLE_CLIENT_ID` in `console/shared-calendar/globalConfigs.js` must be the same client id (it is public; no client secret is needed). "Continue with Google" sends the partner to Google's sign-in page and back to the website's sign-in address, so in Google Cloud Console the OAuth client's **Authorized redirect URIs** must list `https://console-exceptionhandlers.hack.digit.org/shared-calendar/sign-in` exactly, or Google shows "Error 400: redirect_uri_mismatch". Keep `https://console-exceptionhandlers.hack.digit.org` under **Authorized JavaScript origins** too.
- `CALENDAR_AUTH_TOKEN_SECRET` and `CALENDAR_MAIL_TOKEN_SECRET` were generated on the server. Keep them: changing the first signs partners out, and changing the second breaks the links in emails already sent.
- The data is in `shared_calendar_db`, on the organisers' permanent database server `teamdb` (they chose the server's name). It survives restarts, redeploys and `hack-remove`. **Never deploy anything named `teamdb`**: it would take the database offline.
- `teamdb` allows 60 connections; keep each service to 10 or fewer (the calendar's default).
- The old `calendar-db` (no permanent disk) was removed on 24 Dec 2026, after its data was copied to `shared_calendar_db`. The `exceptionhandlers` database on `teamdb` is an unused copy from that day; keep the database itself, because `hack-teamdb` opens it first.

**Assistant** (`assistant`, Shivam's service: Kalenda, the chat on the calendar page, and its usage dashboard). People reach it through the console's address, at `/kalenda/` and `/kalenda/dashboard/`:

```bash
./deploy.sh secrets assistant assistant     # once: sends assistant/.env.sandbox (below)
./deploy.sh assistant assistant
```

`assistant/.env.sandbox` (gitignored; make it on the laptop that deploys):

```
CALENDAR_SERVICE_URL=http://calendar:8080/campaign-calendar
CALENDAR_PUBLIC_URL=https://calendar-exceptionhandlers.hack.digit.org/campaign-calendar
ASSISTANT_ALLOWED_ORIGINS=https://console-exceptionhandlers.hack.digit.org,http://localhost:3001
ASSISTANT_PROXIES=1
HCM_TIME_ZONE=Asia/Kolkata
USAGE_PAGE=on
USAGE_KEY=<an access code for the usage page>
USAGE_REPORT_URL=<optional: embed address of the Google Analytics report>
ANTHROPIC_API_KEY=<the Claude key; without it only plain English questions are answered>
```

- On the sandbox its settings were made on the server in `~/secrets/assistant.env` (the `USAGE_KEY` access code was generated there: read it with `./deploy.sh ssh`, never copy it into git or chat). Its `ANTHROPIC_API_KEY` is the team's Claude key (it was copied there from a laptop's `.env` without being shown), so Claude answers the chat; after `ASSISTANT_DAILY_CENTS` (100, one dollar) in a day it answers without AI. Without the key it answers only short English questions. It also sets `CALENDAR_URL`, `CALENDAR_ADD_URL` and `HCM_CONSOLE_URL` (the buttons under answers), and no `REACH_OUT_EMAIL`, so "Reach out to us" is not shown.
- **The sandbox always sets `HCM_URL`** and does not let a service change it, and the assistant refuses to start when `HCM_URL` and `CALENDAR_SERVICE_URL` are both set. `assistant.env` therefore has `NODE_OPTIONS=--import=data:text/javascript;base64,ZGVsZXRlIHByb2Nlc3MuZW52LkhDTV9VUkw7` (decoded: `delete process.env.HCM_URL;`), which removes it before the app reads its settings.
- The console's nginx sends `/kalenda/` to the assistant's `/assistant/`, and `/kalenda/dashboard/` to its `/assistant/usage/`. `ASSISTANT_URL` in `console/shared-calendar/globalConfigs.js` is `/kalenda`, and `TELEMETRY_BACKEND_URL` is `/kalenda/dashboard/v1/website`, so the browser stays on the console's address. Empty `ASSISTANT_URL` switches the chat off.
- nginx looks up `assistant` once, at start-up, like `calendar`: deploy `assistant` before `console`, or the console does not start.
- It only reads the calendar. Its own file (questions with personal details removed, ratings, usage counts) is lost on a redeploy.
- The first `console` deploy with the chat needs `./console/build-shared-calendar.sh` again.

## Day to day

Run these from this folder (`shared-health-campaign-calendar/`):

```bash
./deploy.sh <dir> <name>           # build what is pushed to GitHub on the current branch (normal path)
./deploy.sh --local <dir> <name>   # build your working copy, uncommitted changes included (quick tests)
./deploy.sh logs calendar          # follow the logs (Ctrl-C to stop)
./deploy.sh list                   # services and addresses
./deploy.sh limits                 # CPU and memory used by the team
./deploy.sh remove <name>          # stop and remove a service
./deploy.sh ssh                    # shell on the server
```

The first build takes a minute or two, and later builds are faster. A new address needs about a minute for its certificate.

Deploy only what passes the checks on GitHub: `.github/workflows/shared-calendar-ci.yml` (the calendar service, the HCM share step, Kalenda and a security scan) and `.github/workflows/frontend-ci.yml` (the website: lint, tests, build). They check; they do not deploy.

## Our console build (`console/`)

All teams share one HCM console on the sandbox. Ours is a separate build of the same React 19 console (`DIGIT-Frontend/health/micro-ui-react19/web`, "console" variant), with the team's change: the "share on the shared calendar?" step at **Create Campaign** (Swathi), which sends the campaign to the calendar backend. An nginx container serves it:

| Path | Goes to |
|---|---|
| `/console/` | our build |
| `/shared-calendar/` | the shared calendar view (`frontend/`, Swathi's app), built for this path |
| `/campaign-calendar/` | the calendar backend (`calendar` service) |
| everything else | the shared sandbox HCM (`$HCM_URL`): its APIs, `/hcm-assets/`, `/hcm-maps/` |

Sign in with the team's HCM login, as on the shared console. Campaigns, users and data are the shared sandbox ones.

```bash
# Node 20 is needed. On macOS: export PATH="/opt/homebrew/opt/node@20/bin:$PATH"
./console/build.sh                      # stop `yarn start` first; takes a few minutes
./console/build-shared-calendar.sh      # the calendar view, about a minute
./deploy.sh --local console console     # always --local: the builds are not in git
```

The console image needs both builds. `build-shared-calendar.sh` leaves the app's code as it is: it builds `frontend/` with `PUBLIC_PATH=/shared-calendar/` and swaps in `console/shared-calendar/globalConfigs.js`, the sandbox settings (tenant `kb`, the calendar backend and our console on the same host, the Google client id; no secrets). They also load Google Tag Manager `GTM-W8NM265Q`, whose Google Analytics 4 tag (`G-H62L9W4QK7`) counts visits and the website's events; the reports are on the [Looker Studio dashboard](https://datastudio.google.com/reporting/29806636-4357-41df-96b0-4cfe18615645/page/hz0FG).

Deploy `calendar` before `console`: nginx looks up `calendar` when it starts and does not start without it.

**Local development** of the console: in `DIGIT-Frontend/health/micro-ui-react19/web`, run `yarn start` and open http://localhost:3000/workbench-ui/. The dev server proxies the HCM APIs to the sandbox. It has no route for `/campaign-calendar`, so the share step reaches the calendar backend only on our deployed console.

**Add a service** (for example a web front end): create a folder with a `Dockerfile` whose service listens on `0.0.0.0:$PORT`, then run `./deploy.sh web web --port 3000`. Its address follows the same pattern, with `web` as `<service>`.

## One-time setup (already done on the team lead's laptop)

The Hub allows **one SSH key per team**, so deploys run from the laptop that holds it. Teammates push to the branch and ask that person to deploy. If the team wants a shared deploy key instead, replace the key on the Hub home page. Replacing it disconnects the current key's open sessions.

1. On the Hub home page, **SSH access** shows the key and the login command (`ssh exceptionhandlers@<server>`).
2. Add an SSH alias, using the server address from that command:
   ```
   Host hcm-sandbox
     HostName <server address from the Hub home page>
     User exceptionhandlers
     IdentityFile ~/.ssh/id_ed25519
     IdentitiesOnly yes
     ServerAliveInterval 30
   ```
3. Check it: `ssh hcm-sandbox hack-limits`.

## What the sandbox gives the service

| Variable | Value |
|---|---|
| `PORT` | The port given to `--port` (default 8080). Listen on `0.0.0.0`. |
| `HCM_URL` | The sandbox HCM APIs (tenant `kb`). Internal HCM parts (its database, Kafka, Redis) are not reachable. |
| `DATABASE_URL` | The hackathon Postgres, **read-only** (queries stop after 5 minutes). |
| `TEAM` | `exceptionhandlers` |

**Secrets** (database passwords, admin keys, API keys) are environment variables, never part of the image or of git:
1. Write them to `<dir>/.env.sandbox`. It is gitignored.
2. Run `./deploy.sh secrets <dir> <name>`. It copies the file to `~/secrets/<name>.env` on the server (readable only by the team user).
3. Redeploy `<name>`. Every deploy passes that file to `hack-deploy --env-file`, which stores it as a Kubernetes secret and keeps it across deploys. The platform's own variables (`PORT`, `HCM_URL`, `TEAM`, `DATABASE_URL`) always win.

To drop them: delete `~/secrets/<name>.env` on the server and deploy once with `./deploy.sh --local <dir> <name> --env-clear`. The values sit on a shared server, so use keys made for the hackathon and revoke them afterwards.

**Storage:** `DATABASE_URL` is read-only and a service has no persistent disk. Anything a service writes to its own files, for example Kalenda's SQLite in `/app/data`, is **lost on every redeploy or restart**. The calendar's data is safe: it is in `teamdb` (above). Plan for it:
- keep seed data (partner campaigns, settings) in the repo and load it at start-up;
- pull HCM campaigns again from `HCM_URL` on start;
- add an export endpoint for anything entered during the demo.

## Limits

- Each service gets 1 CPU and 1 GiB by default. To change that: `./deploy.sh <dir> <name> --cpu 2 --mem 2Gi`.
- The team has 8 CPU, 16 GiB and 20 containers in total, and the organisers can raise it.
- All teams share one server with HCM, so ask for what you need, not more.

## Rules that apply to the service

- **Data:** the data is anonymised but sensitive.
  - Never commit data dumps.
  - Show aggregates, not individual records.
  - Don't copy data off the sandbox.
  - Don't try to identify anyone.
- **HCM API errors:** don't log or paste error responses as they are. They can contain the auth token and the data sent, including phone numbers.
- **Credentials:** never commit passwords or tokens. Read them from environment variables (`.env` / `.env.sandbox` are gitignored).
- **Test contacts:** use made-up phone numbers and emails in HCM, for example `1000000001`. Numbers starting with 6 to 9 can belong to real people.
