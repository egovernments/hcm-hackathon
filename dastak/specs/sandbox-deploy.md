# HCM sandbox: deploying a service

Reference copy of the organisers' guide (HCM Hackathon Hub, Docs, "Deploy your service on the HCM sandbox"), saved 22 Dec 2026, with Dastak's own values added at the top.

## For Dastak

| Item | Value |
| --- | --- |
| Server login | `ssh -i ~/.ssh/dastak.env spare2@15.207.58.151` (team handle `spare2`; key already added) |
| Folder with the Dockerfile | `hcm-hackathon/dastak/` on branch `dastak` (a copy already sits in the team's home folder on the server) |
| Deploy command | `hack-deploy dastak --env-file .env`, run from that folder |
| Secrets | In `dastak/.env` on the server only, never in git: `ANTHROPIC_API_KEY`, `HCM_USERNAME`, `HCM_PASSWORD`, `TENANT=kb`. Don't put `HCM_URL` or `DATABASE_URL` in it: the server sets those |
| Live address | `https://dastak-spare2.hack.digit.org` (first deployed 22 Dec, 18:23). Other services reach it at `http://dastak:8080` |
| New version | `git pull`, then `hack-deploy dastak --env-file .env` again |
| Logs | `hack-logs dastak` |
| Variables the service gets | `HCM_URL`, `DATABASE_URL`, `PORT`, `TEAM`; `TEAMDB_URL` set by the team on the server |

Open question for the organisers:

- ~~Whether a service can have storage that survives a redeploy.~~ Answered 23 Dec 2026: the organisers gave the team a permanent Postgres 16 at host `teamdb`, reachable only from deployed services. Dastak uses it through `TEAMDB_URL` (`server/db/backend.ts`); without it, SQLite in the container, lost on every redeploy.

## 1. What you need

- The code of your service, with a Dockerfile in its top folder. The Dockerfile tells the server how to build and start the service.
- An SSH key. On your team's home page on the hub, open "SSH access", paste your public key and save it. Each team has one key. The page then shows your login command. Never share the private key file (the one without `.pub`).
- The service must listen on one port, on address `0.0.0.0`. The default port is 8080.

## 2. Deploy one service

1. Log in: `ssh <team>@15.207.58.151`, where `<team>` is the team handle shown on the hub's Home page. If the connection times out, tell an organiser.
2. Get the code onto the server: `git clone <your repository>`.
3. Go into the folder that has the Dockerfile.
4. Run `hack-deploy`. It builds the service, starts it and prints its web address.
5. To deploy a new version: `git pull`, then `hack-deploy` again.

Other port: `hack-deploy --port 3000`. Image from a public registry, no code on the server: `hack-deploy --image <image>`.

### Secrets and other values

| Command | What it does |
| --- | --- |
| `hack-deploy --env-file .env` | Loads the `KEY=VALUE` lines from the file into the service |
| `hack-deploy --env-file .env --env DEBUG=1` | `--env` adds one more value, or overrides the file's |
| `hack-deploy --env-clear` | Removes the values you set |

Keep the file out of git, and readable only by you (`chmod 600 .env`).

## 3. More than one service

Each service has its own folder, Dockerfile and name.

| Folder | Command | Public address | Address from your other services |
| --- | --- | --- | --- |
| backend/ | `hack-deploy api` | `https://api-<team>.hack.digit.org` | `http://api:8080` |
| frontend/ | `hack-deploy web --port 3000` | `https://web-<team>.hack.digit.org` | `http://web:3000` |

A service without a name gets `https://<team>.hack.digit.org`.

## 4. Other commands

| Command | What it does |
| --- | --- |
| `hack-list` | Shows your services and their addresses |
| `hack-logs <name>` | Shows the logs of one service |
| `hack-remove <name>` | Stops and removes one service |
| `hack-limits` | Shows CPU and memory used and available |
| `hack-db` | Opens a read-only SQL prompt on the hackathon database |
| `hack-db --show` | Shows the read-only database login your services use |

## 5. Data and HCM

- Each service gets `DATABASE_URL` (the hackathon database, read-only; queries stop after 5 minutes) and `HCM_URL` (the sandbox HCM APIs). Services cannot reach HCM's internals (its database, Kafka, Redis).
- From a laptop, use the team's Postgres login on the hub's Credentials page.
- Don't log HCM error responses as they are: they can contain the auth token and the data sent.
- Each service also gets `PORT` and `TEAM`.
- The data is an anonymised copy of real campaign data. Don't try to identify anyone, and don't copy data off the sandbox.

## 6. Limits

- Each service starts with 1 CPU and 1 GB of memory. More: `hack-deploy api --cpu 2 --mem 4Gi`.
- Each team starts with 8 CPUs, 16 GB of memory and 20 containers in total. The organisers can raise it.
- The database is read-only. Data a service stores in its container (for example SQLite) is lost when the service is deployed again.
- All teams share one server with HCM. Ask for what you need, not more.
