# FieldWatch engine

Reads one real campaign day, raises flags for unusual field activity, and lets supervisors review and close them.
Java 17, Spring Boot 3.2.2, Postgres.

## Run it

You need JDK 17, Maven, a Postgres database and your team's sandbox credentials.

```sh
cp .env.example .env        # fill it in; .env is ignored by git
set -a; . ./.env; set +a
mvn spring-boot:run
```

- `http://localhost:8080/docs` lists every call. Call `POST /api/login` with a user from `FIELDWATCH_AUTH_USERS`,
  then use **Authorize** with the token it returns.
- `http://localhost:8080/health` shows whether the campaign day has loaded (`data: ready`).

## Sign-in and areas

- `POST /api/login` with `{"user_id": "...", "password": "..."}` returns a token for 12 hours. Send it as
  `Authorization: Bearer <token>` on every other `/api` call. `POST /api/logout` ends it; `GET /api/me` shows the user and areas.
- Passwords are kept only as bcrypt hashes in `FIELDWATCH_AUTH_USERS`. Five wrong passwords lock the user out for 30 minutes, as egov-user does.
- A user sees only flags inside their areas in the `assignment` table: area `d1/` covers `d1/b1/a1/`, but `d1/b1/a1/`
  does not cover `d1/b1/a10/`. A flag outside them answers 404, as if it did not exist. A user with no areas sees nothing.
- A user may read every flag in their areas, but change one only once it has reached their level. A district supervisor
  (level 2) waits until a flag is escalated to level 2; until then the flag has no `allowed_actions` and a change answers
  403 `NOT_ESCALATED`. The field supervisor keeps access after escalation.
- Sessions live in memory, so restarting the engine signs everyone out.

## Demo supervisors

The campaign data has no supervisors, so with `FIELDWATCH_DEMO=true` the engine makes them from the day's areas when the
`assignment` table is empty:

| User | Level | Area |
|---|---|---|
| `fs-001`, `fs-002`, ... | 1, field supervisor | One block each (an area path without its last part) |
| `ds-01`, `ds-02`, ... | 2, district supervisor | One district each |
| `cm` | 3, campaign manager | Every district |
| `tester` | 1 | The block with the most deliveries. The test login in `SUBMISSION.md` |

- They all sign in with one password whose bcrypt hash is `FIELDWATCH_DEMO_PASSWORD_HASH`. Users in `FIELDWATCH_AUTH_USERS` come first.
- Ids are numbered, so no real area code is written to Git or a log. `GET /api/me` shows a user's areas.
- Their alerts go to `FIELDWATCH_DEMO_MAIL_TO`, or to an address that cannot receive mail when it is empty.
- To start again, empty the `assignment` table and restart.
- Optional: `FIELDWATCH_DEMO_LEVELS=four,three` names the boundary levels of field and district supervisors (from
  `FIELDWATCH_AREA_LEVELS`), for a state whose hierarchy differs. Unset, the rules in the table above apply.
- Login and `GET /api/me` also return `assignments`: area, level and the HCM role code (`FIELD_SUPERVISOR`,
  `DISTRICT_SUPERVISOR`, `NATIONAL_SUPERVISOR`, changeable with `FIELDWATCH_ROLES`). Access still uses the level.

Run the tests with `mvn test`. They start their own temporary Postgres and need no credentials.

## Connect the dashboard

- Sign in with `POST /api/login`, keep the returned token in memory only, and send `Authorization: Bearer <token>`
  on every other `/api` call. On a 401, show the sign-in screen again.
- A dashboard on `http://localhost` (any port) may call the API. For any other address, set `FIELDWATCH_ALLOWED_ORIGINS`.
- To share a laptop with the team, start the engine with `SERVER_ADDRESS` set to its private network address.

## Where things are

| Package | Owner | Holds |
|---|---|---|
| `api` | Padma | Both API sets, allowed moves (`Move`), context fields (`ContextRules`) |
| `checks` | Ramya | One class per check. Copy `DeliveryRateCheck` |
| `engine`, `store`, `config` | Shivam | ClickHouse source, campaign clock, run loop, flag store, settings |
| `resources/rules.yaml` | Ramya | Rules and limits |
| `resources/db/migration` | Shivam | Tables. Never edit a released file. New files: Padma V100 to V199, Shivam V200 to V299, Ramya V300 to V399 |

## Add a check

1. Write a class that implements `Check`, with tests just below, at and just above its limit.
2. If it needs another column, add it to `Delivery` and to the query in `ClickHouseSource`.
3. Set `enabled: true` for its rule. The engine will not start if an enabled rule has no class.

## Rules we keep

- Real data only. Tests use small made-up records, which are never shown as results.
- Worker ids are hashed inside ClickHouse. Rows stay in memory and are never saved to a file.
- No names, GPS points or child data in responses or logs.
- Use `CampaignDay.now()`, never the system time.
- Every change to a flag writes an audit row in the same transaction.
- This repository is public. Never commit passwords, data or real campaign ids.

## Deploy to the sandbox

Run `hack-deploy api --mem 2Gi` in this folder and set the variables from `.env.example`.
Container storage is lost on redeploy, so export the flag store first if it runs in a container.
