# Deploy on the hackathon sandbox

Three services: `db` (Postgres + PostGIS), `api` (this folder) and `web` (`microplanner-web/`). The browser only talks to
`web`, which passes `/api` on to `api`. Every service gets a public address, so the API asks for a shared password.

```
browser -> https://web-<team>.hack.digit.org -> web -> http://api:8080 -> db:5432
```

## Once: the secret files

On the server, in `microplanner/deploy/`. They stay there: `*.env` is ignored by Git.

```bash
cp db.env.example db.env && cp api.env.example api.env && chmod 600 db.env api.env
openssl rand -hex 24    # the database password: into db.env and into MP_DATABASE_URL of api.env
openssl rand -hex 24    # the access password: MP_ACCESS_PASSWORD of api.env; give it to the team, not to Git
```

The API does not start with the placeholders of the example files.

## Deploy, in this order

```bash
cd microplanner
hack-deploy db  --image postgis/postgis:16-3.4 --port 5432 --env-file deploy/db.env
hack-deploy api --env-file deploy/api.env
cd ../microplanner-web
hack-deploy web --env API_URL=http://api:8080
```

`api` waits up to a minute for the database, runs the migrations and starts. `web` looks up the address of `api` when it
starts: deploy it after `api`, and again whenever `api` was deployed again and the web app answers 502.

Then open the address of `web`. The browser asks for a user name (anything) and the access password. The first deployment
has the invented district of the tests: use the boundary code `TST_DIST` and upload `tests/fixtures/messy_microplan.csv`.

## If something is wrong

| What you see | Reason | Do |
|---|---|---|
| `api` stops, "No database after 60 seconds" | `db` is not running, or another name or password in `MP_DATABASE_URL` | `hack-logs db`; compare the two files |
| `api` stops, "MP_ENV=prod needs MP_ACCESS_PASSWORD" or "at least 16 items" | The password is missing or too short | Set it in `api.env` |
| `api` stops, "MP_..._FILE can't be used" | The path is not in the image | Paths start in the image's folder: `demo/boundaries.json` |
| Web app: 502 | `api` is not running or has a new address | `hack-logs api`, then deploy `web` again |

## What to know

* The containers have no volumes. A new `db` container starts empty; a new `api` container has lost the uploaded and
  final files, while the plans stay in `db`. Such a plan must be finalised again to download its files.
* The access password says "belongs to the team", not who it is. Whoever knows it can act as any user id: see
  [SECURITY.md](../SECURITY.md).
* No files of campaigns or places from HCM go into Git or into the image.

## With HCM's tables instead of the sample district

Leave `MP_HCM_BOUNDARY_FILE` out of `api.env`. The API then reads the schema `hcm` (or `MP_HCM_SCHEMA`) of the database and does not start
without it (README, "HCM's tables"). Load a copy with `scripts/load_hcm_tables.py` from a computer that reaches the
database, or let HCM's own tables be in that schema: the app only reads them, so its user needs `SELECT` there and
nothing else. For the staff give it single columns only: see [SECURITY.md](../SECURITY.md).

## Try the same on your computer

```bash
docker build -t microplanner-api .
docker network create microplanner
docker run -d --name db  --network microplanner --env-file deploy/db.env postgis/postgis:16-3.4
docker run -d --name api --network microplanner --env-file deploy/api.env -p 127.0.0.1:8080:8080 microplanner-api
curl http://localhost:8080/health
```
