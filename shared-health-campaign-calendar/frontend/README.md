# Shared Health Campaign Calendar: frontend

A React 19 app that shows every organisation's health campaigns by area, so clashes and chances to collaborate are found before campaigns start. It is a companion to HCM Console and uses the same DIGIT UI packages:

- `@egovernments/digit-ui-libraries`
- `@egovernments/digit-ui-components`
- `@egovernments/digit-ui-react-components`
- `@egovernments/digit-ui-svg-components`

The dependency versions match `DIGIT-Frontend/health/micro-ui-react19` (campaign-manager).

The plan (architecture, screens, data, telemetry, build order) is in [docs/PLAN.md](docs/PLAN.md).

## Run it

```bash
cd shared-health-campaign-calendar/frontend
cp .env.example .env    # optional: proxy targets and port
yarn install
yarn start              # http://localhost:3001/calendar/
```

| Script | What it does |
|---|---|
| `yarn start` | Dev server on port 3001. It proxies HCM paths to `REACT_APP_HCM_PROXY` and `/campaign-calendar` (the calendar service) to `REACT_APP_CALENDAR_API_PROXY`, by default the deployed service on `https://calendar-exceptionhandlers.hack.digit.org` (use `http://localhost:8080` for a local backend). |
| `yarn build` | Production build in `build/`. |
| `yarn build:analyze` | Production build plus a bundle size report. |

Use **yarn**, not npm. The `resolutions` field keeps a single copy of React 19 and react-query, as HCM Console does. The React 19 peer-dependency warnings during install are the same ones HCM Console shows.

## Configure it

Runtime settings live in [public/globalConfigs.js](public/globalConfigs.js). They use DIGIT's `window.globalConfigs.getConfig(key)` shape. The file is copied to the build as it is, not bundled, so each environment can swap it without a rebuild. Everything in it is public, so it must never hold secrets.

| Key | Purpose |
|---|---|
| `STATE_LEVEL_TENANT_ID`, `LOCALE_DEFAULT`, `LOCALE_REGION`, `MDMS_*`, `PROJECT_SERVICE_PATH` | Read by the DIGIT libraries. |
| `CONTEXT_PATH` | DIGIT context path (`calendar`). The app is served at `/calendar/`, from `homepage` in `package.json` or `PUBLIC_PATH` at build time. |
| `CALENDAR_API_URL` | Base URL of the calendar backend (`campaign-calendar-service`), default `/campaign-calendar`. The calendar reads `POST /v1/campaign/_search` and `GET /v1/campaign/{id}`. |
| `CALENDAR_DATA_SOURCE` | `api` (default) shows what the calendar service holds. `sample` shows made-up example campaigns, marked as samples on the page, for demos without a backend. |
| `HCM_CONSOLE_URL` | Used for a campaign's "Open in HCM Console" link, and by Add Campaign → "From HCM Console" in the partner console. |
| `GOOGLE_CLIENT_ID` | Google OAuth client id (type "Web application") for partner sign-in at `/sign-in`. It is public, not a secret. The calendar service must have Google sign-in switched on with the same client id. Empty: the sign-in page says sign-in is off. |
| `GA_MEASUREMENT_ID` | Google Analytics 4 ID (`G-…`). Empty turns Google Analytics off. |
| `TELEMETRY_REQUIRE_CONSENT` | `true` (the default) loads Google Analytics only after the person accepts the banner. |
| `TELEMETRY_BACKEND_URL` | Optional first-party sink for anonymous events. |
| `TELEMETRY_DEBUG` | Logs events to the console and turns on GA4 DebugView. |

## Layout

```
public/            index.html, globalConfigs.js (per environment)
src/
  index.js         bootstrap: initLibraries() → messages → telemetry → render
  App.js           providers, router, lazy-loaded routes
  config/          appConfig (getConfig), routes
  telemetry/       track(), event catalog, sanitizer, consent, GA4 / backend / console providers
  services/        calendarApi (campaign-calendar-service: search, details, .ics, email sign-up)
  localization/    bundled English messages (SHCC_* keys)
  components/      PublicShell (page tracking + consent banner), ConsentBanner
  features/        calendar-view (the calendar: hero, globe, filters, day/week/month/year/timeline,
                   campaign details), privacy (change the analytics choice)
```

## Telemetry in one line

```js
import { track, EVENTS } from "../../telemetry";
track(EVENTS.CAMPAIGN_VIEWED, { campaign_id: "c1", source: "hcm", campaign_type: "malaria" });
```

Only events and parameters listed in [src/telemetry/events.js](src/telemetry/events.js) are sent. Anything else is dropped. See [docs/PLAN.md](docs/PLAN.md#7-telemetry-google-analytics-4).
