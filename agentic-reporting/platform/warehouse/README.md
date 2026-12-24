# Warehouse: ClickHouse and the SQL page

The campaign data in ClickHouse 25.8. Every report reads it through the data service, and people run SQL queries as themselves.

| What | Address |
|---|---|
| ClickHouse (HTTP) | http://127.0.0.1:8524 |
| "Ask in SQL" page | http://127.0.0.1:8525 |

## Run

    ./setup.sh figures                  # ClickHouse alone: all the reports need. ../../start.sh does this and the next step
    node reporting.mjs FILE.duckdb      # the reports' tables, from a copy of app/data/reporting.duckdb (half a minute)
    ./local.sh                          # instead of the container: the program `clickhouse`, on this machine only
    ./setup.sh                          # also the sign-in for people who write SQL; set up ../storage first
    ./refresh.sh check [FILE]           # what new campaign data would change; changes nothing
    ./refresh.sh                        # check, export, load both databases, apply access, compare, test: about 45 minutes on a busy machine
    node reporting.mjs back             # the reports' tables from before that
    node safe.mjs save FOLDER           # a safe copy of the databases; `check` compares, `restore` puts it back
    curl http://127.0.0.1:8524/ping  # health check; the page has /health
    node --test test/*.test.mjs         # about 40 s

`refresh.sh` also runs `./access apply --tool clickhouse`, the access owner's command. Until that has run, nobody can read a new column.

## The reports' tables

ClickHouse holds the data twice: `campaign` for people and Superset, `reporting` for the reports. `refresh.sh` loads both from one copy of the file and ends red if either differs from it. `reporting.mjs` alone loads only the second. It builds them beside the old ones, compares the number of rows, and only then puts them in place. Phone numbers, dates of birth and names stay behind; an age band and "has a phone number" take their place.

The tables are defined in one place: the loader takes each column from the file and gives it its ClickHouse type (`shape` in `reporting.mjs`). A type it doesn't know stops the load, and the old data stays. It also makes the data service's two accounts: one only reads, the other may make tables in the database `serving` and nowhere else.

To compare the running data service with the file: `node ../access/data-service/same-totals.mjs http://127.0.0.1:8535 ../../app/data/reporting.duckdb`.

## How a person signs in

The username is their ClickHouse user (`hcm_<tenant>_<name>`) and the password is their Keycloak token. ClickHouse asks `server/signin.mjs` whether the token is good and belongs to that user ([HTTP authenticator](https://clickhouse.com/docs/operations/external-authenticators/http)). Roles, columns and row rules come from `platform/access`. There is no default user. [Signing in with a token directly](https://clickhouse.com/docs/operations/external-authenticators/jwt) exists only in ClickHouse Cloud.

Every person has the `person_limits` profile: read only, 20 seconds, 10,000 rows, 1 GB of memory, 3 queries at once. Change it with `ALTER`; replacing it cuts the link to its users.

## Why we made our own SQL page

No free tool we checked signs people in with Keycloak **and** runs their queries as their own database user.

| Tool | What stops it |
|---|---|
| CloudBeaver Community | [Keycloak and passing the person on](https://github.com/dbeaver/cloudbeaver/wiki/Authentication-methods) are paid |
| DbGate | [Sign-in](https://docs.dbgate.io/admin/auth/index.html) appears to be Premium (not confirmed) |
| ch-ui | [Paid for SSO, and everybody queries as one account](https://integrations.goauthentik.io/infrastructure/ch-ui/) |
| CHouse UI | Free sign-in, but to the tool, not to ClickHouse |
| LibreDB Studio | Free Keycloak sign-in; we found no way to pass the person on |
| SQLPad | Archived |
| [Altinity SQL Browser](https://docs.altinity.com/altinity-sql-browser/deployment.html) | Free and signs in with tokens, but ClickHouse must accept those tokens or have a checker for them. Not tried; the first one to try next |

These come from their documentation; we installed none of them. The page is small: tables you can read, examples, one read-only query at a time, CSV download. It has no saved queries, charts or schema diagrams.

## Limits

- Only analysts may write SQL, by the policy.
- ClickHouse holds columns some people may not see. Its grants hide them, so grants matter.
- One server, no copy, no HTTPS.

After a refresh, `node test/same-as-8535.mjs` (about a minute) compares every measure the protected data service gives with ClickHouse, in total and by campaign and state. It isn't part of `refresh.sh`, because it needs 8535 to run on the same data already.
