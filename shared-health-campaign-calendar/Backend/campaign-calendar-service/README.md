# campaign-calendar-service

Backend of the Shared Health Campaign Calendar: one calendar **shared by every tenant, cluster and partner**.
HCM Console (workbench-ui) calls the **check API** while a campaign is being created or edited; partners add
their campaigns by area name. Campaigns that meet are scored with the overlap rules from Niharika's sheet
"Flagged_overlap_cases" (place 40 + dates 30 + interventions 30); a flag is raised from 60%.

Spring Boot 3.2.2 (same line as health-campaign-services), Java 17, PostgreSQL, Flyway.

## Run it

**Docker (PostgreSQL + service + demo data):**

```bash
docker compose up --build
# API:    http://localhost:8080/campaign-calendar
# Health: http://localhost:8080/campaign-calendar/actuator/health
```

Change ports with `APP_HOST_PORT` / `DB_HOST_PORT` (default 8080 / 5433).

**Local JDK 17 against your own PostgreSQL:**

```bash
mvn clean package
SPRING_PROFILES_ACTIVE=demo \
DB_URL=jdbc:postgresql://localhost:5432/campaign_calendar DB_USER=postgres DB_PASSWORD=postgres \
java -jar target/campaign-calendar-service-0.1.0-SNAPSHOT.jar
```

Leave out `SPRING_PROFILES_ACTIVE=demo` to get the schema and default rules without the sample campaigns.

## Postman

Import `postman/campaign-calendar.postman_collection.json` and set the collection variable `baseUrl`
(default `http://localhost:8080/campaign-calendar`). It needs the demo data and `CALENDAR_ADMIN_KEY=demo-admin-key`.
There are 49 requests in 7 folders, each with tests: the area list (it uploads `postman/demo-area-list.csv`:
pick that file if Postman asks), the check with scores, add and sync, partner campaigns by name, the flag
journey (found, suggest, accept, closed), calendar files, settings per country, the re-check and usage numbers.
It can be run again and again: it cleans up its own campaigns at the end.

From the command line: `npx newman run postman/campaign-calendar.postman_collection.json --working-dir postman`.

## Authentication

None for now: there is no gateway in scope. `RequestInfo` and its `authToken` (or an `Authorization`
header) are accepted and **not checked**. Google sign-in for external partners comes later.

## APIs

All are `POST`, JSON, under `/campaign-calendar`. Errors use DIGIT's shape:
`{"ResponseInfo": {...,"status":"failed"}, "Errors": [{"code","message"}]}`, with every validation problem listed at once.

### `POST /v1/clash/_check[?explain=true]` (for workbench-ui)

Checks a campaign against every campaign in the calendar, **from any tenant, cluster or partner**. **Saves
nothing and never blocks the save.** The body is `{"RequestInfo"?, "CampaignDetails"}`. `CampaignDetails`
has the same shape as HCM Console's project-factory `CampaignDetails`, so the UI can send the object it
already has. Unknown fields are ignored.

| Field | Needed | Notes |
|---|---|---|
| `projectType` | yes | what the campaign is; also its intervention when `interventions` is not sent |
| `startDate`, `endDate` | yes | epoch milliseconds |
| `boundaries[]` `{code, type}` **or** `areas[]` `{path}` | yes | HCM sends codes; partners send names, for example `{"path": ["Nigeria", "Plateau", "Jos North"]}`. Codes are looked up in the area list for `hierarchyType`. |
| `hierarchyType` | with codes | for example `NIGERIA` or `ADMIN`; codes of the same place differ between hierarchies and clusters, names do not |
| `interventions[]` | no | what it delivers; one campaign can deliver several (default: `projectType`) |
| `stage` | no | `PLANNED` (dates may still change, default) or `CONFIRMED` (dates settled). Ongoing and completed are worked out from the dates. |
| `seriesId` | no | rounds of one campaign share it and are never compared with each other |
| `deliveryRules` (and their `cycles`) | no | accepted as HCM sends them and **ignored**. Only the campaign's start and end dates count. |
| `id`, `sourceSystem` | on edit | leave the campaign itself out of the check; `sourceSystem` default `HCM` |
| `tenantId` | no | kept as information only: it plays no part in the check |
| `tags`, `planUrl`, `organisationName` | no | free labels (at most 20 of 50 characters), a link to the full plan, the owner |

**The rules, in order** (from "Flagged_overlap_cases"):

1. Rounds of one campaign (same `seriesId`, or same organisation and name) are never compared.
2. A campaign whose last day has passed is not compared.
3. The two must share at least one area (at the country's check level, default `District`).
4. They must share a day, or be at most `windowDays` (14) apart: later start minus earlier end.
5. Two settled campaigns (both confirmed, or both ongoing) with no shared day: nothing.
6. At least one intervention must pair up: the same one, or a combinable pair.
7. **Score** = place `40 x shared areas / areas together` + dates `30 x shared days / days together` (no shared
   day: `windowDays + 1 - gap`, at least 1) + interventions `30 x pairing / together`. Areas are compared at the
   finer of the two campaigns' levels, using the area list; when it has nothing finer, at the level both have
   (`roughAreaMatch: true`).
8. A flag from `flagFromPct` (60), **Strong match** from `strongFromPct` (80), otherwise **Good match**.
   **Under 60 nothing is flagged**, but both campaigns still show on the calendar.
9. A campaign whose only area is the country is not compared.

| Kind (`type`) | When | `reasonCode` |
|---|---|---|
| `COMBINE` | a combinable pair with shared days | `COMBINE_OVERLAP` |
| `COMBINE_WITHIN_WINDOW` | a combinable pair, no shared day, within the window | `COMBINE_WITHIN_WINDOW` |
| `SAME_INTERVENTION` | the same intervention, shared days or close dates | `SAME_INTERVENTION_OVERLAP`, `SAME_INTERVENTION_NEARBY` |

(`CLASH` is the older yes/no type; it is no longer raised.)

**Dates are whole days** in `CALENDAR_TIMEZONE` (first day 00:00 to last day 23:59:59.999). HCM Console sends the
start as UTC midnight on create and as the end of the local day on edit; both give the same day.

The response has `checkBoundaryType`, `windowDays`, `flagFromPct`, `strongFromPct`, `summary` (counts per kind,
`strong`, `good`) and `results[]`, highest score first. Each result holds:
- `type`, `matchScore` (0-100), `strength` (`STRONG` or `GOOD`), `otherCampaign`;
- `sharedBoundaries` (first 50, area keys or codes) and `sharedBoundaryCount`, `overlaps[]` or `gapDays`;
- `reason` (the suggestion's first line), `reasonCode` and `reasonParams` (`score`, `strength`, `sharedDays`,
  `gapDays`, `sharedAreas`, `areasTogether`, `areaLevel`, `interventionsPairingUp`, `interventionsTogether`);
- `match`: how the score was worked out. `calculation` ("Place 40 x 2/2 = 40. Dates 30 x 5/7 = 21.43.
  Intervention 30 x 2/2 = 30. (40+21.43+30) / 100 = 91%."), the parts, `kindOfPair`, `datesMeet`, and per
  campaign: `stages`, `whereToChange` (HCM / its own platform / the calendar), `shares` (that owner's own
  percentages), `messages` (what each owner is told: "Strong match (91%)", "71% of your campaign's days
  overlap", ...), plus `moreRoomToChange`, the `suggestion` lines in the sheet's words and `notes` (dates not
  final, self-reported, rough area match). Maps are keyed by campaign id; the checked campaign is `this` until
  it is saved.

`busyAreaNotices[]` lists the campaign's areas where 5 or more campaigns (this one included) run in one month:
"6 campaigns are running in Moma in February 2027". A notice only, with no score.

`warnings[]` (English) and `warningDetails[]` (`code`, `params`, `message`). Codes: `NO_BOUNDARY_AT_CHECK_LEVEL`,
`TOO_MANY_CAMPAIGNS_COMPARED`, `DRAFT_PREVIEW_ONLY`, `CAMPAIGN_NOT_CHECKED`, `CAMPAIGN_COMPLETED`, `AREA_NOTE`
(codes not in the area list, compared by code, or only the country known).

`explain=true` adds `aiSuggestion` and `aiStatus` (`OK`, `DISABLED`, `SKIPPED` or `UNAVAILABLE`) from
Claude (`claude-sonnet-5-5`), for at most 5 results. The AI only explains; the rules decide.

### `POST /v1/campaign/addToCalendar` (after HCM creates a campaign)

Puts a new campaign into the calendar: from HCM after it is created, or from a partner. It takes the same body
as `_check`; `campaignName` is required, and `id` (its id in HCM or the system it comes from) too, except for a
partner adding a campaign by hand (`sourceSystem` other than `HCM`): then an id `CAL-...` is made and returned in
`Campaign.externalId`. A campaign is known by `(sourceSystem, id)`; HCM campaign ids are UUIDs, so no tenant is
needed. If it is already in the calendar, it is refused with `409 CAMPAIGN_ALREADY_IN_CALENDAR`, which points to
`syncToCalendar`. Area names are checked before anything is saved: a name in two places gives
`400 AREA_AMBIGUOUS` (add the level above), an unknown one `400 AREA_NOT_FOUND` with close names.

### `POST /v1/campaign/syncToCalendar` (after HCM updates a campaign)

Makes the calendar match HCM (or the partner) after an edit: dates, areas, interventions, stage, name, type and
status are replaced by what is sent. The campaign is then checked again: flags that no longer apply (dates moved
apart, or the score fell below the cut-off) are closed, and new ones are saved. If the campaign is not in the
calendar yet (for example, it was created in HCM before the calendar existed), it is added, so an edit is
never lost.

Both return:
- `action`: `CREATED` or `UPDATED`.
- `Campaign`: the stored copy.
- `previousStartDate`, `previousEndDate`, `previousStatus`: only for UPDATED.
- `closedClashIds`: the flags this change closed.
- `ClashCheck`: as `_check`; each result also carries a `clashId` and a `status`.

`Campaign` includes `interventions`, `stage` (PLANNED, CONFIRMED, ONGOING or COMPLETED on today's date),
`seriesId`, `country` (from the area list), `sourceKind` (`HCM`, `OTHER_PLATFORM`, `PAPER`) and `selfReported`.

How HCM's status is read. **The action decides first**, because HCM Console's final Create sends
`action: "create"` together with `status: "drafted"`:
- action `draft` becomes DRAFT.
- action `create` is a real campaign (PLANNED), even with status `drafted`; `failed`, `cancelled` and
  `completed` still count.
- no action, or another action: `drafted` becomes DRAFT, `creating` and `created` become PLANNED, `failed`
  becomes FAILED, `cancelled` becomes CANCELLED, `completed` becomes COMPLETED.

### `POST /v1/campaign/_search`

`{"SearchCriteria": {"area"?, "country"?, "tenantId"?, "ids"?, "externalIds"?, "boundaryCodes"?, "projectTypes"?, "tags"?, "sourceSystem"?, "status"?, "fromDate"?, "toDate"?, "limit"? (1-200, default 50), "offset"?}}`
returns `Campaigns[]` and `totalCount`. Everything is optional: the calendar is shared.
- `area` is the calendar's place filter: a name path (`Nigeria/Plateau/Jos North`) or an HCM code. It shows
  campaigns **in that place or below it, never above**: picking a district shows the campaigns listed in the
  district or its villages, not a campaign listed only for the whole province.
- `country` (for example `Nigeria`), `tenantId` (campaigns from that tenant only).
- `projectTypes` and `tags` match any of the values given, whatever the case.

### `GET /v1/campaign/{id}`

One campaign for a campaign page. `{id}` is this service's id, or the HCM id (with `?sourceSystem=` when it is
not HCM). It returns:
- `Campaign`, with its tags and plan link.
- `Boundaries`: every HCM code sent, and `areas`: its places by name (area keys).
- `Clashes`: its saved clashes that are not closed, most urgent first.
- `calendarFilePath`: for an "Add to my calendar" link.

## Saved clashes and owners' decisions

### How it works, in plain words

**1. A clash is written down when a campaign is saved.**
Every time `addToCalendar` or `syncToCalendar` saves a planned or active campaign, the calendar checks it against the others (same
rules as `_check`). Each flag from 60% is written down with its score, once per pair of campaigns. A new flag
starts as **OPEN**. When a good match becomes a strong one, the history notes it (`STRENGTH_ROSE`).

**2. Clashes that no longer apply close by themselves.**
If a campaign is saved again and an earlier flag is no longer found (dates moved, areas changed, the score fell
below the cut-off, or the campaign was cancelled or has ended), that flag is closed as **RESOLVED**, with a note saying why. If the two campaigns
meet again later, the same clash opens again as OPEN, and any earlier decision is dropped, because the
situation is new.

**3. Owners decide what to do.**
Each of the two campaign owners can act on an open clash:

| Decision | Meaning | Allowed when | Clash becomes |
|---|---|---|---|
| `MARK_CLASH` | "Yes, this is a real problem; one of us will move dates." | OPEN, or COMBINED (an owner backs out) | CONFIRMED_CLASH |
| `PROPOSE_COMBINE` | "Let's run these two together." | OPEN or CONFIRMED_CLASH, and only for `COMBINE` and `COMBINE_WITHIN_WINDOW` (never for `SAME_INTERVENTION`) | COMBINE_PROPOSED |
| `ACCEPT_COMBINE` | The other owner says yes. | COMBINE_PROPOSED, and only the **other** owner (not the one who suggested it) | COMBINED |
| `DECLINE_COMBINE` | Either owner says no, or takes the suggestion back. | COMBINE_PROPOSED | OPEN |

A closed (RESOLVED) clash accepts no decisions. Each clash in a response lists `allowedDecisions`, the
decisions that make sense right now, so a screen can show only those buttons.

**4. Everything is remembered.**
Every step is kept in the clash's history: found, each decision (who, which campaign, note), closed and
reopened. Ask for it with `includeHistory: true`.

**5. If the kind of clash changes, the decision is reset.**
If saving changes a flag from, say, COMBINE to COMBINE_WITHIN_WINDOW, it goes back to OPEN, because the old
decision was about a different situation.

**6. Drafts and cancelled campaigns.**
A draft is checked as a preview only: you see its clashes, but nothing is written down until it is
published. A cancelled, failed or completed campaign is not checked, and its open clashes close.

**7. Two people at the same moment.**
If two owners decide on the same clash at the same moment, the first one wins and the second gets an
error (409) saying what has changed. Saves also wait for each other, so two campaigns saved together still
find each other (tested: 15 saved at once in one area give all 105 pairs).

**8. Every night, flags are worked out again** (`calendar.recheck-cron`, default 01:30 in `CALENDAR_TIMEZONE`):
stages follow the dates and flags of finished campaigns close. `POST /v1/clash/_recheck` (header `X-Admin-Key`)
does it now, for example after a settings change or an area list upload. The demo profile does it at startup.

There's no login yet, so the API trusts `actingCampaignId` (which of the two campaigns the person
speaks for) and `actedBy` (a name or email). `actedBy` is stored but **never returned** (history shows it
only as `system` for automatic steps), so no one's email is exposed. Once login exists, both will come
from the signed-in user.

### `POST /v1/clash/_search`

```json
{"SearchCriteria": {"country": "Nigeria", "campaignIds": ["hcm-demo-smc-r1"], "statuses": ["OPEN"],
                    "types": ["SAME_INTERVENTION"], "boundaryCodes": ["MZ_NAMPULA_MOMA"], "clashIds": [],
                    "includeHistory": false, "limit": 50, "offset": 0}}
```
Everything is optional. `country` is the flag's country (`default` for campaigns known only by HCM code);
`tenantId` matches flags where either campaign came from that tenant. `campaignIds` takes this service's id or
the HCM id, and matches either side. The response has `Clashes[]` and `totalCount`, ordered by urgency (waiting
suggestions first, then open, confirmed, combined and closed), then by score. Each flag holds `type`,
`matchScore`, `strength`, `match` (as in `_check`, keyed by campaign id), `country`, `status`, the two `campaigns`,
`sharedBoundaries`, `overlap` or `gapDays`, `reason`, `proposedByCampaignId`, `resolutionNote`,
`allowedDecisions` and, when asked, `history[]`.

### `POST /v1/clash/_decide`

```json
{"Decision": {"clashId": "c1000000-0000-4000-8000-000000000002", "decision": "PROPOSE_COMBINE",
              "actingCampaignId": "dhis2-demo-vita-01", "actedBy": "planner@unicef", "note": "Give Vitamin A at the SMC visit"}}
```
It returns the updated `Clash` with its history.

| HTTP | Error code | When |
|---|---|---|
| 400 | `INVALID_CLASH_ID`, `INVALID_DECISION`, `INVALID_ACTING_CAMPAIGN` | the request is incomplete or wrong |
| 400 | `NOT_PART_OF_CLASH` | `actingCampaignId` is not one of the two campaigns |
| 404 | `CLASH_NOT_FOUND` | no clash with that id |
| 409 | `NOT_COMBINABLE` | combine suggested for the same intervention, or for types that cannot be combined |
| 409 | `DECISION_NOT_ALLOWED` | not allowed right now (for example accepting your own suggestion) |
| 409 | `CLASH_RESOLVED` | the clash is closed |

## Calendar files (Google Calendar, Outlook, phone)

Plain links (`GET`), because calendar apps can only open a link. No login.

| Link | What it is |
|---|---|
| `GET /v1/calendar/campaign/{id}.ics` | Download one campaign. `{id}` is this service's id, or the HCM id (plus `?sourceSystem=` when not HCM). |
| `GET /v1/calendar/area.ics?area=Nigeria/Plateau/Jos North` | Subscription link for a place and everything under it. Calendar apps fetch it again by themselves and keep it up to date. |
| `GET /v1/calendar/area/{areaCode}.ics` | The same for one HCM code. |

In plain words:
- One all-day entry per campaign, from its first to its last day.
- The entry's details list the type, organisation, status, source, areas and a short note for each open
  flag (for example "⚠ Same intervention as Polio vaccination - Moma (partner) in MZ_NAMPULA_MOMA, 6 Feb 2027 to
  8 Feb 2027 (good match, 79%) - not decided yet"). A campaign with an open same-intervention flag gets "⚠" in its name.
- **Drafts and failed campaigns are never shown.** Cancelled ones are shown as cancelled, so calendars
  that already had them remove them.
- The area feed covers campaigns in that place or below it that ended at most 180 days ago.
- Days are worked out in `CALENDAR_TIMEZONE` (default UTC). Set it to the country's zone (for example
  `Africa/Maputo`) so campaigns starting at local midnight land on the right day.
- Calendar apps refresh subscriptions on their own schedule; Google can take up to a day.

The frontend guide is the Claude doc "Campaign Calendar APIs - frontend guide":
https://claude.ai/artifact/Y9P8ZDB6xmfa4wgVnb5Nrb

## Area list (names)

Places are compared by **name path** (Country / Province / District / ...): HCM codes of the same place change
between clusters and hierarchy types (`NIGERIA_NI_09_16_JOS_NORTH` in hierarchy NIGERIA is `ADMIN_NI_...` in
ADMIN), names do not. An admin uploads HCM's boundary export once per country and hierarchy; console campaigns'
codes are then looked up, and partners pick names. Without an area list, campaigns are compared by code, as before.

| API | What it does |
|---|---|
| `POST /v1/areas/_upload` (multipart `file` + `hierarchyType`, header `X-Admin-Key`) | Reads the .xlsx (or .csv) HCM exports: one column per level, then "Service Boundary Code". 83,000 rows take about 15 s. Uploading again adds what is new and changes nothing else. |
| `GET /v1/areas?parent=Nigeria/Plateau` | The places one level down (no parent: the countries). |
| `GET /v1/areas/_search?country=Nigeria&q=bassa` | Places by name, with their full path. |
| `POST /v1/areas/_resolve` `{"Areas": [{"path": [...]}]}` | Checks names a person typed: found, `AREA_AMBIGUOUS` (the same name in two places: add the level above), or `AREA_NOT_FOUND` with close names. |
| `GET /v1/areas/names.csv?country=Nigeria` | Every valid name path, to share with partners. |

## Country settings

The rules a country administrator controls, per country (`country`: `Nigeria`, or `default` for every country
without its own values; `tenantId` is still accepted as its older name). A change applies to every check from
now on; saved flags follow at the nightly re-check or with `POST /v1/clash/_recheck`. Reading is open. **Until
login exists, changes need the shared admin key** in the `X-Admin-Key` header (set it with `CALENDAR_ADMIN_KEY`):
a missing or wrong key gives `401 ADMIN_KEY_REQUIRED`. With no key configured on the server, changes are
switched off (`403 SETTINGS_CHANGES_OFF`). The demo `docker compose` uses `demo-admin-key`: change it for any
shared environment.

| API | Body | What it does |
|---|---|---|
| `POST /v1/settings/_search` | `{"country": "Nigeria"}` | The values that apply and where they come from (`appliesFrom`: `COUNTRY` or `DEFAULT`), plus the combinable pairs (the country's own and those for every country). |
| `POST /v1/settings/_update` | `{"Settings": {"country", "checkBoundaryType"?, "windowDays"? (0-365), "flagFromPct"?, "strongFromPct"? (1-100), "busyAreaCampaigns"? (2-1000)}}` | Sets the country's own values. Values left out keep what applies now. `strongFromPct` may not be below `flagFromPct`. |
| `POST /v1/settings/pairs/_add` | `{"CombinablePair": {"country", "typeA", "typeB"}}` | Adds a pair of interventions that can go together. Adding one that exists changes nothing. |
| `POST /v1/settings/pairs/_remove` | the same | Removes it, in either order and any case. A pair set for every country is removed with country `default`. |

## Telemetry

A plain log of what happens, kept in the calendar's own database with no outside service, and holding
**no personal data** (no names, emails or user ids). Events: `CAMPAIGN_ADDED`, `CAMPAIGN_UPDATED` (with
whether the dates changed), `CLASH_FLAGGED`, `CLASH_CLOSED`, `CLASH_ACTED_ON` (with the decision),
`CALENDAR_FILE_DOWNLOADED`, `CALENDAR_FEED_FETCHED`, `SETTINGS_CHANGED`.

`POST /v1/telemetry/_summary` with `{"country": "Nigeria", "fromDate"?, "toDate"?}` (`default` for campaigns
known only by HCM code) returns the numbers the brief asks for, for the period (the last 30 days by default):
- `events`: a count per event
- `activeOrganisations`: organisations that added or changed a campaign
- `campaignsAdded` and `campaignsUpdated`
- `clashesFlagged`, and `clashesActedOn` (different clashes an owner decided on)
- `calendarFileDownloads` and `calendarFeedFetches`
- `campaignsInCalendarBySource`, and `shareFromOutsideHcm` (0 to 1)

## Demo data (profile `demo`)

Dates in 2027 (UTC), places by made-up HCM codes (no area list, so compared by code). See
`src/main/resources/db/migration/seed/`. Flags are worked out by the rules at startup.

| Campaign | District(s) | Dates | Shows |
|---|---|---|---|
| SMC Round 1 (HCM) | Moma, Angoche | 1 Feb - 5 Mar | + Vitamin A Angoche scores 56: shown, **not flagged** |
| Polio NID (HCM, confirmed, series `polio-nid-2027`) | Moma, Mogovolas | 3-8 Feb | |
| Vitamin A (DHIS2) | Angoche | 4-10 Feb | |
| Vitamin A Moma & Mogovolas (DHIS2) | Moma, Mogovolas | 4-9 Feb | **91 Strong** COMBINE with Polio NID |
| Polio vaccination, partner (MANUAL, self-reported) | Moma, Mogovolas | 6-12 Feb | **83 Strong** COMBINE with Vitamin A M&M; **79 Good** SAME_INTERVENTION with Polio NID |
| Polio NID round 2 (HCM, same series) | Moma, Mogovolas | 20-25 Feb | never compared with round 1; **77 Good** SAME_INTERVENTION (8 days apart) with the partner; **74 Good** COMBINE_WITHIN_WINDOW with Vitamin A M&M |
| Measles-Rubella (CSV) | Quelimane | 1-10 Mar | **77 Good** COMBINE_WITHIN_WINDOW with Deworming (8 days apart) |
| School Deworming (MANUAL) | Quelimane | 18-22 Mar | |
| Bednet distribution (HCM) | Pemba | 5-20 Apr | nothing nearby |
| Polio mop-up (HCM, DRAFT) | Moma | 1-4 Feb | ignored |
| IRS (HCM, CANCELLED) | Nicoadala | 1-20 Feb | ignored |

Moma has 5 campaigns in February 2027, so a check there shows a busy-area notice. SMC + Polio in Moma meet
but neither pair up nor are the same intervention, so nothing is raised.

Default combinable pairs (samples, to be confirmed by the country administrator): MEASLES_RUBELLA+VITAMIN_A,
POLIO+VITAMIN_A, SMC+VITAMIN_A, MEASLES_RUBELLA+DEWORMING.

## Configuration

| Env var | Default | |
|---|---|---|
| `DB_URL`, `DB_USER`, `DB_PASSWORD` | `jdbc:postgresql://localhost:5432/campaign_calendar`, postgres, postgres | |
| `SERVER_PORT` | 8080 | |
| `CALENDAR_AI_ENABLED` | false | turn on `explain=true` |
| `ANTHROPIC_API_KEY` | | needed when AI is on |
| `CALENDAR_CORS_ORIGINS` | `*` | workbench-ui origin(s), comma separated |
| `CALENDAR_ADMIN_KEY` | empty (changes off) | key settings changes must send in `X-Admin-Key` |
| `CALENDAR_RECHECK_ENABLED` | true | nightly re-check of every saved flag |
| `CALENDAR_RECHECK_CRON` | `0 30 1 * * *` | when it runs (in `CALENDAR_TIMEZONE`) |
| `CALENDAR_RECHECK_ON_STARTUP` | false (true in `demo`) | re-check once when the service starts |
| `CALENDAR_TIMEZONE` | UTC | zone HCM Console users work in (for example `Africa/Maputo`); campaign dates are stored and compared as whole days in this zone; also used in calendar files and AI prompts |

When AI is on, the call opts into Anthropic's server-side refusal fallback (`fallbacks: default`).

## Not done yet

- Authentication and authorization (Google sign-in for partners, HCM token check).
- Email over SMTP to both campaign owners and area subscribers (sign-up, verify, unsubscribe): one email when a
  flag starts, a reminder before the earlier start, again only when a good match becomes strong, none when it
  clears. Agreed; next to build. (`ownerEmail` will be accepted and never returned.)
- Busy-area notices as their own API for the calendar screen (today they come with `_check`).
- Expanding `includeAllChildren` through HCM's boundary service: send the child boundaries explicitly.
- A contact for the other owner on a flag (needs login).
