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

- `http://localhost:8080/docs` lists every call. Use **Authorize** with your `FIELDWATCH_ACCESS_TOKEN`.
- `http://localhost:8080/health` shows whether the campaign day has loaded (`data: ready`).

Run the tests with `mvn test`. They start their own temporary Postgres and need no credentials.

## Where things are

| Package | Owner | Holds |
|---|---|---|
| `api` | Padma | Both API sets, allowed moves (`Move`), context fields (`ContextRules`) |
| `checks` | Ramya | One class per check. Copy `DeliveryRateCheck` |
| `engine`, `store`, `config` | Shivam | ClickHouse source, campaign clock, run loop, flag store, settings |
| `resources/rules.yaml` | Ramya | Rules and limits |
| `resources/db/migration` | Shivam | Tables. Add a new numbered file; never edit one that has been released |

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
