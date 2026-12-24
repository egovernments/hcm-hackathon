# Shared Health Campaign Calendar: frontend

The calendar website. Anyone can see every organisation's health campaigns by country and area, and where they overlap, without signing in. Partners sign in with Google to add and manage their own campaigns, so clashes and chances to work together are found before campaigns start. It is a companion to HCM Console and uses the same DIGIT UI packages:

- `@egovernments/digit-ui-libraries`
- `@egovernments/digit-ui-components`
- `@egovernments/digit-ui-react-components`
- `@egovernments/digit-ui-svg-components`

The dependency versions match `DIGIT-Frontend/health/micro-ui-react19` (campaign-manager).

| Read next | |
|---|---|
| [HLD](../design-docs/Shared%20Health%20Campaign%20Calendar%20HLD.md) | The whole calendar: parts, journeys, data, deployment |
| [LLD](../design-docs/Shared%20Health%20Campaign%20Calendar%20LLD.md) | Screens, routes, API calls, browser storage, tests |
| [PRIVACY.md](PRIVACY.md) | What the website collects and where it goes |
| [docs/PLAN.md](docs/PLAN.md) | The first plan for this app. Some parts have changed since; the LLD is current |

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
| `yarn test` | Jest with coverage: 75 suites, 676 tests. |
| `yarn lint` | ESLint over `src`, `tests` and the build files. |
| `yarn build` | Production build in `build/`. |
| `yarn build:analyze` | Production build plus a bundle size report. |

Use **yarn**, not npm. The `resolutions` field keeps a single copy of React 19 and react-query, as HCM Console does. The React 19 peer-dependency warnings during install are the same ones HCM Console shows.

## What is in it

Addresses are under the base path (`/calendar` locally, `/shared-calendar` on the sandbox).

| Address | Who | What |
|---|---|---|
| `/` | Anyone | Home: the globe, countries with campaigns, and Add Campaign |
| `/country/:key`, `/all` | Anyone | The calendar of one or more countries, or of all: day, week, month, year and timeline, filters, overlaps |
| `/campaigns/:id` | Anyone | One campaign's details: add to calendar (.ics), "Open in" its platform, email alerts for an area |
| `/add` | Anyone | The first questions of Add Campaign (date, disease, type, length). The answers are kept in this tab (`shcc-add-draft`), then Google sign-in |
| `/privacy` | Anyone | How analytics is used |
| `/sign-in`, `/welcome` | Partners | Google sign-in; on the first one, language, name, organisation, logo and what they use the calendar for |
| `/my` | Partners | Their home: their campaigns, other organisations' campaigns on the same days, updates, what is coming up |
| `/my/add` | Partners | Add a campaign by hand, or from a platform (DHIS2 works today). Before publishing, the overlap check runs; if it finds one, a popup shows it and, when the other owner can be reached, lets the partner send that owner a message without seeing their address |
| `/my/campaigns` | Partners | Their campaigns as cards or a list: edit, remove, history |
| `/my/changes`, `/my/profile` | Partners | Every change to their campaigns; their profile and logo |

Kalenda, the chat, is on every page when `ASSISTANT_URL` is set.

### Why there is no file upload, for now

Future scope: accept campaign data from other organisations in the format they already use, and convert it into the calendar's format on our side. That is why the website does not offer a CSV or Excel upload today: a fixed template would make every organisation reshape its data to fit us first. For now, partners add campaigns through the form or from DHIS2. The upload screen (`FileImport`) stays in the code, unused, and the calendar service still imports files (`POST /v1/campaign/_import`).

## Configure it

Runtime settings live in [public/globalConfigs.js](public/globalConfigs.js). They use DIGIT's `window.globalConfigs.getConfig(key)` shape. The file is copied to the build as it is, not bundled, so each environment can swap it without a rebuild. Everything in it is public, so it must never hold secrets.

| Key | Purpose |
|---|---|
| `STATE_LEVEL_TENANT_ID`, `LOCALE_DEFAULT`, `LOCALE_REGION`, `MDMS_*`, `PROJECT_SERVICE_PATH` | Read by the DIGIT libraries. |
| `CONTEXT_PATH` | DIGIT context path (`calendar`). The app is served at `/calendar/`, from `homepage` in `package.json` or `PUBLIC_PATH` at build time. |
| `CALENDAR_API_URL` | Base URL of the calendar backend (`campaign-calendar-service`), default `/campaign-calendar`. Every call goes through `src/services/calendarApi.js`. |
| `CALENDAR_DATA_SOURCE` | `api` (default) shows what the calendar service holds. `sample` shows made-up example campaigns, marked as samples on the page, for demos without a backend. |
| `HCM_CONSOLE_URL` | The HCM Console address. A campaign's "Open in HCM" link opens it as it is (the Console's home page, no campaign address). |
| `GOOGLE_CLIENT_ID` | Google OAuth client id (type "Web application") for partner sign-in at `/sign-in`. It is public, not a secret. The calendar service must have Google sign-in switched on with the same client id. "Continue with Google" sends the person to Google's sign-in page, and Google sends them back to the site's sign-in address, so that address must be listed under **Authorized redirect URIs** on the client in Google Cloud Console, exactly, for each site: e.g. `http://localhost:3000/calendar/sign-in` and `https://<host>/shared-calendar/sign-in`. Otherwise Google shows "Error 400: redirect_uri_mismatch". Empty: the sign-in page says sign-in is off. |
| `GA_MEASUREMENT_ID` | Google Analytics 4 ID (`G-…`). Empty turns Google Analytics off. Use this or `GTM_CONTAINER_ID`, not both. |
| `GTM_CONTAINER_ID` | Google Tag Manager container ID (`GTM-…`). Empty turns Tag Manager off. The container's Google Analytics tag counts page views; app events are pushed to the dataLayer under their names in `telemetry/events.js`. Set to `GTM-W8NM265Q` (local and sandbox), whose Google Analytics 4 tag is `G-H62L9W4QK7`. Reports: [Looker Studio dashboard](https://datastudio.google.com/reporting/29806636-4357-41df-96b0-4cfe18615645/page/hz0FG). |
| `TELEMETRY_REQUIRE_CONSENT` | `false` (the default, and what is deployed): analytics is always on and no banner is shown. `true`: Google Analytics and Tag Manager load only after the person accepts the banner, and the privacy page lets them change their choice. |
| `TELEMETRY_BACKEND_URL` | Optional first-party sink for anonymous events. Deployed: the assistant's usage page, `/kalenda/dashboard/v1/website` (the console's nginx sends it on to the assistant's `/assistant/usage/v1/website`). |
| `ASSISTANT_URL` | Address of the assistant service ([../assistant](../assistant)), which serves Kalenda, the chat on every page. Deployed: `/kalenda`. Empty (the local default): no chat is shown. |
| `TELEMETRY_DEBUG` | Logs events to the console and turns on GA4 DebugView. |

## Layout

```
public/            index.html, globalConfigs.js (per environment), world-110m.json (the globe),
                   integrations/ (platform logos)
src/
  index.js         bootstrap: initLibraries() → master lists → messages → language → telemetry → render
  App.js           providers, router, lazy-loaded routes
  config/          appConfig (getConfig), routes, masterData (the lists in ../master-data),
                   masterDataLoader (the same lists from the calendar service at start, the files as fallback)
  telemetry/       track(), event catalog, sanitizer, consent, GA4 / Tag Manager / backend / console
                   providers, page tracking
  services/        calendarApi (every call to campaign-calendar-service), logo (partner logos),
                   plainMessage (the service's errors in plain words)
  localization/    messages (SHCC_* keys): English bundled (en*.js); French, Portuguese and Kiswahili
                   (fr.js, pt.js, sw.js, machine drafts to be checked by native speakers) downloaded when
                   chosen; language.js picks and switches the language
  components/      PublicShell (frame of every page), Assistant (Kalenda), ButtonBar (Back and Continue,
                   never under Kalenda's button), useFit, previousPage, ConsentBanner
  features/        calendar-view (home, globe, filters, day/week/month/year/timeline, campaign details),
                   console (sign-in, first sign-in, partner home, Add Campaign with the overlap popup,
                   My campaigns, profile, change log, DHIS2), privacy
tests/             Jest set-up, mocks of the DIGIT packages and shared test data. The tests sit next to
                   the code they test (*.test.js)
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
