# campaign-calendar-service: design

How the backend is built: the big picture (HLD), the inside (LLD), the tables (ER diagram) and the main flows
(sequence diagrams). Endpoints and examples are in [API.md](API.md); running and settings in the
[README](../README.md). Diagrams are Mermaid; GitHub draws them.

## 1. High-level design (HLD)

### 1.1 Context

```mermaid
flowchart LR
    hcm["HCM Console<br/>(workbench-ui)"]
    web["Calendar website<br/>(partners, public)"]
    bot["Kalenda chatbot<br/>(assistant)"]
    admin["Administrator"]
    svc["campaign-calendar-service<br/>Spring Boot · Java 17"]
    db[("PostgreSQL<br/>shared_calendar_db")]
    google["Google Sign-In"]
    dhis2["DHIS2 server<br/>(partner's)"]
    osm["OpenStreetMap<br/>Overpass API"]
    smtp["SMTP server"]
    claude["Claude API<br/>(optional)"]

    hcm -- "check, add, sync<br/>(HCM CampaignDetails)" --> svc
    web -- "search, add, edit, delete,<br/>connect DHIS2, sign in" --> svc
    bot -- "search, check, flags" --> svc
    admin -- "settings, area lists,<br/>types, re-check (X-Admin-Key)" --> svc
    svc --> db
    svc -- "verify ID token" --> google
    svc -- "programs, events, org units" --> dhis2
    svc -- "country places at start" --> osm
    svc -- "flag emails, reminders" --> smtp
    svc -- "match a place name" --> claude
```

| Part | What it is |
|---|---|
| HCM Console | Sends a campaign when it is created or changed (`addToCalendar`, `syncToCalendar`) and asks for a preview check (`_check`). |
| Calendar website | The shared calendar view, and partners' "Add campaign" (form, file, DHIS2), "My campaigns" and profile. |
| Kalenda chatbot | Answers questions about campaigns and overlaps from this service's read APIs. AI text for people lives there, not here. |
| This service | Stores campaigns and places, runs the overlap rules, saves flags and decisions, sends emails, writes calendar files, keeps an audit log. |
| PostgreSQL | All state. Flyway migrations create it; no other service writes to it. |

### 1.2 Deployment (HCM sandbox)

| Service | Image | Address |
|---|---|---|
| `calendar` | this service (`Dockerfile`) | `https://calendar-<team>.hack.digit.org/campaign-calendar` |
| `shared_calendar_db` | Postgres 16 with a permanent disk, from the organisers | `teamdb:5432` (internal only) |
| `console` | website + HCM Console build | `https://console-<team>.hack.digit.org` (calls this service under `/campaign-calendar`) |
| `assistant` | Kalenda chatbot | `https://assistant-<team>.hack.digit.org` |

One instance; 1 CPU, 1 GB. Locally, `docker compose` runs the service, Postgres and Mailpit (a test mailbox).

### 1.3 Main design choices

- **Rules decide, AI only cleans data.** Flags and scores come from fixed rules (the overlap rules sheet). AI is
  used, when switched on, only to match a place name the spelling rules cannot; the result is recorded for the
  administrator to review. Nothing AI-written is shown to people.
- **Places, not codes.** Every campaign is placed on one area list per country (`calendar_area`), whether it
  arrives with HCM boundary codes, names typed by a partner, or DHIS2 org units. That lets campaigns from different
  systems meet.
- **Whole days.** Dates arrive as epoch milliseconds; they are stored as whole days (first day 00:00 to last day
  23:59:59.999) in `CALENDAR_TIMEZONE`, so a campaign never shifts by part of a day.
- **No timed re-check.** A save checks that campaign at once. A flag whose campaign is over reads as `ENDED` when it
  is read (no night job). `POST /v1/clash/_recheck` works everything out again on demand.
- **Email through an outbox.** A save writes emails to `calendar_email` in its own transaction; a sender sends them
  later with retries, so a mail server problem never fails a save.
- **Simple trust model.** HCM calls are trusted (no gateway in scope); partners sign in with Google and get the
  service's own token; administrators send a shared key. See "Not done yet" in the README.

## 2. Low-level design (LLD)

### 2.1 Layers and packages (`org.egov.calendar`)

```mermaid
flowchart TB
    c["web.controllers<br/>14 REST controllers"] --> v["validator<br/>CampaignValidator, ClashValidator"]
    c --> s["service<br/>CampaignService, ClashService, SavedClashService,<br/>RecheckService, CampaignImportService, ..."]
    s --> m["service.match<br/>MatchEngine (rules), PlaceResolver"]
    s --> a["service.area<br/>AreaService, AreaMatchService, AreaNameMatcher,<br/>AreaNameAi, OsmImportService, CountryAreaLoader"]
    s --> n["service.notify<br/>NotificationService, EmailOutbox, EmailSender,<br/>ReminderScheduler, SubscriptionService"]
    s --> au["service.auth / service.audit / service.connector<br/>AuthService, AuditLog, ConnectorService, Dhis2Client"]
    s --> r["repository<br/>13 JdbcTemplate repositories"]
    m --> r
    a --> r
    n --> r
    au --> r
    r --> db[("PostgreSQL")]
```

| Package | Holds |
|---|---|
| `web.controllers`, `web.models` | REST endpoints (DIGIT style: `RequestInfo` in, `ResponseInfo` out) and request/response objects |
| `validator` | Request checks; every problem is reported at once in the DIGIT error shape |
| `service` | Use cases: save a campaign, check, record flags, decide, search, import, re-check, calendar files, telemetry |
| `service.match` | `MatchEngine`: the overlap rules for two campaigns, no I/O. `PlaceResolver`: a campaign's places and how much two campaigns share |
| `service.area` | Area lists: upload, OpenStreetMap import, name matching (exact, close spelling, AI), countries shown |
| `service.notify` | Owner and area emails, reminders, email sign-ups, the outbox and its sender |
| `service.auth` | Google sign-in, the service's HS256 session token, partner logos |
| `service.connector` | "Connect a platform": DHIS2 client, address safety checks, programs to campaigns |
| `service.audit` | Who changed what (`calendar_audit_log`); the "before/after" of each campaign save |
| `repository` | SQL with JdbcTemplate (no ORM) |
| `domain` | Stored campaign, statuses, stage, source kind, decision rules |
| `config`, `exception` | Settings (`CalendarProperties`), admin key guard, scheduling, CORS; error codes and the global handler |

### 2.2 A request, end to end

1. **Controller** reads the body; a missing body or bad JSON is a `400` in the DIGIT error shape.
2. **Who is calling** (`AuthService`, `CampaignOwner`): a partner's `Authorization: Bearer <token>` (signed by this
   service after Google sign-in), an HCM call (no token; `sourceSystem` HCM), or an admin call (`X-Admin-Key`,
   compared in constant time). A partner can change only campaigns they added (`403 NOT_YOUR_CAMPAIGN`).
3. **Validator** checks fields, dates (end not before start, before 2101), areas, stage, tags.
4. **Service** does the work in one transaction. Saves take a database advisory lock (`pg_advisory_xact_lock`), so two
   campaigns saved at the same moment still find each other.
5. **Repository** runs plain SQL; JSON columns hold details, score parts and audit changes.
6. **Errors** go through `GlobalExceptionHandler`: `CustomException` keeps its code and HTTP status; anything else is
   `500` without a stack trace or SQL in the answer.

### 2.3 Overlap engine (`MatchEngine`)

For the campaign being saved or checked, against each other campaign in the same country that is planned or active
and close in time (candidates come from `calendar_campaign_index`):

1. Rounds of one campaign (same series, from the same source system and tenant, on different days) are not compared.
   Two campaigns of one organisation are compared like any others. Completed campaigns are not checked.
2. They must share at least one area (a region campaign is expanded to the districts under it).
3. They must share a day, or be at most `windowDays` (14) apart.
4. Two Confirmed, or two Ongoing, campaigns with no shared day: nothing.
5. **Score** = place `40 × shared areas / areas of the smaller campaign` + dates `30 × shared days / days together`
   (no shared day: `15 − gap`, at least 1, scaled for another window) + type `30` if the campaign types are the same.
6. A flag from **60**, Strong from **80** (on the exact score; 79.6 is Good, shown as 79).
7. Each result carries the calculation, each owner's own percentages, who has more room to change (Planned before
   Confirmed before Ongoing) and the suggestion text.

Weights, cut-offs, window and check level are country settings (`calendar_clash_setting`).

### 2.4 Places (`PlaceResolver`, `AreaMatchService`)

```mermaid
flowchart LR
    in["Campaign places:<br/>HCM codes, name paths,<br/>or DHIS2 org units"] --> ex{"Exact name<br/>(punctuation and<br/>accents ignored)"}
    ex -- found --> ok["Place on the area list<br/>(calendar_campaign_area)"]
    ex -- no --> close{"Close spelling<br/>(spaces, word order,<br/>1-2 letters, extra words)"}
    close -- one match --> corr["Recorded as CORRECTED<br/>(calendar_area_match)"]
    close -- no --> ai{"AI, if on: pick one<br/>from the list or NONE"}
    ai -- one of the list --> corr
    ai -- NONE / off --> wait["NEEDS_MATCHING:<br/>the administrator picks it"]
    corr --> ok
```

Places are compared at the finer level of the two campaigns (`calendar_campaign_index` holds each campaign's places at
the check level). A country-only campaign counts in busy-area notices but is never compared. A re-check finds a saved
place that moved in a new area list again by its names, and keeps it as saved when it cannot.

### 2.5 Flag lifecycle (`calendar_clash.status`)

```mermaid
stateDiagram-v2
    [*] --> OPEN: rules find the pair
    OPEN --> CONFIRMED_CLASH: MARK_CLASH
    OPEN --> COMBINE_PROPOSED: PROPOSE_COMBINE
    CONFIRMED_CLASH --> COMBINE_PROPOSED: PROPOSE_COMBINE
    COMBINE_PROPOSED --> COMBINED: ACCEPT_COMBINE (other owner)
    COMBINE_PROPOSED --> OPEN: DECLINE_COMBINE
    COMBINED --> CONFIRMED_CLASH: MARK_CLASH (an owner backs out)
    OPEN --> RESOLVED: no longer meet (a save)
    CONFIRMED_CLASH --> RESOLVED
    COMBINE_PROPOSED --> RESOLVED
    COMBINED --> RESOLVED
    OPEN --> ENDED: a campaign is over (from any open status)
    RESOLVED --> OPEN: they meet again
    ENDED --> OPEN: dates extended
```

Each decision is kept in `calendar_clash_history`. `RESOLVED` and `ENDED` take no decisions. `ENDED` is also how an
open flag reads as soon as one campaign's last day has passed, before any save stores it.

### 2.6 Campaign status and stage

| `calendar_campaign.status` | From HCM's status/action | Checked for overlaps |
|---|---|---|
| `DRAFT` | drafted | no |
| `PLANNED` | creating, created (and a partner's add) | yes |
| `ACTIVE` | active, started, ongoing | yes |
| `COMPLETED`, `CANCELLED`, `FAILED` | completed, cancelled, failed | no |

**Stage** (`owner_stage`) is the owner's answer before the start: `PLANNED` ("Planning", partners only) or
`CONFIRMED` ("All planned"; always for HCM). `ONGOING` and `COMPLETED` come from the dates on the day it is read.

### 2.7 Email

`NotificationService` decides who hears what; `EmailOutbox` writes rows to `calendar_email` (`PENDING`, or `SKIPPED`
when mail is off) in the saving transaction; `EmailSender` sends `PENDING` rows every 15 s over SMTP, retries after
1, 2, 4… minutes and marks `FAILED` after the last try; old rows are deleted at 03:15. `calendar_email_notice`
remembers what each recipient (by hash) was told, so nobody is told twice.

- **Owners:** each campaign's owner hears about its best open match only (score, then the other one still planned,
  then the one that starts sooner); when it clears, the next best is sent. Again when a match becomes strong.
- **Reminder:** 7 days before the earlier start date, at 07:00 (`ReminderScheduler`).
- **Area sign-ups:** confirmed by an email link; they hear about new campaigns and flags in their place.

### 2.8 Timed and startup jobs

| Job | When | Does |
|---|---|---|
| `CountryAreaLoader` | once, after start (background thread) | loads each country in `CALENDAR_COUNTRIES` that has no places from OpenStreetMap |
| `EmailSender.sendDue` | every 15 s | sends due emails |
| `ReminderScheduler` | 07:00 daily | reminders before the earlier start date |
| `EmailSender.cleanUp` | 03:15 daily | deletes old sent emails |

There is no timed re-check (see 1.3).

## 3. Data model

Solid lines are foreign keys; dashed lines are links by value only (no foreign key, so a new area list or a deleted
row never cascades into campaigns). Times are epoch milliseconds (`bigint`). `PK` primary key, `FK` foreign key.

```mermaid
erDiagram
    calendar_user ||--o{ calendar_campaign : "created_by, last_modified_by"
    calendar_campaign ||--o{ calendar_campaign_boundary : "HCM boundary codes"
    calendar_campaign ||--o{ calendar_campaign_area : "listed places"
    calendar_campaign ||--o{ calendar_campaign_index : "places at check level"
    calendar_campaign ||--o{ calendar_clash : "campaign_low_id"
    calendar_campaign ||--o{ calendar_clash : "campaign_high_id"
    calendar_clash ||--o{ calendar_clash_history : "decisions"
    calendar_area ||--o{ calendar_area_alias : "HCM code to place"
    calendar_area |o--o{ calendar_area_match : "matched place"
    calendar_area ||..o{ calendar_campaign_area : "area_key (by value)"
    calendar_area ||..o{ calendar_area : "parent_key"
    calendar_area ||..o{ calendar_subscription : "place"
    calendar_campaign_type ||..o{ calendar_campaign : "campaign_type"
    calendar_clash ||..o{ calendar_email_notice : "subject_id"
    calendar_campaign ||..o{ calendar_telemetry_event : "campaign_id"
    calendar_area {
        varchar area_key PK
        varchar name
        varchar name_key
        integer level
        varchar level_name
        varchar parent_key
        varchar country_key
        text display_path
        bigint created_time
    }
    calendar_area_alias {
        varchar hierarchy_type PK
        varchar code PK
        varchar area_key FK
    }
    calendar_area_import {
        varchar country_key PK
        varchar source PK
        varchar country_code
        text levels
        integer places
        bigint fetched_time
    }
    calendar_area_match {
        uuid id PK
        varchar country_key
        varchar source
        varchar hierarchy_type
        varchar given
        varchar given_name
        varchar parent_key
        varchar area_key FK
        varchar method
        varchar status
        bigint created_time
        bigint last_modified_time
    }
    calendar_audit_log {
        bigint id PK
        varchar entity_type
        varchar entity_id
        varchar action
        jsonb changes
        varchar actor_kind
        uuid actor_user_id
        varchar source_system
        varchar request_msg_id
        varchar scope
        bigint created_time
    }
    calendar_campaign {
        uuid id PK
        varchar tenant_id
        varchar source_system
        varchar external_id
        varchar campaign_number
        varchar name
        varchar project_type
        varchar organisation_name
        varchar hierarchy_type
        varchar status
        bigint start_date
        bigint end_date
        jsonb additional_details
        bigint created_time
        bigint last_modified_time
        text_array tags
        varchar plan_url
        varchar country_key
        varchar owner_stage
        varchar series_id
        varchar owner_email
        boolean owner_email_optout
        uuid created_by FK
        uuid last_modified_by FK
        varchar campaign_type
        jsonb activities
    }
    calendar_campaign_area {
        uuid campaign_id PK,FK
        varchar area_key PK
        integer level
    }
    calendar_campaign_boundary {
        uuid campaign_id PK,FK
        varchar boundary_code PK
        varchar boundary_type
    }
    calendar_campaign_index {
        uuid campaign_id PK,FK
        varchar index_key PK
    }
    calendar_campaign_type {
        varchar code PK
        varchar name
        text_array aliases
        bigint created_time
        bigint last_modified_time
        varchar disease
    }
    calendar_clash {
        uuid id PK
        varchar tenant_id
        uuid campaign_low_id FK
        uuid campaign_high_id FK
        varchar type
        varchar status
        text_array shared_boundaries
        integer shared_boundary_count
        bigint overlap_start
        bigint overlap_end
        integer overlap_days
        integer gap_days
        text reason
        uuid proposed_by_campaign_id
        text resolution_note
        bigint created_time
        bigint last_modified_time
        bigint resolved_time
        varchar reason_code
        jsonb reason_params
        integer match_score
        varchar strength
        jsonb score_detail
    }
    calendar_clash_history {
        bigint id PK
        uuid clash_id FK
        varchar action
        uuid acting_campaign_id
        varchar acted_by
        text note
        varchar from_status
        varchar to_status
        bigint created_time
    }
    calendar_clash_setting {
        varchar tenant_id PK
        varchar check_boundary_type
        integer window_days
        integer flag_from_pct
        integer strong_from_pct
        integer busy_area_campaigns
        integer place_weight
        integer dates_weight
        integer type_weight
    }
    calendar_email {
        bigint id PK
        varchar kind
        varchar recipient
        varchar subject
        text body
        varchar attachment_name
        text attachment
        varchar unsubscribe_url
        varchar status
        integer attempts
        varchar last_error
        bigint next_attempt_time
        bigint created_time
        bigint sent_time
        varchar scope
    }
    calendar_email_notice {
        uuid subject_id PK
        varchar recipient_hash PK
        varchar kind PK
        bigint created_time
    }
    calendar_subscription {
        uuid id PK
        varchar email
        varchar place
        varchar place_name
        boolean verified
        varchar verify_token_hash
        bigint verify_expires
        bigint created_time
        bigint verified_time
    }
    calendar_telemetry_event {
        bigint id PK
        varchar tenant_id
        varchar event
        uuid campaign_id
        uuid clash_id
        varchar source_system
        jsonb details
        bigint created_time
    }
    calendar_user {
        uuid id PK
        varchar google_sub
        varchar email
        varchar name
        varchar organisation
        bigint created_time
        bigint last_login_time
        varchar organisation_type
        text_array uses
        bytea logo
        varchar logo_content_type
        bigint logo_updated_time
    }
```

| Table | Holds |
|---|---|
| `calendar_campaign` | One row per campaign from any source (`source_system` + `external_id` is unique): dates, status, stage, type, country, owner email, events (`activities`) |
| `calendar_campaign_boundary` | HCM boundary codes as sent |
| `calendar_campaign_area` | The places the campaign listed, as area-list keys |
| `calendar_campaign_index` | The campaign's places at the country's check level, used to find candidates fast |
| `calendar_clash` | A flag between two campaigns (low/high id), with score, strength, shared places, dates, suggestion (`score_detail`) and status |
| `calendar_clash_history` | Every status change and decision on a flag |
| `calendar_clash_setting` | Per country (`tenant_id` = country key, or `default`): check level, window, cut-offs, weights, busy-area threshold |
| `calendar_area` | The area list: one row per place (`area_key` = name path, e.g. `nigeria/kaduna/zaria`), level, parent |
| `calendar_area_alias` | HCM boundary code to place, per hierarchy type |
| `calendar_area_import` | Where and when a country's list was loaded (OpenStreetMap or a file) |
| `calendar_area_match` | Names and codes matched to a place (method EXACT/CLOSE/AI), and those waiting for the administrator |
| `calendar_campaign_type` | The fixed list of campaign types, their aliases and disease group |
| `calendar_user` | Partners signed in with Google: organisation, type, uses, logo |
| `calendar_subscription` | Email sign-ups for a place (verified by link; token kept as a hash) |
| `calendar_email` | The email outbox |
| `calendar_email_notice` | What each recipient was already told (recipient as a hash) |
| `calendar_audit_log` | Who changed what and when (no emails or pictures stored, only that they were set) |
| `calendar_telemetry_event` | Usage events for the summary numbers |

## 4. Sequence diagrams

### 4.1 HCM Console creates a campaign

```mermaid
sequenceDiagram
    autonumber
    actor U as HCM user
    participant HC as HCM Console
    participant C as CampaignController / ClashController
    participant CS as CampaignService
    participant CL as ClashService + MatchEngine
    participant SC as SavedClashService
    participant N as NotificationService
    participant DB as PostgreSQL

    U->>HC: fill in the campaign
    HC->>C: POST /v1/clash/_check (CampaignDetails)
    C->>CL: check(details)
    CL->>DB: candidates in the same places, close in time
    CL-->>HC: results (score, strength, suggestion), busy-area notices
    Note over HC,CL: a preview: nothing is saved
    U->>HC: create, and share to the calendar
    HC->>C: POST /v1/campaign/addToCalendar
    C->>CS: addToCalendar(details)
    CS->>CS: validate, resolve type and places
    CS->>DB: advisory lock, upsert campaign, places, audit
    CS->>CL: run(campaign)
    CL->>DB: candidates
    CL-->>CS: results
    CS->>SC: recordForCampaign(results)
    SC->>DB: save new or changed flags, close the others, history
    SC->>N: onFlags(started, rose, cleared)
    N->>DB: owner and area emails into calendar_email (outbox)
    CS-->>HC: Campaign + ClashCheck
```

`syncToCalendar` follows the same path for a change; a cancelled campaign closes its flags.

### 4.2 Partner signs in and adds a campaign on the website

```mermaid
sequenceDiagram
    autonumber
    actor P as Partner
    participant W as Calendar website
    participant G as Google
    participant A as AuthController / AuthService
    participant CS as CampaignService
    participant AM as AreaMatchService (+ AreaNameAi)
    participant DB as PostgreSQL

    P->>W: Sign in with Google
    W->>G: OAuth
    G-->>W: ID token
    W->>A: POST /v1/auth/google {idToken}
    A->>G: verify token (GoogleTokenVerifier)
    A->>DB: find or create calendar_user
    A-->>W: calendar token (HS256, 12 h) + profile
    P->>W: Add campaign (type, dates, places as names, stage)
    W->>CS: POST /v1/clash/_check, then /v1/campaign/addToCalendar (Bearer token)
    CS->>AM: names not on the list as written?
    AM->>AM: exact, close spelling, then AI if on
    AM->>DB: record CORRECTED or NEEDS_MATCHING
    CS->>DB: save as the partner's campaign (MANUAL), flags, emails
    CS-->>W: Campaign, flags, warnings ("read as ... ")
```

### 4.3 Connect DHIS2 (find, then publish)

```mermaid
sequenceDiagram
    autonumber
    actor P as Partner (signed in)
    participant W as Calendar website
    participant K as ConnectorService
    participant AD as ConnectorAddress
    participant D as DHIS2 server
    participant CS as CampaignService

    P->>W: DHIS2 address, user, password, date window
    W->>K: POST /v1/connectors/dhis2/_find
    K->>AD: https only, public address, allowed host
    K->>D: sign in (/api/me)
    K->>D: programs (/api/programs) and org units (/api/organisationUnits)
    loop each program
        K->>D: events in the window (/api/tracker/events)
        K->>K: dates from events, org units rolled up to the area level, campaign type from the name
    end
    K-->>W: one row per program: WOULD_ADD, NEEDS_TYPE, NEEDS_DATES, ALREADY_IN_CALENDAR or FAILED
    P->>W: tick programs, pick types
    W->>K: POST /v1/connectors/dhis2/_publish
    K->>CS: addToCalendar per program (source DHIS2)
    K-->>W: ADDED per program, with flags found
```

The password is used for the calls only; it is never stored or logged. A redirect is not followed.

### 4.4 Owner decides on a flag

```mermaid
sequenceDiagram
    autonumber
    actor O as Owner
    participant W as Website / HCM Console
    participant SC as SavedClashService
    participant R as ClashDecisionRules
    participant DB as PostgreSQL

    O->>W: "Suggest running together"
    W->>SC: POST /v1/clash/_decide {clashId, actingCampaignId, PROPOSE_COMBINE}
    SC->>DB: lock the flag (reads ENDED if a campaign is over)
    SC->>R: allowed from this status?
    R-->>SC: COMBINE_PROPOSED (or 409 with the reason)
    SC->>DB: update status, add history row
    SC-->>W: flag with its new status
```

### 4.5 A country's places at start

```mermaid
sequenceDiagram
    autonumber
    participant L as CountryAreaLoader
    participant O as OsmImportService
    participant OV as Overpass API
    participant DB as PostgreSQL

    Note over L: after start, in the background
    loop each country in CALENDAR_COUNTRIES
        L->>DB: has places already?
        alt yes
            L->>L: skip
        else no
            L->>O: fetch(country, levels)
            O->>OV: admin boundaries per level (retries when busy)
            OV-->>O: names and parents
            O->>DB: calendar_area rows, calendar_area_import
        end
    end
```

If Overpass is busy the country stays without places; an administrator can call `POST /v1/areas/_fetchOsm` later.

### 4.6 Email outbox

```mermaid
sequenceDiagram
    autonumber
    participant N as NotificationService
    participant OB as EmailOutbox
    participant DB as PostgreSQL
    participant ES as EmailSender (every 15 s)
    participant M as SMTP server

    N->>DB: already told? (calendar_email_notice)
    N->>OB: write(kind, to, subject, body, .ics)
    OB->>DB: calendar_email PENDING (SKIPPED when mail is off)
    ES->>DB: due PENDING rows
    ES->>M: send
    alt sent
        ES->>DB: SENT
    else error
        ES->>DB: PENDING again later (1, 2, 4... min), FAILED after the last try
    end
```

### 4.7 Re-check on demand

```mermaid
sequenceDiagram
    autonumber
    actor A as Administrator
    participant RC as RecheckService
    participant PR as PlaceResolver
    participant CL as ClashService
    participant SC as SavedClashService
    participant DB as PostgreSQL

    A->>RC: POST /v1/clash/_recheck (X-Admin-Key)
    loop each planned or active campaign
        RC->>PR: saved places still on the list? find moved ones again by name
        alt a place cannot be found
            RC->>RC: keep its places and flags as saved
        else
            RC->>DB: save places (audit notes a change)
            RC->>CL: run(campaign)
            RC->>SC: recordForCampaign(results)
        end
    end
    RC-->>A: campaigns checked, flags found, flags closed, failures
```
