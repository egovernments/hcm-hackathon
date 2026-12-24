# Deploy on the HCM sandbox

How to put this service on the hackathon sandbox server. The organisers' guide is on the hub under Docs; this page
adds what is specific to this folder. The server address and your team handle are on the hub, not here: this
repository is public.

## Before you start

- `hack-deploy` gives the service a public web address. The service has no sign-in yet, so anyone with the address
  can pick any campaign. Agree in the team before the first deploy.
- Never set `SHOW_PERSONAL_DATA` on the sandbox. Without it, names and locations stay masked.

## 1. SSH access (once per team)

1. Print your public key: `cat ~/.ssh/id_ed25519.pub`. No key yet? Run `ssh-keygen -t ed25519` first.
2. On the hub, open Home, then "SSH access". Paste the one line and save.
3. Copy the login command the hub now shows: `ssh <team>@<sandbox-host>`.

Each team has one key, and saving a new one replaces the old one. The team's Airflow ([../airflow](../airflow/README.md))
is deployed with that key, so ask in the team before you save yours: the person who holds the key deploys. Never
paste or send the file without `.pub`: that is the private key.

Optional shortcut, in `~/.ssh/config` on your laptop:

```
Host hcm-sandbox
  HostName <sandbox-host>
  User <team>
  IdentityFile ~/.ssh/id_ed25519
```

Then `ssh hcm-sandbox` logs in.

## 2. Get the code (once)

The repository is public, so the server needs no git login. Do not put a GitHub token on the shared server; push
from your laptop.

```
git clone --depth 1 --branch unifyhack --filter=blob:none --sparse https://github.com/egovernments/hcm-hackathon.git
cd hcm-hackathon
git sparse-checkout set hackathon/reporting
cd hackathon/reporting
```

This fetches only this folder, not the whole repository.

## 3. Settings and secrets (once)

On the server, in `hackathon/reporting`:

```
touch .env && chmod 600 .env
nano .env
```

One `KEY=value` per line, without quotes:

| Key | Needed | Value |
| --- | --- | --- |
| `CLICKHOUSE_HOST`, `CLICKHOUSE_PORT`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` | Yes | The read-only account |
| `CLICKHOUSE_SECURE` | Yes | `true` |
| `TENANT_ID`, `CAMPAIGN_NUMBER` | Yes | The default tenant and campaign |
| `ALLOWED_HOSTS` | Yes | The public host name of the service, without `https://` |
| `ANTHROPIC_API_KEY` | For chat | Without it, "Start without chat" still works |
| `CLAUDE_MODEL`, `BOUNDARY_LOCALE` | No | See [backend/README.md](backend/README.md) |

- The public host name is in the hub guide: a service without a name gets the short address for your team.
  `hack-deploy` prints it too.
- The platform sets `PORT`, `HCM_URL`, `TEAM` and `DATABASE_URL` itself. This service does not read them.
- `.env` is already in `.gitignore` and `.dockerignore`, so it reaches neither git nor the image.
- Type the values on the server. Do not send them through chat or commit them.

## 4. Deploy

From `hackathon/reporting` on the server:

```
cp backend/Dockerfile Dockerfile
hack-deploy --port 8000 --env-file .env
```

- The copy is needed because `hack-deploy` builds from the current folder, and the image needs both `backend` and
  `frontend`.
- The first build downloads the Node and Python images and takes a few minutes.
- Open the printed address and ask for "Coverage by LGA for cycle 1".

## 5. Deploy a new version

```
git pull
cp backend/Dockerfile Dockerfile
hack-deploy --port 8000
```

Without `--env-file`, the service keeps the variables from the last deploy.

## 6. Check and fix

| Command | Shows |
| --- | --- |
| `hack-list` | The service and its address |
| `hack-logs <name>` | Server logs |
| `hack-limits` | CPU and memory in use |
| `hack-remove <name>` | Stops and removes the service and its variables |

| Symptom | Cause | Fix |
| --- | --- | --- |
| Every page answers 400 "Invalid host header" | `ALLOWED_HOSTS` does not match the public host | Correct it in `.env`, then `hack-deploy --port 8000 --env-file .env` |
| The service never becomes ready | The platform's health check may use another host name | Ask the organisers which host it uses and add it to `ALLOWED_HOSTS` |
| "Could not reach ClickHouse" | The sandbox cannot reach the ClickHouse server | Ask the organisers to allow it |
| "ClickHouse is not configured" | `.env` was not passed, or a later `--env` replaced it | Deploy again with `--env-file .env` |
| The build cannot find `frontend/` | `hack-deploy` ran in `backend/` | Run it from `hackathon/reporting` after the copy |

To change one variable, edit `.env` and pass `--env-file .env` again. A lone `--env KEY=value` removes every other
variable.

## Report service (Java)

The steps above are for the Python service. For the Java service:

1. Build from `hackathon/reporting`: `docker build -f report-service/Dockerfile -t report-service .`
2. Give it the settings listed under `report-service` in `compose/docker-compose.yml`, from an environment file on the server. `REPORT_INTERNAL_CREDENTIAL` must equal the password of the Airflow Connection `report_service`.
3. Give it its own Postgres database. It creates its tables at the first start.
4. Expose only `/report-service/v1`, behind the gateway that fills `RequestInfo.userInfo`. Never expose `/report-service-internal`, and never expose the service without the gateway: it trusts `userInfo`.
5. Set `ANTHROPIC_API_KEY` on the server for chat. Without it chat answers `ASSISTANT_UNAVAILABLE`.
6. Insights and alerts need no tenant setting: the DAG `insight_refresh` refreshes every campaign with a completed report run, and each completed run refreshes its own campaign.
