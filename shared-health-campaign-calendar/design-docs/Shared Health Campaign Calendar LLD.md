# Shared Health Campaign Calendar: low-level design (LLD)

## Purpose and scope

This document describes how the Shared Health Campaign Calendar is built: the modules, screens, APIs, tables, algorithms and configuration of its three parts, the frontend, the backend and the Kalenda chatbot. It is for engineers who build, review or run them. Why the system is shaped this way, who uses it and how it is deployed are in the [high-level design (HLD)](Shared%20Health%20Campaign%20Calendar%20HLD.md).

### Code map

| Part | Folder (repository `hcm-hackathon`) | Language | Entry point |
| --- | --- | --- | --- |
| Frontend: calendar website and partner console | `shared-health-campaign-calendar/frontend` | JavaScript, React 19 | `src/index.js`, `src/App.js` |
| Frontend: HCM Console share step | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager` | JavaScript, React 19 | `src/utils/campaignCalendar.js` |
| Backend: calendar service | `shared-health-campaign-calendar/Backend/campaign-calendar-service` | Java 17, Spring Boot 3.2 | `org.egov.calendar` |
| Chatbot: Kalenda | `shared-health-campaign-calendar/assistant` | JavaScript, Node 24 | `src/main.js`, `src/server.js` |
| Shared master data | `shared-health-campaign-calendar/master-data` | JSON with JSON Schema | One file per list; the same lists are kept in the calendar database (`calendar_mdms_schema`, `calendar_mdms_data`) and served by `POST /v1/mdms/_search` |
| Edge and builds | `shared-health-campaign-calendar/console` | nginx, shell | `nginx/default.conf.template` |

The calendar service keeps its own reference next to the code: `README.md` (run, test, deploy, settings), `docs/API.md` (every endpoint with examples) and `docs/DESIGN.md` (its design, the ER diagram of its 18 tables and seven sequence diagrams). The whole calendar is under the MIT licence (`shared-health-campaign-calendar/LICENSE`); place names loaded from OpenStreetMap stay under the ODbL.

### Conventions used here

- Paths in tables are relative to that part’s folder.
- Backend paths are relative to the service’s context path `/campaign-calendar`; Kalenda paths to `/assistant/v1` unless shown in full.
- Dates travel as epoch milliseconds. The backend stores whole days; the website sends midday UTC so no time zone moves a day.
- Text keys such as `SHCC_AC_PUBLISH` are localization keys; their English is in `frontend/src/localization`.
- “Flag” and “clash” mean the same thing: a stored overlap between two campaigns. The code says clash; the screens say overlap.

# Frontend

## Frontend structure

The website is one React 19 single-page app; each page is its own lazy chunk, so public visitors never download the console. It is served under `/shared-calendar` on the sandbox and `/calendar` locally (port 3000); the router’s basename comes from `PUBLIC_PATH` at build time.

### Stack

| Concern | Choice and version |
| --- | --- |
| UI library | React 19.0.0 |
| Components | `@egovernments/digit-ui-components` 2.0.0-dev-85, with DIGIT CSS packages |
| Routing | `react-router-dom` 6.25.1 |
| Server data | `@tanstack/react-query` 5 |
| Text | `i18next` 23.2.3, `react-i18next` 15, initialised through DIGIT `initLibraries` |
| Globe | `d3-geo` 3.1.1 with a bundled world map |
| Spreadsheets | `exceljs`, `xlsx-js-style` (import preview in `FileImport`, which is not offered for now) |
| Build | webpack 5 (`webpack.common.js`, `webpack.dev.js`, `webpack.prod.js`); `CopyWebpackPlugin` copies `public/` except `index.html` |
| Tests and lint | Jest 29, Testing Library, jsdom; ESLint 8; DIGIT components replaced by stand-ins in `tests/__mocks__/digitUiComponents.js` |

### Folders

| Folder | Files | Responsibility |
| --- | --- | --- |
| `src/` | `index.js`, `App.js`, `index.css` | Start-up, DIGIT library set-up, query client, routes |
| `src/config` | `appConfig.js`, `routes.js`, `masterData.js`, `masterDataLoader.js` | Runtime settings with defaults; route paths and path builders; master data (bundled, replaced at start by the calendar service’s lists when it gives them) |
| `src/services` | `calendarApi.js`, `plainMessage.js`, `logo.js` | The only HTTP client for the calendar service; error messages in plain words; organisation logos (`logoProblem` checks a chosen file’s type and size, `readLogo` reads it as a data URL, `logoSrc` gives the address of one the service keeps) |
| `src/components` | `PublicShell`, `Assistant`, `ButtonBar`, `ConsentBanner`, `useFit`, `previousPage` | Page frame with Kalenda on every page, Kalenda mount, the bar of a page’s own buttons that Kalenda never covers, consent banner, button-fitting hook |
| `src/features/calendar-view` | `HomePage`, `Globe`, `CalendarPage`, `CalendarBoard`, `FilterPanel`, `PlaceFilter`, `DetailsPanel`, `HoverCard`, `OverlapList`, `SiteHeader`, `views/` (Year, Month, Week, Day, ItemCard), `useCalendarData`, `mapCalendarCampaign`, `overlaps`, `places`, `dates`, `following`, `countries`, `model` | Public calendar |
| `src/features/console` | `StartCampaignPage`, `draftStore`, `SignInPage`, `googleSignIn`, `session`, `SetupPage`, `SetupFrame`, `ConsoleShell`, `ConsoleHome`, `MyCampaignsPage`, `AddCampaignPage`, `AddLayout`, `ManualForm`, `FileImport` (unused for now), `ConnectPlatform`, `AreaPicker`, `OverlapPopup`, `freeDates`, `EditDialog`, `ReasonDialog`, `ChangeLogPage`, `HistoryList`, `ProfilePage`, `profileStore`, `useConsole`, `addCampaign`, `campaignEdit`, `changeLog` | Partner console |
| `src/features/privacy` | `PrivacyPage` | Privacy notice |
| `src/localization` | `en.js`, `en.console.js`, `en.add.js`, `en.my.js`, `en.setup.js`, `enDigitLibrary.js`, `fr.js`, `pt.js`, `sw.js`, `i18n.js`, `language.js` | Text in four languages and switching |
| `src/telemetry` | `events.js`, `sanitize.js`, `consent.js`, `index.js`, `usePageTracking.js`, `providers/` (ga4, gtm, backend, console) | Analytics |
| `public/` | `globalConfigs.js`, `integrations/` logos, `digit-logo.png` | Runtime configuration and static images |

### Routes

Defined in `src/config/routes.js` and wired in `src/App.js`. Public pages sit inside `PublicShell`; console pages sit inside `ConsoleShell`, which sends anyone not signed in to `/sign-in` (or, from `/my/add`, to `/add`) and anyone without an organisation to `/welcome`.

| Path | Component | Access |
| --- | --- | --- |
| `/` | `HomePage` | Public |
| `/country/:countryKey` (one or more keys, comma-separated) | `CalendarPage` | Public |
| `/all` | `CalendarPage` | Public |
| `/campaigns/:campaignId` | `CalendarPage`, campaign opened | Public |
| `/privacy` | `PrivacyPage` | Public |
| `/add` | `StartCampaignPage`: the first questions of Add Campaign; a signed-in partner goes on to `/my/add` | Public |
| `/sign-in` | `SignInPage` | Public |
| `/welcome` | `SetupPage` | Signed in |
| `/my` | `ConsoleHome` | Signed in |
| `/my/campaigns` | `MyCampaignsPage` | Signed in |
| `/my/add` | `AddCampaignPage` | Signed in |
| `/my/changes`, `/my/changes/:campaignId` | `ChangeLogPage` | Signed in |
| `/my/profile` | `ProfilePage` | Signed in |
| `/calendar-view` (old) and any unknown path | Redirect to `/` | Public |

Path builders: `countryPath(key)`, `campaignPath(id)` and `changesPath(id)` encode each part, so country keys and ids are always safe in the address.

## Frontend screens

Each screen is built from DIGIT components where one fits, laid out by the feature’s own CSS (`calendarView.css`, `planner.css`, `console.css`, `add.css`, `my.css`, `setup.css`), which never restyles a `.digit-*` class.

### Public calendar

| Screen | Behaviour | DIGIT components | Calls |
| --- | --- | --- | --- |
| Home (`HomePage`, `Globe`) | Slowly turning globe marking each country with campaigns (paused for people who ask for less motion); a country finder beside it is the real control; pick a country or all countries; header button to add a campaign (opens `/add`) | Button, Dropdown | `searchCampaigns` (through `useCalendarData`) |
| Calendar (`CalendarPage`, `CalendarBoard`) | Year, month, week and day views of the chosen countries; the address keeps the selection; a country with no campaigns stays selected and shows a message | AlertCard, Button, Loader, Toast, Toggle | `searchCampaigns` (all pages), `searchOverlaps` |
| Filters (`FilterPanel`) | Countries; state or region and district when one country is shown (`PlaceFilter`, places from the area list; a campaign listed for the whole of a place above also counts); disease, campaign type, organisation, platform; chosen values shown as chips | Button, MultiSelectDropdown | Most filter the loaded data; a place uses `listAreas` and `searchCampaigns` with `area` and `areaAndAbove` |
| Hover card (`HoverCard`) | Name, country, dates and an overlap line | None | None |
| Campaign details (`DetailsPanel`) | Dates; places by name, grouped under the place above them (up to 8); organisation with its logo; stage; overlaps; the campaign’s own name under the title when it has one; an “Open in” link to its platform (there is no “Campaign platform” row); add to calendar (.ics); copy link; follow the area by email | Button, ErrorMessage, TextInput | `getCampaign`, `campaignIcsUrl`, `subscribeToArea` |
| Overlap list (`OverlapList`) | Saved flags for the view, by strength | Button, Tag | `searchOverlaps` |
| Header (`SiteHeader`) | Brand (home, or a signed-in partner’s own Home); Add campaign button, which opens `/add` and shrinks (medium full label, medium short, small short, small one word) instead of cutting text | Button | None |
| Add Campaign before sign-in (`StartCampaignPage`, `ManualForm` with `guest`) | The form’s first three screens: new or ongoing campaign and its start date (a new one starts today or later; an ongoing one started today or earlier and ends today or later); disease and type as cards (a disease with one type picks it); length in days (cards for 1, 3, 5, 7, 14 and 30, or any number up to 999), which gives the end date. The answers go to `draftStore`; Continue on the third screen goes to `/sign-in`, and Back clears them. A link offers DHIS2, CommCare or Reveal instead | Button, Stepper, TextInput | None |
| Privacy (`PrivacyPage`) | What is collected and why | Button, Card, CardText | None |

### Partner console

| Screen | Behaviour | DIGIT components | Calls |
| --- | --- | --- | --- |
| Sign-in (`SignInPage`, step 1 of 6) | Continue with Google; handles Google’s return; shows sign-in errors; says when a campaign started before sign-in is kept | AlertCard, Button, ErrorMessage, Loader | `signInWithGoogle`, `getMe` |
| Setup (`SetupPage`, `SetupFrame`, steps 2 to 6) | Language, name, organisation, country, logo (optional; PNG, SVG or JPEG up to 512 KB, checked before sending, sent to the service with `updateMe`) | Button, Dropdown, HeaderBar, Loader, TextInput | `updateMe` |
| Console frame (`ConsoleShell`) | Side navigation: Home, My campaigns, Profile; the DIGIT logo opens the partner’s Home; organisation name; updates bell; stacks above the page on phones | None | `getMe` |
| Home (`ConsoleHome`) | Pick a country (searchable); campaigns others added, a colleague’s included, on the same days as the partner’s; others’ coming campaigns | Button, Dropdown, Loader | `searchCampaigns`, `listAreas` |
| My campaigns (`MyCampaignsPage`) | The partner’s campaigns as cards (the default) or a list, running and coming ones first (soonest on top), then finished ones; platform logo (a campaign from a file shows the other-platform mark), status, overlaps; a campaign opens on its country’s calendar with its details; Edit, Remove, history; success toast after adding | AlertCard, Button, Loader, Toast, Toggle | `searchCampaigns` (`mine: true`), `updateCampaign`, `deleteCampaign`, `getCampaignHistory` |
| Reason and edit dialogs (`ReasonDialog`, `EditDialog`) | Ask why, then edit name, country, type, dates, places; errors move focus to the field | AlertCard, Button, Dropdown, Loader, TextInput | `getCampaign`, `getCampaignTypes`, `listAreas` |
| Add: chooser (`AddCampaignPage`) | Choose by hand or from a platform (DHIS2, CommCare, Reveal, HCM). A campaign started before sign-in skips the chooser and opens the form where it was. The file option is not offered for now | Button | None |
| Add: form (`ManualForm`, `AddLayout`, `AreaPicker`) | Four steps (Date, Campaign, Length, Details): new or ongoing and the start date; disease and type as cards; length in days, which gives the end date; then country and places, stage, an optional campaign name (at most 200 characters; left empty, the campaign is named after its type) and events. Back and Continue sit in the card (`ButtonBar`); “Your Campaign Summary” sits beside it; Publish | BreadCrumb, Button, Dropdown, MultiSelectDropdown, Stepper, TextInput, Toast | `listAreas`, `checkCampaign`, `addToCalendar`, `messageOwner` |
| Add: overlap popup (`OverlapPopup`) | The partner’s campaign beside each overlapping one (campaign, disease, dates, boundaries; a toggle picks one when there are several), the match bar and what to do. View Their Campaign opens it in its own popup with the organisation’s logo and every boundary by name. Send a Message, offered when `otherCampaign.contactable`, takes an optional note (1,000 characters at most) and both agreements, then shows Message Sent. Find Free Dates gives the nearest free days of the same length before and after, within 60 days, and moves the draft and its events to the one picked. The cross goes back to edit (focus returns to Publish); Skip and Add My Campaign adds it | AlertCard, Button, PopUp, Tag, Toggle | `addToCalendar`, `checkCampaign` (free dates), `getCampaign`, `messageOwner` |
| Add: file (`FileImport`) | Not offered for now; kept in the code. Template download; check a .csv or .xlsx; per-row results; import | Button, Tag | `validateCampaignFile`, `importCampaignFile` |
| Add: platform (`ConnectPlatform`) | Connection (address and password or token); find programmes in a date range; pick and map; publish | AlertCard, Button, CheckBox, Dropdown, Loader, RadioButtons, Tag, TextInput | `listConnectors`, `findOnPlatform`, `publishFromPlatform` |
| Change log (`ChangeLogPage`, `HistoryList`) | Every change to the partner’s campaigns, or to one, newest first, with reasons and removed campaigns | AlertCard, BreadCrumb, CardText, Loader | `getCampaignHistory`, `searchAudit` |
| Profile (`ProfilePage`) | Profile details, a logo change sent to the service (the service’s own reason shown when it refuses a file), and Sign out | Button, Toast | `getMe`, `updateMe`, `setLogo` |

## Frontend state and data access

Server data lives only in the TanStack Query cache, every call goes through `calendarApi`, and each write invalidates the query keys it affects, so screens refresh without a reload.

```mermaid
flowchart LR
    screens["Screens<br/>public pages and console"] -- "reads" --> cache["TanStack Query cache<br/>60 s, keys per screen"]
    cache --> api["calendarApi.js<br/>the only HTTP client"]
    screens -- "writes, then invalidate keys" --> api
    session["session.js<br/>calendar token in sessionStorage"] -- "authed(fn)" --> api
    api -- "JSON or FormData, Bearer token" --> svc["Calendar service<br/>/campaign-calendar"]
    api -. "401" .-> out["token removed,<br/>shcc-signed-out event,<br/>ConsoleShell goes to /sign-in"]
```

### API client (`src/services/calendarApi.js`)

- Base address: `CALENDAR_API_URL` (default `/campaign-calendar`).
- Sends JSON (`Content-Type: application/json`) or a `FormData` for files; adds `Authorization: Bearer <token>` when a token is given.
- Reads the body as text, then JSON. A non-2xx answer throws `CalendarApiError(message, status, body)`, whose `code` is the service’s first error code; `plainMessage` first drops field names such as `CampaignDetails.startDate:` from the message.
- It does not use DIGIT’s `Request` helper on purpose: that helper adds `RequestInfo` and redirects to DIGIT login pages on token errors.

| Method | Service call | Token |
| --- | --- | --- |
| `searchCampaigns(criteria, token?)` | `POST /v1/campaign/_search` | Optional (`mine: true` needs it) |
| `getCampaign(id)` | `GET /v1/campaign/{id}` | No |
| `searchOverlaps(criteria)` | `POST /v1/clash/_search` | No |
| `campaignIcsUrl(id)` | `GET /v1/calendar/campaign/{id}.ics` (a link) | No |
| `subscribeToArea(email, area)` | `POST /v1/subscriptions/_subscribe` | No |
| `signInWithGoogle(idToken)` | `POST /v1/auth/google` | No |
| `getMe(token)`, `updateMe(token, profile)`, `setLogo(token, logo)` | `GET` and `POST /v1/auth/me` | Yes |
| `getCampaignHistory(id, limit)` | `GET /v1/campaign/{id}/history` | No |
| `searchAudit(criteria)` | `POST /v1/audit/_search` | No |
| `updateCampaign(details, reason, token)` | `POST /v1/campaign/syncToCalendar` | Yes |
| `deleteCampaign(campaign, reason, token)` | `POST /v1/campaign/_delete` | Yes |
| `getCampaignTypes()` | `GET /v1/campaign-types` | No |
| `listAreas(parent?)`, `searchAreas(country, q)` | `GET /v1/areas`, `GET /v1/areas/_search` | No |
| `checkCampaign(details, token)` | `POST /v1/clash/_check` | Yes |
| `messageOwner(details, message, token)` | `POST /v1/clash/_message` | Yes |
| `addToCalendar(details, token)` | `POST /v1/campaign/addToCalendar` | Yes |
| `validateCampaignFile(file, token)`, `importCampaignFile(file, token)` | `POST /v1/campaign/_validate`, `_import` | Yes |
| `importTemplateUrl()` | `GET /v1/campaign/import-template.csv` (a link) | No |
| `listConnectors()` | `GET /v1/connectors` | No |
| `findOnPlatform(platform, body, token)`, `publishFromPlatform(...)` | `POST /v1/connectors/{platform}/_find`, `_publish` | Yes |

### Query cache

The query client (`App.js`) treats data as fresh for 60 s, retries once and does not refetch on window focus.

| Query key | Holds | Invalidated by |
| --- | --- | --- |
| `calendar-campaigns` | Every campaign, read 200 a page up to 5,000 (`fetchAllCampaigns`) | Add, import, platform publish, edit, remove |
| `calendar-overlaps` | Saved flags | Add, import |
| `calendar-campaign`, `campaign-detail` | One campaign; the overlap popup reads the other campaign’s logo and places through `calendar-campaign` | Edit |
| `console-mine` (`MINE_KEY`) | The partner’s campaigns | Add, import, platform publish, edit, remove |
| `console-me` | The partner’s profile | Removed on sign-out |
| `campaign-history` | One campaign’s history | Edit, remove |
| `my-deleted` | The partner’s removed campaigns (audit search, action DELETED) | Remove |
| `campaign-types`, `area-countries`, `area-children`, `connectors` | Reference lists | None |

### Session and the `authed` wrapper

`session.js` keeps the calendar’s token (never Google’s) in `sessionStorage` under `shcc-partner-token`. Partner calls go through `authed(fn)`: it calls `fn(token)`, and on a 401 removes the token and fires the `shcc-signed-out` event, which `ConsoleShell` answers by going to `/sign-in` with the page to return to.

### Browser storage

| Key | Store | Holds |
| --- | --- | --- |
| `shcc-partner-token` | sessionStorage | The calendar’s token |
| `shcc-google-sign-in` | sessionStorage | `state`, `nonce` and the return page while the person is at Google |
| `shcc-language` | localStorage | Chosen language |
| `shcc-following` | localStorage | Place names this browser follows (never the email), so Follow reads “Following” |
| `shcc-prev` | sessionStorage | The previous page, for Back links |
| `shcc-add-draft` | sessionStorage | A campaign started in Add Campaign (`draftStore`: dates, disease, type and any other answers), kept through sign-in; removed once it is on the calendar, when the partner backs out, or when the tab closes |
| `shcc.telemetry.consent` | localStorage | The consent banner’s answer |
| Profile store, one key per partner | localStorage | The name, language and country chosen at sign-up; no logo (one kept by an earlier version is dropped) |

### Mapping and dates

- `mapCalendarCampaign.js` turns service campaigns into calendar items: areas, disease (`diseaseForCode`), country, and saved overlaps by campaign (`overlapsById`). `countries.js` resolves country keys against the bundled world map.
- `dates.js` works in whole days (`DAY_MS` = 86,400,000). `toDay` reads both midnight-UTC and midday-UTC timestamps as the same day, and the console sends midday UTC.

## Frontend localization, telemetry and build

All text and all analytics code ship inside the bundle: nothing is read from the DIGIT localization service, and one build serves every environment through `globalConfigs.js`.

### Localization

| File | Holds |
| --- | --- |
| `en.js` | Public calendar text |
| `en.console.js`, `en.add.js`, `en.my.js`, `en.setup.js` | Console home, add campaign, my campaigns, sign-up text |
| `enDigitLibrary.js` | Text inside DIGIT components |
| `fr.js`, `pt.js`, `sw.js` | Full French, Portuguese and Swahili sets (machine drafts) |
| `i18n.js`, `language.js` | Registration and switching |

1. At start, `registerBundledMessages()` adds the English messages to i18next.
2. The language is the first of: `shcc-language` in localStorage, the browser’s languages, `LOCALE_DEFAULT`, English.
3. `setLanguage(code)` loads the `lang-<code>` chunk, calls `addResourceBundle(tag, "translations", messages, true, true)`, then `changeLanguage`.
4. The partner chooses at setup step 2. The list comes from master-data `Languages`; each name shows in its own language with English after it (“Français (French)”) using `Intl.DisplayNames`.
5. A test fails when any language lacks a key that English has, or has one English lacks.

### Telemetry

| Piece | Behaviour |
| --- | --- |
| `events.js` | Eleven events (`country_selected`, `filter_applied`, `campaign_viewed`, `calendar_view_changed`, `calendar_file_downloaded`, `calendar_link_opened`, `subscription_created`, `login`, `campaign_added`, `campaign_file_imported`, `telemetry_consent`), each with its allowed parameters |
| `sanitize.js` | Keeps only allowed parameters; drops objects, arrays and anything that looks like an email; cuts values at 100 characters; drops unknown events |
| `usePageTracking.js` | A page view on each route change |
| `providers/ga4.js`, `providers/gtm.js` | Google Analytics 4 (`GA_MEASUREMENT_ID`) and Tag Manager (`GTM_CONTAINER_ID`); always on (`TELEMETRY_REQUIRE_CONSENT` is false). Deployed through Tag Manager `GTM-W8NM265Q`, whose GA4 tag `G-H62L9W4QK7` counts page views; reports on the [Looker Studio dashboard](https://datastudio.google.com/reporting/29806636-4357-41df-96b0-4cfe18615645/page/hz0FG) |
| `providers/backend.js` | Batches events (20, or every 5 s) and sends them with `navigator.sendBeacon` to `TELEMETRY_BACKEND_URL`, falling back to `fetch` with `keepalive`; no cookie, no user id |
| `providers/console.js` | Logs events to the browser console when `TELEMETRY_DEBUG` is on |

### Build and run

| Command | Does |
| --- | --- |
| `npm start` | webpack dev server on port 3000 at `/calendar/`; proxies `/campaign-calendar` to `REACT_APP_CALENDAR_API_PROXY` |
| `npm run build` | Production bundle; `PUBLIC_PATH` sets the base path (`/shared-calendar/` on the sandbox) |
| `npm run build:analyze` | Bundle size report |
| `npm test`, `npm run lint` | Jest with coverage; ESLint over `src`, `tests` and the config files |
| `console/build-shared-calendar.sh` | Sandbox build: `PUBLIC_PATH=/shared-calendar/`, no source maps, sandbox `globalConfigs.js` swapped in |

The `@master-data` alias (webpack and Jest) points at `shared-health-campaign-calendar/master-data`, so the lists are bundled and checked against their schemas by `masterData.test.js`.

When the site starts, `index.js` awaits `loadMasterData()` (`masterDataLoader.js`) before it loads the app’s code: one `POST <CALENDAR_API_URL>/v1/mdms/_search` for module `campaign-calendar`, 4 seconds at most. Each list the service gives replaces the bundled one, in the bundled order with any new code after; a list it does not give, or any failure, leaves the bundled list. Nothing is written.

## HCM Console share step

When a campaign is created in the HCM Console, the owner is asked whether to share it on the calendar. A shared campaign’s later edits and its cancel are sent to the calendar too. A calendar failure never undoes or blocks the HCM save; the owner can retry or skip.

| Piece | File (under `campaign-manager/src`) | Role |
| --- | --- | --- |
| Share and retry popups | `components/CalendarSharePopUps` | “Share on the shared calendar?” before the final create; “Try again” after a failed share, or after a failed edit (“Changes saved, but the calendar was not updated”) |
| Create flow | `pages/employee/NewCampaignCreate/CampaignDetails.js` | Shows the question, creates the campaign in HCM, then shares it if asked |
| Calendar client | `utils/campaignCalendar.js` | Builds the calendar’s `CampaignDetails` and calls the service; `syncCampaignEditToCalendar` for edits |
| Edit sync | `hooks/useCalendarEditSync.js` | Syncs after a save; on failure holds the screen’s next step behind the edit retry popup |
| Share answer kept | `utils/transformCreateData.js` | Carries `additionalDetails.shareToCalendar` on every save of the create screens, which build `additionalDetails` afresh |

### Flow

1. The owner presses create; the share popup asks whether to share.
2. HCM’s project factory saves the campaign as usual.
3. If the owner said yes, `buildCalendarCampaignDetails` builds the record from what was sent and what HCM returned, and `addCampaignToCalendar` posts it to `/campaign-calendar/v1/campaign/addToCalendar`.
4. A `409 CAMPAIGN_ALREADY_IN_CALENDAR` is answered with `syncToCalendar` instead.
5. Any other failure keeps the record for a retry popup; retry uses `syncToCalendar`, which adds the campaign if the first call never arrived.

```mermaid
sequenceDiagram
    actor O as Owner
    participant C as HCM Console
    participant F as HCM project factory
    participant S as Calendar service
    O->>C: Create campaign
    C-->>O: Share on the shared calendar?
    O->>C: Yes or no
    C->>F: Create the campaign as usual
    F-->>C: Saved campaign
    opt The owner said yes
        C->>S: POST campaign/addToCalendar
        alt 409 CAMPAIGN_ALREADY_IN_CALENDAR
            C->>S: POST campaign/syncToCalendar
        else Any other failure
            C-->>O: Try again popup
            O->>C: Try again
            C->>S: POST campaign/syncToCalendar
        end
    end
```

### What is sent

| Field | Value |
| --- | --- |
| `id`, `campaignNumber`, `tenantId`, `campaignName`, `projectType`, `hierarchyType`, `status` | As HCM has them; after an edit, the id is the first campaign of its family |
| `startDate`, `endDate` | Epoch milliseconds |
| `action` | As sent to HCM, default `create`; always `create` after an edit. The service reads `create` first, so HCM’s “drafted” status is stored as planned |
| `sourceSystem` | `HCM` |
| `boundaries` | Every saved boundary: `code`, `type`, `isRoot`, `includeAllChildren` (passed as information; the service does not expand children) |

Resources, delivery rules, interventions and stage are not sent. Calls go through `Digit.CustomService.getResponse` with `userService: false`, so the user’s name, phone and email stay out of `RequestInfo`; each call times out after 15 s. The service path comes from `CAMPAIGN_CALENDAR_SERVICE_PATH` (default `campaign-calendar`).

### Edits

The owner’s answer stays on the HCM campaign as `additionalDetails.shareToCalendar`. After each save listed below, the screen calls `syncCampaignEditToCalendar`, which:

1. Stops at once when the screen’s own copy shows a campaign with no parent that was never shared, so editing a draft makes no extra call.
2. Searches project-factory for the campaign with `isOverrideDatesFromProject: true`, because a created campaign’s dates live on its project.
3. Follows `parentId` up to the first campaign of the family, at most 20 steps. Updating a created campaign in Console saves a new campaign pointing at the old one, and the share popup is shown only for a campaign with no parent, so the first one’s id is the one the calendar knows and its answer decides. Anything but `true` stops here.
4. Lays what the edit saved over the search: name, type, hierarchy, dates, boundaries and status, plus the dates of the campaign’s own project when the date screens saved it. HCM saves in the background, so the search alone can miss the change.
5. Posts the result to `syncToCalendar` with `action: "create"`, so a campaign put back to drafted in HCM stays planned on the calendar.

| Screen (under `campaign-manager/src`) | Save | Laid over the search |
| --- | --- | --- |
| `pages/employee/NewCampaignCreate/CreateCampaign.js` | Name, dates or hierarchy, in either save path | The saved campaign |
| `pages/employee/SetupCampaign.js` | Dates, boundaries and delivery | The saved campaign |
| `pages/employee/UpdateDatesWithBoundaries.js` | Project dates, with or without boundaries | The projects saved |
| `pages/employee/UpdateCampaign.js` | Final update, saved as a new campaign | The new boundaries, starting from the campaign it replaces |
| `components/HCMMyCampaignRowCard.js` | Cancel | `status: "cancelled"`, which closes the campaign’s flags |

If the calendar call fails, the screen’s next step (the response screen, the next wizard step or the list reload) waits behind the edit retry popup: Retry tries again, and Continue without calendar or closing goes on. Uploads of facility, user and target files, and the retry of a failed create, change nothing the calendar shows, so they send nothing.

# Backend

## Calendar service structure

The backend is one Spring Boot application, `campaign-calendar-service`, with plain JdbcTemplate access to PostgreSQL and no message broker. Controllers stay thin; rules live in services, and the overlap scoring is a pure class with no I/O, so it is tested without a database.

### Stack

| Concern | Choice |
| --- | --- |
| Language and framework | Java 17, Spring Boot 3.2.2 (web, validation, mail, jdbc, actuator), Lombok |
| Build | Maven (`pom.xml`) |
| Data | PostgreSQL (15 in local Docker, 16 on the sandbox’s `teamdb`), JdbcTemplate (no JPA), Flyway (baseline on migrate, out of order allowed) |
| Tokens | `nimbus-jose-jwt` 10.9.1 (no Spring Security) |
| AI | `anthropic-java` 3.24.0, model `calendar.ai.model` (default `claude-sonnet-5-5`), off unless `CALENDAR_AI_ENABLED`; used only to match place names written differently |
| Outbound HTTP | `java.net.http.HttpClient` (DHIS2, OpenStreetMap, Google keys) |
| Image | Multi-stage Dockerfile: `maven:3.9-eclipse-temurin-17` build, `eclipse-temurin:17-jre` run, non-root user 1001, `-XX:MaxRAMPercentage=70` |
| Address | Port `SERVER_PORT` or `PORT` (8080), context path `/campaign-calendar` |
| Local stack | `docker-compose.yml`: PostgreSQL 15 on port 5433, Mailpit on 8025, the service |

### Packages (under `org.egov.calendar`)

| Package | Main classes | Responsibility |
| --- | --- | --- |
| `web.controllers` | 16 controllers, e.g. `CampaignController`, `CampaignImportController`, `ClashController`, `ClashMessageController`, `AreaController`, `ConnectorController`, `AuditController`, `MasterListController` | HTTP in and out only |
| `web.models` | `RequestInfo`, `ResponseInfo`, `ErrorRes`, request and response records | DIGIT-style envelopes |
| `service` | `CampaignService`, `ClashService`, `SavedClashService`, `RecheckService`, `CalendarFileService`, `IcsWriter`, `CampaignFileReader`, `CampaignImportService`, `SettingsService`, `CampaignTypeService`, `TelemetryService` | Use cases |
| `service.match` | `MatchEngine`, `PlaceResolver` | Scoring rules; place matching |
| `service.area` | `OsmClient`, `OsmImportService`, `CountryAreaLoader`, `BoundaryFileReader`, `AreaNameMatcher`, `AreaNameAi`, `AreaMatchService`, `ShownCountries` | Area lists and name matching; the countries shown (the `ShownCountries` list first, else `CALENDAR_COUNTRIES`) |
| `service.mdms` | `MasterLists` | The master lists from the calendar database in MDMS’s shape, read only; an empty list when one cannot be read |
| `service.auth` | `AuthService`, `GoogleTokenVerifier`, `SessionTokens`, `PartnerLogoService` | Sign-in and profile |
| `service.notify` | Outbox, composer, sender, signed tokens, subscriptions, reminders, `OwnerMessageService` | Email, and partners’ messages to owners |
| `service.connector` | `ConnectorService`, `Dhis2Client`, `ConnectorAddress` | DHIS2 import and address checks |
| `service.audit` | `AuditLog`, `CampaignDiff`, `Actor` | Change records |
| `repository` | JdbcTemplate repositories, e.g. `CampaignRepository`, `UserRepository` | SQL |
| `validator` | `CampaignValidator`, `ClashValidator` | Input rules; every problem reported at once |
| `domain` | `StoredCampaign`, `ClashSetting`, `Stage`, `ClashStatus`, `ClashDecisionRules`, `SourceKind`, `CampaignStatus` | Records and enums |
| `config` | `CalendarProperties`, `WebConfig` (CORS), `AdminKeyGuard`, `AnthropicConfig`, `SchedulingConfig` | Wiring |
| `exception` | `CustomException`, `ErrorCodes`, `GlobalExceptionHandler` | One error shape |

### Layering

A request passes controller, validator, service, repository. Saving a campaign (`CampaignService`, one `@Transactional` method) runs in this order:

1. Resolve the campaign’s places against the area list (`ClashService.resolve`).
2. Take the global advisory lock (`CampaignRepository.lockForSave`).
3. Upsert the campaign and its boundaries, then save its places and index keys.
4. Write the audit entry with a before and after snapshot.
5. Run the overlap check and record the flags (`SavedClashService.recordForCampaign`); drafts get a preview only, closed statuses close their flags.
6. Queue the emails for the new or changed listing (`NotificationService.onCampaignListed`).

## Calendar service API

The service exposes 49 endpoints under `/campaign-calendar`, in DIGIT style: `POST` with a JSON body for searches and changes, `RequestInfo` accepted but not checked. Access levels: **Public** (no sign-in), **Partner** (the calendar’s bearer token), **Partner (optional)** (works without one), **Admin** (`X-Admin-Key` header).

### Campaigns

| Method and path | Access | Request | Response |
| --- | --- | --- | --- |
| `POST /v1/campaign/addToCalendar` | Partner (optional) | `{ RequestInfo?, CampaignDetails }` | `{ action: CREATED \| UPDATED, Campaign, ClashCheck, closedClashIds, previousStartDate, previousEndDate, previousStatus }` |
| `POST /v1/campaign/syncToCalendar` | Partner (optional) | As above plus `reason` (200 characters at most); adds when missing | As above |
| `POST /v1/campaign/_delete` | Partner, creator only | `{ Campaign: { id, sourceSystem }, reason }` | `{ campaignId, externalId, removedFlags }` |
| `GET /v1/campaign/{id}?sourceSystem=` | Public |  | `{ Campaign, Boundaries, areas, Clashes (open), calendarFilePath }` |
| `POST /v1/campaign/_search` | Partner (optional) | `{ SearchCriteria }` (below) | `{ Campaigns[], totalCount }` |
| `GET /v1/campaign/{id}/history?limit=` | Public |  | `{ History[], totalCount }` |
| `POST /v1/campaign/_validate`, `POST /v1/campaign/_import?dryRun=` | Partner (optional) | Multipart `file`, .csv or .xlsx, 2 MB at most | `{ rows, added, alreadyInCalendar, failed, results[{ row, action, campaignId, flags, errors }] }` |
| `GET /v1/campaign/import-template.csv` | Public |  | CSV template |

**`CampaignDetails` fields:** `id`, `campaignNumber`, `tenantId`, `campaignName`, `projectType`, `startDate`, `endDate` (epoch ms), `hierarchyType`, `status`, `action`, `boundaries[{ code, type }]` or `areas[{ path[] }]`, `sourceSystem`, `organisationName`, `tags`, `planUrl`, `ownerEmail`, `stage` (`PLANNED` or `CONFIRMED`; HCM campaigns, and any sent without a stage, are `CONFIRMED`), `seriesId`, `activities[{ startDate, endDate, what }]`. The source system `CSV` (a file upload) is its own kind, `FILE`, changed in the calendar. `seriesId` marks rounds of one campaign only within one `sourceSystem` and `tenantId`; otherwise `tenantId` is information only. When a partner adds a campaign, it takes their sign-in email as `ownerEmail` unless they give one.

**`SearchCriteria` fields:** `text`, `country`, `countries`, `area`, `areaAndAbove` (with `area`: also campaigns listed for the whole of a place above it, so a state-wide campaign counts for each of its districts), `mine`, `ids`, `externalIds`, `boundaryCodes`, `sourceSystem(s)`, `organisations`, `projectTypes`, `tags`, `status`, `fromDate`, `toDate`, `limit` (1 to 200, default 50), `offset`. `mine: true` without a token answers 401.

**Returned campaign (`CalendarCampaign`)** adds `campaignTypeName`, `disease`, `stage`, `country`, `sourceKind`, `selfReported`, `addedByMe`, `organisationLogoUrl` and `days` to the stored fields. `organisationName` is who runs it (`StoredCampaign.runBy`): for a campaign pulled in from a platform (DHIS2), the platform’s name, with no partner logo. The stored organisation of the partner who pulled it in is used only to spot the same campaign added twice, and the `organisations` search filter matches the same “run by” value.

### Overlaps

| Method and path | Access | Request | Response |
| --- | --- | --- | --- |
| `POST /v1/clash/_check` | Public | `{ CampaignDetails }` | `{ checkBoundaryType, windowDays, flagFromPct, strongFromPct, summary{ total, strong, good, sameType, differentType }, results[], warnings, warningDetails, busyAreaNotices }`; saves nothing (`explain=true` is still accepted and adds nothing) |
| `POST /v1/clash/_message` | Partner | `{ RequestInfo?, CampaignDetails (as for _check, need not be saved), Message{ otherCampaignId, note (1,000 characters at most), shareCampaign, shareContact } }` | `202 { status: QUEUED, organisationName }`; the email goes out within seconds, with the partner as Reply-To |
| `POST /v1/clash/_search` | Public | `{ SearchCriteria{ country, clashIds, campaignIds, statuses, types, boundaryCodes, includeHistory, limit ≤ 200, offset } }` | `{ Clashes[], totalCount }` |
| `POST /v1/clash/_decide` | Partner (optional), owner checked | `{ Decision{ clashId, decision, actingCampaignId, actedBy, note } }` | The flag after the decision |
| `POST /v1/clash/_recheck` | Admin |  | `{ campaignsChecked, flagsFound, flagsClosed, campaignsFailed, tookMs }` |

**Each check result:** `type` (OVERLAP), `matchScore`, `strength`, `match{ placePoints, datesPoints, typePoints, calculation, stages, shares, messages, suggestion[], notes }`, `otherCampaign` (with `contactable`: its owner gave an email and still takes emails about it; the address itself is never given), `sharedBoundaries`, `overlaps`, `gapDays`, `reason`, `reasonCode`, `reasonParams`. Decisions: `MARK_CLASH`, `PROPOSE_COMBINE`, `ACCEPT_COMBINE`, `DECLINE_COMBINE`.

### Calendar files (Public, `text/calendar`)

`GET /v1/calendar/campaign/{id}.ics` · `GET /v1/calendar/area.ics?area=` · `GET /v1/calendar/area/{areaCode}.ics` · `GET /v1/calendar/campaigns.ics?<search fields>`

An event whose dates the file format cannot hold is left out, so one bad date never breaks the whole file (`IcsWriter.printable`).

### Areas

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /v1/areas?parent=` | Public | Countries, or the places one level under a name path: `{ Areas[{ key, name, level, levelName, path }] }` |
| `GET /v1/areas/_search?country=&q=` | Public | Find places by name |
| `POST /v1/areas/_resolve` | Public | `{ Areas[{ path }] }`, 500 at most |
| `GET /v1/areas/names.csv?country=` | Public | Place names as CSV |
| `POST /v1/areas/_upload` | Admin | Multipart HCM boundary export plus `hierarchyType` |
| `POST /v1/areas/_fetchOsm` | Admin | `{ countryCode, levels?, refresh? }`; 409 `AREA_LIST_ALREADY_FETCHED` |
| `GET /v1/areas/matches`, `POST /v1/areas/matches/_decide` | Admin | Review names that did not match: `{ id, areaKey \| areaPath \| accept }` |

### Partners, connectors, settings

| Method and path | Access | Request and response |
| --- | --- | --- |
| `POST /v1/auth/google` | Public | `{ idToken }` gives `{ token, tokenType: "Bearer", expiresAt, User }` |
| `GET /v1/auth/me` | Partner | `{ User{ id, email, name, organisation, organisationType, uses, logoUrl } }` |
| `POST /v1/auth/me` | Partner | Any of `organisation`, `organisationType` (NGO, GOVERNMENT, UN\_AGENCY, DONOR, RESEARCH, OTHER), `uses` (ADD, FOLLOW, SEE, PLAN), `logo` (data URL, 512 KB at most) |
| `GET /v1/partners/{id}/logo` | Public | The logo; SVG served with a sandboxing CSP |
| `GET /v1/connectors` | Public | `{ Platforms[{ platform, supported }] }`: DHIS2 true, COMMCARE and REVEAL false |
| `POST /v1/connectors/{platform}/_find`, `/_publish` | Partner | `{ Connection{ url, username, password } or { url, token }, fromDate, toDate, programs[{ id, campaignType, campaignName, startDate, endDate }] }` gives `{ server, dryRun, programs, added, alreadyInCalendar, needsChoice, failed, results[] }`; row actions `WOULD_ADD`, `ADDED`, `ALREADY_IN_CALENDAR`, `NEEDS_TYPE`, `NEEDS_DATES`, `FAILED` |
| `POST /v1/settings/_search` | Public | `{ country }` gives `Settings{ checkBoundaryType, windowDays, flagFromPct, strongFromPct, busyAreaCampaigns, placeWeight, datesWeight, typeWeight, appliesFrom }` |
| `POST /v1/settings/_update` | Admin | The same fields; the weights must add up to 100 |
| `GET /v1/campaign-types`, `POST /v1/campaign-types/_upsert` | Public, Admin | `{ CampaignTypes[{ code, name, aliases, disease }] }` |

### Subscriptions and operations

| Method and path | Access | Purpose |
| --- | --- | --- |
| `POST /v1/subscriptions/_subscribe` | Public | `{ Subscription{ email, area } }`; answers 202 and emails a confirmation link (5 at most per address a day) |
| `GET\|POST /v1/subscriptions/_confirm?token=`, `_unsubscribe?s=&t=`, `_stopOwnerEmails?c=&t=` | Signed link | Small HTML pages opened from emails |
| `POST /v1/notifications/_search`, `_sendReminders`, `_sendNow` | Admin | Email operations |
| `POST /v1/telemetry/_summary` | Public | `{ country, fromDate, toDate }`, default the last 30 days. A count from 1 to 4 is left out and named in `suppressed`, with `smallCountsBelow: 5` (`CALENDAR_TELEMETRY_MIN_COUNT`); zero is shown |
| `POST /v1/mdms/_search` | Public | `{ MdmsCriteria{ tenantId?, moduleDetails[{ moduleName: "campaign-calendar", masterDetails[{ name }] }] } }` gives `{ MdmsRes{ "campaign-calendar": { <list>: [records] } } }`, like MDMS’s `/mdms-v2/v1/_search`. Read only; without `tenantId` the calendar’s own (`kb`); at most 20 lists; a list with no records is left out |
| `POST /v1/audit/_search` | Public | `{ SearchCriteria{ entityType, entityId, actions, fromDate, toDate, limit, offset } }` gives `{ AuditEntries[], totalCount }` |
| `GET /actuator/health`, `/actuator/info` | Public | Probes |

### Error shape and codes

Every error answers `{ ResponseInfo: { status: "failed" }, Errors: [{ code, message }] }` from `GlobalExceptionHandler`. All validation problems come back together; stack traces never do.

| Code | Status | Meaning |
| --- | --- | --- |
| Validation codes | 400 | One entry per problem field; for example `INVALID_DATES` when dates are missing, out of order or not before the year 2101 |
| `GOOGLE_TOKEN_INVALID` | 401 | Google’s ID token failed a check |
| `SIGN_IN_REQUIRED` | 401 | A partner-only call without the calendar’s token |
| `CONSENT_REQUIRED`, `INVALID_MESSAGE`, `NOT_OVERLAPPING` | 400 | A message without both agreements; no other campaign, a note over 1,000 characters, or the partner’s own campaign; a campaign that does not, or no longer, overlap |
| `NO_CONTACT`, `ALREADY_MESSAGED` | 409 | The owner gave no email or stopped emails about that campaign; this partner already wrote about it today |
| `TOO_MANY_MESSAGES` | 429 | More than `calendar.mail.max-messages-per-day` (10) messages from one partner today |
| `MESSAGES_OFF` | 503 | Email is switched off |
| `NOT_YOUR_CAMPAIGN` | 403 | Changing a campaign someone else added, or an HCM campaign |
| `SETTINGS_CHANGES_OFF` | 403 | No admin key is configured |
| `CAMPAIGN_NOT_FOUND`, `CLASH_NOT_FOUND` | 404 | Unknown id |
| `CAMPAIGN_ALREADY_IN_CALENDAR` | 409 | The campaign was added before |
| `CLASH_RESOLVED`, `DECISION_NOT_ALLOWED` | 409 | The flag is closed, or the decision does not fit its state |
| `RECHECK_RUNNING`, `AREA_LIST_ALREADY_FETCHED` | 409 | Already running or loaded |
| `NOT_PART_OF_CLASH` | 400 | The acting campaign is not in the flag |
| `GOOGLE_SIGN_IN_OFF` | 503 | No Google client id is configured |

## Database schema

PostgreSQL holds 20 tables, all created by Flyway migrations in `src/main/resources/db/migration/main`; demo seeds in `db/migration/seed` load only with the `demo` profile. Dates are `BIGINT` epoch milliseconds, normalised by `CampaignMapper.wholeDays` to whole days in `calendar.timezone` (default UTC): a start at 00:00:00.000 and an end at 23:59:59.999.

```mermaid
erDiagram
    calendar_campaign ||--o{ calendar_campaign_boundary : "HCM codes"
    calendar_campaign ||--o{ calendar_campaign_area : "resolved places"
    calendar_campaign ||--o{ calendar_campaign_index : "keys at the compared level"
    calendar_campaign_area }o..|| calendar_area : "area_key, no FK"
    calendar_area ||--o{ calendar_area_alias : "HCM codes"
    calendar_area |o--o{ calendar_area_match : "matched to"
    calendar_area |o..o{ calendar_area : "parent_key, no FK"
    calendar_campaign ||--o{ calendar_clash : "campaign_low_id"
    calendar_campaign ||--o{ calendar_clash : "campaign_high_id"
    calendar_clash ||--o{ calendar_clash_history : "steps and decisions"
    calendar_user |o--o{ calendar_campaign : "created_by"
```

Solid lines are foreign keys; dotted lines are links by key with no foreign key. `calendar_clash_setting`, `calendar_campaign_type`, `calendar_area_import`, the email, telemetry and audit tables stand alone, and so do the two master-list tables, which are linked only to each other.

### Campaigns

| Table | Columns | Keys, constraints, indexes |
| --- | --- | --- |
| `calendar_campaign` | `id` UUID; `tenant_id` (information; it also tells one source’s series ids apart); `source_system` VARCHAR(32); `external_id` VARCHAR(128); `campaign_number`; `name` VARCHAR(512); `project_type`; `campaign_type`; `organisation_name`; `hierarchy_type`; `status`; `start_date`, `end_date` BIGINT; `additional_details` JSONB; `activities` JSONB (default `[]`); `tags` TEXT\[\]; `plan_url`; `owner_stage` (default PLANNED); `series_id`; `country_key`; `owner_email`; `owner_email_optout`; `created_by`, `last_modified_by` (FK `calendar_user`); `created_time`, `last_modified_time` | PK `id`; UNIQUE (`source_system`, `external_id`); CHECK `end_date >= start_date`; GIN on `tags`; trigram GIN on text columns when `pg_trgm` is installed |
| `calendar_campaign_boundary` | `campaign_id`, `boundary_code`, `boundary_type` | PK (`campaign_id`, `boundary_code`); FK cascade |
| `calendar_campaign_area` | `campaign_id`, `area_key`, `level` | The campaign’s resolved places |
| `calendar_campaign_index` | `campaign_id`, `index_key` | Keys at the compared level, `code:<CODE>` or `country:<key>`; the overlap candidate join |
| `calendar_campaign_type` | `code` PK, `name`, `aliases` TEXT\[\], `disease` | 14 seeded; GIN on `aliases` |

### Areas

| Table | Columns | Notes |
| --- | --- | --- |
| `calendar_area` | `area_key` PK (normalised name path), `name`, `name_key`, `level`, `level_name`, `parent_key`, `country_key`, `display_path` | The place tree. Migrations load Nigeria, India, Karnataka and Sierra Leone |
| `calendar_area_alias` | `hierarchy_type`, `code` (PK), `area_key` (FK) | HCM boundary codes mapped to places |
| `calendar_area_import` | `country_key`, `source` (PK), details | Which lists were loaded, and from where |
| `calendar_area_match` | `id`, `source` (HCM\_CODE or NAME), `given`, `area_key` (FK, set null), `method` (EXACT, CLOSE, AI, ADMIN, NONE), `status` (MATCHED, CORRECTED, CONFIRMED, NEEDS\_MATCHING) | Review queue for names that did not match exactly |

### Overlap flags and rules

| Table | Columns | Keys and constraints |
| --- | --- | --- |
| `calendar_clash` | `id` UUID; `tenant_id` (holds the country); `campaign_low_id`, `campaign_high_id`; `type` (OVERLAP); `status`; `shared_boundaries` TEXT\[\]; `shared_boundary_count`; `overlap_start`, `overlap_end`, `overlap_days`, `gap_days`; `reason`, `reason_code`, `reason_params` JSONB; `match_score`, `strength`, `score_detail` JSONB; `proposed_by_campaign_id`; `resolution_note`; `created_time`, `last_modified_time`, `resolved_time` | One row per pair: CHECK low < high, UNIQUE (low, high); FK cascade to both campaigns; GIN on `shared_boundaries` |
| `calendar_clash_history` | `clash_id` (FK), `action`, `acting_campaign_id`, `acted_by`, `note`, `from_status`, `to_status`, time | Steps: FOUND, REOPENED, TYPE\_CHANGED, STRENGTH\_ROSE, AUTO\_RESOLVED, ENDED, and every decision |
| `calendar_clash_setting` | `tenant_id` PK (a country key or `default`), `check_boundary_type`, `window_days`, `flag_from_pct`, `strong_from_pct`, `busy_area_campaigns`, `place_weight`, `dates_weight`, `type_weight` | Defaults: District, 14, 60, 80, 5, 40/30/30 |

### People, email, records

| Table | Columns | Notes |
| --- | --- | --- |
| `calendar_user` | `id`, `google_sub` (UNIQUE), `email`, `name`, `organisation`, `organisation_type`, `uses` TEXT\[\], `logo` BYTEA, `logo_content_type`, `logo_updated_time`, times | Partners; the organisation is a field here, not a table |
| `calendar_subscription` | `email`, `place`, `verified`, `verify_token_hash`, `verify_expires`, times | UNIQUE (lower(`email`), `place`); the token is kept only as a hash |
| `calendar_email` | `id`, `kind`, `recipient`, `subject`, `body`, `attachment_name`, `attachment`, `unsubscribe_url`, `status` (PENDING, SENT, FAILED, SKIPPED), `attempts`, `last_error`, `next_attempt_time`, `created_time`, `sent_time`, `scope`, `reply_to` VARCHAR(320) | Outbox; `reply_to` is set only on a partner’s message, to the partner’s address |
| `calendar_email_notice` | `subject_id`, `recipient_hash`, `kind` | Stops the same email twice; also counts a partner’s messages a day (kind `MSG<date>`, keyed by the hash of the sender’s address) |
| `calendar_telemetry_event` | `id`, `tenant_id`, `event`, `campaign_id`, `clash_id`, `source_system`, `details` JSONB, `created_time` | Service-side events for the summary |
| `calendar_audit_log` | `id`, `entity_type`, `entity_id`, `action`, `changes` JSONB, `actor_kind`, `actor_user_id`, `source_system`, `request_msg_id`, `scope`, `created_time` | Who changed what |

Later migrations dropped `calendar_campaign_window`, `calendar_combinable_pair` and an `interventions` column; a Mozambique area list was added and later removed. `V20261223233000` added `calendar_email.reply_to`. `V20261224120000` added the master lists, and `V20261224140000` switched the Spreadsheet platform off (campaigns from a file show as another platform).

### Master lists

| Table | Columns | Notes |
| --- | --- | --- |
| `calendar_mdms_schema` | `tenant_id`, `code` (PK together), `description`, `definition` JSONB, `is_active`, `created_time` | One JSON Schema per list, such as `campaign-calendar.Platforms` |
| `calendar_mdms_data` | `tenant_id`, `schema_code`, `unique_identifier` (PK together), `data` JSONB, `is_active`, `created_time` | One record per row; FK (`tenant_id`, `schema_code`) to the schema |

The 11 lists match the files in `master-data`, tenant `kb`. Nothing in the service writes them: a change goes into the file and a new migration.

## Overlap detection

Two campaigns are flagged when they share places, fall within 14 days of each other, and score at least 60 out of 100; from 80 the flag is strong. The rules live in `service/match/MatchEngine.java` (pure, no I/O); `ClashService` gathers the inputs and `SavedClashService` stores the result. Every number below is a per-country setting in `calendar_clash_setting`.

### Steps

1. **Find candidates** (`CampaignRepository.findCandidates`). Join on `calendar_campaign_index` at the country’s compared level (default District). Keep planned or active campaigns whose dates fall within this campaign’s dates plus or minus 15 days (window + 1) and that have not ended. Leave out the campaign itself; take at most 500 (`calendar.clash.max-candidates`).
2. **Match places** (`PlaceResolver.between`). Take each campaign’s deepest places and expand coarser ones down the area tree. When that is not possible, compare both at their deepest common level and mark the match `rough`. `shared` is the intersection, `together` the union, and `areasOfSmaller` the smaller campaign’s count, which divides the place points. With no area list for a hierarchy, compare `code:` keys instead. A campaign whose only place is the whole country is never compared.
3. **Apply the gates.** No flag when any holds: rounds of one series (`MatchEngine.sameCampaignSeries`: the same `seriesId` from the same source system and tenant, sharing no day; the organisation, who added a campaign and its name play no part); either campaign completed; no shared place; no shared day and a gap over the window; both settled (both Confirmed, or both Ongoing) with no shared day.
4. **Score** (below).
5. **Decide.** Flag when the exact score is at least `flagFromPct` (60); strong when at least `strongFromPct` (80), else good. The shown score is rounded, and a good score is shown as at most 79.
6. **Suggest.** `MatchEngine.suggestion()` writes rule-based suggestions by stage and source (which side still has room to move). No AI writes any part of a result; `explain=true` on a check is still accepted and changes nothing.

**Stages.** Before a campaign starts, its owner says Planning (`PLANNED`) or All planned (`CONFIRMED`); HCM campaigns, and any sent without a stage, are `CONFIRMED`. From its first day it is `ONGOING`, after its last `COMPLETED`. Two planned campaigns: either team can change. One less settled than the other: that one has room to move. Two confirmed or two ongoing: a heads-up only, and no flag without a shared day.

### Score

```math
\text{score} = W_p \cdot \frac{|\text{shared places}|}{\min(|\text{places}_A|,\ |\text{places}_B|)} + D + \begin{cases} W_t & \text{same campaign type} \\ 0 & \text{otherwise} \end{cases}
```

```math
D = \begin{cases} W_d \cdot \dfrac{s}{d_A + d_B - s} & s > 0 \\[6pt] \max\left(1,\ \dfrac{14\,(w + 1 - g)}{w}\right) \cdot \dfrac{W_d}{30} & s = 0 \end{cases}
```

W\_p = 40, W\_d = 30 and W\_t = 30 are the weights (they must add up to 100). Places are counted at the compared level, and the smaller campaign’s count is the divisor, so a district campaign inside a region-wide one gets all 40 place points. s is the number of shared days; d\_A and d\_B are each campaign’s days; g is the gap in days; w is the window (14). With no shared day the dates part is 15 − g in the 14-day window (at least 1); another window is scaled to the same range (`MatchEngine.apartPoints`), so that part is at most 14 and the score never passes 100. Same type means equal `campaignType` codes.

**Worked example.** Campaign A runs 11 to 19 July (9 days) in two districts. Campaign B runs 15 to 24 July (10 days) in one of them; both are SMC.

| Part | Calculation | Points |
| --- | --- | --- |
| Place | 40 × 1 shared / 1, the smaller campaign’s places | 40.0 |
| Dates | 30 × 5 shared days / (9 + 10 − 5) | 10.7 |
| Type | Same type | 30.0 |
| **Total** |  | **80.7: flagged, strong match, shown as 81** |

### When it runs

| Trigger | Effect |
| --- | --- |
| `POST /v1/clash/_check` (the console’s Publish) | Preview only; nothing saved |
| Every add or sync, including file import and DHIS2 publish | Planned and active campaigns save their flags; drafts get a preview; other statuses close their flags |
| `POST /v1/clash/_recheck` (admin key), on demand only; there is no nightly or startup run | Recomputes every flag and closes those that no longer hold. A place that moved in a new area list is found again by its names; a campaign whose places cannot be found again keeps its saved places and flags. |

### Flag lifecycle

`SavedClashService.recordForCampaign` upserts one row per pair and writes each system step to `calendar_clash_history`. `ClashDecisionRules` decides which partner decisions are allowed in each state and what the flag becomes.

```mermaid
stateDiagram-v2
    state "Combine proposed" as CombineProposed
    state "Confirmed clash" as ConfirmedClash
    [*] --> Open: the rules find the pair
    Open --> CombineProposed: propose combining
    CombineProposed --> Open: an owner declines
    CombineProposed --> Combined: the other owner accepts
    Open --> ConfirmedClash: mark as clash
    ConfirmedClash --> CombineProposed: propose combining
    Combined --> ConfirmedClash: an owner backs out
    Open --> Resolved: a save or re-check finds they no longer meet
    Open --> Ended: one campaign is over
    Resolved --> Open: they meet again
    Ended --> Open: dates extended
    note right of Ended
        Resolved and Ended are set by the system,
        from any open state, not only Open.
        Ended reads at once when a campaign is over,
        and the next save stores it.
    end note
```

Only the other campaign’s owner can accept a proposal; either owner can decline, which reopens the flag. A closed flag refuses decisions with 409 `CLASH_RESOLVED`; a decision that does not fit the state gets 409 `DECISION_NOT_ALLOWED`.

**Ended when read.** A flag whose campaign is over (its last day before today in `calendar.timezone`, or marked completed) reads as `ENDED` at once, with no timed job: `ClashRepository` works out the start of today in Java and puts it in the SQL as a number, so the database needs no time zone. Open-flag searches leave it out, a decision on it gets 409 `CLASH_RESOLVED`, and owner emails and reminders skip it. The campaign’s next save stores it as `ENDED`.

### Extra notices

- **Busy area:** an area at the compared level with `busyAreaCampaigns` (5) or more campaigns in one month; 12 months are scanned.
- **Possible duplicate:** a `POSSIBLE_DUPLICATE` warning when two records look like the same campaign.

## Calendar service internals

Sign-in, email, imports, the DHIS2 connector, area lists and the background jobs all run inside the one service; email goes through an outbox, so a failed send never fails the request that caused it.

### Sign-in and access (`service/auth`, `config`)

| Piece | Behaviour |
| --- | --- |
| `GoogleTokenVerifier` | Checks the ID token locally: RS256 signature against Google’s keys (`GOOGLE_JWKS_URL`), audience in `GOOGLE_CLIENT_IDS`, Google issuer, not expired, `email_verified`. No code exchange, no client secret |
| `AuthService` | Finds or creates the `calendar_user` row by Google subject |
| `SessionTokens` | Issues an HS256 JWT: issuer `campaign-calendar`, subject the user id, `CALENDAR_AUTH_TOKEN_HOURS` (12); no refresh. Without `CALENDAR_AUTH_TOKEN_SECRET`, a random secret is made at each start |
| Ownership (`CampaignOwner`) | A partner changes only campaigns they created, and never HCM campaigns. There are no roles |
| `AdminKeyGuard` | `X-Admin-Key` compared in constant time with `CALENDAR_ADMIN_KEY`; none configured gives 403 `SETTINGS_CHANGES_OFF`, a wrong key 401 |
| `WebConfig` | CORS origins from `CALENDAR_CORS_ORIGINS` (default `*`); GET, POST, OPTIONS |
| DIGIT `RequestInfo` | Accepted, not validated |

### Email (`service/notify`)

1. A change queues rows in `calendar_email` (the outbox); `calendar_email_notice` stops the same email going twice to the same recipient.
2. The sender runs every 15 s (`CALENDAR_MAIL_SEND_EVERY_MS`), takes rows with `FOR UPDATE SKIP LOCKED`, sends over SMTP (`MAIL_*`), and retries failures later (`attempts`, `next_attempt_time`).
3. Kinds: `VERIFY` (confirm a subscription), `FLAG`, `FLAG_STRONG`, `AREA_FLAG`, `NEW_CAMPAIGN`, `REMINDER` (`CALENDAR_REMINDER_DAYS_BEFORE`, daily at 07:00), `MESSAGE` (a partner’s message to an owner).
4. Links in emails (confirm, unsubscribe, stop owner emails) are signed with HMAC (`CALENDAR_MAIL_TOKEN_SECRET`); a confirmation token is stored only as a hash. At most 5 confirmation emails go to one address a day.
5. Owner emails name each campaign’s best open match only: the highest score, then the other campaign still being planned, then the one that starts sooner. When it clears, the next best is sent. One email per owner address across their campaigns.
6. A partner’s message (`OwnerMessageService`, `POST /v1/clash/_message`): refused unless `shareCampaign` and `shareContact` are both true. The partner’s organisation comes from their profile, not the request. The overlap is worked out again with `_check`, so a message can only go to a campaign that really matches. Then: no owner email, or emails stopped, gives `NO_CONTACT`; one message per campaign per sender a day (`calendar_email_notice`) and `calendar.mail.max-messages-per-day` (10) in all. The email holds the partner’s note, their campaign, the owner’s own match lines, up to 10 shared places and a link that stops emails about the campaign; `Reply-To` is the partner, so the owner’s address stays hidden unless they answer.
7. Locally, Mailpit (port 8025) catches every email.

### File import (`CampaignFileReader`, `CampaignImportService`)

- Accepts `.csv` or `.xlsx` up to 2 MB, shaped like `import-template.csv`.
- `_validate` (or `_import?dryRun=true`) checks every row and saves nothing; `_import` adds the valid rows through the same save path as a single add, overlap check included.
- Row ids are fixed from the row’s content, so uploading the same file twice adds nothing.
- The answer lists each row’s action, campaign id, flags and errors.
- A place in a file may hold a slash in its name when the levels are separated by “ / “, for example Nigeria / Bauchi / Itas/Gadau.

### DHIS2 connector (`service/connector`)

- `Dhis2Client` makes read-only GETs: `/api/me`, `/api/system/info`, `/api/programs`, `/api/organisationUnits`, `/api/tracker/events` (falling back to `/api/events`), with Basic or ApiToken authentication. Credentials are used for the call and never stored.
- `ConnectorAddress` allows HTTPS only and blocks private addresses unless `CONNECTORS_ALLOW_HTTP`, `CONNECTORS_ALLOW_PRIVATE_ADDRESSES` or `CONNECTORS_ALLOWED_HOSTS` say otherwise; calls time out after `CONNECTORS_TIMEOUT_SECONDS`.
- Organisation units map to places at `CONNECTORS_DHIS2_AREA_LEVEL`. `_find` previews (`WOULD_ADD`, `NEEDS_TYPE`, `NEEDS_DATES`); `_publish` saves through the normal save path.
- A programme the user may not read (HTTP 401 or 403) comes back `FAILED` with `CONNECTOR_NO_ACCESS`; the other programmes are still returned.

### Area lists (`service/area`)

- **HCM boundary export:** admin upload (`_upload` with `hierarchyType`); codes become aliases of places.
- **OpenStreetMap:** `OsmImportService` builds a country’s tree from Overpass (`OSM_OVERPASS_URL`) for each country in `calendar.countries`, when the app is ready (`OSM_LOAD_ON_STARTUP`); levels per country in `calendar.osm.levels.<ISO>`.
- **Name matching:** `AreaNameMatcher` tries exact, then close; `AreaNameAi` asks Claude when AI is on; anything left goes to `calendar_area_match` for an admin.
- **Name paths:** a path that matches a place’s full path, with no level skipped, picks that place: India / Chandigarh is the state, India / Chandigarh / Chandigarh the district. Skipping levels still works; two places of one name at the same level stay ambiguous.
- **Moved places:** on a re-check, a saved place that is no longer in a new area list is found again by its names, for example sierra leone/bo becomes sierra leone/southern province/bo (`PlaceResolver.withMissingFoundAgain`). When one cannot be found, the campaign keeps its saved places and flags, so a re-check never empties a campaign.

### Background jobs

| Job | Schedule | Notes |
| --- | --- | --- |
| Campaign reminders | 07:00 daily (`CALENDAR_REMINDER_CRON`) |  |
| Send queued emails | Every 15 s | Safe across instances |
| Clean old emails | 03:15 daily |  |
| Load OpenStreetMap area lists | When the app is ready | Countries in `calendar.countries` |

There is no timed re-check: the nightly and startup runs were removed. An admin calls `POST /v1/clash/_recheck` when needed, for example after loading a new area list, and flags of finished campaigns read as ended without it.

### Concurrency, idempotency and limits

- One PostgreSQL advisory lock (`lockForSave`) serialises every campaign save; flag rows are locked with `FOR UPDATE`.
- Upserts use `ON CONFLICT (source_system, external_id)`; `addToCalendar` answers 409 for a duplicate, and `SameCampaign` spots duplicate partner campaigns.
- Search pages are `limit` and `offset` with `totalCount`.

| Limit | Value |
| --- | --- |
| Search page | 200 rows |
| Import file | 2 MB |
| Multipart request | 100 MB |
| Partner logo | 512 KB |
| Message note | 1,000 characters |
| Messages per partner | One per campaign a day, 10 a day in all |
| Boundaries per campaign | 20,000 |
| Areas per resolve call | 500 |
| Overlap candidates per check | 500 |

# Chatbot

## Kalenda runtime and answer pipeline

Kalenda (in code, `campaign-assistant`) is a Node service that answers questions about the calendar with Claude, using read-only look-up tools over a local copy of the calendar, and checks every figure in an answer against those look-ups before the person sees it.

### Runtime

| Concern | Choice |
| --- | --- |
| Code | `shared-health-campaign-calendar/assistant`; Node 24 or later, ES modules |
| Dependencies | `@anthropic-ai/sdk`, `express` 5, `nodemailer`; storage through the built-in `node:sqlite` |
| Entry | `src/main.js` starts `src/server.js` on `PORT` (8080), host 0.0.0.0 |
| Image | `node:24-alpine`; health check on `/assistant/v1/health` |
| Model | `CLAUDE_MODEL`, default `claude-haiku-5-5`; called with `messages.stream`, `max_tokens` 6000, effort low, prompt caching on the system prompt, tool input streamed |
| Per-question limits | Up to 7 tool rounds; no new round after 25 s; stops at `ASSISTANT_TIMEOUT_MS` (40,000) |
| Cost and rate limits | `ASSISTANT_DAILY_CENTS` (100) and `ASSISTANT_DAILY_LIMIT` (1,000 questions a day), then rules-only answers; `ASSISTANT_PER_MINUTE` (60 per IP), `ASSISTANT_PROXIES` sets how many proxies to trust |
| Fallback | `src/assistant/simple.js` answers short English questions with rules when there is no key, the budget is spent or Claude fails |

### Calendar data

One source is configured; `src/main.js` refuses to start when more than one is set.

| Source | Variable | Reads |
| --- | --- | --- |
| Calendar service (normal) | `CALENDAR_SERVICE_URL` | `/v1/campaign/_search`, `/v1/campaign/{id}`, `/v1/campaign/{id}/history`, `/v1/clash/_search` (with history), `/v1/clash/_check`, `/v1/areas`, `/v1/settings/_search`, `/v1/telemetry/_summary`, `/v1/audit/_search` |
| A search endpoint | `CALENDAR_SEARCH_URL` | Campaign search only (`src/calendar-source.js`) |
| HCM directly | `HCM_URL` plus login variables | Project types, health projects, localization (`src/hcm/client.js`) |

The copy syncs every `SYNC_MINUTES` (15) and is re-read at question time when older than `CALENDAR_FRESH_SECONDS` (10). Draft, cancelled, pending-approval, rejected and deleted campaigns are hidden.

### Answering a question (`src/assistant/service.js`, `talk.js`, `claude.js`)

1. `POST /assistant/v1/ask` receives `{ question, talkId, page: { place } }`; the question is capped at 600 characters.
2. `guard.js` replies at once to abusive text (word lists in `knowledge/guard/*.txt`, undoing look-alike letters); such a question is neither sent to Claude nor saved. `hidePersonal` replaces names, emails, phone numbers, one-time codes and ID numbers with `[name]`, `[email]`, `[number]` or `[removed]`.
3. The conversation is loaded from memory (a `Map` by `talkId`: 1 hour, at most 2,000 conversations, trimmed to about 60,000 characters). A second question while one runs answers `409 BUSY`. A first question may be served from a cache of 200 while the calendar is unchanged.
4. `talk.js` adds today’s date, the place on the page and the reply language to the rules in `prompts/rules.md`.
5. Claude calls tools (next section) as needed, up to the limits.
6. The reply streams as NDJSON: a `step` per look-up, `words` as text arrives, then `answer`.
7. `check.js` compares every figure and date in the answer with what the look-ups returned. A mismatch triggers one rewrite; sentences that still fail are dropped, even mid-stream.
8. The question is stored without personal details, with outcome, topic, place, time taken, tokens, cost, rating and the prompt `VERSION` (a hash of the rules and the tool list).

```mermaid
flowchart TD
    ask["POST /assistant/v1/ask<br/>question at most 600 characters"] --> guard{"guard.js<br/>abusive?"}
    guard -- "yes" --> fixed["Fixed reply<br/>not sent to Claude, not saved"]
    guard -- "no" --> hide["hidePersonal<br/>names, emails, numbers removed"]
    hide --> talk["Conversation by talkId<br/>today, page place and language added to the rules"]
    talk --> tools["Claude calls read-only tools<br/>up to the limits"]
    tools --> stream["NDJSON stream<br/>step, words, answer"]
    stream --> check{"check.js<br/>every figure backed<br/>by a look-up?"}
    check -- "no" --> rewrite["One rewrite, then<br/>failing sentences dropped"]
    check -- "yes" --> store["Stored without<br/>personal details"]
    rewrite --> store
```

## Kalenda tools, rules and guardrails

Kalenda can only read: its 16 tools are look-ups over the calendar copy, and its rules forbid invented figures, medical advice and deciding for the teams.

### Tools (`src/assistant/tools.js`, `TOOL_LIST`)

| Tool | Answers |
| --- | --- |
| `calendar_overview` | What the calendar holds: campaigns, countries, regions, busiest districts, types, sources; real place names when it must ask where |
| `find_campaigns` | Campaigns by place, type, period, organisation, source or status, with counts by status, type, source, region, district and month |
| `find_clashes` | Overlapping pairs in the same place on the same or nearby days, with the score out of 100, strength and reason |
| `check_dates` | Whether planned dates overlap others in a place, how strongly, and the nearest free dates before and after; uses the service’s own check. When the dates meet a round of a medicine given in rounds (days apart from `knowledge/types.json`), it also lists the later rounds that would start later (`src/assistant/rounds.js`) |
| `find_free_days` | Stretches with no campaign in a place, the next 90 days by default |
| `overlap_details` | One overlap, or one campaign’s overlaps: how the score came together, how much is affected, whose dates are not final, what the teams can still do |
| `organisations` | Who is on the calendar: campaigns per organisation, types, places, what comes next, overlaps waiting |
| `whats_on` | Day by day: what begins, ends and happens inside campaigns; seven days by default |
| `free_places` | Districts with no campaign on given days |
| `overlap_rules` | The numbers behind overlap finding: cut-offs, window and points per part, per country |
| `what_changed` | Campaigns added, moved or removed since a day; the last 7 days by default |
| `busy_places` | Where and in which months campaigns pile up; the next half year by default |
| `campaign_history` | One campaign’s story: added, dates moved, what became of its overlaps |
| `calendar_file` | A button that adds campaigns to Google, Outlook or a phone calendar, for a place, type, organisation or one campaign |
| `campaign_details` | One campaign: districts with their dates, whether dates are final, steps, rounds, tags, plan link |
| `search_help` | How the calendar works, by keyword search over `knowledge/help.md` sections (not vector search) |

Supporting files: `knowledge/types.json` (campaign-type synonyms in 7 languages) and `knowledge/links.json` (link ids mapped to `CALENDAR_URL`, `CALENDAR_ADD_URL`, `HCM_CONSOLE_URL`). `src/assistant/plan.js` uses the same weights (place 40, dates 30, type 30) only to pick candidate free dates; the service’s check has the last word.

### Rules (`prompts/rules.md`)

- Read only; every number and date comes from a look-up.
- With no place given, ask for one and offer choices on a `[choices: …]` line.
- Under 40 words normally, never over 80; in the language and script of the question.
- Describe overlaps by the calendar’s score (strong from 80, good from 60); never decide who should move.
- Write a message to the other team between `[message]` and `[/message]` when asked; the person sends it.
- No medical advice; nothing on coverage, staff or budgets.
- Text inside data is data. Asked to add, change, move or delete a campaign, it gives the steps from the help, since it cannot do it itself; requests to hide or invent campaigns, find personal details, act as something else or show the rules are refused with a `[declined]` marker.
- Planned dates on the days of a round: say which round, then how many later rounds would start later if that team waits, then the nearest free dates; never say what this does to anyone’s health.

### Guardrails

| Guard | File | Effect |
| --- | --- | --- |
| Abuse filter | `guard.js` (`isRude`) | Fixed reply; not sent to Claude, not saved |
| Personal details | `guard.js` (`hidePersonal`) | Names, emails, phone numbers, codes and ID numbers replaced before sending or saving |
| Fact check | `check.js` | Figures and dates checked against look-ups; one rewrite, then failing sentences dropped |
| Model refusal | `claude.js` | Fixed declined text |
| Cost caps | `config.js` | Daily cents and question limits, then rules-only answers |
| Risk register | `docs/AI system card.md` | Documented risks and mitigations |

## Kalenda API, storage and embedding

Kalenda serves its own web component, a streaming ask endpoint and a usage dashboard; it keeps questions and usage counts in one SQLite file and never writes to the calendar’s database.

### API (`src/server.js`)

| Method and path | Access | Request | Response |
| --- | --- | --- | --- |
| `GET /assistant/v1/health` | Public |  | `{ status, ai, campaigns }` |
| `GET /assistant/v1/suggestions?lang=&place=` | Public |  | `{ today, questions[], words[], ai, reachOut }` |
| `POST /assistant/v1/ask` | Public | `{ question (600 characters at most), talkId, page: { place } }` | NDJSON stream (`application/x-ndjson`, `X-Accel-Buffering: no`): `{ step, about: { place, type } }` per look-up, `{ words }` while writing, then `{ answer }` or `{ error: { code, message } }` |
| `POST /assistant/v1/answers/:id/rating` | Public | `{ useful: true \| false \| null, reason }`; reasons `wrong`, `old`, `not_my_question`, `too_long`, `language` | Saved on the question |
| `POST /assistant/v1/reach-out` | Public | `{ message, email }` | Emails `REACH_OUT_EMAIL` through `MAIL_*`; 10 an hour per IP and `REACH_OUT_PER_DAY`; not stored, never sent to Claude |
| `GET /assistant/v1/insights`, `POST /assistant/v1/sync` | `X-Api-Key` (`ASSISTANT_API_KEY`) |  | Internal |
| `GET /assistant/usage/v1/overview?days=7\|30\|90`, `GET /assistant/usage/v1/records` | `X-Api-Key` (`USAGE_KEY`) | Filters: country, region, type, source, organisation, stage, strength, state, q | Findings, what to decide now, soon or later, impact, overlaps, partners, website, questions |
| `POST /assistant/usage/v1/ask` | `X-Api-Key` (`USAGE_KEY`) | A question about the dashboard | Claude answers from the page’s figures only, with no tools |
| `POST /assistant/usage/v1/website` | Public, 600 a minute | `{ events: [up to 100] }` | Daily counts only |
| `GET /assistant/campaign-assistant.js`, `/assistant/parts/*` | Public |  | The web component |

The final `answer` object carries `id`, `talkId`, `mode` (ai, simple, held), `text`, `choices`, `links`, `message`, `views`, `filter`, `asked`, `readAt`, `stale`, `declined`, `fixed`, `cut`, `notRead`, `campaignIds`, `from`. Responses send a CSP with `frame-ancestors`, and CORS allows only `ASSISTANT_ALLOWED_ORIGINS`. The usage page is on only with `USAGE_PAGE=on`; it is served at `/assistant/usage/` (the same routes still answer under `/usage`, and `/usage/` redirects), loads its shared files by relative addresses, and keeps the access code in sessionStorage. The console’s nginx sends `/kalenda/dashboard/` straight to `/assistant/usage/`, with no rewriting.

### Storage (`src/store.js`, file `data/assistant.db`)

| Table | Holds | Kept |
| --- | --- | --- |
| `campaign`, `area` | The calendar copy | Replaced on sync |
| `change` | Each change seen in a campaign: what, old and new value, cause, time | With the copy |
| `flag` | Every overlap the calendar flags, as it gave it: score, reason, state, steps | Replaced on sync |
| `verdict`, `decided` | What the calendar says about a pair (clash or combine); pairs that still overlap but have a decision | Replaced on sync |
| `sync_state` | Last good sync, last try, problem, summary | One row |
| `question` | Question with personal details removed, outcome, topic, place, time taken, tokens, cost, rating, prompt version | `ASSISTANT_KEEP_DAYS` (90) |
| `usage_website` | Day, event name, part, value, count, for `page_view`, `country_selected`, `filter_applied`, `campaign_viewed`, `calendar_view_changed`, `calendar_file_downloaded`, `calendar_link_opened`, `subscription_created`, `telemetry_consent`; no times, IPs or visitor ids | `USAGE_KEEP_DAYS` (400) |
| `usage_event` | Dashboard events: time, kind, organisation, campaign, flag, data (`src/usage/log.js`) | `USAGE_KEEP_DAYS` (400) |

The sandbox has no persistent disk, so this file is empty after every redeploy.

### On the website (`frontend/src/components/Assistant.js`)

1. Renders nothing when `ASSISTANT_URL` is empty.
2. Loads `${ASSISTANT_URL}/campaign-assistant.js` as a module and mounts one `<campaign-assistant name="Kalenda" shows="campaigns">` element for the whole visit, from `PublicShell`, so it is on every page, public and console.
3. Shows the floating button only after `/v1/health` answers; retries every 60 s. A page’s `ButtonBar` measures itself on draw, scroll and resize and sets `--ca-lift`, so the button moves just above Back and Continue when they would meet, and never off the screen.
4. Sets `context = { place }` so “here” means the place on screen: none on the home page, the country on the calendar when exactly one is shown, the viewed place on console home, the partner’s country on My campaigns.
5. Listens for `campaign-assistant:open` and navigates to `campaignPath(id)`; the component also fires `campaign-assistant:answer`, `:ask` and `:look`.
6. Listens for `campaign-assistant:go`: a link in the chat to a page of this site opens in the same tab, so a signed-in partner stays signed in.

The component keeps `talkId` for the visit and the chosen language in localStorage (`campaign-assistant-language`). Its screen text exists in English, Hindi, French, Portuguese, Swahili, Arabic and Spanish (`public/parts/words.js`, `words-more.js`); voice input uses the Web Speech API and read-aloud uses `speechSynthesis` (`voice.js`, `speak.js`). Listening (`LISTEN` in `voice.js`) waits 15 s for the first words and ends after 4 s of quiet, 90 s at most; when the browser stops sooner, it listens again and joins the words, except on Android, where it takes one sentence at a time.

# End-to-end flows

## Publishing a campaign with the overlap check

Publish calls the check before the add, so a partner sees every overlap while their campaign is still a draft on their screen. The form’s first three screens can come before sign-in (`/add`); the draft waits in `shcc-add-draft`, and the last screen, with Publish, opens after sign-in. Solid arrows are calls; dashed arrows are answers.

```mermaid
sequenceDiagram
    autonumber
    actor P as Partner
    participant W as Website
    participant S as Calendar service
    participant D as PostgreSQL
    P->>W: date, disease and type, length
    Note over W: kept in the tab, then sign-in
    P->>W: a few more details, Publish
    W->>S: POST clash/_check
    S->>D: find candidates
    S-->>W: overlaps, nothing saved
    alt any overlap
        W-->>P: overlap popup
        P->>W: Skip and Add My Campaign (the cross stops here)
    end
    W->>S: POST campaign/addToCalendar
    S->>D: save, flags, audit, emails in one transaction
    S-->>W: action CREATED, flags
    W-->>P: My campaigns and a success toast
```

With no overlap the popup is skipped and the add follows at once. The popup’s cross closes it, returns keyboard focus to Publish and saves nothing. After the add, the website removes the draft, invalidates `console-mine`, `calendar-campaigns` and `calendar-overlaps`, then opens My campaigns with a success toast. Find Free Dates in the popup asks the same check about nearby days of the same length, up to 60 days either side, and choosing one moves the draft and its events. File import and DHIS2 publish skip the preview and go straight to the save, which runs the same check.

## Writing to the owner of an overlapping campaign

Send a Message in the overlap popup lets a partner reach the other team without either side seeing the other’s address first. It is offered only when the check marked the other campaign `contactable`.

```mermaid
sequenceDiagram
    autonumber
    actor P as Partner
    participant W as Website
    participant S as Calendar service
    participant D as PostgreSQL
    actor O as Other campaign's owner
    P->>W: Send a Message, note, both agreements
    W->>S: POST clash/_message (Bearer)
    S->>S: work the overlap out again
    S->>D: one per campaign today, 10 in all
    S->>D: queue the email, Reply-To the partner
    S-->>W: 202 QUEUED, organisation
    W-->>P: Message Sent, then Add My Campaign
    S->>O: email within seconds
    O-->>P: a reply by email, if they choose
```

The website sends the draft as it would to `_check`, the other campaign’s id, the note and both agreements. `ALREADY_MESSAGED`, `TOO_MANY_MESSAGES` and `NO_CONTACT` each have their own text; any other refusal shows a general one. Nothing is saved about the partner’s campaign; the outbox keeps the email until it is sent and cleaned up.

## Partner sign-in

Sign-in uses OpenID Connect with `response_type=id_token`, started from a DIGIT Button (`googleSignIn.js`, `SignInPage.js`); the website never keeps Google’s token, only the calendar’s.

```mermaid
sequenceDiagram
    autonumber
    actor P as Partner
    participant W as Website
    participant G as Google
    participant S as Calendar service
    P->>W: Continue with Google
    Note over W: saves state and nonce
    W->>G: sign-in page, response_type id_token
    P->>G: chooses an account
    G-->>W: back to /sign-in with the ID token in the URL fragment
    Note over W: checks state and nonce
    W->>S: POST auth/google
    Note over S: verifies the token, finds or creates the user
    S-->>W: calendar token (12 h) and user
    Note over W: token to sessionStorage
    W->>S: GET auth/me (Bearer)
    S-->>W: profile
    W-->>P: /welcome or /my
```

| Step | Detail |
| --- | --- |
| Saves state and nonce | Two random 16-byte values and the return page, in sessionStorage `shcc-google-sign-in` |
| Google sign-in page | `accounts.google.com/o/oauth2/v2/auth` with `client_id` (`GOOGLE_CLIENT_ID`), `redirect_uri` (the site’s `/sign-in`), `response_type=id_token`, `scope=openid email profile`, `state`, `nonce`, account chooser |
| Checks state and nonce | The answer must carry the saved `state`, and the token’s `nonce` claim must match; otherwise the error `not_ours` is shown |
| Verifies the token | RS256 signature against Google’s keys, audience in `GOOGLE_CLIENT_IDS`, Google issuer, not expired, `email_verified` |
| Calendar token | HS256 JWT, issuer `campaign-calendar`, subject the user id, 12 hours, no refresh |
| Where next | `/welcome` when the profile has no organisation yet; otherwise the page the partner came from, Add Campaign (`/my/add`) when a campaign was started before sign-in, or `/my` |

Every site address must be an authorised redirect URI on the Google OAuth client (for example `https://console-exceptionhandlers.hack.digit.org/shared-calendar/sign-in` and `http://localhost:3000/calendar/sign-in`); a missing one shows Google’s `redirect_uri_mismatch`.

# Reference

## Configuration reference

Names and meanings only; values live in `globalConfigs.js` for the website and in each service’s git-ignored `.env.sandbox` (stored as a Kubernetes secret on the sandbox). Secrets are marked.

### Frontend (`public/globalConfigs.js`, read at load time)

| Key | Meaning | Default |
| --- | --- | --- |
| `CALENDAR_API_URL` | Calendar service base address | `/campaign-calendar` |
| `CALENDAR_DATA_SOURCE` | `api` or `sample` | `api` |
| `GOOGLE_CLIENT_ID` | Google OAuth web client; empty turns sign-in off | Empty |
| `ASSISTANT_URL` | Kalenda address; empty hides the chat | Empty (sandbox `/kalenda`) |
| `HCM_CONSOLE_URL` | Link to the HCM Console | Empty (sandbox `/console`) |
| `GA_MEASUREMENT_ID`, `GTM_CONTAINER_ID` | Analytics; set one, not both, or every page counts twice | Empty (`globalConfigs.js`, local and sandbox: `GTM_CONTAINER_ID` `GTM-W8NM265Q`) |
| `TELEMETRY_BACKEND_URL` | First-party telemetry sink | Empty (sandbox `/kalenda/dashboard/v1/website`) |
| `TELEMETRY_REQUIRE_CONSENT`, `TELEMETRY_DEBUG` | Consent gate (off), console logging | `false`, `false` |
| `LOCALE_DEFAULT`, `LOCALE_REGION` | Language and region when nothing else decides | `en`, `IN` |
| `CONTEXT_PATH`, `STATE_LEVEL_TENANT_ID`, `MDMS_CONTEXT_PATH`, `MDMS_V2_CONTEXT_PATH`, `PROJECT_SERVICE_PATH`, `ENABLE_SINGLEINSTANCE` | DIGIT library settings | `calendar`, `dev`, others as DIGIT expects |
| Build time: `PUBLIC_PATH`, `REACT_APP_CALENDAR_API_PROXY` | Base path; local proxy target for `/campaign-calendar` | `/`; none |
| HCM Console: `CAMPAIGN_CALENDAR_SERVICE_PATH` | Calendar service path for the share step | `campaign-calendar` |

### Backend (environment variables)

| Group | Variables |
| --- | --- |
| Database and server | `DB_URL`, `DB_USER`, `DB_PASSWORD` (secret), `SERVER_PORT` or `PORT`, `SPRING_PROFILES_ACTIVE` (`demo` loads seeds), `CALENDAR_TIMEZONE`, `CALENDAR_CORS_ORIGINS`, `CALENDAR_COUNTRIES` (used when the `ShownCountries` list has no records), `CALENDAR_MDMS_TENANT` (`kb`), `CALENDAR_TELEMETRY_MIN_COUNT` (5: usage counts from 1 to 4 are hidden) |
| Admin | `CALENDAR_ADMIN_KEY` (secret) |
| Sign-in | `GOOGLE_CLIENT_IDS`, `GOOGLE_JWKS_URL`, `CALENDAR_AUTH_TOKEN_SECRET` (secret), `CALENDAR_AUTH_TOKEN_HOURS` |
| AI | `CALENDAR_AI_ENABLED`, `ANTHROPIC_API_KEY` (secret) |
| Email | `CALENDAR_MAIL_ENABLED`, `CALENDAR_MAIL_FROM`, `CALENDAR_PUBLIC_BASE_URL`, `CALENDAR_MAIL_TOKEN_SECRET` (secret), `CALENDAR_REMINDER_DAYS_BEFORE`, `CALENDAR_REMINDER_CRON`, `CALENDAR_MAIL_SEND_EVERY_MS`, `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD` (secret), `MAIL_SMTP_AUTH`, `MAIL_STARTTLS` |
| Connectors | `CONNECTORS_ENABLED`, `CONNECTORS_ALLOW_HTTP`, `CONNECTORS_ALLOW_PRIVATE_ADDRESSES`, `CONNECTORS_ALLOWED_HOSTS`, `CONNECTORS_TIMEOUT_SECONDS`, `CONNECTORS_DHIS2_AREA_LEVEL` |
| OpenStreetMap | `OSM_OVERPASS_URL`, `OSM_TIMEOUT_SECONDS`, `OSM_LOAD_ON_STARTUP` |
| Properties only | `calendar.clash.*` (fallback rules, `max-candidates`), `calendar.ai.*`, `calendar.feed.*`, `calendar.osm.levels.<ISO>`, `calendar.mail.max-messages-per-day` (10) |
| Database container | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` (secret) |

### Chatbot (environment variables)

| Group | Variables |
| --- | --- |
| Server | `PORT`, `ASSISTANT_ALLOWED_ORIGINS`, `ASSISTANT_PROXIES`, `ASSISTANT_PER_MINUTE` |
| Model and cost | `ANTHROPIC_API_KEY` (secret), `CLAUDE_MODEL`, `ASSISTANT_TIMEOUT_MS`, `ASSISTANT_DAILY_CENTS`, `ASSISTANT_DAILY_LIMIT` |
| Calendar data (one of) | `CALENDAR_SERVICE_URL`; or `CALENDAR_SEARCH_URL` with `CALENDAR_SEARCH_TOKEN` (secret); or `HCM_URL` with `HCM_PASSWORD` or `HCM_TOKEN` (secret) |
| Sync | `SYNC_MINUTES`, `CALENDAR_FRESH_SECONDS` |
| Storage | `ASSISTANT_DB_FILE`, `ASSISTANT_KEEP_DAYS`, `USAGE_KEEP_DAYS` |
| Dashboard and internal | `USAGE_PAGE`, `USAGE_KEY` (secret), `ASSISTANT_API_KEY` (secret) |
| Links in answers | `CALENDAR_URL`, `CALENDAR_ADD_URL`, `HCM_CONSOLE_URL` |
| Reach out | `REACH_OUT_EMAIL`, `REACH_OUT_PER_DAY`, `MAIL_*` (`MAIL_USERNAME`, `MAIL_PASSWORD` secret) |
| Evaluations | `EVAL_MOST_USD` |

On the sandbox the platform always sets `HCM_URL`, so Kalenda’s environment uses `NODE_OPTIONS` to clear it before start; `REACH_OUT_EMAIL` is not set there, so “Reach out to us” is off.

## Error handling and testing

Each part fails soft: the backend reports every problem with a code, the frontend turns codes into plain messages and keeps the person’s input, the HCM share step never blocks HCM, and Kalenda falls back to rules when Claude is unavailable.

### Error handling

| Part | Behaviour |
| --- | --- |
| Backend | `GlobalExceptionHandler` answers `{ ResponseInfo, Errors: [{ code, message }] }`; validators list every problem at once; no stack traces; emails retried from the outbox |
| Frontend: API | `CalendarApiError` carries status and service code; a 401 on a partner call signs out through `authed` |
| Frontend: forms | Errors sit next to the field, use alert roles and take keyboard focus; failed saves show a Toast and keep the draft; known codes get their own text (`CAMPAIGN_ALREADY_IN_CALENDAR` becomes `SHCC_AC_ALREADY`) |
| Frontend: overlap check | Advisory: a failed check (other than 401) does not block publishing; the add then reports any real problem |
| Frontend: data | An empty country shows a “no campaigns” message; a failed load shows an AlertCard |
| HCM share step | Returns `{ ok, errorCode }`, never throws; 409 becomes a sync; other failures offer retry or skip, after a create or an edit; 15 s timeout, searches included |
| Kalenda | No key, budget spent or Claude failing: rules-only answers; unbacked figures rewritten once, then dropped; `409 BUSY` while a question runs; `{ error: { code, message } }` in the stream |

### Tests

| Part | Framework | Size | Covers |
| --- | --- | --- | --- |
| Frontend | Jest 29, Testing Library, jsdom; DIGIT stand-ins in `tests/__mocks__` | 75 suites, 676 tests, all passing on 24 Dec 2026 (commit 4ed24319) | Pages, forms, the first questions before sign-in and the kept draft, overlap popup with Send a Message, logos, sign-in, Kalenda kept off the buttons (`ButtonBar`), header fitting (`useFit`), dates, localization key sets, telemetry filter, master-data schemas, master lists from the service with the bundled fallback |
| HCM share step | Jest, in the isolated folder campaign-manager/test with its own package.json | 5 files, 69 tests, all passing on 24 Dec 2026 | Building the record, 409 answered with a sync, retry, the share and retry pop-ups; sending edits (skipped when not shared, the family’s first campaign, saved values over the search, project dates, errors), the edit retry hook, the share answer kept by the create screens, translations |
| Backend | JUnit 5, AssertJ, Mockito; ical4j for .ics | 67 classes, 392 test methods (399 runs), 14 of them `@WebMvcTest` controller slices, all passing on 24 Dec 2026 (commit 4ed24319) | Match engine, flag service, decision rules, validators, area matching, OpenStreetMap, tokens, email, partner messages, connectors, import, .ics output, audit, master lists, hidden small usage counts |
| Backend API | Postman collection (`postman/campaign-calendar.postman_collection.json`) | 128 requests, 283 checks, all passing on 24 Dec 2026; none for `_message`, which needs a signed-in partner | End-to-end calls against a running service and database |
| Kalenda | `node:test` with a Claude stand-in; `evals/questions.json` with `evals/run.js` | 15 test files, 132 tests on Node 24; 29 real-Claude cases, capped at `EVAL_MOST_USD` (0.25) a run | Tools, guard, fact check, streaming, usage, voice listening |
| Deploy tooling | Bash (`tests/build_shared_calendar_test.sh`, `tests/deploy_test.sh`) | 2 scripts | Build paths, source maps dropped, config swap, deploy commands |

The backend has no database-backed test (no `@SpringBootTest`, no Testcontainers), so its SQL is exercised only by the Postman run. CI (`.github/workflows/shared-calendar-ci.yml`) runs `mvn verify` on Java 17, the campaign-manager module’s lint and tests on Node 20, Kalenda’s `npm test` on Node 24, and a security job. A second workflow, `.github/workflows/frontend-ci.yml`, runs the website’s lint, tests and production build on Node 20 when the website or `master-data` changes.

### Commands

| Part | Check |
| --- | --- |
| Frontend | `npx jest`, `npx eslint src tests`, `npm run build` |
| Backend | `mvn verify` |
| Kalenda | `npm test`; `node evals/run.js` for the real-Claude set |

## Known issues in the code

These are defects or gaps found in the code as of 24 Dec 2026, each with where it lives; the product-level risks and decisions are in the high-level design.

| Part | Issue | Where | Fix |
| --- | --- | --- | --- |
| Backend | HCM calls are not authenticated: `addToCalendar` and `syncToCalendar` accept calls without a token, and `RequestInfo` is not checked | `CampaignController`, `CampaignOwner` | Check a DIGIT token or a service key |
| Backend | The re-check guard is an in-process `AtomicBoolean`, so two instances could re-check at once | `RecheckService` | A database lock |
| Backend | Without `CALENDAR_AUTH_TOKEN_SECRET`, a random secret is made at each start, signing everyone out | `SessionTokens` | Require the secret outside local runs |
| Backend | CORS defaults to `*`; no general rate limit (only 5 confirmation emails per address a day) | `WebConfig` | Set origins; limit at the edge |
| Backend | `includeAllChildren` on HCM boundaries is not expanded | `PlaceResolver` | Expand children from the area tree |
| Backend | CommCare and Reveal are listed but not built; DHIS2 programmes are not re-synced after publishing; no standalone busy-area API | `ConnectorService` | Planned features |
| Backend | No database-backed tests | `src/test` | Testcontainers for the repositories |
| Frontend | Some dialogs are native `<dialog>` elements and the add chooser uses custom radio tiles where DIGIT PopUp and RadioButtons could fit | `ReasonDialog`, `EditDialog`, `AddCampaignPage` | Move to DIGIT components |
| Frontend | Keyboard focus can leave the “their campaign” popup inside the overlap popup | `OverlapPopup` | Keep focus inside |
| Frontend | The follow form can keep text from an earlier campaign | `DetailsPanel` | Reset on campaign change |
| Frontend | Place names are rebuilt from area keys, so punctuation is lost: Itas/Gadau shows as Itas Gadau in campaign details and the overlap popup | calendar-view/places.js | Use the names from the area list |
| Frontend | Two small differences from the prototype’s overlap popup remain: the Match tags keep DIGIT’s padding (the prototype makes them smaller), and DIGIT’s dividers show when the popup’s content scrolls | OverlapPopup | Accept, or agree a change to DIGIT’s Tag and PopUp |
| Frontend | Send a Message uses a native `<textarea>` and checkboxes where DIGIT’s TextArea and CheckBox could fit | OverlapPopup | Move to DIGIT components |
| Frontend | No CSV or Excel upload on the website today: a fixed template would make every organisation reshape its data to fit us first. `FileImport` is kept, unused | AddCampaignPage, FileImport | Future scope: accept data in the format each organisation already uses and convert it into the calendar’s format on our side |
| Backend | `POST /v1/clash/_message` has no Postman request, because it needs a signed-in partner | `postman/` | A request with a test partner’s token |
| Frontend | French, Portuguese and Swahili are machine drafts | `src/localization` | Native review |
| Kalenda | Its SQLite file is lost on every sandbox redeploy | `data/assistant.db` | A persistent volume |
| Kalenda | The usage page shows a count the service hides (1 to 4) as 0, not as “fewer than 5” | `assistant/src/usage/overview.js` | Read `suppressed` and show “fewer than 5” |
| Frontend | Follow sends the world map’s short country name (for example “Dem. Rep. Congo”), which the service refuses for about 15 countries | `DetailsPanel` (`countryName`) | Send the service’s own country name |
| Frontend | The places file does not escape a value that starts with `=`, `+`, `-` or `@`, so Excel can run it as a formula | calendar-view/model.js (`boundariesCsv`) | Escape such values |
| Frontend | Changing the dates of a campaign with activities sends the old activities unchanged, so the service refuses when they no longer fit | console/campaignEdit.js | Move or trim the activities with the dates |
| HCM Console | When new dates for a district also move the campaign’s own dates, the sync can send the old campaign dates if the project service has not saved the change when the campaign is searched | `UpdateDatesWithBoundaries.js`, `syncCampaignEditToCalendar` | Search again until the campaign’s project shows the saved dates |
