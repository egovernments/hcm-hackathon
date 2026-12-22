# Deploying FieldWatch on the hackathon sandbox

The backend runs as two services in our team's space on the sandbox (`team-unknown`):

| Service | Folder | Command | Address from other services | Memory |
|---|---|---|---|---|
| `db`: our own Postgres for flags, audit trail and rules | `db/` | `hack-deploy db --port 5432 --mem 1Gi` | `db:5432` | 1 Gi |
| `api`: the FieldWatch engine (Spring Boot) | `engine/` | `hack-deploy api --mem 2Gi` | `http://api:8080` | 2 Gi |

The dashboard will be a third service later. Together they fit well inside the team limit of 8 CPUs, 16 Gi and 20 containers.

## What the sandbox gives a service, and what it does not

Checked against the sandbox's `hack` tool on 22 Dec 2026.

- **Only four environment variables:** `PORT`, `HCM_URL`, `TEAM` and `DATABASE_URL`. `hack-deploy` has no option to set others. That is why each folder has a `secrets/` folder, ignored by git, that is built into the image on the sandbox only.
- **`DATABASE_URL` is the shared read-only hackathon database** (`ngcentralprd`, the raw HCM tables per state schema such as `zf.project_task`). It is not our flag store. It is a `postgresql://` URL, not a JDBC URL.
- **No volumes.** A container keeps its files only until it restarts. If `db` restarts or is redeployed, every flag, audit row and rule version is lost. Deploy `db` once and avoid redeploying it.
- **No health checks.** `hack-deploy` only waits up to 120 s for the container to start. A crash after that shows up only in `hack-logs`.
- **Network rules for our containers:**
  - Our containers can reach each other by service name.
  - They can reach the internet (Maven, email, Telegram, the Claude API) and the hackathon database at `172.31.2.45:5432`.
  - They cannot reach any other private address.
- **Every service gets a public web address** (`<name>-unknown.hack.digit.org`), `db` included. Postgres does not speak HTTP, so that address does not expose the database, but nothing in the database should rely on it staying private.

## Steps on the sandbox

Do this once per person who deploys. Never commit the `secrets/` files, and never copy them off the sandbox.

```sh
ssh unknown@15.207.58.151                 # with the team key
git clone https://github.com/egovernments/hcm-hackathon.git
cd hcm-hackathon && git switch unknown
cd team-unknown/field-watch
```

1. **Write the database password** (any long random text):

   ```sh
   openssl rand -hex 24 > db/secrets/db_password
   ```

2. **Write the engine settings** in `engine/secrets/engine.env`. It is read by `sh`, so wrap any value that contains `$`, spaces or quotes in single quotes:

   ```sh
   FIELDWATCH_DB_URL=jdbc:postgresql://db:5432/fieldwatch
   FIELDWATCH_DB_USER=fieldwatch
   FIELDWATCH_DB_PASSWORD='<the same text as db/secrets/db_password>'
   # Sign-in (PR 32, 35). Demo supervisors fs-001..., ds-01..., cm and tester all use one password; only its hash goes here.
   FIELDWATCH_DEMO=true
   FIELDWATCH_DEMO_PASSWORD_HASH='<htpasswd -nbBC 10 "" "the-demo-password" | tr -d ":\n">'
   FIELDWATCH_DEMO_MAIL_TO=
   # Optional named users with their own passwords: user_id:bcrypt_hash, comma-separated
   FIELDWATCH_AUTH_USERS=''
   # Optional: the dashboard's address, so the browser may call the engine
   FIELDWATCH_ALLOWED_ORIGINS=
   FIELDWATCH_SALT='<long random text, 16 characters or more>'
   CLICKHOUSE_URL=https://clickhouse.hack.digit.org
   CLICKHOUSE_USER=unknown
   CLICKHOUSE_PASSWORD='<from the hub Credentials page>'
   FIELDWATCH_TENANT=zf
   FIELDWATCH_CAMPAIGN=<campaign number>
   FIELDWATCH_DAY=<campaign day, e.g. 2026-05-14>
   ```

3. **Deploy the database first, then the engine.** The engine stops at start-up if it cannot reach its database.

   ```sh
   (cd db && hack-deploy db --port 5432 --mem 1Gi)
   (cd engine && hack-deploy api --mem 2Gi)
   hack-list                      # shows the addresses
   hack-logs api                  # follow the engine's log
   ```

4. **Check it:** `https://api-unknown.hack.digit.org/health` should show `"data":"ready"`. `/docs` lists every call.
   Sign in with `POST /api/login` as `tester` and the demo password; `GET /api/me` shows the tester's block.
   The demo supervisors are made when the day first loads, only if the `assignment` table is empty.

To update the engine, run `git pull`, then `cd engine && hack-deploy api --mem 2Gi` again. Do not redeploy `db` unless you mean to empty it.

## Open problems

1. **ClickHouse may be unreachable from our containers.** `clickhouse.hack.digit.org` resolves to the sandbox server's own public address, and the server cannot connect to it. If containers cannot either, the engine starts but stays in `failed` and raises no flags. Ask the organisers for an address our containers can use. The fallback is a second source that reads the raw HCM tables through `DATABASE_URL`, which our containers are allowed to reach. That needs joins to get place codes, so it is about half a day of work.
2. **Settings are built into the image.** This is only acceptable because the image stays on the sandbox (`hack-deploy` loads it straight into the cluster and never pushes it anywhere). Ask the organisers for a way to pass environment variables or secrets, then remove the `secrets/` folders.
3. **Flags are lost when `db` restarts.** Before the demo, rerun the engine on the demo day: flags are keyed by rule, worker and day, so it raises the same flags again. Supervisors' review history cannot be rebuilt this way. A persistent volume, or a database the organisers host, would fix it.
