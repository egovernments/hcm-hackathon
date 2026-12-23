# Airflow on the team sandbox

Airflow 3.0.6 in one container (`airflow standalone`), deployed with the sandbox's `hack-deploy`.

## Files

| File | What it is |
|---|---|
| `dags/` | DAGs and the modules they share. `clickhouse_utils.py` builds a ClickHouse client from the Airflow Connection `clickhouse_default` (`get_clickhouse_client()`); it holds no DAG. |
| `Dockerfile` | The image: Airflow 3.0.6, `clickhouse-connect` and `dags/`. |
| `start.sh` | Gives the user `admin` the password from `AIRFLOW_ADMIN_PASSWORD`, then starts `airflow standalone`. |
| `deploy.sh` | Copies this folder to `~/airflow` on the sandbox and runs `hack-deploy`. `--local` only builds the image here. |
| `.env.example` | The settings the server's `~/airflow/.env` needs. |

## Deploy

1. Once, on the server: write the settings.
   ```bash
   ssh <login>                 # the login on the hub's "SSH access" page
   mkdir -p ~/airflow && nano ~/airflow/.env    # fill in the names from .env.example
   ```
2. From the repository root on your laptop, each time the DAGs change:
   ```bash
   SANDBOX_SSH=<login> hackathon/airflow/deploy.sh
   ```
   The first build takes some minutes. At the end, `hack-deploy` prints the address.
3. Open the address and sign in as `admin` with `AIRFLOW_ADMIN_PASSWORD`.

To check the image builds without deploying: `hackathon/airflow/deploy.sh --local` (needs Docker).

On the server: `hack-list` shows whether the service runs, `hack-logs airflow` shows its log.

## Limits

- Nothing is kept between restarts or deploys: run history, task logs, and Variables or Connections set in the web page start empty. Put Connections and Variables in `.env` (`AIRFLOW_CONN_<ID>`, `AIRFLOW_VAR_<NAME>`).
- DAGs that query ClickHouse use the team's shared hourly row quota.
- The service uses 2 CPUs and 4 GiB of the team limit. It needs about 2 GiB when idle.
- The address is public. The web page needs the admin password, so keep it strong.
