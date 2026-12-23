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
yarn start              # http://localhost:3000/calendar/
```

| Script | What it does |
|---|---|
| `yarn start` | Dev server on port 3000. It proxies HCM paths to `REACT_APP_HCM_PROXY` and `/campaign-calendar` (the calendar service) to `REACT_APP_CALENDAR_API_PROXY`, by default the deployed service on `https://calendar-exceptionhandlers.hack.digit.org` (use `http://localhost:8080` for a local backend). |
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
| `HCM_CONSOLE_URL` | The HCM Console address. A campaign's "Open in HCM" link opens it as it is (the Console's home page, no campaign address). |
| `GOOGLE_CLIENT_ID` | Google OAuth client id (type "Web application") for partner sign-in at `/sign-in`. It is public, not a secret. The calendar service must have Google sign-in switched on with the same client id. "Continue with Google" sends the person to Google's sign-in page, and Google sends them back to the site's sign-in address, so that address must be listed under **Authorized redirect URIs** on the client in Google Cloud Console, exactly, for each site: e.g. `http://localhost:3000/calendar/sign-in` and `https://<host>/shared-calendar/sign-in`. Otherwise Google shows "Error 400: redirect_uri_mismatch". Empty: the sign-in page says sign-in is off. |
| `GA_MEASUREMENT_ID` | Google Analytics 4 ID (`G-…`). Empty turns Google Analytics off. Use this or `GTM_CONTAINER_ID`, not both. |
| `GTM_CONTAINER_ID` | Google Tag Manager container ID (`GTM-…`). Empty turns Tag Manager off. The container's Google Analytics tag counts page views; app events are pushed to the dataLayer under their names in `telemetry/events.js`. |
| `TELEMETRY_REQUIRE_CONSENT` | `false` (the default): analytics is always on and no banner is shown. `true`: Google Analytics and Tag Manager load only after the person accepts the banner, and the privacy page lets them change their choice. |
| `TELEMETRY_BACKEND_URL` | Optional first-party sink for anonymous events (deployed: the assistant service's usage page, `/kalenda/dashboard/v1/website`). |
| `ASSISTANT_URL` | Address of the assistant service ([../assistant](../assistant)), which serves Kalenda, the chat on the calendar and console pages. Deployed: `/kalenda`. Empty (the local default): no chat is shown. |
| `TELEMETRY_DEBUG` | Logs events to the console and turns on GA4 DebugView. |

## Layout

```
public/            index.html, globalConfigs.js (per environment)
src/
  index.js         bootstrap: initLibraries() → messages → language → telemetry → render
  App.js           providers, router, lazy-loaded routes
  config/          appConfig (getConfig), routes
  telemetry/       track(), event catalog, sanitizer, consent, GA4 / backend / console providers
  services/        calendarApi (campaign-calendar-service: search, details, .ics, email sign-up)
  localization/    messages (SHCC_* keys): English bundled (en*.js); French, Portuguese and Kiswahili
                   (fr.js, pt.js, sw.js, machine drafts to be checked by native speakers) downloaded when
                   chosen; language.js picks and switches the language
  components/      PublicShell (page tracking + consent banner), ConsentBanner
  features/        calendar-view (the calendar: hero, globe, filters, day/week/month/year/timeline,
                   campaign details), privacy (change the analytics choice)
```

## Languages

English, French, Portuguese and Kiswahili (master-data `Languages`, the active ones). A first visit follows
the browser's own languages, else `LOCALE_DEFAULT`; a partner picks one at sign-up (step 2), and the site
switches at once and keeps the choice in this browser. Every message has a key in each language
(`messages.test.js` checks it); a message missing in a language shows in English. To add a language, add its
file next to `fr.js`, its code to `TAGS` in `language.js`, and switch it on in master-data.

## Telemetry in one line

```js
import { track, EVENTS } from "../../telemetry";
track(EVENTS.CAMPAIGN_VIEWED, { campaign_id: "c1", source: "hcm", campaign_type: "malaria" });
```

Only events and parameters listed in [src/telemetry/events.js](src/telemetry/events.js) are sent. Anything else is dropped. See [docs/PLAN.md](docs/PLAN.md#7-telemetry-google-analytics-4).
