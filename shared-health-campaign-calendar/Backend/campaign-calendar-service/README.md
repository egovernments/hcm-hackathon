# campaign-calendar-service

Backend of the **Shared Health Campaign Calendar**: one calendar of health campaigns shared by every country team and
partner. It finds campaigns that run in the same place at about the same time and flags them, so the teams can talk
before they visit the same households twice.

- **Who adds campaigns:** HCM Console (when a campaign is created or changed), partners on the calendar website (signed
  in with Google), a CSV or Excel file (through this API; the website does not offer the upload for now), or a DHIS2
  server ("Connect a platform").
- **Overlap check:** place 40 + dates 30 + campaign type 30 points, as in the overlap rules sheet. A flag from 60%,
  a strong match from 80%. The rules decide; nothing is left to AI.
- **What people get:** a calendar view and calendar files (.ics), an email to each owner about their best match,
  a reminder before the start, and email sign-ups for a place. A signed-in partner can write to the owner of a
  campaign that overlaps theirs (`POST /v1/clash/_message`): the owner's address stays hidden, and a reply goes
  straight to the partner.
- **Places:** each country's area list (India and Nigeria ship with the service; others load from OpenStreetMap at
  start). Names written differently are matched by spelling rules, then, if switched on, by AI.

Spring Boot 3.2.2, Java 17, PostgreSQL (JdbcTemplate, Flyway). MIT licence.

| Read next | |
|---|---|
| [docs/DESIGN.md](docs/DESIGN.md) | HLD, LLD, ER diagram of the tables, sequence diagrams |
| [docs/API.md](docs/API.md) | every endpoint with examples, the overlap rules, email, areas, settings, audit |
| [postman/](postman/) | 128 requests with tests |

## Run it

**Docker (PostgreSQL + service + a test mailbox):**

```bash
# once: random local passwords in .env (git ignores it)
for k in DB_PASSWORD CALENDAR_ADMIN_KEY CALENDAR_MAIL_TOKEN_SECRET; do echo "$k=$(openssl rand -hex 24)"; done > .env
docker compose up --build
# in a second terminal: 16 made-up campaigns in India and Nigeria
curl -F file=@demo/sample-campaigns.csv http://localhost:8080/campaign-calendar/v1/campaign/_import
```

| | |
|---|---|
| API | `http://localhost:8080/campaign-calendar` |
| Health | `http://localhost:8080/campaign-calendar/actuator/health` |
| Emails | `http://localhost:8025` (Mailpit catches every email; nothing leaves your machine) |

Ports: `APP_HOST_PORT` / `DB_HOST_PORT` / `MAIL_UI_HOST_PORT` (8080 / 5433 / 8025). Stop with `docker compose down`
(`-v` also deletes the data).

**Local JDK 17 against your own PostgreSQL:**

```bash
mvn clean package
DB_URL=jdbc:postgresql://localhost:5432/campaign_calendar DB_USER=postgres DB_PASSWORD=<your local password> \
java -jar target/campaign-calendar-service-0.1.0-SNAPSHOT.jar
```

Nothing runs on a timer except email sending, the reminder (07:00) and email clean-up. To work every saved flag
out again (after a settings change or an area list upload), call `POST /v1/clash/_recheck` with `X-Admin-Key`.

## Test it

```bash
mvn clean verify                                    # 386 tests (379 methods in 64 classes)
npx newman run postman/campaign-calendar.postman_collection.json --working-dir postman \
  --env-var baseUrl=http://localhost:8080/campaign-calendar --env-var adminKey=<CALENDAR_ADMIN_KEY>
```

The Postman collection needs no demo data or internet: it adds its own test campaigns and cancels them at the end.
Run it locally, not on the sandbox. Calls that need a Google sign-in are tested for their `401` only.

## Deploy on the HCM sandbox

The service needs its own Postgres; it reads `DB_URL`, never the sandbox's read-only `DATABASE_URL`.

Our live calendar uses `shared_calendar_db`, on the organisers' permanent database server (see `DEPLOY.md`). The steps below
set up a separate database for a new copy; its data has no permanent disk.

```bash
cd shared-health-campaign-calendar/Backend/campaign-calendar-service
cp db.env.example db.env              # set POSTGRES_PASSWORD
hack-deploy calendar-db --image postgres:15-alpine --port 5432 --env-file db.env      # once
cp sandbox.env.example sandbox.env    # DB_PASSWORD as in db.env, admin key, mail, sign-in
hack-deploy calendar --env-file sandbox.env
hack-logs calendar                    # Flyway migrations, then "Started"
```

- Health: `<address>/campaign-calendar/actuator/health` shows `"status":"UP"`.
- A new version: `git pull`, then `hack-deploy calendar` (it keeps the last settings). Deploying `calendar-db` again
  empties the calendar.
- Keep sandbox settings in `sandbox.env`, never `.env` (docker compose reads `.env` by itself).
- HCM Console: point `CAMPAIGN_CALENDAR_SERVICE_PATH` at this service and add the Console's address to
  `CALENDAR_CORS_ORIGINS`. More in the repo's `DEPLOY.md`.

## Configuration

| Env var | Default | |
|---|---|---|
| `DB_URL`, `DB_USER`, `DB_PASSWORD` | `jdbc:postgresql://localhost:5432/campaign_calendar`, postgres, postgres | |
| `SERVER_PORT`, `PORT` | 8080 | `SERVER_PORT` wins; `PORT` is what the HCM sandbox sets |
| `CALENDAR_COUNTRIES` | `india,nigeria,sierra leone` | countries shown when the `ShownCountries` master list has no records; one with no places yet is loaded from OpenStreetMap at start |
| `CALENDAR_MDMS_TENANT` | `kb` | tenant of the master lists kept the DIGIT MDMS way in the calendar's database (`calendar_mdms_data`, module `campaign-calendar`) |
| `CALENDAR_TIMEZONE` | UTC | the zone that decides which calendar day a date falls on, and when "today" starts |
| `CALENDAR_ADMIN_KEY` | empty (admin changes off) | sent as `X-Admin-Key` for settings, area lists, campaign types, re-check, email tools |
| `CALENDAR_CORS_ORIGINS` | `*` | allowed web origins, comma separated |
| `GOOGLE_CLIENT_IDS` | empty (sign-in off) | Google OAuth client id(s) of the partner website |
| `CALENDAR_AUTH_TOKEN_SECRET`, `CALENDAR_AUTH_TOKEN_HOURS` | random per start, 12 | signs partners' sign-in tokens; **set it**, or partners sign in again after a restart |
| `CALENDAR_MAIL_ENABLED` | false (true in docker compose) | send email over SMTP |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_SMTP_AUTH`, `MAIL_STARTTLS` | localhost, 1025, -, -, false, false | the SMTP server |
| `CALENDAR_MAIL_FROM`, `CALENDAR_PUBLIC_BASE_URL` | `calendar@localhost`, `http://localhost:8080/campaign-calendar` | From address; this service's address for links in emails |
| `CALENDAR_MAIL_TOKEN_SECRET` | random per start | signs email links (unsubscribe, confirm); **set it** |
| `CALENDAR_REMINDER_DAYS_BEFORE`, `CALENDAR_REMINDER_CRON` | 7, `0 0 7 * * *` | the reminder before the earlier start date |
| `CONNECTORS_ENABLED`, `CONNECTORS_ALLOWED_HOSTS` | true, empty (any public address) | "Connect a platform" (DHIS2) and the servers it may call |
| `CONNECTORS_ALLOW_HTTP`, `CONNECTORS_ALLOW_PRIVATE_ADDRESSES` | false, false | only for testing with a DHIS2 on your own network |
| `CONNECTORS_TIMEOUT_SECONDS`, `CONNECTORS_DHIS2_AREA_LEVEL` | 30, 2 | wait per DHIS2 call; the area level places are rolled up to |
| `OSM_OVERPASS_URL`, `OSM_TIMEOUT_SECONDS` | `https://overpass-api.de/api/interpreter`, 180 | where OpenStreetMap places come from |
| `CALENDAR_AI_ENABLED`, `ANTHROPIC_API_KEY` | false, empty | AI matching of place names written differently; the key is read from the environment only |

Partners' messages to owners: at most `calendar.mail.max-messages-per-day` (10) a day from one partner, and one a
day about the same campaign. They need `CALENDAR_MAIL_ENABLED`.

## Not done yet

- HCM's tokens are not checked: anyone who can reach the service can change HCM's campaigns. Partners' campaigns need
  their own sign-in.
- Roles, and sharing a campaign within one organisation: only the person who added it can change it.
- Owner emails come only from `ownerEmail`; HCM Console has to send it.
- HCM campaigns created before the Console sent them to the calendar are not read in.
- Connectors: only DHIS2 (not CommCare or Reveal), and DHIS2 campaigns are not updated after publishing.
- `includeAllChildren` is not expanded through HCM's boundary service: send the child boundaries.
- The Postman collection has no request for `POST /v1/clash/_message` yet; it is covered by the unit tests.

## License

MIT, see [LICENSE](../../LICENSE). Place names loaded from OpenStreetMap stay under the Open Database Licence (ODbL).
