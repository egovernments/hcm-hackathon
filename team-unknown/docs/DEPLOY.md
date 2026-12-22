# Deploying FieldWatch on the hackathon sandbox

The backend is one service in our team's space on the sandbox (`team-unknown`):

| Service | Folder | Command | Address from other services | Memory |
|---|---|---|---|---|
| `api`: the FieldWatch engine (Spring Boot) | `../fieldwatch/` | `hack-deploy api --mem 2Gi` | `http://api:8080` | 2 Gi |

The dashboard will be a second service later.

**Where the data is.** The engine reads HCM's records through `DATABASE_URL` (read only) and keeps flags, the audit trail
and rule versions in **a schema of its own in the same hackathon database**, with a team login that may write there
(`FIELDWATCH_DB_URL`). Ask the organisers for that login. Flags then survive a redeploy, and there is no database
service of our own to run.

**Until that login exists,** the sandbox still runs the old `db` service (plain Postgres). Do not remove or redeploy it:
it holds the live flags. If it is lost anyway, start a plain one again with
`hack-deploy db --image postgres:16-alpine --port 5432 --mem 1Gi --env-file <file with POSTGRES_DB, POSTGRES_USER and POSTGRES_PASSWORD>`
and redeploy `api`.

## What the sandbox gives a service, and what it does not

Checked against the sandbox's `hack` tool on 22 Dec 2026.

- **Four environment variables are always set:** `PORT`, `HCM_URL`, `TEAM` and `DATABASE_URL`. Since 22 December `hack-deploy` also takes `--env KEY=VALUE` and `--env-file FILE` (a file in your home folder, stored as a secret in the cluster). The engine still reads its settings from `secrets/engine.env`, which is built into the image on the sandbox only; moving it to `--env-file` is open problem 1.
- **`DATABASE_URL` is the shared read-only hackathon database** (the raw HCM tables, one schema per state). The engine reads the campaign day from it, so no login has to be set for that. It is not our flag store. It is a `postgresql://` URL, not a JDBC URL.
- **No volumes.** A container keeps its files only until it restarts. That is why flags belong in the hackathon database, not in a container.
- **No health checks.** `hack-deploy` only waits up to 120 s for the container to start. A crash after that shows up only in `hack-logs`.
- **Network rules for our containers:**
  - Our containers can reach each other by service name.
  - They can reach the internet (Maven, email, Telegram, the Claude API) and the hackathon database in `DATABASE_URL`.
  - They cannot reach any other private address.
- **Every service gets a public web address** (`<name>-unknown.hack.digit.org`).

## Steps on the sandbox

Do this once per person who deploys. Never commit the `secrets/` files, and never copy them off the sandbox.

```sh
ssh <team>@<sandbox host>                 # with the team key; ask the team for both
git clone https://github.com/egovernments/hcm-hackathon.git
cd hcm-hackathon && git switch unknown
cd team-unknown/docs
```

1. **Write the engine settings** in `../fieldwatch/secrets/engine.env`. It is read by `sh`, so wrap any value that contains `$`, spaces or quotes in single quotes:

   ```sh
   # Our schema in the hackathon database: the host and database are the ones in DATABASE_URL.
   FIELDWATCH_DB_URL='jdbc:postgresql://<host>:5432/<database>?currentSchema=<our schema>&sslmode=require'
   FIELDWATCH_DB_USER=<team login that may write in our schema>
   FIELDWATCH_DB_PASSWORD='<its password>'
   FIELDWATCH_DB_POOL=5                     # each team has 10 connections; the engine also opens 2 to read HCM
   # Demo supervisors fs-001..., ds-01... and cm use one password. Keep it in the team: cm sees every district.
   # Make each hash with: htpasswd -nBC 10 '' | tr -d ':\n'   (it asks for the password)
   FIELDWATCH_DEMO=true
   FIELDWATCH_DEMO_PASSWORD_HASH='<hash of the demo password>'
   FIELDWATCH_DEMO_MAIL_TO=
   # Users with their own passwords: user_id:bcrypt_hash, comma-separated. tester's password is public, in SUBMISSION.md.
   FIELDWATCH_AUTH_USERS='tester:<hash of the published password>'
   # The addresses the dashboard runs on. It replaces the default, so keep the two localhost entries.
   # FIELDWATCH_ALLOWED_ORIGINS='https://<dashboard address>,http://localhost:[*],http://127.0.0.1:[*]'
   FIELDWATCH_SALT=                         # openssl rand -hex 24; changing it later raises every flag again
   FIELDWATCH_TENANT=<state tenant>
   FIELDWATCH_CAMPAIGN=<campaign number>
   FIELDWATCH_DAY=<campaign day, YYYY-MM-DD>
   ```

2. **Deploy the engine.** It stops at start-up if it cannot reach its database. Its first start creates the tables in our schema.

   ```sh
   (cd ../fieldwatch && hack-deploy api --mem 2Gi)
   hack-list                      # shows the addresses
   hack-logs api                  # follow the engine's log
   ```

3. **Check it:** open the address that `hack-list` shows for `api`. `/health` should show `"data":"ready"`. `/docs` lists every call.
   Sign in with `POST /api/login` in `/docs`, as `tester` with the published password; `GET /api/me` shows the tester's block.
   Check that the published password does not open `cm`.
   The demo supervisors are made when the day first loads, only if the `assignment` table is empty.

**The engine moved** on 22 December from `field-watch/engine` to `team-unknown/fieldwatch`, and this guide from `field-watch` to `team-unknown/docs`. If you deployed before that, move your settings once after `git pull`, from the top of the repository:
`mkdir -p team-unknown/fieldwatch/secrets && mv team-unknown/field-watch/engine/secrets/engine.env team-unknown/fieldwatch/secrets/`

To update the engine, run `git pull`, then `cd team-unknown/fieldwatch && hack-deploy api --mem 2Gi` again.
If your `engine.env` is older than this guide, go through step 1 again first: the tester needs its own entry in `FIELDWATCH_AUTH_USERS`,
and the demo password must not be the published one. Repeat the checks of step 3 after every update.

## Open problems

1. **Settings are built into the image.** This is only acceptable because the image stays on the sandbox (`hack-deploy` loads it straight into the cluster and never pushes it anywhere). `hack-deploy --env-file` now stores them as a cluster secret instead; switch to it and remove the `secrets/` folder.
2. **A write login for our schema in the hackathon database.** Until the organisers give it, flags live in the old `db` container and are lost if it restarts. Flags are keyed by rule, worker and day, so the engine raises the same ones again; supervisors' review history cannot be rebuilt.
