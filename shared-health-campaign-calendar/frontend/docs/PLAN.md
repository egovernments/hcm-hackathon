# Frontend plan: Shared Health Campaign Calendar

Sources:
- The whiteboard sessions: "Requirements / Flows" and "Open Questions".
- The HCM campaign-manager module (`DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager`).

Where the whiteboard and the design doc differ, this plan follows the whiteboard.

## 1. Decisions taken from the whiteboard

| Topic | Decision |
|---|---|
| Clash & collaborate scoring | Campaign type **30%**, campaign dates **30%**, country same + level matching **40%** (scored by campaign-calendar-service). |
| Sign-in | **Google sign-in**, asked only when someone wants to add campaigns. Viewing needs no login. |
| Outside platforms | **AFRO public calendar data, DHIS2, CommCare (Dimagi), Reveal**. Each needs a unique campaign identifier. If a platform is not supported, the screen shows what more is required. |
| Area data | **OpenStreetMap / DHIS2** data for country and level matching. |
| Sharing HCM data | **Popup before saving**: confirmation before an HCM campaign is shared to the calendar. |
| Web scraping | Future scope. |
| Emails | Alert clash email. |

## 2. Shape of the app

The calendar is a **standalone React app**, not a module inside HCM Console. It reuses HCM's building blocks.

| Choice | Why |
|---|---|
| Own app shell, not `digit-ui-module-core`'s `DigitUI` | `DigitUI` forces DIGIT's employee or citizen login and layout. The calendar has to be viewable with no login and uses Google sign-in. |
| `@egovernments/digit-ui-libraries` (`initLibraries`) | Sets up `window.Digit` and i18next exactly as HCM Console does. It also gives us `Request` for HCM calls, and MDMS and localization services when needed. |
| `@egovernments/digit-ui-components` (+ CSS) | Same design system as HCM Console, so the two products look like one family. |
| Webpack 5 + Babel, with HCM's aliases and `resolutions` | Same build behaviour as HCM Console: one React 19 and one react-query, so the DIGIT packages work unchanged. |
| `@tanstack/react-query` for server data | Already used by HCM and by the DIGIT hooks. |
| Separate `calendarApi` client (fetch) | DIGIT's `Request` adds `RequestInfo` and redirects to `/{contextPath}/citizen/login` on token errors. That is right for HCM calls and wrong for the calendar's public API. |

The bootstrap order (`src/index.js`) is:
1. `globalConfigs.js`
2. `initLibraries()`
3. bundled messages
4. `initTelemetry()`
5. render

## 3. Screens (routes under `/calendar`)

| Route | Screen | Login |
|---|---|---|
| `/` | The calendar (prototype `#/view`): hero with numbers, globe and country finder; filters; day, week, month, year and timeline views; campaign details with Follow, Add to my calendar and Open in source | No |
| `/campaigns/:id` | The same calendar with that campaign's details open | No |
| `/calendar-view` | Old link; goes to `/` | No |
| `/privacy` | Change the analytics choice | No |

Sign-in, adding campaigns, my campaigns and clash screens are not built. The earlier placeholder pages for them were removed; they come back when they are designed.

### The whiteboard's clash & collaborate table

| | ① Campaign on HCM | ② Not on HCM (integration) | ③ Not on HCM (form based) |
|---|---|---|---|
| ① HCM | Collaborate (co-delivery); Edit dates (redirect to HCM) | *empty on the whiteboard* | *empty on the whiteboard* |
| ② | *empty* | *empty* | *empty* |
| ③ | *empty* | *empty* | *empty* |

**Team decision needed:** the empty cells (actions when one or both campaigns are not on HCM).

## 4. Data

**Calendar campaign record.** It combines the whiteboard's "Calendar details" and "Campaign data required" lists:

```
source            hcm | integration | form
sourceId          HCM id / platform's unique campaign identifier
name
campaignType      category / intervention
startDate, endDate
events[]          { type, name, startDate, endDate }   event dates within the campaign
hierarchyType     + boundaries[] { code, type, parent }   geography
organisation
otherDetails      cycles, etc.
lastModifiedTime
links             { view, editDates }   HCM deep links
```

**HCM mapping** (`src/services/hcm/mapHcmCampaign.js`). It reads `CampaignDetails` from `/project-factory/v1/project-type/search`:

| Calendar field | HCM field |
|---|---|
| `name` | `campaignName` |
| `campaignType` | `projectType` |
| `startDate` / `endDate` | `startDate` / `endDate` (epoch) |
| `events` | `additionalDetails.cycleData.cycleData[].fromDate/toDate` |
| `hierarchyType` / `boundaries` | `hierarchyType` / `boundaries` |
| `lastModifiedTime` | `auditDetails.lastModifiedTime` |

A campaign with no cycles becomes one delivery event over the campaign dates.

**HCM deep links:**
- View: `…/employee/campaign/view-details?campaignNumber=…`
- Edit dates: `…/employee/campaign/update-dates-boundary?id=…&campaignName=…`. This is HCM's own route, and it is the whiteboard's "Edit date (redirect)".

## 5. Whiteboard open questions: proposed answers

| # | Question | Proposal |
|---|---|---|
| 1 | When campaign data is edited, how does the calendar get the update? | The backend re-reads HCM campaign search on a schedule and keeps records whose `auditDetails.lastModifiedTime` changed. HCM records carry `auditDetails`; HCM's commodity dashboard already reads `createdTime`, but whether `lastModifiedTime` is filled must be checked. Optionally, HCM calls the calendar after a save (`CampaignDetails.js` `onsubmit`, `UpdateCampaign.js`, `DateAndCycleUpdate.js`). The pull is always kept as the fallback. |
| 2 | Which API: campaign or project? | **Campaign** (`project-factory/v1/project-type/search`): name, type, dates, hierarchy, boundaries and cycles in one record. Project search (`health-project/v1/_search`) only for per-boundary dates. |
| 3 | Audit log for campaign changes? | The calendar backend keeps its own change log: on each sync it compares the new record with the stored one. HCM offers no change history to read. |
| 4 | How do we decide two campaigns clash or can collaborate? | Weighted score: type 30%, dates 30%, country + level 40%. Country is a gate: different countries are never compared. **Still open:** the score thresholds for "clash" and "collaborate", and partial credit, e.g. how much a 3-day overlap scores on "dates". |

## 6. Where HCM Console changes

1. **Share-confirmation popup.** Put it in the final "Create Campaign" step: `NewCampaignCreate/CampaignDetails.js`, `onsubmit`. `PopUp` is already imported there, and `CreateCampaign.js` has a popup pattern to copy. The calendar app has the same popup for its own add flow (`features/add-campaign`).
2. **No other HCM change is needed** for the first version. "Edit dates" uses HCM's existing `update-dates-boundary` route.

## 7. Telemetry: Google Analytics 4

### Design

```
feature code ──track(EVENTS.X, params)──▶ telemetry/index.js
                                            │  sanitize: allowlisted event + params only
                                            │            no emails, no objects, ≤100 chars
                                            ├─▶ console provider   (dev / TELEMETRY_DEBUG)
                                            ├─▶ backend provider   (TELEMETRY_BACKEND_URL, first-party, anonymous)
                                            └─▶ GA4 provider       (GA_MEASUREMENT_ID, only after consent)
```

- **One facade.** Features never call `gtag` directly. Swapping or adding a provider touches only `src/telemetry/providers/`.
- **Page views.** `usePageTracking()` in `PublicShell` sends one `page_view` per route change. GA's automatic page view is off (`send_page_view: false`) because this is a single-page app. The query string and hash are stripped from paths.
- **Consent (optional).** Analytics is on for everyone by default (`TELEMETRY_REQUIRE_CONSENT: false`, no banner). With `TELEMETRY_REQUIRE_CONSENT: true`, `gtag.js` is **not loaded at all** until the person accepts the banner. No request goes to Google and no `_ga` cookie is set before that. Declining later removes the `_ga*` cookies. The choice is stored in `localStorage` (`shcc.telemetry.consent`) and can be changed on `/privacy`. Keep it `false` only where the deployment's legal basis allows it.
- **No ads features.** `allow_google_signals` and `allow_ad_personalization_signals` are off. Ad consent signals are set to denied.
- **No personal data.** The event catalog is an allowlist. Names, emails, coordinates and free text are never parameters. The sanitizer also drops any value that looks like an email. No `user_id` is sent.
- **Debugging.** `TELEMETRY_DEBUG: true` logs events to the console and turns on GA4 DebugView. GA turns DebugView on whenever `debug_mode` is present, so the code adds it only when it is true.

### Event catalog (`src/telemetry/events.js`)

| Area | Events |
|---|---|
| Viewing | `country_selected`, `filter_applied`, `campaign_viewed`, `calendar_view_changed` |
| In my calendar, and emails | `calendar_file_downloaded`, `calendar_link_opened` (google / outlook), `subscription_created` (area) |
| Telemetry | `telemetry_consent` |

`source` is where a campaign is run: `hcm`, `dhis2`, `commcare`, `reveal`, `other` or `paper`. That makes "share of campaigns from outside HCM" a direct report. Sign-in, adding campaigns and clash actions get their events when those screens are built.

**Server-side events.** These happen on the backend, not in the browser: clash flagged, alert email sent, sync from HCM. The backend can send them to the same GA4 property with the **Measurement Protocol** (needs an API secret, kept on the server only), or log them itself.

### GA4 property setup (one time)

1. Create a GA4 property and a web data stream. Put the measurement ID (`G-…`) in `globalConfigs.js` → `GA_MEASUREMENT_ID`.
2. Register the custom parameters as **event-scoped custom dimensions**: `source`, `campaign_type`, `filter_type`, `filter_value`, `view`, `provider`, `scope`, `outcome`, `country_code`.
3. Mark `calendar_file_downloaded`, `calendar_link_opened` and `subscription_created` as **key events**.
4. Set data retention and turn off Google signals in the property, to match the code.

## 8. Calendar backend API

The calendar calls these endpoints of `campaign-calendar-service` (context path `/campaign-calendar`), from `src/services/calendarApi.js`. None needs sign-in.

| Method | Path | Use |
|---|---|---|
| POST | `/v1/campaign/_search` `{ RequestInfo, SearchCriteria }` | Every campaign in the calendar |
| GET | `/v1/campaign/{id}` | A campaign's areas, in its details panel |
| GET | `/v1/calendar/campaign/{id}.ics` | Calendar file for one campaign |
| POST | `/v1/subscriptions/_subscribe` `{ RequestInfo, Subscription: { email, area } }` | Follow: emails about campaigns in the campaign's country, after the person confirms by email |
| POST | `TELEMETRY_BACKEND_URL` | Optional anonymous event sink |

The service also has sign-in (`/v1/auth/google`, `/v1/auth/me`), file import (`/v1/campaign/_import`), clash search and decisions (`/v1/clash/_search`, `/v1/clash/_decide`), campaign types and history. The calendar page does not use them yet.

## 9. Build order

1. **Done.** Scaffold, DIGIT libraries, routes, telemetry with consent, HCM mapper, platform registry.
2. **View.** Home and calendar view from `calendarApi.listCampaigns`, with seed data until the backend is ready. Campaign page.
3. **Onboarding.** Google sign-in (Google Identity Services), profile steps, country and hierarchy from OSM/DHIS2 data.
4. **Add.** HCM pick list (via backend, or `searchHcmCampaigns` while signed in to HCM), form, share popup, platform screens.
5. **Clash & collaborate.** Clash cards, score breakdown, actions, deep link to HCM.
6. **Alerts and .ics.**
7. **Telemetry wiring.** `track()` calls on each action as features land. GA4 property setup.

## 10. Risks and notes

- **Bundle size.** The prebuilt DIGIT packages plus their CSS are about 8.8 MB minified, **about 2 MB gzipped**, all on first load. This is the same cost as HCM Console. Options if it hurts viewers on slow networks:
  - extract the CSS to cacheable files (`mini-css-extract-plugin`);
  - serve the DIGIT CSS from a CDN, as HCM does;
  - keep `digit-ui-react-components` out. It is installed but not imported, so it is not bundled today.
- **Calling HCM from outside HCM.** `searchHcmCampaigns` needs an HCM user token. For public viewing, the **backend** should read HCM with a service account and serve the results. The browser should not hold HCM credentials.
- **DIGIT `Request` redirects.** On an HCM token error it redirects to DIGIT login pages under `/calendar/…`, which do not exist here. Use it only in signed-in HCM flows, or catch the errors.
- **React 19 peer warnings.** These come from older transitive packages, the same as in HCM Console. They do not stop the build.
- **Installed but not used yet.** The campaign-manager dependencies (rjsf, exceljs, leaflet, react-date-range and others) are installed as requested. They cost nothing in the bundle until they are imported.
