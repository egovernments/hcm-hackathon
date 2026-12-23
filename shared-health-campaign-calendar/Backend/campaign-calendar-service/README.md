# campaign-calendar-service

Backend of the Shared Health Campaign Calendar: one calendar **shared by every tenant, cluster and partner**.
HCM Console (workbench-ui) calls the **check API** while a campaign is being created or edited; partners add
their campaigns by area name. Campaigns that meet are scored with the overlap rules from Niharika's sheet
"Hackathon Cases" (place 40 + dates 30 + campaign type 30: same type 30, different 0); a flag is raised from 60%.

Spring Boot 3.2.2 (same line as health-campaign-services), Java 17, PostgreSQL, Flyway.

## Run it

**Docker (PostgreSQL + service + a test mailbox):**

```bash
# once: random local passwords in .env (git ignores it)
for k in DB_PASSWORD CALENDAR_ADMIN_KEY CALENDAR_MAIL_TOKEN_SECRET; do echo "$k=$(openssl rand -hex 24)"; done > .env
docker compose up --build
# in a second terminal: 16 made-up campaigns in India and Nigeria
curl -F file=@demo/sample-campaigns.csv http://localhost:8080/campaign-calendar/v1/campaign/_import
# API:    http://localhost:8080/campaign-calendar
# Health: http://localhost:8080/campaign-calendar/actuator/health
# Emails: http://localhost:8025 (Mailpit catches every email; nothing leaves your machine)
```

Change ports with `APP_HOST_PORT` / `DB_HOST_PORT` / `MAIL_UI_HOST_PORT` (default 8080 / 5433 / 8025). Stop with
`docker compose down` (add `-v` to delete the data too). On start the service loads Nigeria's places (37 states, 773
LGAs, from OpenStreetMap). The calendar starts empty: see Demo data.
Check it works: run the Postman collection below against it (all 128 requests pass).

**Local JDK 17 against your own PostgreSQL:**

```bash
mvn clean package
SPRING_PROFILES_ACTIVE=demo \
DB_URL=jdbc:postgresql://localhost:5432/campaign_calendar DB_USER=postgres DB_PASSWORD=<your local password> \
java -jar target/campaign-calendar-service-0.1.0-SNAPSHOT.jar
```

Leave out `SPRING_PROFILES_ACTIVE=demo` to skip the re-check of all overlaps at start.

## Postman

Import `postman/campaign-calendar.postman_collection.json` and set the collection variable `baseUrl`
(default `http://localhost:8080/campaign-calendar`) and `adminKey` (the `CALENDAR_ADMIN_KEY` from your `.env`). Run it locally, not on the sandbox.
There are 128 requests in 14 folders, each with tests. **They need no demo data**: folder 3 starts by adding its own
test campaigns in Nigeria (Kaduna, Kano, Lagos), and folder 14 cancels them at the end. The folders cover the area
list (it uploads `postman/demo-area-list.csv`: pick that file if Postman asks), the check with scores, add and sync,
partner campaigns by name, the flag journey (found, suggest, accept, closed), calendar files, settings per country,
the re-check, usage numbers, email (sign up, confirm, flag emails to both owners, reminders, unsubscribe), partner
sign-in (refusals, and HCM's DIGIT token passing through), campaign types with their disease groups, the reason for
an edit, connectors, and Nigeria's places from OpenStreetMap with HCM codes and partners' names matched to them. It
passes with email on or off and needs no internet. Calls that need a partner's Google sign-in (delete, profile,
DHIS2 programs) are tested for their `401` only.
It can be run again and again: it cleans up its own campaigns at the end.

From the command line: `npx newman run postman/campaign-calendar.postman_collection.json --working-dir postman`.

## Sign-in

- **HCM Console / DIGIT:** no sign-in (there is no gateway in scope). `RequestInfo`, its `authToken` and an
  `Authorization` header with a DIGIT token are accepted and not checked.
- **External partners: Google sign-in.** The partner app shows Google's sign-in button and sends the ID token it gets
  to `POST /v1/auth/google` `{"idToken": "..."}`. The calendar checks it (signed by Google, for our client id, not
  expired, email verified), keeps the partner (Google id, email, name, organisation; no password or Google access)
  and answers with its own `token` (valid 12 hours). Send it as `Authorization: Bearer <token>` from then on.
- **Only your own campaigns:** everyone can see every campaign. A signed-in partner changes, and decides for, only the
  campaigns they added; anyone else gets `403 NOT_YOUR_CAMPAIGN`, also without a sign-in. Campaigns from HCM are changed
  only through HCM Console, so a signed-in partner cannot send `sourceSystem: HCM`. Campaigns added without a sign-in
  have no owner and are changed without a sign-in.
- What else sign-in adds: the partner's email becomes the campaign's `ownerEmail` and their organisation its
  `organisationName` unless the request gives others, and `SearchCriteria.mine: true` lists their own campaigns
  (`addedByMe` in results).
- A wrong or expired calendar token gives `401 AUTH_TOKEN_INVALID`; a token that is not the calendar's (for example a
  DIGIT one) is ignored.

| API | What it does |
|---|---|
| `POST /v1/auth/google` | Sign in with the Google ID token. `401 GOOGLE_TOKEN_INVALID` if Google's checks fail; `503 GOOGLE_SIGN_IN_OFF` when `GOOGLE_CLIENT_IDS` is not set. |
| `GET /v1/auth/me` | The signed-in partner: `id`, `email`, `name`, `organisation`, `organisationType`, `uses`, and `logoUrl` when they set a logo (`401 SIGN_IN_REQUIRED` otherwise). |
| `POST /v1/auth/me` `{"organisation": "...", "organisationType": "NGO", "uses": ["ADD", "SEE"]}` | Updates the profile; give any of the fields (a field left out is kept). `uses` is what the partner wants to use the calendar for (sign-up question, "choose all that apply"): `ADD` (add campaigns), `FOLLOW` (updates on upcoming campaigns), `SEE` (campaigns in my countries), `PLAN` (plan my campaign dates); at least one, the list replaces the saved one, anything else is `400 INVALID_USES`. `organisationType` is one of `NGO`, `GOVERNMENT` (ministry of health or government), `UN_AGENCY`, `DONOR` (donor or foundation), `RESEARCH` (research or academic), `OTHER`; case, spaces and hyphens do not matter, anything else is `400 INVALID_ORGANISATION_TYPE`. The screens show the label in the reader's language. Changes go into the audit log (`PARTNER_USER`, never the email). |
| `POST /v1/auth/me` `{"logo": "data:image/png;base64,..."}` | Sets the organisation's logo, as the profile screens read it (a data URL); `"logo": ""` removes it. PNG, JPG or SVG, at most 512 KB, else `400 INVALID_LOGO`. It can go with the other fields. Stored with the partner (`calendar_user`) and shown at `logoUrl`; the audit log records that it changed, never the picture. |
| `GET /v1/partners/{id}/logo` | The logo as an image, no sign-in, so the calendar can show it. Its path (`logoUrl`, and `organisationLogoUrl` on each campaign the partner added for their own organisation, in search and campaign details) carries `?v=<last change>`, so it is cached for a day. An SVG is sent so that no script in it can run. |

To turn it on: create an OAuth client id (type "Web application") in Google Cloud Console, add the partner app's
address to its authorised JavaScript origins, and set `GOOGLE_CLIENT_IDS` (no client secret is needed).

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
| `projectType` | yes | the campaign type. Matched to the fixed list (`GET /v1/campaign-types`) by its code or any other name, ignoring case and punctuation (`LLIN-mz` = BEDNET). Partners must use a listed type (`400 INVALID_CAMPAIGN_TYPE`); an HCM project type not on the list is kept as its own type, with a `TYPE_NOT_IN_LIST` warning. |
| `startDate`, `endDate` | yes | epoch milliseconds; exact days are required (a month alone is not accepted) |
| `boundaries[]` `{code, type}` **or** `areas[]` `{path}` | yes | HCM sends codes; partners send names, for example `{"path": ["Nigeria", "Plateau", "Jos North"]}`. Codes are looked up in the area list for `hierarchyType`. |
| `hierarchyType` | with codes | for example `NIGERIA` or `ADMIN`; codes of the same place differ between hierarchies and clusters, names do not |
| `stage` | no | The owner's answer before the campaign starts: `PLANNED` ("Planning": dates may still change) or `CONFIRMED` ("All planned", the default). Campaigns from HCM are always `CONFIRMED`. Ongoing and completed are worked out from the dates. A planned campaign has more room to change than a confirmed one. |
| `seriesId` | no | rounds of one campaign share it; they are not compared with each other unless they share a day (same source system and tenant only) |
| `deliveryRules` (and their `cycles`) | no | accepted as HCM sends them and **ignored**. Only the campaign's start and end dates count. |
| `id`, `sourceSystem` | on edit | leave the campaign itself out of the check; `sourceSystem` default `HCM` |
| `tenantId` | no | kept as information; in the check it only tells one source's `seriesId`s apart |
| `ownerEmail` | no | who is emailed about this campaign's flags. **Never returned by any API**; shown only in flag emails, as the contact for the other team. Left out on sync: the saved one stays; `""` removes it. |
| `tags`, `planUrl`, `organisationName` | no | free labels (at most 20 of 50 characters), a link to the full plan, the owner |

**The rules, in order** (from Niharika's sheet "Hackathon Cases"):

1. Planned, confirmed or ongoing campaigns are compared; drafts, completed and cancelled ones are not.
2. Rounds of one campaign (the same `seriesId` from the same source system and tenant, on different days) are not
   compared. Nothing else is left out: the organisation, the person who added a campaign and its name play no part,
   so two campaigns of one organisation are compared like any others. A campaign that is probably the same one entered twice
   (same type, same areas and same dates, or a very similar name at overlapping dates) gets a
   `POSSIBLE_DUPLICATE` warning. A partner's own campaign added twice is refused (see `addToCalendar`).
3. The two must share at least one area. Coarser campaigns are expanded to the areas under them.
4. They must share a day, or have at most `windowDays` (14) between the end of one and the start of the other.
5. Two settled campaigns (both confirmed, or both ongoing) with no shared day: nothing.
6. **Score** = place `40 x shared areas / areas of the smaller campaign` (a district campaign inside a region-wide
   one gets all 40) + dates `30 x shared days / days together` (no shared
   day: `windowDays + 1 - gap`, at least 1) + campaign type `30` when the types are the same, else `0`. There is no
   list of types that go together. The weights are country settings (40/30/30 by default). Areas are compared at
   the finer level, using the area list; when it has nothing finer, at the level both have (`roughAreaMatch: true`).
7. A flag from `flagFromPct` (60), **Strong match** from `strongFromPct` (80), otherwise **Good match**. The cut-offs
   are compared with the exact score: 79.6 is a good match (shown as 79%). **Under 60 nothing is flagged**, but both
   campaigns still show on the calendar.
8. A campaign whose only area is the country is not compared ("Add areas to get overlap checks."), but it counts in
   busy-area notices across the country. The whole start-to-end range counts as delivery days, and every flag says so.

There is one kind of flag, `OVERLAP`. `match.sameType` says whether the campaign types match; `reasonCode` is
`OVERLAP_SHARED_DAYS` or `OVERLAP_DAYS_APART`; `match.datesMeet` is `PARTLY_OVERLAP`, `ONE_INSIDE_OTHER`,
`EXACT_SAME` or `NO_SHARED_DAY`.

**Dates are whole days** in `CALENDAR_TIMEZONE` (first day 00:00 to last day 23:59:59.999). HCM Console sends the
start as UTC midnight on create and as the end of the local day on edit; both give the same day.

The response has `checkBoundaryType`, `windowDays`, `flagFromPct`, `strongFromPct`, `summary` (`total`, `strong`,
`good`, `sameType`, `differentType`) and `results[]`, highest score first. Each result holds:
- `type`, `matchScore` (0-100), `strength` (`STRONG` or `GOOD`), `otherCampaign`;
- `sharedBoundaries` (first 50, area keys or codes) and `sharedBoundaryCount`, `overlaps[]` or `gapDays`;
- `reason` (the suggestion's first line), `reasonCode` and `reasonParams` (`score`, `strength`, `sharedDays`,
  `sameType`, `datesMeet`, `gapDays`, `sharedAreas`, `areasTogether`, `areasOfSmaller`, `areaLevel`);
- `match`: how the score was worked out. `calculation` ("Place 40 x 2/2 = 40. Dates 30 x 5/7 = 21.43.
  Type 0 (different types). (40+21.43+0) / 100 = 61%."), `exactScore`, the parts, `sameType`, `campaignTypes`,
  `datesMeet`, and per
  campaign: `stages`, `whereToChange` (HCM / its own platform / the calendar), `shares` (that owner's own
  percentages), `messages` (what each owner is told, in the sheet's words: "Strong match (88%)", "60% of your
  campaign's days overlap", "100% of your areas are shared", "Your campaign type matches theirs"), plus `moreRoomToChange`, the `suggestion` lines in the sheet's words and `notes` (dates not
  final, self-reported, rough area match). Maps are keyed by campaign id; the checked campaign is `this` until
  it is saved.

`busyAreaNotices[]` lists the campaign's areas where 5 or more campaigns (this one included) run in one month:
"6 campaigns are running in Moma in February 2027." A notice only, with no score and no suggestion. Campaigns
listed only for the whole country count in every area of it.

`warnings[]` (English) and `warningDetails[]` (`code`, `params`, `message`). Codes: `NO_BOUNDARY_AT_CHECK_LEVEL`,
`TOO_MANY_CAMPAIGNS_COMPARED`, `DRAFT_PREVIEW_ONLY`, `CAMPAIGN_NOT_CHECKED`, `CAMPAIGN_COMPLETED`, `AREA_NOTE`
(codes not in the area list, compared by code, or only the country known), `TYPE_NOT_IN_LIST`, `POSSIBLE_DUPLICATE`.

`explain=true` adds `aiSuggestion` and `aiStatus` (`OK`, `DISABLED`, `SKIPPED` or `UNAVAILABLE`) from
Claude (`claude-sonnet-5-5`), for at most 5 results. The AI only explains; the rules decide.

### `POST /v1/clash/_message` (a partner writes to the other campaign's owner; sign-in needed)

```json
{"RequestInfo": {}, "CampaignDetails": {...as sent to _check...},
 "Message": {"otherCampaignId": "<otherCampaign.id>", "note": "Shall we share teams?", "shareCampaign": true, "shareContact": true}}
```

Answers `202` `{"status": "QUEUED", "organisationName"}`; the email goes out within seconds and an answer to it goes to
the partner (Reply-To). The overlap is worked out again here, so a message can only go to a campaign that really
matches. Show the button only when the result's `otherCampaign.contactable` is `true`; the owner's address is never given.

| Refused with | When |
|---|---|
| `401 SIGN_IN_REQUIRED` | not signed in |
| `400 CONSENT_REQUIRED` | `shareCampaign` or `shareContact` is not `true` |
| `400 INVALID_MESSAGE` | no `otherCampaignId`, a `note` over 1000 characters, or the partner's own campaign |
| `400 NOT_OVERLAPPING` | the campaign does not match (any more) |
| `409 NO_CONTACT` | its owner gave no email or stopped emails about it |
| `409 ALREADY_MESSAGED` | this partner already wrote about that campaign today |
| `429 TOO_MANY_MESSAGES` | more than 10 messages from this partner today |
| `503 MESSAGES_OFF` | email is switched off |

### `POST /v1/campaign/addToCalendar` (after HCM creates a campaign)

Puts a new campaign into the calendar: from HCM after it is created, or from a partner. It takes the same body
as `_check`; `campaignName` is required, and `id` (its id in HCM or the system it comes from) too, except for a
partner adding a campaign by hand (`sourceSystem` other than `HCM`): then an id `CAL-...` is made and returned in
`Campaign.externalId`. A campaign is known by `(sourceSystem, id)`; HCM campaign ids are UUIDs, so no tenant is
needed. If it is already in the calendar, it is refused with `409 CAMPAIGN_ALREADY_IN_CALENDAR`, which points to
`syncToCalendar`.

A partner's campaign is also refused with that `409` when it is in the calendar under another id: the same name
(capitals, spaces and punctuation don't count), type, first and last day, areas (in any order) and owner. The owner is
the organisation; when one of the two gives none, the signed-in partner. The same details from another organisation are
added with a `POSSIBLE_DUPLICATE` warning, and different dates are a different campaign, because rounds often share a
name. A cancelled campaign can be added again. HCM's own campaigns are known by their HCM id only.

Area names are checked before anything is saved: a name in two places gives
`400 AREA_AMBIGUOUS` (add the level above), an unknown one `400 AREA_NOT_FOUND` with close names.

**What happens during the campaign** (optional, mostly for non-digital campaigns, which no other system
describes): the team lists the steps with their dates.

```json
"activities": [
  { "startDate": 1813449600000, "endDate": 1813881599999, "what": "Vaccination at health centres" },
  { "startDate": 1813881600000, "endDate": 1814486399999, "what": "House-to-house vaccination" }
]
```

- At most 20 steps; each needs its first and last day and `what` (at most 200 characters). Every step must lie
  within the campaign's dates, compared as whole days, so the time of day does not matter. Otherwise
  `400 INVALID_ACTIVITIES`.
- Saved as whole days in `CALENDAR_TIMEZONE`, the text trimmed, earliest first. Returned as `Campaign.activities`
  in search, `GET /v1/campaign/{id}` and the add/sync answer (`[]` when none was given), listed in the calendar
  file's description, and recorded in the audit log when they change.
- A sync replaces the list like every other field: leave `activities` out to clear it.

### `POST /v1/campaign/syncToCalendar` (after HCM updates a campaign)

Makes the calendar match HCM (or the partner) after an edit: dates, areas, campaign type, stage, name and
status are replaced by what is sent. The campaign is then checked again: flags that no longer apply (dates moved
apart, or the score fell below the cut-off) are closed, and new ones are saved. If the campaign is not in the
calendar yet (for example, it was created in HCM before the calendar existed), it is added, so an edit is
never lost.

**Reason for a change** (optional): send `"reason"` beside `CampaignDetails`, for example
`{"RequestInfo": {...}, "CampaignDetails": {...}, "reason": "Our plans changed"}`. The reason comes from the edit
screen (at most 200 characters, else `400 INVALID_FIELD_LENGTH`) and is kept with that change in the campaign's
history (`GET /v1/campaign/{id}/history`, `changes.reason`). A sync that changes nothing records nothing.

### `POST /v1/campaign/_delete` (a partner deletes a campaign they added)

```json
{"RequestInfo": {}, "Campaign": {"id": "CAL-…", "sourceSystem": "MANUAL"}, "reason": "Our plans changed"}
```

- Needs the partner's sign-in (`Authorization: Bearer …`), else `401 SIGN_IN_REQUIRED`. Only the partner who added
  the campaign may delete it; anyone else gets `403 NOT_YOUR_CAMPAIGN`. HCM campaigns and campaigns added without a
  sign-in have no such partner, so they are not deleted here (HCM cancels its campaigns with a sync).
- `id` is this service's id, or the id in the source system with `sourceSystem`. Unknown: `404 CAMPAIGN_NOT_FOUND`.
- The campaign is removed with its areas, HCM codes and its flags with other campaigns (and their history); it
  leaves search, calendar files and feeds. The answer gives `campaignId`, `externalId`, `campaignName` and
  `removedFlags`.
- The audit log keeps a `DELETED` entry with the name, status, number of removed flags and the optional `reason`
  (at most 200 characters), found with `POST /v1/audit/_search` by the campaign id. No email address is kept.

Both return:
- `action`: `CREATED` or `UPDATED`.
- `Campaign`: the stored copy.
- `previousStartDate`, `previousEndDate`, `previousStatus`: only for UPDATED.
- `closedClashIds`: the flags this change closed.
- `ClashCheck`: as `_check`; each result also carries a `clashId` and a `status`.

`Campaign` includes `campaignType` and `campaignTypeName`, `stage` (PLANNED or CONFIRMED before it starts, as its owner said, then ONGOING and COMPLETED, from today's date),
`seriesId`, `country` (from the area list), `sourceKind` (`HCM`, `OTHER_PLATFORM`, `FILE` for an uploaded CSV or Excel file, `PAPER`) and `selfReported`.

How HCM's status is read. **The action decides first**, because HCM Console's final Create sends
`action: "create"` together with `status: "drafted"`:
- action `draft` becomes DRAFT.
- action `create` is a real campaign (PLANNED), even with status `drafted`; `failed`, `cancelled` and
  `completed` still count.
- no action, or another action: `drafted` becomes DRAFT, `creating` and `created` become PLANNED, `failed`
  becomes FAILED, `cancelled` becomes CANCELLED, `completed` becomes COMPLETED.

### `POST /v1/campaign/_import` (many campaigns from a file)

For partners who keep their plan in a spreadsheet. Send a `.csv` or `.xlsx` (first sheet) as multipart `file`, at most
200 campaigns and 2 MB. `GET /v1/campaign/import-template.csv` gives an example to fill in.

```bash
curl -F file=@campaigns.csv "http://localhost:8080/campaign-calendar/v1/campaign/_import?dryRun=true"
```

- `POST /v1/campaign/_validate` with the same `file` checks it and saves nothing: each row comes back as `WOULD_ADD`,
  `ALREADY_IN_CALENDAR` (also when a row repeats one above it) or `FAILED` with the reason. Call it when the partner picks
  the file, before adding. `_import?dryRun=true` does the same. `_import` makes the same checks again when it adds.
- Needed columns, in any order: `Campaign name`, `Campaign type`, `Start date`, `End date`, `Areas`. Optional:
  `Organisation`, `Owner email`, `Stage`, `Campaign id`, `Series id`.
- Dates are written `2027-11-10`, or are date cells in Excel. A date such as 10/11/2027 is refused, because it can be
  read two ways.
- `Areas` are names from the country down, with `;` between places: `Nigeria / Plateau / Jos North; Nigeria / Plateau / Bassa`.
  Where no area list is loaded, use a column `Area codes` with district codes instead.
- Every row gets the same checks as `addToCalendar`. A wrong row is reported with its row number and the others are still added.
- Uploading the same file again adds nothing: its rows come back as `ALREADY_IN_CALENDAR`. So does a campaign added
  another way with the same details (see `addToCalendar`). A campaign already in the calendar is not changed by an
  upload; use `syncToCalendar`.
- A cell can't have a line break in a `.csv`, and a file can have at most 1,000 rows counting empty ones.

It returns `rows`, `added`, `alreadyInCalendar`, `failed`, and `results[]` with the row, the name, what happened, the
number of overlaps (`flags`) and any errors. A file that can't be read gives `400 INVALID_CAMPAIGN_FILE`.

### Connect a platform: `/v1/connectors` (DHIS2)

A signed-in partner reads their programs from their own DHIS2, checks them against the calendar and adds the ones
they pick. It is the "Connect a platform" choice on the Add campaign screen. CommCare and Reveal answer
`400 PLATFORM_NOT_SUPPORTED` ("not supported yet"); add their campaigns with a file or by hand.

| API | What it does |
|---|---|
| `GET /v1/connectors` | The platforms and whether each is supported: `{"Platforms": [{"platform": "DHIS2", "supported": true}, ...]}` |
| `POST /v1/connectors/dhis2/_find` | Signs in to DHIS2, reads its programs and checks each against the calendar. Saves nothing. |
| `POST /v1/connectors/dhis2/_publish` | Adds the programs picked, with the partner's choices, to the calendar. |

Both need the calendar sign-in (`Authorization: Bearer ...`, else `401 SIGN_IN_REQUIRED`) and take the same body:

```json
{"Connection": {"url": "https://play.im.dhis2.org/dev", "username": "admin", "password": "district"},
 "fromDate": 1798156800000, "toDate": 1799107199999,
 "programs": [{"id": "bMcwwoVnbSR", "campaignType": "SMC", "campaignName": "SMC cycle 4"}]}
```

- **Sign-in to DHIS2**: `username` and `password`, or a DHIS2 personal access token as `token`. It is used for this
  request only. It is never stored, logged, put in the audit log or sent anywhere but that DHIS2. A wrong one gives
  `400 CONNECTOR_SIGN_IN_FAILED`.
- **Address**: `https://` only, the server's address without a user name, `?` or `#`. Addresses on a private network
  or this machine (for example `localhost`, `10.x`, `192.168.x`, `169.254.169.254`) are refused with
  `400 INVALID_CONNECTION`, so the calendar can't be used to reach places only it can reach. Redirects are not
  followed. Each call waits at most `CONNECTORS_TIMEOUT_SECONDS` and reads at most 20 MB. A server that is down, or
  is not DHIS2, gives `502 CONNECTOR_UNREACHABLE`.
- **`programs`**: left out in `_find`, every program the DHIS2 user can see is checked (at most 100). `_publish` needs
  them. Each takes the partner's choices from the review screen: `campaignType`, `campaignName`, `startDate` and
  `endDate` (both or neither).

How a program becomes a campaign:

| Campaign | From DHIS2 |
|---|---|
| Name | the program's name, or `campaignName` |
| Places | the program's organisation units, rolled up to districts (`CONNECTORS_DHIS2_AREA_LEVEL`, default level 2), as names from the country down: `["Sierra Leone", "Bo"]`. When the calendar has no area list for that country, the district ids are used as codes instead, so they are compared only with other DHIS2 campaigns (the result's `notes` say so). |
| Dates | the first and last event of the program between `fromDate` and `toDate` (DHIS2 2.36 and later use the tracker API, older ones the events API), or the partner's `startDate` and `endDate`. A program that runs all year needs the window. |
| Type | `campaignType`, else the type the name says (a type's name or other name in it: "SMC round 2" is SMC), else the partner picks: from the disease group when the name names a disease ("Malaria testing" offers SMC, BEDNET and IRS), or from every type. |
| Source | `sourceSystem: "DHIS2"`, a campaign from another platform. The partner who published it owns it and can delete it. |
| Id | `DHIS2-` and a number made from the server, program, date window and partner. Publishing the same again gives `ALREADY_IN_CALENDAR`; another partner's copy is their own campaign. |

Each result gives the program, its places, dates, `campaignType` or `typeChoices`, `disease`, `notes` and what happened:
`WOULD_ADD` (with `flags`, the number of overlaps), `ADDED`, `ALREADY_IN_CALENDAR`, `NEEDS_TYPE` (pick from
`typeChoices`), `NEEDS_DATES` (`NO_EVENTS`: give the dates) or `FAILED` (with `errors`). Publishing goes through
the same checks and the same save as `addToCalendar`, so overlaps are flagged and emailed the same way. Totals:
`programs`, `added`, `alreadyInCalendar`, `needsChoice`, `failed`.

Try it on the public DHIS2 demo (`https://play.im.dhis2.org/stable-2-43-3`, user `admin`, password `district`; there
is no sign-up, and it is reset from time to time). Give the server's address only, not a page of it such as `/login/`.
Its programs are health programs, not campaigns, so most need a type. Use dates from 1 Dec 2026 to 31 Mar 2027 (its
events are in that range). The demo's country, Sierra Leone, is in the default countries, so its provinces and districts
are loaded from OpenStreetMap at start; DHIS2's district names ("Bo") match them, so its campaigns get country
`sierra leone` and are compared with HCM's and partners' campaigns there.

A campaign pulled in from a platform is shown as run by that platform (`organisationName: "DHIS2"`, and no partner
logo) in every answer, calendar file and email. The organisation of the partner who pulled it in is still stored, only
to recognise the same campaign added twice. It does not show who added it.

### `POST /v1/campaign/_search`

`{"SearchCriteria": {"text"?, "area"?, "areaAndAbove"?, "country"?, "countries"?, "tenantId"?, "ids"?, "externalIds"?, "boundaryCodes"?, "projectTypes"?, "tags"?, "sourceSystem"?, "sourceSystems"?, "organisations"?, "status"?, "fromDate"?, "toDate"?, "limit"? (1-200, default 50), "offset"?}}`
returns `Campaigns[]` and `totalCount`. Everything is optional: the calendar is shared.
- `text` is the search box (at most 200 characters, 10 words). **Every word** must be found, in any case, in the
  campaign's id, number, name, project type, campaign type (code or name), organisation, source system, country,
  area names, HCM codes or tags. `polio kano` finds polio campaigns in Kano. A word with accents also matches
  without them (`quelimáne` finds Quelimane); `%` and `_` are matched as typed, except in area and country names,
  which ignore punctuation as they do everywhere (`jos-north` finds Jos North). One-letter words are left out
  (`vitamin a` searches for `vitamin`).
- The text search is served by trigram indexes (`pg_trgm`, migration `V20261223100000`): on 100,000 campaigns a
  specific word takes about 40 ms instead of about 650 ms. A word of two letters cannot use them (about 0.8 s at
  that size). Where the database user may not create the `pg_trgm` extension, the migration skips the indexes
  with a notice and the search still works, more slowly.
- `countries`, `sourceSystems` and `organisations` take several values (any of them, at most 50 each), for the
  calendar's filter lists. `country` and `sourceSystem` still work and are added to the lists. Organisations
  match by name, ignoring case and surrounding spaces (`["Malaria Consortium", "PSI"]`).
- `area` is the calendar's place filter: a name path (`Nigeria/Plateau/Jos North`) or an HCM code. It shows
  campaigns **in that place or below it, never above**: picking a district shows the campaigns listed in the
  district or its villages, not a campaign listed only for the whole province. With `"areaAndAbove": true` those are
  shown too, since a province-wide campaign also comes to the district. The website's district filter uses this.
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
below the cut-off, or the campaign was cancelled), that flag is closed as **RESOLVED**, with a note saying why. When
one of the two campaigns is over (its last day has passed, or it is marked completed), it becomes **ENDED**. If the two campaigns
meet again later, the same clash opens again as OPEN, and any earlier decision is dropped, because the
situation is new.

**3. Owners decide what to do.**
Each of the two campaign owners can act on an open clash:

| Decision | Meaning | Allowed when | Clash becomes |
|---|---|---|---|
| `MARK_CLASH` | "Yes, this is a real problem; one of us will move dates." | OPEN, or COMBINED (an owner backs out) | CONFIRMED_CLASH |
| `PROPOSE_COMBINE` | "Let's run these two together." | OPEN or CONFIRMED_CLASH, on any flag (the owners decide; there is no list of types that go together) | COMBINE_PROPOSED |
| `ACCEPT_COMBINE` | The other owner says yes. | COMBINE_PROPOSED, and only the **other** owner (not the one who suggested it) | COMBINED |
| `DECLINE_COMBINE` | Either owner says no, or takes the suggestion back. | COMBINE_PROPOSED | OPEN |

A closed flag (RESOLVED or ENDED) accepts no decisions. Each clash in a response lists `allowedDecisions`, the
decisions that make sense right now, so a screen can show only those buttons.

**4. Everything is remembered.**
Every step is kept in the clash's history: found, each decision (who, which campaign, note), closed and
reopened. Ask for it with `includeHistory: true`.

**5. If the kind of clash changes, the decision is reset.**
A flag that closed and comes back opens again as OPEN, and any earlier decision is dropped.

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

`actingCampaignId` is the campaign the person speaks for: a signed-in partner can speak only for one they added.
`actedBy` (a name or email) is taken as sent. It is stored but **never returned** (history shows it only as `system`
for automatic steps), so no one's email is exposed.

### `POST /v1/clash/_search`

```json
{"SearchCriteria": {"country": "Nigeria", "campaignIds": ["hcm-demo-smc-r1"], "statuses": ["OPEN"],
                    "types": ["OVERLAP"], "boundaryCodes": ["MZ_NAMPULA_MOMA"], "clashIds": [],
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
| 403 | `NOT_YOUR_CAMPAIGN` | `actingCampaignId` was added by another partner, or comes from HCM and a partner is signed in |
| 404 | `CLASH_NOT_FOUND` | no clash with that id |
| 409 | `NOT_COMBINABLE` | combine suggested for the same intervention, or for types that cannot be combined |
| 409 | `DECISION_NOT_ALLOWED` | not allowed right now (for example accepting your own suggestion) |
| 409 | `CLASH_RESOLVED` | the flag is closed (RESOLVED or ENDED) |

## Calendar files (Google Calendar, Outlook, phone)

Plain links (`GET`), because calendar apps can only open a link. No login.

| Link | What it is |
|---|---|
| `GET /v1/calendar/campaign/{id}.ics` | Download one campaign. `{id}` is this service's id, or the HCM id (plus `?sourceSystem=` when not HCM). |
| `GET /v1/calendar/area.ics?area=Nigeria/Plateau/Jos North` | Subscription link for a place and everything under it. Calendar apps fetch it again by themselves and keep it up to date. |
| `GET /v1/calendar/area/{areaCode}.ics` | The same for one HCM code. |
| `GET /v1/calendar/campaigns.ics?countries=Nigeria&projectTypes=POLIO` | Every campaign that matches a search: the calendar's current filters as one file (downloaded), or as a subscription link. The parameters are the search fields: `text`, `countries`, `area`, `projectTypes`, `sourceSystems`, `organisations`, `tags`, `status`, `fromDate`, `toDate` (epoch ms). Repeat a parameter for several values (`?countries=Nigeria&countries=Chad`). Without `fromDate`, campaigns that ended more than 180 days ago are left out; at most 1000 campaigns, earliest first. |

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

## Email (SMTP)

Rules 9 and 10 of "Hackathon Cases", and the brief's "at least one notification":

| Who | Gets | When |
|---|---|---|
| Both owners (`ownerEmail`) | Their own percentages, the suggestion, the other team's contact, the calendar file | **once when a flag starts**, for each campaign's **best match only** (highest score, then the other campaign still being planned, then the one that starts sooner). Other matches are not listed; when the best one clears, the next best is sent. One email per owner address across all their campaigns |
| Both owners | "Now a strong match" | only when a good match becomes strong |
| Both owners | A reminder | **once**, in the morning, when the earlier campaign starts within 7 days (`CALENDAR_REMINDER_DAYS_BEFORE`) |
| The other campaign's owner | A partner's message: their own words, their campaign and their contact (`POST /v1/clash/_message`) | when the partner sends it, after agreeing to share both |
| Nobody | - | when a flag clears. A flag that clears and comes back is news again. |
| People signed up for a place | Flags whose shared areas are in that place; new campaigns there (with the calendar file) | when they happen |

Nobody is told the same thing twice: a log keeps what each address was told (keyed by a hash of the address,
never the address). Emails are written in the same transaction as the change (an outbox) and sent over SMTP
every 15 seconds; a failed email is tried again later (1, 2, 4, ... minutes, 5 tries). Sent emails are deleted
after 30 days, since they hold addresses. With `CALENDAR_MAIL_ENABLED=false` (the default outside `docker compose`)
emails are written as `SKIPPED` and never sent, so switching email on later sends nothing old.

| API | What it does |
|---|---|
| `POST /v1/subscriptions/_subscribe` `{"Subscription": {"email", "area"}}` | Signs up for a place (a name path such as `Nigeria/Plateau/Jos North`, or an HCM code) and emails a confirmation link (valid 48 hours). Always `202` with the same answer, so nobody learns whether an address is signed up. At most 5 confirmation emails per address a day. |
| `GET` / `POST /v1/subscriptions/_confirm?token=` | The link in the confirmation email. `GET` shows a page with a button; the button (`POST`) confirms. Mail scanners that open links change nothing. |
| `GET` / `POST /v1/subscriptions/_unsubscribe?s=&t=` | In every area email. Also sent as `List-Unsubscribe` with one-click `POST` (RFC 8058), so mail apps show an Unsubscribe button. Links are signed; a changed link gives 404. |
| `GET` / `POST /v1/subscriptions/_stopOwnerEmails?c=&t=` | In every owner email: no more emails about that campaign (flags still show in the calendar). Saving the campaign with a new owner email starts them again. |
| `POST /v1/notifications/_search` `{"kind"?, "limit"?}` (admin key) | The latest emails with addresses masked (`a***@example.org`): kind, subject, text, status (`PENDING`, `SENT`, `FAILED`, `SKIPPED`), tries, last error. |
| `POST /v1/notifications/_sendReminders` (admin key) | Writes today's reminders now. |
| `POST /v1/notifications/_sendNow` (admin key) | Sends one batch of waiting emails now. |

A sign-up covers the place and everything under it: one for `Nigeria/Plateau` hears about flags and campaigns in
every district of Plateau. Usage numbers count confirmed sign-ups, unsubscribes and emails sent.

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
| `POST /v1/areas/_fetchOsm` `{"countryCode": "NG", "levels"?, "refresh"?}` (header `X-Admin-Key`) | Fetches the country's places from OpenStreetMap, once (see below). |
| `GET /v1/areas/matches?country=Nigeria&status=NEEDS_MATCHING,CORRECTED` (header `X-Admin-Key`) | Place names from campaigns for the administrator to check (see below). |
| `POST /v1/areas/matches/_decide` `{"id", "areaPath"? \| "areaKey"? \| "accept": true}` (header `X-Admin-Key`) | The administrator's decision on a name; it is remembered. |

### Which countries the calendar shows

`calendar.countries` (env `CALENDAR_COUNTRIES`, default `india,nigeria,sierra leone`; names or ISO codes, comma separated) is the
list of countries the calendar shows: `GET /v1/areas` with no `parent` returns only these, and `POST /v1/campaign/_search`
returns only campaigns in these countries (a partner's own list, `mine: true`, still shows all of theirs, and
`GET /v1/campaign/{id}` still opens any campaign). Empty shows every country and every campaign. Campaigns in other
countries are still matched, saved and checked for overlaps.

At start, each listed country that has no places yet is loaded from OpenStreetMap in the background, with the levels
in `calendar.osm.levels.<ISO code>` (`IN=4:State,5:LGA`, `NG=4:Province,6:District`, `SL=4:Province,5:District`; others `4:Province,6:District`).
A country that already has places (from a migration, an HCM upload or an earlier load) is left as it is, so nothing
is loaded twice. If OpenStreetMap can't be reached the service still starts; the log says so and the next start
tries again. Turn it off with `OSM_LOAD_ON_STARTUP=false`. Later this list is meant to come from MDMS.

### A country's places from OpenStreetMap

The area list can come from OpenStreetMap instead of an HCM upload, so external partners can pick places for any
country and campaigns from HCM and from partners land on the same places. **Nigeria is loaded at start** (database
migration): the country, its 37 states as `Province` and its 773 LGAs as `District`, fetched on 2026-12-23.
Two more countries load at start: **India**, with its 36 states and union territories (`State`) and their districts
(`LGA`) from OpenStreetMap, except Karnataka, which keeps the 21 LGAs from HCM's boundary export for tenant `kb` (with
HCM's codes); and **Sierra Leone**, loaded from OpenStreetMap at the first start (its 5 provinces and 15 districts,
named as people write them: "Bo", not "Bo District"), so DHIS2 demo campaigns land on its districts.

- `POST /v1/areas/_fetchOsm` `{"countryCode": "KE", "levels": [{"adminLevel": 4, "name": "County"}, {"adminLevel": 6,
  "name": "Sub-county"}]}` reads the country (OSM admin level 2) and the levels asked, each place inside its parent,
  through the Overpass API (`OSM_OVERPASS_URL`). Without `levels`: 4 as Province and 6 as District, HCM's names.
  Nigeria takes about 3 seconds; a busy server is asked up to 3 times.
- **Level names are the country's own.** A country that already has an area list keeps its level names; otherwise
  the names asked are used. The lowest level is the country's lowest administered boundary: when the country has no
  check level of its own and the default (`District`) is not one of its levels, its check level is set to the lowest
  level (Kenya: `Sub-county`). Change it any time with `/v1/settings/_update`.
- **Once per country:** fetching again gives `409 AREA_LIST_ALREADY_FETCHED` unless `"refresh": true`. Places already
  in the list are kept and nothing is removed. Each OSM place is also kept as code `r<relation id>` (hierarchy `OSM`).
- The answer gives the places per level, the check level and the attribution OpenStreetMap's licence asks for
  wherever the names are shown: "Place names © OpenStreetMap contributors, Open Database Licence (ODbL)".
  `502 OSM_UNREACHABLE` when OpenStreetMap can't be reached or stays busy.

### How campaign places are matched to the list

HCM's `addToCalendar` and `syncToCalendar` send the campaign's own boundaries as codes (`CampaignDetails.boundaries`),
never HCM's whole tree. Each code holds the boundary's name after its numbers:

| Code | Read as |
|---|---|
| `NIGERIA_NI_02_KOGI` | Kogi, place 02 under the country |
| `NIGERIA_NI_02_01_BASSA` | Bassa, under 02 (Kogi), so not the Bassa in Plateau |
| `NIGERIA_NI_02_01_03_02_03_ZHIBU_AGUMA_WOMWUA` | Zhibu Aguma Womwua, under `..._02_01_03_02` |

A code met before is used straight away. A new one is read as its name, placed under its parent (the campaign's
boundary one number shorter) and looked for under that parent, in this order:

1. **The same name** (case, spaces and punctuation ignored).
2. **A close spelling**, when exactly one place under the parent is that close: spaces left out ("Jamaare" is
   Jama'Are), words in another order ("Danko/Wasagu" is Wasagu-Danko), a letter or two different ("Dambam" is Damban,
   "Nasarawa Eggon" is Nasarawa Egon), or words added ("Arewa" is Arewa Dandi).
3. **AI** (when `CALENDAR_AI_ENABLED`): Claude picks from the parent's places only, so it cannot make a place up. Only
   place names are sent.

The code is then remembered for that place, so the next campaign needs no matching. A boundary below the list's
lowest level (a ward or village under an LGA) counts as the LGA above it. Partners' names (`areas`) not found as
written are corrected the same way, level by level, and the correction is remembered for that name.

What the campaign's owner and the administrator see:

- A **correction** (close spelling or AI) is saved with the campaign and a note in `ClashCheck.warnings`, for example
  *HCM boundary "Jamaare" (NIGERIA_NI_01_04_JAMAARE) was read as Nigeria / Bauchi / Jama'Are*, and listed as
  `CORRECTED` for the administrator, who can accept it or pick another place.
- A name that **can't be placed** is left out of an HCM campaign (which is still saved, with a note) and listed as
  `NEEDS_MATCHING`. A partner's unknown name is refused with `400 AREA_NOT_FOUND`, as before, and also listed.
- `POST /v1/areas/matches/_decide` with `areaPath` (from the country down), `areaKey`, or `"accept": true` confirms it
  (`CONFIRMED`) and remembers it: HCM's next sync of the campaign uses it. Decisions are in the audit log
  (`AREA_MATCH`). Checks (`_check`) match names too, so a name is remembered the first time it is seen.

## Country settings

The rules a country administrator controls, per country (`country`: `Nigeria`, or `default` for every country
without its own values; `tenantId` is still accepted as its older name). A change applies to every check from
now on; saved flags follow at the nightly re-check or with `POST /v1/clash/_recheck`. Reading is open. **Until
login exists, changes need the shared admin key** in the `X-Admin-Key` header (set it with `CALENDAR_ADMIN_KEY`):
a missing or wrong key gives `401 ADMIN_KEY_REQUIRED`. With no key configured on the server, changes are
switched off (`403 SETTINGS_CHANGES_OFF`). The local `docker compose` takes it from `.env` (copy `.env.example`;
`.env` is never committed), and the sandbox from `~/secrets/calendar.env` on the server.

| API | Body | What it does |
|---|---|---|
| `POST /v1/settings/_search` | `{"country": "Nigeria"}` | The values that apply and where they come from (`appliesFrom`: `COUNTRY` or `DEFAULT`). |
| `POST /v1/settings/_update` | `{"Settings": {"country", "checkBoundaryType"?, "windowDays"? (0-365), "flagFromPct"?, "strongFromPct"? (1-100), "busyAreaCampaigns"? (2-1000), "placeWeight"?, "datesWeight"?, "typeWeight"?}}` | Sets the country's own values. Values left out keep what applies now. `strongFromPct` may not be below `flagFromPct`; the three weights must add up to 100. |

### Campaign types

Each campaign has one campaign type from a fixed list (sheet rule 4). The list starts with SMC, BEDNET, IRS, POLIO,
MEASLES_RUBELLA, VITAMIN_A, DEWORMING, NTD_ONCHO, NTD_LF, NTD_SCHISTO, NTD_TRACHOMA, YELLOW_FEVER, MENINGITIS and
CHOLERA (14 types). Each
type has other names (aliases), so HCM project types and the ways people write a type land on one type: for example
`LLIN` and `LLIN-mz` are BEDNET, and `MR-DN` is SMC (HCM's sample codes; confirm each country's HCM project types and
add them). There is no list of types that go together.

**Disease group.** Each type belongs to one disease group, so the calendar screens can group and colour campaigns by disease.
A campaign returns its type's group as `Campaign.disease` (in search, `GET /v1/campaign/{id}` and the add/sync answer).
Groups follow WHO's programme areas and HCM's own templates (HCM's "Malaria 2024" template has project type Bednets with
disease MALARIA):

| `disease` | Types |
|---|---|
| `MALARIA` | SMC, BEDNET (ITN/LLIN), IRS |
| `NTD` | NTD_LF, NTD_ONCHO, NTD_SCHISTO, NTD_TRACHOMA, DEWORMING |
| `POLIO` | POLIO |
| `MEASLES_RUBELLA` | MEASLES_RUBELLA |
| `VITAMIN_A` | VITAMIN_A |
| `OTHER` | YELLOW_FEVER, MENINGITIS, CHOLERA, and any new type given no group |

An HCM project type that is not on the list has no group (`disease` is `null`) until an administrator adds it. The group
is only for display: clash scoring still compares the exact type, and search has no disease filter yet.

| API | What it does |
|---|---|
| `GET /v1/campaign-types` | The list, with each type's `code`, `name`, `aliases` and `disease`, for the partner form's dropdown. |
| `POST /v1/campaign-types/_upsert` `{"CampaignType": {"code", "name", "aliases", "disease"?}}` (header `X-Admin-Key`) | Adds a type or replaces its name and aliases, and its disease group when `disease` is given (one of the codes above, else `400 INVALID_DISEASE`). Left out, a type keeps its group and a new type is `OTHER`. A name another type already uses is refused. Campaigns already saved pick up a new alias at the nightly re-check. Each change is kept in the audit log. |

## Telemetry

A plain log of what happens, kept in the calendar's own database with no outside service, and holding
**no personal data** (no names, emails or user ids). Events: `CAMPAIGN_ADDED`, `CAMPAIGN_UPDATED` (with
whether the dates changed), `CLASH_FLAGGED`, `CLASH_CLOSED`, `CLASH_ACTED_ON` (with the decision),
`CALENDAR_FILE_DOWNLOADED`, `CALENDAR_FEED_FETCHED`, `SETTINGS_CHANGED`, `SUBSCRIBED`, `UNSUBSCRIBED`,
`OWNER_EMAILS_STOPPED`, `PARTNER_SIGNED_IN`, `EMAIL_SENT` (with the kind of email, never the address).

`POST /v1/telemetry/_summary` with `{"country": "Nigeria", "fromDate"?, "toDate"?}` (`default` for campaigns
known only by HCM code) returns the numbers the brief asks for, for the period (the last 30 days by default):
- `events`: a count per event
- `activeOrganisations`: organisations that added or changed a campaign
- `campaignsAdded` and `campaignsUpdated`
- `clashesFlagged`, and `clashesActedOn` (different clashes an owner decided on)
- `calendarFileDownloads` and `calendarFeedFetches`
- `subscriptionsConfirmed`, `unsubscribes` and `emailsSent`
- `campaignsInCalendarBySource`, and `shareFromOutsideHcm` (0 to 1)

## Audit log

Every change to a calendar record is written down, in the same transaction as the change, so you can see what
changed in any record, when, and through which kind of caller. Only what changed is kept, as
`{"field": {"from": old, "to": new}}`; lists of codes and areas as `{"added": [...], "removed": [...]}` (at most 100
each, with `addedCount` / `removedCount` when there were more). **A save that changes nothing writes nothing.**

| Record (`entityType`) | `entityId` | Actions | What is kept |
|---|---|---|---|
| `CAMPAIGN` | this service's campaign id | `CREATED`, `UPDATED`, `STATUS_CHANGED` (any change that includes the status), `OWNER_EMAILS_STOPPED` | name, projectType, campaignType, startDate, endDate, status, ownerStage, seriesId, organisationName, tags, planUrl, hierarchyType, countryKey, boundary codes, areas, and whether the owner email was `set`, `changed` or `removed`. Lists are compared as sets. The nightly re-check notes a campaign whose country or areas changed (after an area list upload). |
| `SETTING` | country key (`nigeria`, `default`) | `UPDATED` | each value that changed, from what applied before |
| `CAMPAIGN_TYPE` | the type code (`SMC`) | `ADDED`, `UPDATED` | name and aliases |
| `AREA_LIST` | hierarchy type | `UPLOADED` | counts only: rows, areas, codes, skippedRows |
| `SUBSCRIPTION` | sign-up id | `CONFIRMED`, `UNSUBSCRIBED` | the place only |
| `PARTNER_USER` | partner's id | `SIGNED_UP` (first sign-in) | nothing else |

Each entry also has `actorKind` (`HCM`, `PARTNER`, `ADMIN` for the admin key, `SYSTEM` for the re-check,
`EMAIL_LINK` for links in emails), `actorUserId` (the signed-in partner's id), `sourceSystem`, `requestMsgId`
(`RequestInfo.msgId`), `country` and `time`.

**Never recorded:** email addresses (the owner email shows only as set / changed / removed), people's names,
tokens. So reading it needs no login, like the other read APIs. Owners' decisions on flags stay in the flag history
(`includeHistory` in `/v1/clash/_search`), where who decided is kept but never returned.

| API | What it does |
|---|---|
| `POST /v1/audit/_search` | `{"SearchCriteria": {"entityType"?, "entityId"?, "sourceSystem"?, "country"?, "actions"?[], "fromDate"?, "toDate"?, "limit"? (1-200, default 50), "offset"?}}` returns `AuditEntries[]` (newest first) and `totalCount`. For `CAMPAIGN`, `entityId` may be this service's id or the HCM id (with `sourceSystem` when not HCM); for `SETTING` a country name works. |
| `GET /v1/campaign/{id}/history[?sourceSystem=&limit=]` | One campaign's changes (`kind: CAMPAIGN`) and the steps of its saved flags (`kind: FLAG`: found, reopened, closed, owners' decisions), newest first. `limit` 1-500, default 200. `404 CAMPAIGN_NOT_FOUND` for an unknown id. |

Errors: `INVALID_ENTITY_TYPE`, `INVALID_ENTITY_ID`, `INVALID_AUDIT_ACTION`, `INVALID_COUNTRY`, `INVALID_PAGINATION`,
`INVALID_DATES`.

```json
POST /v1/audit/_search
{"SearchCriteria": {"entityType": "CAMPAIGN", "entityId": "audit-hcm-1"}}

{"ResponseInfo": {...}, "totalCount": 2, "AuditEntries": [
  {"id": 2, "entityType": "CAMPAIGN", "entityId": "e5ed1e1f-...", "action": "STATUS_CHANGED", "actorKind": "HCM",
   "sourceSystem": "HCM", "requestMsgId": "msg-sync", "country": "default", "time": 1797951328690,
   "changes": {"boundaryCodes": {"added": ["MZ_NAMPULA_MOGOVOLAS"], "removed": []},
               "endDate": {"from": 1802044799999, "to": 1803167999999},
               "ownerEmail": {"changed": true},
               "startDate": {"from": 1801526400000, "to": 1802217600000},
               "status": {"from": "PLANNED", "to": "CANCELLED"}}},
  {"id": 1, "action": "CREATED", ...}]}

GET /v1/campaign/audit-hcm-1/history
{"ResponseInfo": {...}, "campaignId": "e5ed1e1f-...", "externalId": "audit-hcm-1", "sourceSystem": "HCM", "totalCount": 4,
 "History": [
  {"kind": "FLAG", "action": "AUTO_RESOLVED", "actorKind": "SYSTEM", "clashId": "f1b6...", "clashType": "OVERLAP",
   "otherCampaignId": "a100...", "fromStatus": "OPEN", "toStatus": "RESOLVED", "note": "The campaign is now CANCELLED, ...", "time": ...},
  {"kind": "CAMPAIGN", "action": "STATUS_CHANGED", "actorKind": "HCM", "changes": {...}, "time": ...},
  {"kind": "FLAG", "action": "FOUND", ...},
  {"kind": "CAMPAIGN", "action": "CREATED", ...}]}
```

## Demo data (profile `demo`)

The calendar supports India and Nigeria for now, so it starts with no campaigns: the old Mozambique demo campaigns
are removed at start (`V20261223210000__campaign_calendar_remove_mozambique.sql`, which also removes any campaign with
country `mozambique` or tenant `mz`). The `demo` profile still turns on the re-check at start.

The quickest way to fill it is `demo/sample-campaigns.csv`: 16 made-up campaigns, each marked "(sample)" in its
organisation's name, with four overlaps and one series of four medicine rounds. Add them with the `curl` under Run it.

To see the rest of the story (an overlap flagged and decided, a chance to combine, campaigns in other states that correctly do not
meet, an HCM and a partner campaign in the same district), run the Postman collection: folder 3 adds Nigerian test
campaigns with these cases, and folder 14 cancels them. To keep them for a demo, stop before folder 14.

## Deploy on the HCM sandbox

The sandbox gives every service a read-only `DATABASE_URL` (the shared hackathon database). This service writes
(its own tables, flags, emails, audit log), so it runs with its own Postgres as a second service, `db`. It reads
`DB_URL`, never `DATABASE_URL`.

On the server (`ssh <team>@<sandbox>`; the hub's Home page shows the command):

```bash
git clone <this repository> && cd <repository>/shared-health-campaign-calendar/Backend/campaign-calendar-service

# 1. The database (once). Set POSTGRES_PASSWORD in db.env.
cp db.env.example db.env
hack-deploy db --image postgres:16 --port 5432 --env-file db.env

# 2. The service. Fill in sandbox.env: DB_PASSWORD as in db.env, the admin key, mail and sign-in settings.
cp sandbox.env.example sandbox.env
hack-deploy calendar --env-file sandbox.env

hack-list            # the public address, for example https://calendar-<team>.hack.digit.org
hack-logs calendar   # startup log: Flyway migrations, then "Started"
```

- Health: `<address>/campaign-calendar/actuator/health` shows `"status":"UP"`.
- The same code still runs locally with `docker compose up --build` (see [Run it](#run-it)). Keep the sandbox
  settings in `sandbox.env`, never `.env`: compose reads `.env` by itself and would take the sandbox values.
- A new version: `git pull`, then `hack-deploy calendar` (it keeps the last settings). Give `--env-file sandbox.env`
  again only after changing it: it replaces the whole set.
- Deploying `db` again empties the calendar; deploying `calendar` again keeps the data.
- Each service gets 1 CPU and 1 GB. The image gives Java 70% of the memory (`JAVA_TOOL_OPTIONS`).
- The service follows the platform's `PORT`, so `hack-deploy calendar --port 9000` also works.
- HCM Console: set `CAMPAIGN_CALENDAR_SERVICE_PATH` in its global config to the service's full address, and put
  the Console's address in `CALENDAR_CORS_ORIGINS`.
- To check with the organisers: that services can reach `db` on port 5432 (the guide only shows HTTP between
  services), and whether outgoing SMTP is open for email.

## Configuration

| Env var | Default | |
|---|---|---|
| `DB_URL`, `DB_USER`, `DB_PASSWORD` | `jdbc:postgresql://localhost:5432/campaign_calendar`, postgres, postgres | |
| `SERVER_PORT`, `PORT` | 8080 | `SERVER_PORT` wins; `PORT` is what the HCM sandbox sets |
| `JAVA_TOOL_OPTIONS` | `-XX:MaxRAMPercentage=70` (in the image) | JVM memory share of the container |
| `CALENDAR_AI_ENABLED` | false | turn on `explain=true` |
| `ANTHROPIC_API_KEY` | | needed when AI is on |
| `CALENDAR_CORS_ORIGINS` | `*` | workbench-ui origin(s), comma separated |
| `CALENDAR_ADMIN_KEY` | empty (changes off) | key settings changes must send in `X-Admin-Key` |
| `CALENDAR_MAIL_ENABLED` | false (true in `docker compose`) | send email over SMTP |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_SMTP_AUTH`, `MAIL_STARTTLS` | localhost, 1025, -, -, false, false | the SMTP server (`docker compose` uses Mailpit) |
| `CALENDAR_MAIL_FROM` | `calendar@localhost` | the From address |
| `CALENDAR_PUBLIC_BASE_URL` | `http://localhost:8080/campaign-calendar` | where readers' mail apps reach this service, for links in emails |
| `CALENDAR_MAIL_TOKEN_SECRET` | random per start | signs unsubscribe links; **set it**, or links stop working after a restart |
| `CALENDAR_REMINDER_DAYS_BEFORE`, `CALENDAR_REMINDER_CRON` | 7, `0 0 7 * * *` | the reminder |
| `GOOGLE_CLIENT_IDS` | empty (sign-in off) | Google OAuth client id(s) of the partner app, comma separated |
| `CALENDAR_AUTH_TOKEN_SECRET` | random per start | signs the calendar's sign-in token; **set it**, or partners must sign in again after a restart |
| `CALENDAR_AUTH_TOKEN_HOURS` | 12 | how long a sign-in lasts |
| `CALENDAR_RECHECK_ENABLED` | true | nightly re-check of every saved flag |
| `CALENDAR_RECHECK_CRON` | `0 30 1 * * *` | when it runs (in `CALENDAR_TIMEZONE`) |
| `CALENDAR_RECHECK_ON_STARTUP` | false (true in `demo`) | re-check once when the service starts |
| `CONNECTORS_ENABLED` | true | "Connect a platform" (DHIS2); false answers `404 CONNECTOR_DISABLED` |
| `CONNECTORS_ALLOWED_HOSTS` | empty (any public address) | only these DHIS2 server names, comma separated |
| `CONNECTORS_ALLOW_HTTP`, `CONNECTORS_ALLOW_PRIVATE_ADDRESSES` | false, false | only for testing with a DHIS2 on your own network |
| `CONNECTORS_TIMEOUT_SECONDS`, `CONNECTORS_DHIS2_AREA_LEVEL` | 30, 2 | wait per DHIS2 call; the level places are rolled up to |
| `CALENDAR_COUNTRIES` | `india,nigeria,sierra leone` | the countries shown; each with no places yet is loaded from OpenStreetMap at start |
| `OSM_OVERPASS_URL`, `OSM_TIMEOUT_SECONDS` | `https://overpass-api.de/api/interpreter`, 180 | where a country's places are fetched from OpenStreetMap |
| `CALENDAR_TIMEZONE` | UTC | zone HCM Console users work in (for example `Africa/Maputo`); campaign dates are stored and compared as whole days in this zone; also used in calendar files and AI prompts |

When AI is on, the call opts into Anthropic's server-side refusal fallback (`fallbacks: default`).

## Not done yet

- HCM tokens are not checked, so anyone who can reach the service can change HCM's campaigns, and those added without a
  sign-in, by calling it without a sign-in.
- Roles, and sharing a campaign between people of one organisation: only the person who added it can change it.
- Owner emails come only from `ownerEmail`. HCM Console has to send it (for example the signed-in user's email);
  it is not taken from `RequestInfo`.
- Busy-area notices as their own API for the calendar screen (today they come with `_check`).
- Expanding `includeAllChildren` through HCM's boundary service: send the child boundaries explicitly.
- A contact for the other owner on a flag (needs login).
- Area matching: a campaign saved before the administrator decides a name keeps its places until it is synced again;
  only the public Overpass server is used (set `OSM_OVERPASS_URL` for a mirror).
- Connectors: CommCare and Reveal. DHIS2 campaigns are not updated from DHIS2 after publishing, and the server name is
  checked once before the calls, not pinned for them. A DHIS2 with many programs takes a while: two calls per program.
