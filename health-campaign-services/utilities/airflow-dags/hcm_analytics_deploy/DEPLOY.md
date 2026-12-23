# Deploy Airflow from the `the-daily-dozen` branch

Step-by-step guide for running your own copy of our Airflow (the HCM analytics pipeline
`pg_to_bronze` → silver → gold, plus the next-best-action DAGs) from this repository. It is written so that
your copy **cannot touch the team's live pipeline**: every step uses your own name, your own databases
and your own passwords, and every DAG starts paused.

For what the files in this folder do, see [README.md](README.md). This guide only covers deploying.

## 0. What must stay untouched

The team's live stack runs from the same code. These are the things a second copy could break, and how
this guide keeps clear of them:

| Live thing | What would go wrong | How you avoid it |
|---|---|---|
| Sandbox service **`airflow`** | `bash build.sh` as it is redeploys it, replacing the live Airflow | Deploy under another name (step 5) |
| Airflow metadata in the team Postgres (`teamdb`, database `airflow`) | Two schedulers on one metadata database run each other's DAGs and overwrite pauses and history | Leave `AIRFLOW__DATABASE__SQL_ALCHEMY_CONN` out (SQLite inside the container), or use a database of your own |
| ClickHouse database of the live pipeline (`dailydozen_workspace` on the shared ClickHouse) | A second `pg_to_bronze` moves the silver window mark the live one relies on, and doubles the load on ClickHouse | Point your copy at your own ClickHouse database (step 3) |
| Next-best-action tables in the team Postgres (schema `nba`) | `supervisor_next_best_action_daily` **inserts** cards and runs there; a second copy adds a second set of cards to the live dashboards | Leave the `INSIGHTS_*` settings out, or point them at a Postgres of your own |
| The team's HCM Postgres login (20 connections, 10 minutes per query) | Two pipelines share the same limits | Keep your `pg_to_bronze` paused unless you need it, and pause it again when done |
| Team quota (CPU / memory) | A copy uses 1 CPU and 3 GiB | Remove it when you are done (step 8) |

If you are not sure whether a setting points at a live system, leave it out: a DAG with a missing
setting fails with a clear message and changes nothing.

## 1. What you need

- Access to this repository (read is enough) and `git`, `bash`, `curl`, `patch`.
- Internet access to `raw.githubusercontent.com` (the build fetches the upstream DAGs and DDL at pinned commits).
- Somewhere to run a container:
  - the hackathon sandbox, with `hack-deploy` / `hack-remove` / `hack-logs`, or
  - any machine with Docker.
- A ClickHouse you may write to, with:
  - a database for your copy (a new, empty one is best: the first run creates every table);
  - a user that can create tables and views in it;
  - a named collection **`pg_hcm`** pointing at an HCM Postgres with a **read-only** login
    (`pg_to_bronze` refers to it by name only; it never sees the Postgres password).

## 2. Get the code

Work in a fresh clone, so nothing of the live deploy folder on the server is changed:

```bash
git clone --branch the-daily-dozen --depth 1 https://github.com/egovernments/hcm-hackathon.git hcm-airflow-copy
cd hcm-airflow-copy/health-campaign-services/utilities/airflow-dags/hcm_analytics_deploy
```

The build only needs `health-campaign-services/utilities/airflow-dags` and `health-campaign-services/insights-engine`.
A sparse checkout of those two folders works too.

## 3. Your settings (two files, both git-ignored)

Both files live in this folder; `*.env` is git-ignored here. Never commit them and never copy values from
the team's live files.

**`my-secrets.env`**: read by `build.sh`, written into the image's `Dockerfile` (mode 600).

```bash
AIRFLOW_SECRET_KEY=<a new random string, e.g. from: openssl rand -hex 32>
AIRFLOW_ADMIN_PASSWORD=<a new password for the Airflow UI user "admin">
CH_PASSWORD=<placeholder: the real ClickHouse connection is set in my-airflow.env below>
AIRFLOW_BASE_URL=<the address your Airflow UI will have, e.g. http://localhost:8080>
```

**`my-airflow.env`**: passed to the container at start; it overrides the image's defaults.

```bash
# Every DAG starts paused; you turn on only what you need (step 6).
AIRFLOW__CORE__DAGS_ARE_PAUSED_AT_CREATION=True

# Your ClickHouse. "schema" is your database; "secure": true for HTTPS on port 443, false for plain HTTP (8123).
AIRFLOW_CONN_CLICKHOUSE_DEFAULT={"conn_type":"generic","host":"<your-clickhouse-host>","port":443,"login":"<user>","password":"<password>","schema":"<your_database>","extra":{"secure":true}}
# The database pg_to_bronze writes bronze into. Must be the same as "schema" above.
HCM_CH_DATABASE=<your_database>

# Optional: keep Airflow's history across redeploys in a Postgres database OF YOUR OWN.
# Leave it out to use SQLite inside the container (lost on every redeploy). Never the team's "airflow" database.
# AIRFLOW__DATABASE__SQL_ALCHEMY_CONN=postgresql+psycopg2://<user>:<password>@<host>:5432/<your_airflow_db>

# Optional, only for the next-best-action DAGs, and only with a Postgres of your own.
# Without them, supervisor_next_best_action_daily and nba_to_bronze fail with "setting X is missing".
# The full list is in ../dags/supervisor_next_best_action/.env.example
# INSIGHTS_DB_HOST=...  INSIGHTS_DB_PORT=...  INSIGHTS_DB_NAME=...  INSIGHTS_DB_USER=...  INSIGHTS_DB_PASSWORD=...
```

Then lock them down:

```bash
chmod 600 my-secrets.env my-airflow.env
```

## 4. Check the build without deploying

```bash
bash build.sh --stage-only
```

This needs no secrets and deploys nothing. It fetches the upstream files, applies `hcm_analytics.patch` and
fills the git-ignored `stage/` folder. Expect a line like `staged NN DAG files and NN DDL files`. If the
patch does not apply, stop here: the pinned upstream commits in `build.sh` were changed.

## 5. Deploy under your own name

`build.sh` ends with `hack-deploy airflow ...`, which is the **live** service. Do not run it as it is. Run
it with that one line changed instead; the file itself stays unchanged.

**On the hackathon sandbox** (replace `airflow-copy` with your own name):

```bash
sed 's/^hack-deploy airflow /hack-deploy airflow-copy /' build.sh | grep '^hack-deploy'   # check: must say airflow-copy
sed 's/^hack-deploy airflow /hack-deploy airflow-copy /' build.sh \
  | SECRETS_ENV=./my-secrets.env AIRFLOW_ENV_FILE=./my-airflow.env bash > build.log 2>&1
tail -3 build.log      # prints the address of your Airflow
chmod 600 build.log    # the log can contain settings
```

The address needs about a minute for its certificate.

**With Docker, anywhere else:**

```bash
sed 's/^hack-deploy airflow .*/docker build -t hcm-airflow-copy ./' build.sh \
  | SECRETS_ENV=./my-secrets.env bash
docker run -d --name hcm-airflow-copy --env-file ./my-airflow.env -p 8080:8080 hcm-airflow-copy
```

The container runs the scheduler, the DAG processor and the UI (`start.sh`). Running tasks are limited to 3
at a time (LocalExecutor).

## 6. Check it, then turn on what you need

1. Open the address from step 5 and log in as `admin` with your `AIRFLOW_ADMIN_PASSWORD`.
2. Every DAG must show as **paused**. If one is not, pause it and check
   `AIRFLOW__CORE__DAGS_ARE_PAUSED_AT_CREATION` in `my-airflow.env`.
3. The ClickHouse connection comes from the environment, so it is **not** listed under
   Admin → Connections. That is expected.

The DAGs, and what each one writes:

| DAG | Writes to | Turn on when |
|---|---|---|
| `pg_to_bronze` | your ClickHouse database (bronze `stg_*`, load state); reads HCM Postgres through `pg_hcm` | you want data. The first run on an empty database creates every table and loads everything in scope, so it takes much longer than later runs |
| `bronze_to_silver_task_orchestrator` | your ClickHouse database (silver `*_entity`) | together with `pg_to_bronze`, which starts it for each new window |
| `silver_to_gold_mart_refresh` | your ClickHouse database (gold marts) | together with silver; it starts after each silver run |
| `nba_to_bronze` | your ClickHouse database (`stg_nba_*`); reads the `nba` tables of `INSIGHTS_DB_*` | only with an `INSIGHTS_DB_*` of your own |
| `supervisor_next_best_action_daily` | the Postgres of `INSIGHTS_DB_*` (**inserts** cards) | only with a Postgres of your own. Never with the team's |
| `clickhouse_dump`, `clickhouse_restore` | your ClickHouse (restore recreates tables and data) | only to move a ClickHouse; keep them paused otherwise |

To try the pipeline once:
1. Unpause `pg_to_bronze`, `bronze_to_silver_task_orchestrator` and `silver_to_gold_mart_refresh`.
2. Trigger `pg_to_bronze`.
3. Follow the run in the UI: bronze, then silver, then gold.

Schedules come from Airflow Variables, read when the DAG file is parsed (within about a minute):

| Variable | Default |
|---|---|
| `pg_to_bronze_schedule` | `@hourly` |
| `nba_to_bronze_schedule` | `*/5 * * * *` |
| `task_orchestrator_schedule` (silver, upstream) | `@hourly` |

Keep intervals sensible: `pg_to_bronze` reads a live HCM database.

## 7. Update to newer code

```bash
git pull                       # in your clone
bash build.sh --stage-only     # check first
```

Then repeat the deploy command of step 5, with the same name. With SQLite metadata (the default), the
redeploy forgets run history, Variables and pauses; DAGs start paused again. The data in ClickHouse stays.

## 8. Remove your copy

```bash
hack-remove airflow-copy                                   # sandbox
docker rm -f hcm-airflow-copy && docker rmi hcm-airflow-copy   # Docker
```

Drop your ClickHouse database if you no longer need it. Delete `my-secrets.env`, `my-airflow.env`,
`build.log` and the generated `Dockerfile` if you leave the machine.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| The first manual trigger of `pg_to_bronze` fails in `ensure_schema` without a log | The executor was still starting after the deploy. Trigger it again. |
| Silver fails with `Setting max_execution_time shouldn't be greater than 300` | Your ClickHouse caps query time below what silver asks for. This branch asks for 300 s (in `hcm_analytics.patch`); a ClickHouse with a lower cap needs that value lowered. |
| `Authentication failed` on every ClickHouse task | Wrong user or password in `AIRFLOW_CONN_CLICKHOUSE_DEFAULT`, or `"secure"` does not match the port (443 → `true`, 8123 → `false`). |
| `pg_to_bronze` fails on `postgresql(pg_hcm, ...)` | The named collection `pg_hcm` is missing on your ClickHouse, or your user may not use it (`GRANT NAMED COLLECTION ON pg_hcm`). |
| A task fails with `setting X is missing` | A next-best-action setting is not in `my-airflow.env`. Expected if you left them out; keep that DAG paused. |
| Tables appear in a database called `analytics` instead of yours | `HCM_CH_DATABASE` is not set or differs from the connection's `"schema"`. Pause everything, fix `my-airflow.env`, redeploy. |
