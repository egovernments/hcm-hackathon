# Deploying FieldWatch on the hackathon sandbox

FieldWatch is three services in our team's space on the sandbox (`team-unknown`):

| Service | Folder | Command | Public address | Address from other services | Memory |
|---|---|---|---|---|---|
| `fieldwatch`: the engine (Spring Boot) | `../fieldwatch/` | `hack-deploy fieldwatch --mem 2Gi` | `https://fieldwatch-unknown.hack.digit.org` | `http://fieldwatch:8080` | 2 Gi |
| `fieldwatch-agent`: the AI agent (Spring Boot), optional | `../fieldwatch-agent/` | `hack-deploy fieldwatch-agent` | Only the engine calls it, with a token | `http://fieldwatch-agent:8080` | 1 Gi |
| `fieldwatch-dashboard`: the dashboard (React, served by nginx) | `../fieldwatch-ui/` | `hack-deploy fieldwatch-dashboard --mem 256Mi` | `https://fieldwatch-dashboard-unknown.hack.digit.org` | `http://fieldwatch-dashboard:8080` | 256 Mi |

The dashboard's nginx passes `/api` and `/health` to `fieldwatch`, so the browser sees one address. nginx looks the
engine up when it starts, so deploy `fieldwatch` first.

**Where the data is.** The engine reads HCM's records through `DATABASE_URL` (read only) and keeps flags, the audit trail
and rule versions in **a schema of its own in the same hackathon database**, with a team login that may write there
(`FIELDWATCH_DB_URL`). The organisers have given us that login and the schema; ask the team for the values. Flags then
survive a redeploy, and there is no database service of our own to run. The engine
makes and updates its tables there when it starts.

## What the sandbox gives a service, and what it does not

Checked against the sandbox's `hack` tool on 22 Dec 2026.

- **Four environment variables are always set:** `PORT`, `HCM_URL`, `TEAM` and `DATABASE_URL`. `hack-deploy` also takes `--env KEY=VALUE` and `--env-file FILE` (a file in your home folder, stored as a secret in the cluster and given to the container as environment variables). We use `--env-file`.
- **Settings work like in the HCM services.** The images hold no settings. The engine's `application.yml` holds the defaults, and any environment variable overrides them through Spring's relaxed binding, as the Helm `env` of a health service does: for example `FIELDWATCH_DAY`, `SPRING_KAFKA_BOOTSTRAP_SERVERS` or `JAVA_OPTS`. Every variable is listed in `../fieldwatch/.env.example`. The dashboard's nginx reads `FIELDWATCH_ENGINE_URL` when it starts; we set it to `http://fieldwatch:8080`.
- **`DATABASE_URL` is the shared read-only hackathon database** (the raw HCM tables, one schema per state). The engine reads the campaign day from it, so no login has to be set for that. It is not our flag store. It is a `postgresql://` URL, not a JDBC URL.
- **No volumes.** A container keeps its files only until it restarts. That is why flags belong in the hackathon database, not in a container.
- **No health checks.** `hack-deploy` only waits up to 120 s for the container to start. A crash after that shows up only in `hack-logs`.
- **Network rules for our containers:**
  - Our containers can reach each other by service name.
  - They can reach the internet (Maven, email, Telegram, the Claude API) and the hackathon database in `DATABASE_URL`.
  - They cannot reach any other private address.
- **Every service gets a public web address** (`<name>-unknown.hack.digit.org`).

## Steps on the sandbox

Do this once per person who deploys. Keep the settings file in your home folder, outside the repository: never commit it and never copy it off the sandbox.

```sh
ssh <team>@<sandbox host>                 # with the team key; ask the team for both
git clone https://github.com/egovernments/hcm-hackathon.git
cd hcm-hackathon && git switch unknown
cd team-unknown/docs
```

1. **Write the engine settings** in `~/fieldwatch-private/engine.env` (`mkdir -m 700 ~/fieldwatch-private` first). One `KEY=VALUE` per line; wrap any value that contains `$`, spaces or quotes in single quotes:

   ```sh
   # Our schema in the hackathon database: the host and database are the ones in DATABASE_URL.
   FIELDWATCH_DB_URL='jdbc:postgresql://<host>:5432/<database>?currentSchema=<our schema>&sslmode=require'
   FIELDWATCH_DB_USER=<team login that may write in our schema>
   FIELDWATCH_DB_PASSWORD='<its password>'
   FIELDWATCH_DB_POOL=5                     # our login may open 20 connections, shared by every engine that uses it
   # Demo supervisors fs-001..., ds-01... and cm use one password. Keep it in the team: cm sees every district.
   # Make each hash with: htpasswd -nBC 10 '' | tr -d ':\n'   (it asks for the password)
   FIELDWATCH_DEMO=true
   FIELDWATCH_DEMO_PASSWORD_HASH='<hash of the demo password>'
   FIELDWATCH_DEMO_MAIL_TO=                 # one inbox of the team that gets every demo supervisor's emails
   # Users with their own passwords: user_id:bcrypt_hash, comma-separated. tester's password is public, in SUBMISSION.md.
   FIELDWATCH_AUTH_USERS='tester:<hash of the published password>'
   # The addresses the dashboard runs on. It replaces the default, so keep the two localhost entries.
   FIELDWATCH_ALLOWED_ORIGINS='https://fieldwatch-dashboard-unknown.hack.digit.org,http://localhost:[*],http://127.0.0.1:[*]'
   FIELDWATCH_DASHBOARD_URL=https://fieldwatch-dashboard-unknown.hack.digit.org   # links in alert emails
   FIELDWATCH_SALT=                         # openssl rand -hex 24; changing it later raises every flag again
   FIELDWATCH_TENANT=<state tenant>
   FIELDWATCH_CAMPAIGN=<campaign number>
   FIELDWATCH_DAY=<campaign day, YYYY-MM-DD>
   # demo: flags are reported after 30 seconds, 1 or 2 minutes. A real campaign takes production: 12, 24 or 48 hours.
   FIELDWATCH_ENVIRONMENT=demo
   # Emails: HCM's Kafka cannot be reached from the sandbox, so the engine sends to a mail server itself. Leave the host empty for no emails.
   # Only field supervisors get emails, and only about new high flags. The first start with it also sends those that have been waiting.
   FIELDWATCH_SMTP_HOST=<mail server, such as smtp.example.org>
   FIELDWATCH_SMTP_PORT=587
   FIELDWATCH_SMTP_USERNAME=<its user>
   FIELDWATCH_SMTP_PASSWORD='<its password or app password>'
   FIELDWATCH_SMTP_FROM=<the sender's address>
   # Optional: the campaign before it in the same state, for questions such as "How many visits did the last campaign have?"
   FIELDWATCH_LAST_CAMPAIGN=<its campaign number>
   FIELDWATCH_LAST_CAMPAIGN_DAY=<its last day, YYYY-MM-DD>
   ```

2. **Deploy the engine.** It stops at start-up if it cannot reach its database. Its first start creates the tables in our schema.

   ```sh
   (cd ../fieldwatch && hack-deploy fieldwatch --mem 2Gi --env-file ~/fieldwatch-private/engine.env)
   hack-list                      # shows the addresses
   timeout -s INT 15 hack-logs fieldwatch   # the engine's log; hack-logs follows until stopped
   ```

3. **Check it:** open the address that `hack-list` shows for `fieldwatch`, with `/fieldwatch` behind it: `/fieldwatch/health` should show `"data":"ready"`. `/docs` lists every call.
   Sign in with `POST /api/login` in `/docs`, as `tester` with the published password; `GET /api/me` shows the tester's block.
   Check that the published password does not open `cm`.
   The demo supervisors are made when the day first loads, only if the `assignment` table is empty.

4. **Set up the demo team**, once, when health says `"data":"ready"`. It picks 24 distributors with many kinds of flags, makes the
   supervisors above them (`national_1`, `provincial_1`, `district_1` and `_2`, `facility_1` to `_6`), points `tester` to one of the health
   facilities, and removes the flags about everybody else. Without this step the engine keeps one supervisor per ward and district, and every flag.

   ```sh
   (set -a; . ~/fieldwatch-private/engine.env
    url=${FIELDWATCH_DB_URL#jdbc:}
    PGPASSWORD=$FIELDWATCH_DB_PASSWORD PGSSLMODE=require psql -X -v ON_ERROR_STOP=1 -U "$FIELDWATCH_DB_USER" -d "${url%%\?*}" \
      -f ../fieldwatch/src/main/resources/db/demo-team.sql)
   ```

   The supervisors sign in with the demo password. The script stops without a change when there is a team already, or when a supervisor
   has worked on a flag.

5. **Deploy the AI agent**, if you want AI. Do it after step 4, so only the team's flags are sent. Write `~/fieldwatch-private/agent.env` from
   `../fieldwatch-agent/.env.example`: a new token for our state in `AGENT_TOKENS`, and the model. For Claude, the organisers must have approved
   sending masked flags to Anthropic. Then add the address and the same token to `engine.env` and deploy the engine again:

   ```sh
   (cd ../fieldwatch-agent && hack-deploy fieldwatch-agent --env-file ~/fieldwatch-private/agent.env)
   # engine.env: FIELDWATCH_AGENT_URL=http://fieldwatch-agent:8080, FIELDWATCH_AGENT_TOKEN=<the token>, FIELDWATCH_AI_ENABLED=true
   (cd ../fieldwatch && hack-deploy fieldwatch --mem 2Gi --env-file ~/fieldwatch-private/engine.env)
   ```

6. **Deploy the dashboard** once the engine runs. Its image builds the site with `VITE_USE_MOCK=false`, so it calls the engine.
   It needs no secrets. Its one setting, `FIELDWATCH_ENGINE_URL`, is the engine's address inside the sandbox. The AI comment check stays off: a built site has no AI helper.

   ```sh
   (cd ../fieldwatch-ui && hack-deploy fieldwatch-dashboard --mem 256Mi --env FIELDWATCH_ENGINE_URL=http://fieldwatch:8080)
   ```

   Open `https://fieldwatch-dashboard-unknown.hack.digit.org` and sign in as `tester`. `/health` on that address shows the engine's answer.
   The engine must list the dashboard's address in `FIELDWATCH_ALLOWED_ORIGINS`, and `FIELDWATCH_DASHBOARD_URL` makes
   the links in alert emails open it (step 1).

To update the engine, run `git pull`, then `cd team-unknown/fieldwatch && hack-deploy fieldwatch --mem 2Gi --env-file ~/fieldwatch-private/engine.env` again.
To see whether emails go out: `hack-logs fieldwatch` shows "Handed 2 alert emails to the mail service", or "was not handed over" when the mail server refuses.
Without `--env-file`, `hack-deploy` keeps the variables of the last deploy. After changing the file, deploy again with it.
To update the dashboard, `cd team-unknown/fieldwatch-ui && hack-deploy fieldwatch-dashboard --mem 256Mi --env FIELDWATCH_ENGINE_URL=http://fieldwatch:8080`.

Do not `hack-remove` a service just to redeploy it: removing deletes its certificate, and Let's Encrypt gives one address only 5 certificates a week. The dashboard moved from `fieldwatch-ui` to `fieldwatch-dashboard` on 24 December for that reason. Remove a service only when its new pod stays Pending.
If your `engine.env` is older than this guide, go through step 1 again first: the tester needs its own entry in `FIELDWATCH_AUTH_USERS`,
and the demo password must not be the published one. Repeat the checks of step 3 after every update.

## Open problems

1. **The shared cluster can be full.** A new service then stays `NOT READY` in `hack-list` and has no log lines. It starts by itself when a place opens; only the organisers can make room. Deploy over a running service, never remove it first: another team may take its place.
