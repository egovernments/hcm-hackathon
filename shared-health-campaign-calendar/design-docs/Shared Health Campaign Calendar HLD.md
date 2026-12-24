# Shared Health Campaign Calendar: high-level design (HLD)

## Overview

The Shared Health Campaign Calendar is one neutral calendar of health campaigns per country and area. Partners publish their campaigns to it, and the system flags campaigns that overlap in the same places and dates, so partners can coordinate instead of clashing. It is a companion to the DIGIT Health Campaign Management (HCM) Console.

**Problem.** Several organisations often run campaigns (polio, malaria, nets, vaccination) in the same districts in the same weeks. Nobody sees the full picture, so communities, health workers and supplies are stretched, and partners find out too late.

**Who uses it**

| User | What they do | Sign-in |
| --- | --- | --- |
| Public visitor (ministry staff, partners, anyone) | Browses campaigns by country, disease, type and date; opens one campaign; adds it to their own calendar (.ics) | None |
| Follower | Asks for emails about campaigns in an area, confirmed by an email link | None |
| Partner organisation | Starts adding a campaign before signing in (date, disease, length), sets up a profile, adds campaigns by hand or from a platform such as DHIS2, checks overlaps before publishing, writes to the owner of an overlapping campaign, edits or removes its own campaigns | Google, from the details step on |
| HCM programme team | Campaigns created in DIGIT HCM reach the calendar from HCM | DIGIT |
| Anyone | Asks the Kalenda assistant questions about campaigns in plain language | None |

**Scope of this document.** This is the high-level design (HLD), for everyone on the project and for reviewers. It explains what the system is for, its parts and how they connect, the main journeys, the data, deployment, quality targets and risks. It covers the public website and partner console (frontend), the calendar service and database (backend), the Kalenda assistant (chatbot), the HCM Console share step and the shared master data. Modules, routes, endpoints, tables, the overlap score and step-by-step flows are in the separate [low-level design (LLD)](Shared%20Health%20Campaign%20Calendar%20LLD.md).

## Goals, non-goals and assumptions

The system succeeds when a partner can see every campaign planned in their area and learn about an overlap before they publish, not after.

**Goals**

1. One public calendar of health campaigns, by country and area, with no sign-in to view.
2. Flag overlaps (shared areas and overlapping dates) before a campaign is published, show saved overlaps on the calendar, and let a partner write to the other campaign’s owner without seeing their address.
3. Make publishing easy: a guided form whose first questions (date, disease, length) come before sign-in, a connected platform (DHIS2), HCM, or a .csv or .xlsx file sent to the service.
4. Let people follow an area by email and add a campaign to their own calendar (.ics).
5. Answer questions in plain language through the Kalenda assistant.
6. Work on phones, meet accessibility basics (keyboard, screen readers), and offer English, French, Portuguese and Swahili.
7. Build on DIGIT: DIGIT UI components, master data kept and served the DIGIT MDMS way, HCM boundaries.
8. Measure use with Google Analytics and the project’s own telemetry.

**Non-goals**

- Planning or running campaigns. Microplans, registration, delivery and stock stay in HCM and the partners’ own tools.
- Resolving overlaps automatically. The system informs and suggests; partners decide.
- Holding data about people reached by campaigns. Only campaign-level facts are stored.

**Assumptions**

- A Google account identifies a partner user; the organisation name is self-declared at sign-up.
- Areas are named as paths (Country / Region / District) or as HCM boundary codes.
- Dates are whole days. They travel as epoch milliseconds, and the console sends midday UTC so no time zone shifts a day.
- French, Portuguese and Swahili text are machine drafts until native speakers review them.

## System context and architecture

The calendar service is the single source of truth: the website and the HCM Console write to it, Kalenda only reads it, and all traffic enters through one nginx edge.

```mermaid
flowchart TB
    subgraph clients["Clients"]
        web["Calendar website<br/>Public calendar and partner console<br/>React 19, DIGIT UI"]
        hcm["HCM Console<br/>Asks to share a new campaign<br/>Sends its later edits<br/>DIGIT micro-UI, React 19"]
        chat["Kalenda chat<br/>Web component on every page of the website<br/>Streams each answer"]
    end
    edge["Edge: console nginx<br/>/shared-calendar · /console · /campaign-calendar · /kalenda"]
    svc["Calendar service<br/>Java 17, Spring Boot 3.2: the source of truth<br/>Campaigns, areas, overlap engine, flags, decisions<br/>Google sign-in, .ics feeds, emails and partner messages, file import, DHIS2"]
    kal["Kalenda assistant<br/>Node 24, Express 5<br/>Claude with 16 read-only look-up tools<br/>Checks every figure before showing it"]
    pg[("PostgreSQL<br/>20 tables, Flyway")]
    sqlite[("SQLite<br/>Questions, usage")]
    subgraph ext["External services"]
        google["Google<br/>Sign-in and token keys"]
        claude["Anthropic Claude<br/>Kalenda answers, place names"]
        smtp["SMTP email<br/>Links, alerts, reminders"]
        dhis2["DHIS2<br/>Programmes to publish (read)"]
        osm["OpenStreetMap<br/>Area lists when no HCM file"]
        ga["Google Analytics<br/>GA4 and Tag Manager"]
    end
    web --> edge
    hcm --> edge
    chat --> edge
    edge -- "/campaign-calendar" --> svc
    edge -- "/kalenda" --> kal
    kal -- "reads" --> svc
    svc --> pg
    kal --> sqlite
    svc -- "keys, AI, email, DHIS2, OSM" --> ext
    kal -- "Claude, email" --> ext
    web -. "sign-in, analytics" .-> google
    web -.-> ga
```

The browser also goes straight to Google to sign in and sends analytics to Google Analytics; the website’s first-party telemetry goes to Kalenda’s usage service through the edge.

## Building blocks

The calendar service owns every campaign, area, overlap and rule; the website, the HCM Console and Kalenda are clients of it, and none of them keeps its own copy of the truth.

| Block | Responsibility | Technology | Code | Lead |
| --- | --- | --- | --- | --- |
| Calendar website: public pages | Globe, calendars by country, campaign details, follow by email, .ics links | React 19, DIGIT UI components | `frontend/` | Swathi |
| Calendar website: partner console | Add Campaign (first questions before sign-in), Google sign-in, setup, add (form, DHIS2), overlaps and messages to other teams, edit, remove, change log | Same app, separate chunks | `frontend/src/features/console` | Swathi |
| HCM Console share step | Asks “share on the shared calendar?” when a campaign is created in HCM, then sends it; sends every later edit or cancel of a shared campaign | DIGIT micro-UI (campaign-manager module) | `DIGIT-Frontend/.../campaignCalendar.js` | Swathi |
| Calendar service | Campaigns, areas, overlap engine, flags and decisions, .ics feeds, emails, partner messages, file import, DHIS2 connector, sign-in, audit | Java 17, Spring Boot 3.2, JdbcTemplate, Flyway | `Backend/campaign-calendar-service` | Ritik |
| Calendar database | All service data, and the master lists kept the DIGIT MDMS way | PostgreSQL (16 on the sandbox, 15 in local Docker) | `shared_calendar_db` on the organisers’ permanent `teamdb` server | Ritik |
| Kalenda assistant | Answers questions, usage dashboard, website telemetry counts | Node 24, Express 5, Claude, SQLite | `assistant/` | Shivam |
| Master data | Countries, campaign types, diseases, languages, platforms, stages, organisation types, the countries shown | MDMS-shaped JSON with schemas; the same lists are kept the DIGIT MDMS way in the calendar database and served by the calendar service | `master-data/` | Swathi |
| Edge (console nginx) | One public entry; routes paths to the website, HCM Console, service and assistant | nginx | `console/` | Team |

**External services**

| Service | Used for | Used by |
| --- | --- | --- |
| Google | Partner sign-in (OpenID Connect) and token keys | Website, calendar service |
| Anthropic Claude | Kalenda answers; optional matching of place names written differently | Assistant, calendar service |
| SMTP email | Confirmation links, overlap alerts, reminders, partners’ messages to campaign owners, Kalenda’s “reach out” messages | Calendar service, assistant |
| DHIS2 instances | Reading programmes to publish (read only; credentials not stored) | Calendar service |
| OpenStreetMap Overpass | Building a country’s area list when no HCM boundary file is loaded | Calendar service |
| Google Analytics, Tag Manager | Product analytics | Website |

HCM is not a connector: the HCM Console pushes campaigns into the calendar service. The calendar service calls no DIGIT backend service (MDMS, boundary, localization, user): it keeps its master lists the DIGIT MDMS way in its own database and answers MDMS-style searches itself, and HCM boundaries arrive as an uploaded boundary export.

## Frontend overview

The frontend is two pieces of DIGIT-based React 19 code: the calendar website, which holds both the public pages and the partner console, and a share step added to the team’s HCM Console.

| Part | What people do there | Sign-in |
| --- | --- | --- |
| Public pages | Pick a country on the globe or from a list; see its campaigns by year, month, week or day; filter by country, state or region and district (for one country), disease, campaign type, organisation and platform; open a campaign; add it to their own calendar; follow an area by email; start adding a campaign (date, disease and type, length) before signing in; ask Kalenda on any page | None |
| Partner console | Sign in with Google and set up a profile, with a logo the service keeps and shows with their campaigns; see overlaps with their campaigns and what others plan on the same days; finish a campaign started before sign-in, or add one by form (with an optional campaign name) or from DHIS2, with the overlap check and the nearest free dates before publishing; write to the owner of an overlapping campaign; see their campaigns as cards and open one on the calendar; edit or remove them with a reason; read the change log | Google |
| HCM Console share step | When creating a campaign in HCM, choose whether to share it on the calendar; a shared campaign’s later edits and its cancel follow by themselves; try again if a call fails | DIGIT (HCM) |

**Design decisions**

- **One app, loaded in parts.** Each page is its own download, so public visitors never load the console’s code.
- **DIGIT UI components throughout.** Buttons, dropdowns, pop-ups, steppers, toasts and alerts come from DIGIT ui-components. The app’s own styles only lay them out and never restyle them, and the screens follow the design prototype.
- **One way to the backend.** A single client calls the calendar service over HTTP. Server data is cached in the browser for 60 seconds and refreshed after every change, so screens update without a reload. It does not use DIGIT’s request helper, because the calendar has its own sign-in.
- **Only the calendar’s token is kept.** After Google sign-in the website keeps the calendar’s own token for the browser tab’s session and never stores Google’s. A rejected token signs the partner out and returns them to sign-in.
- **The first questions come before sign-in.** Add Campaign asks when the campaign starts, its disease and type, and how many days it runs before anyone signs in. The answers wait in the browser tab until the campaign is published, the partner backs out or the tab closes; nothing about the campaign is sent before Publish.
- **Kalenda on every page.** The chat is mounted once in the page frame, public and console alike, and moves up so it never covers a page’s own Back and Continue buttons.
- **Text and lists ship with the app.** English, French, Portuguese and Swahili are bundled and switch without a reload; nothing is read from DIGIT’s localization service. Countries, campaign types, diseases, stages and other lists are read from the calendar service once at start (`POST /v1/mdms/_search`, 4 seconds at most); any list it cannot give comes from the master-data files bundled at build time.
- **Analytics always on, nothing personal.** Google Analytics 4 and Tag Manager, plus first-party events sent to Kalenda’s usage service. Events are filtered so no email or user id leaves the browser.
- **One build for every environment.** Addresses and keys are read at load time from globalConfigs.js.
- **The HCM save comes first.** The share step runs after HCM has saved the campaign, and again after each later save of a shared campaign. A calendar failure never blocks or undoes that save, and only campaign facts are sent, never the user’s name, phone or email.

Modules, routes, screens, caching and the share step’s payload are in the [LLD](Shared%20Health%20Campaign%20Calendar%20LLD.md).

## Backend overview

The backend is one Spring Boot service, the calendar service, over one PostgreSQL database. It owns every campaign, area, overlap flag and rule, and it is the only part that writes them.

| Capability | What it does |
| --- | --- |
| Campaigns | Adds, updates, removes and searches campaigns from the console, files, DHIS2 and HCM. A campaign is identified by its source system and its id there, so sending it again updates it. Every change is audited with who made it and why. A partner says whether the dates are still being planned or confirmed; HCM campaigns count as confirmed. A campaign pulled in from DHIS2 is shown as run by DHIS2, not by the partner who pulled it in. |
| Overlap check | Compares a campaign with others in the same places within 14 days and scores place (against the smaller campaign’s areas), dates and type out of 100: flagged from 60, strong from 80. Two campaigns that are both confirmed, or both running, are not flagged when they share no day. Rounds of one series (the same series id from the same source, on different days) are not compared; who runs a campaign and its name play no part, so two campaigns of one organisation are compared like any others. Runs as a preview before publishing, on every save, and when an admin runs a re-check. |
| Overlap decisions | Partners mark a flag as a real clash, propose to combine, or accept or decline a proposal. |
| Messages between teams | A signed-in partner writes to the owner of a campaign their check found, after agreeing to share their campaign and their name and email. The service works the overlap out again, emails the owner with the partner as the address to reply to, and never gives out the owner’s address. One message per campaign a day, and 10 a day per partner. |
| Areas | Keeps each country’s place tree, loaded from an HCM boundary export or from OpenStreetMap; India, Nigeria and Sierra Leone are on by default. Place names are matched exactly, then closely, then optionally by Claude; the rest wait for an admin. |
| Calendar files | .ics feeds for one campaign, an area or a search, for Google, Outlook or phone calendars. |
| Email | Confirms followers and sends overlap alerts (each campaign’s best match only), new campaigns in followed areas, reminders and partners’ messages, through an outbox with retries. |
| Partners | Google sign-in, the calendar’s own 12-hour token, the profile and the organisation logo, shown with their campaigns. A partner changes only the campaigns they added. |
| Rules and reference data | Per-country overlap settings and campaign types, changed only with the admin key. |
| Records | A searchable change log and service-side usage counts. |

**API.** 49 endpoints under /campaign-calendar, in DIGIT style: POST with a JSON body for searches and changes, with DIGIT’s RequestInfo accepted. They group into campaigns, overlaps (with messages to owners), calendar files, areas, partners and sign-in, connectors, settings and campaign types, subscriptions and email, telemetry, audit, master lists, and health.

| Caller | Can |
| --- | --- |
| Anyone | Read campaigns, overlaps, areas, settings, change logs and calendar files; check planned dates; follow an area |
| Partner (calendar token) | Add, import, edit and remove their own campaigns; decide on overlaps with them; write to the owner of an overlapping campaign; manage their profile |
| HCM Console | Add and sync HCM campaigns, today without a token (see Risks) |
| Admin (X-Admin-Key) | Load area lists, review place names, change settings and campaign types, run a re-check, send emails |

**How a save works.** One transaction matches the campaign’s places to the area list, takes a database lock so two saves never miss each other, saves the campaign, writes the audit entry, runs the overlap check and records the flags, and queues emails. A failed email never fails the save.

**Background jobs.** Reminders (07:00), the email sender (every 15 seconds), email clean-up (03:15), and area loading from OpenStreetMap at start. There is no timed re-check: an admin runs one when needed, for example after loading a new area list, and a flag whose campaign is over reads as ended without one.

**Integrations.** Google (token keys); DHIS2 (read only, HTTPS only, private addresses blocked, credentials never stored, programmes the user may not read skipped); OpenStreetMap Overpass; SMTP; and Anthropic Claude, optional, only to match place names written differently; nothing it writes is shown to people. The service calls no DIGIT backend service.

Packages, endpoints, tables, the score formula and the jobs’ settings are in the [LLD](Shared%20Health%20Campaign%20Calendar%20LLD.md).

## Chatbot overview

Kalenda is a separate Node service that answers questions about the calendar in plain language, using Claude. It only reads, and it checks every number and date in an answer against the calendar’s data before the person sees it.

**How it answers**

1. **A local copy.** Kalenda copies campaigns, areas and flags from the calendar service into its own SQLite file every 15 minutes, and refreshes the copy when a question arrives and the copy is more than 10 seconds old.
2. **The question arrives** from the Kalenda button on the website, at most 600 characters. Abusive text gets a fixed reply and goes no further. Names, emails, phone numbers and ID numbers are removed before anything is sent to Claude or saved.
3. **Claude looks things up.** Claude (Haiku by default) uses 16 read-only look-ups: campaigns, overlaps and their details, date checks and free days, free and busy places, what’s on, what changed, organisations, one campaign’s details and history, the overlap rules, calendar files and help. When planned dates meet a round of a medicine given in rounds, such as SMC, the date check also shows which later rounds would start later; it never says a round must wait.
4. **The answer is checked.** It streams back as it is written. A checker compares each figure and date with the look-ups, asks for one rewrite, and drops sentences that still do not match.

**Safety and cost**

| Concern | Design |
| --- | --- |
| Read only | Cannot change the calendar; asked to change a campaign, it gives the steps from its help; requests to hide or invent campaigns, and instructions hidden in data, are refused |
| Scope | No medical advice; nothing on coverage, staff or budgets; never decides which team should move |
| Messages | Can draft a message to another team; the person sends it |
| Cost | Daily spend and question caps (100 cents and 1,000 questions by default) and 60 questions a minute per address; past a cap, simple rule-based answers |
| Time | At most 7 look-up rounds and 40 seconds a question |
| Fallback | Rule-based answers when there is no key or Claude fails |
| Privacy | Questions kept without personal details for 90 days; website usage kept as daily counts only, with no times, IP addresses or visitor ids |

**Languages.** Kalenda replies in the language and script of the question. Its own screen text is in English, Hindi, French, Portuguese, Swahili, Arabic and Spanish, and it offers voice input and read-aloud. Voice input waits 15 seconds for the first words and ends after 4 seconds of quiet, 90 seconds at most.

**On the website.** The website loads Kalenda’s web component from ASSISTANT\_URL once for every page, public and console; shows the button only once Kalenda answers its health check, and lifts it above a page’s own Back and Continue buttons; and tells it which place is on screen, so “here” means that place. Kalenda also hosts the usage dashboard, behind an access key, and receives the website’s first-party telemetry.

**Data source.** Normally the calendar service. It can instead read a search endpoint or HCM directly, one source at a time.

The tools, rules, API, storage tables and limits are in the [LLD](Shared%20Health%20Campaign%20Calendar%20LLD.md).

## Key user journeys

Nine journeys cover the product; the publish journey carries the core value, because the overlap check runs before anything is saved.

**1. Browse the calendar (public)**

1. Open the home page and pick a country on the globe, or choose all countries.
2. Switch between year, month, week and day views; filter by state or region and district (when one country is shown), disease, campaign type, organisation and platform.
3. Hover a campaign for a summary; open it for details: dates, areas, organisation, overlaps.
4. Add it to a personal calendar (.ics file) or copy its link (`/campaigns/:id`).

**2. Follow an area (public)**

1. Enter an email address and an area (for example Nigeria / Plateau).
2. The service emails a confirmation link; nothing else is sent until it is used.
3. After confirming, the person gets emails about campaigns in that area.

**3. Partner sign-up (six steps)**

1. Continue with Google (step 1), from Sign in or after the first questions of Add Campaign. Google returns to `/sign-in` with an ID token; the service exchanges it for its own token.
2. A first-time partner then sets language, name, organisation, country and an optional logo (steps 2 to 6).
3. The console home opens, showing overlaps with the partner’s campaigns and campaigns others added on the same days. A partner who started a campaign before signing in goes back to it instead.

**4. Publish a campaign by form**

1. Choose Add Campaign to Calendar. Before any sign-in: choose a new or an ongoing campaign and its start date, then the disease and type as cards, then how many days it runs, which gives the end date.
2. Sign in with Google; a first-time partner also sets up a profile. The answers wait in the browser tab.
3. Give a few more details: country and areas from the country’s boundary list, stage, and an optional name and events. Publish runs the overlap check. No overlap: the campaign is added at once.
4. Overlaps found: a popup compares the partner’s campaign with each overlapping one (campaign, disease, dates, boundaries), shows the match and what to do, opens the other campaign with its logo and all its boundaries, and can look up the nearest dates with no overlap.
5. The partner goes back to edit, writes to the other team (journey 5), or adds the campaign anyway. Either way, they decide.

```mermaid
flowchart LR
    first["First questions<br/>date, disease and type, length"] --> signin["Sign in with Google<br/>answers kept in the tab"]
    signin --> more["A few more details<br/>where, stage, name, events"]
    more --> pub["Publish"]
    pub --> check{"Overlap check<br/>finds any?"}
    check -- "no" --> added["Added to the calendar"]
    check -- "yes" --> popup["Overlap popup<br/>side-by-side comparison,<br/>what to do"]
    popup -- "Edit my campaign" --> more
    popup -- "Find Free Dates, pick one" --> more
    popup -- "Send a Message" --> msg["Message to the other team"]
    msg -- "Add My Campaign" --> added
    popup -- "Skip and Add My Campaign" --> added
```

**5. Write to the other team**

1. In the overlap popup, choose Send a Message. It is offered only when the other campaign’s owner can be reached.
2. Write a request or idea, if wanted, and tick both agreements: to share the campaign’s details, and to share name and email.
3. The service checks the overlap again and emails the owner, with the partner as the address to reply to. The partner never sees the owner’s address.
4. Message Sent opens; the partner can then add their campaign.

**6. Publish from a file (through the service)**

1. Download the template and fill it.
2. Send the .csv or .xlsx to the service. The website does not offer the upload for now.
3. The service validates every row and reports problems without saving; import adds the valid rows and reports added, already in the calendar, and failed.

**7. Publish from a platform (DHIS2)**

1. Connect with the platform address and a username and password, or a token.
2. Find the programmes in a date range; nothing is saved.
3. Map each programme to a campaign type, name and dates, then publish.

**8. Edit or remove a campaign**

1. From My campaigns (cards by default, or a list), choose Edit or Remove and give a reason. A card opens the campaign on the calendar.
2. Edit sends the whole campaign again with the reason; Remove takes it off the calendar.
3. Every change and its reason appear in the change log.

**9. Ask Kalenda**

1. Open the assistant from any page and ask a question in plain language, for example which campaigns overlap next month.
2. Kalenda answers in the question’s language from the calendar’s data, and can draft a message to the other team for the partner to send.

## Data model overview

A campaign is identified by its source system and its id in that system, so the same campaign sent twice updates one record instead of creating two. An overlap flag always joins exactly two campaigns.

| Entity | What it holds | Linked to |
| --- | --- | --- |
| Campaign | Name, type, organisation, start and end day, stage, status, source system and external id, plan link, activities, tags, country | Areas, flags, the partner who added it |
| Area | One place in a country’s tree, keyed by its normalised name path (Country / Region / District), with its level | Parent area; campaigns; HCM boundary codes as aliases |
| Overlap flag | Two campaigns, shared areas, overlapping or gap days, score, strength, status, reason | Two campaigns; its history of steps and decisions |
| Overlap settings | Per country: the level compared (default District), window days (14), flag and strong cut-offs (60, 80), weights (40, 30, 30) | Country |
| Campaign type | Code, name, aliases, disease | Campaigns |
| Partner user | Google subject, email, name, organisation, organisation type, uses, logo | Campaigns they added |
| Subscription | Email, place, whether confirmed | Area |
| Email outbox | Every email to send, its status and retries; for a partner’s message, the address to reply to | Subscriptions, flags, campaigns, partners |
| Audit entry | Who changed what in which record, and when | Any record |

```mermaid
erDiagram
    CAMPAIGN }o--o{ AREA : "runs in"
    AREA ||--o{ AREA : "parent of"
    CAMPAIGN ||--o{ OVERLAP_FLAG : "one of the two in"
    OVERLAP_FLAG ||--o{ FLAG_HISTORY : "steps and decisions"
    CAMPAIGN_TYPE ||--o{ CAMPAIGN : "classifies"
    PARTNER_USER ||--o{ CAMPAIGN : "added"
    SUBSCRIPTION }o--|| AREA : "follows"
    EMAIL_OUTBOX }o--o| SUBSCRIPTION : "confirms, alerts"
    EMAIL_OUTBOX }o--o| OVERLAP_FLAG : "alerts owners"
    PARTNER_USER ||--o{ EMAIL_OUTBOX : "messages another campaign's owner"
```

**Master data (in `master-data/` and in the calendar database)**

| List | Records | Examples |
| --- | --- | --- |
| Countries | 177 | ISO alpha-3 codes |
| Campaign types | 14 | SMC, bed nets, IRS, polio, measles-rubella, vitamin A, deworming |
| Campaign statuses | 6 | Draft, planned, active, completed, cancelled, failed |
| Platforms | 7 (6 offered) | HCM, DHIS2, CommCare, Reveal, other, paper; spreadsheet is switched off, so a campaign from a file shows as another platform |
| Disease groups | 6 | Polio, measles-rubella, malaria, NTD, vitamin A, other; with colours and icons |
| Stages, organisation types, partner uses | 4, 6, 4 | Planned, confirmed, ongoing, completed; NGO, government, UN agency; add, follow, see, plan |
| Languages | 4 | en, fr, pt, sw |
| Countries shown | 3 | IN, NG, SL (India, Nigeria, Sierra Leone) |

The same lists are kept the DIGIT MDMS way in the calendar database: one schema per list, one record per row, module `campaign-calendar`, tenant `kb`. The website reads them from the service when it starts and uses the bundled files for any list it cannot get; the service reads the countries shown from them, else its `CALENDAR_COUNTRIES` setting. A change to a list goes into both the file and a new migration.

Area lists are not master data: the calendar service holds them, loaded from an HCM boundary export or from OpenStreetMap.

## Deployment and configuration

Three containers run on the HCM hackathon sandbox under the team handle `exceptionhandlers`, and the calendar’s data is on the organisers’ permanent database server, `teamdb`. The nginx container is the single public entry for the website, the HCM Console and the assistant. Public addresses follow `https://<service>-exceptionhandlers.hack.digit.org`.

### Services

| Service | Built from | Runs | Serves |
| --- | --- | --- | --- |
| `console` | `console/` (nginx mainline-alpine) | Two static builds plus a reverse proxy | `/console/`, `/shared-calendar/`, `/kalenda/`, `/kalenda/dashboard/` |
| `calendar` | `Backend/campaign-calendar-service` | Java 17, Spring Boot | `/campaign-calendar/`, health at `/actuator/health` |
| `assistant` | `assistant/` (node 24-alpine) | Node, Express 5, SQLite | `/assistant/`, with the usage page at `/assistant/usage/` (`/usage/` redirects there) |
| `teamdb` | Set up by the organisers | PostgreSQL 16 on a permanent 5 GB disk | Database `shared_calendar_db`: the calendar service’s data |

### Request routing (console nginx)

| Path | Goes to |
| --- | --- |
| `/shared-calendar/` | The calendar website build |
| `/console/` | The team’s HCM Console build (React 19), with the “share on the shared calendar” step |
| `/campaign-calendar/` | Calendar service |
| `/kalenda/` | Assistant `/assistant/`, buffering off for streaming |
| `/kalenda/dashboard/` | Assistant `/assistant/usage/` |
| Everything else | Sandbox HCM services |

```mermaid
flowchart LR
    browser["Browser"] --> nginx["console (nginx)<br/>the one public entry"]
    nginx -- "/shared-calendar/" --> site["Calendar website build"]
    nginx -- "/console/" --> hcmc["HCM Console build<br/>with the share step"]
    nginx -- "/campaign-calendar/" --> cal["calendar<br/>Spring Boot service"]
    nginx -- "/kalenda/" --> asst["assistant<br/>/assistant/"]
    nginx -- "/kalenda/dashboard/" --> usage["assistant<br/>/assistant/usage/"]
    nginx -- "everything else" --> sbx["Sandbox HCM services"]
    cal --> db[("teamdb<br/>shared_calendar_db")]
```

### Build and release

1. `console/build.sh` builds the HCM Console; `console/build-shared-calendar.sh` builds the website with `PUBLIC_PATH=/shared-calendar/`, drops source maps and swaps in the sandbox `globalConfigs.js`.
2. `./deploy.sh <dir> <name>` connects to the sandbox and runs `hack-deploy`, which builds the folder’s Dockerfile on the server from the pushed branch (`--local` sends the working copy; the console always needs it).
3. Release order: `calendar`, `assistant`, `console` (`teamdb` is always there). nginx resolves service names once at start, so it goes last.
4. Each service gets 1 CPU and 1 GiB by default, inside a team quota of 8 CPU, 16 GiB and 20 containers.

### Configuration and secrets

- **Website:** `globalConfigs.js` at runtime. Sandbox values: `CALENDAR_API_URL` `/campaign-calendar`, `ASSISTANT_URL` `/kalenda`, `TELEMETRY_BACKEND_URL` `/kalenda/dashboard/v1/website`, `HCM_CONSOLE_URL` `/console`.
- **Services:** each has a git-ignored `.env.sandbox`. `./deploy.sh secrets` copies it to the server, and `hack-deploy` stores it as a Kubernetes secret. Platform variables (`PORT`, `HCM_URL`, `DATABASE_URL`) always win.
- **Secret names only:** calendar service DB password, `CALENDAR_ADMIN_KEY`, `CALENDAR_AUTH_TOKEN_SECRET`, `CALENDAR_MAIL_TOKEN_SECRET`, `MAIL_*`; assistant `ANTHROPIC_API_KEY`, `USAGE_KEY`, `ASSISTANT_API_KEY`, `MAIL_*`. The Google client id is public.
- **Google sign-in:** each site’s `/sign-in` address must be listed as an authorised redirect URI on the Google OAuth client.

### Environments

| Environment | Website address | Data |
| --- | --- | --- |
| Local | `http://localhost:3000/calendar/`, proxying `/campaign-calendar` to a running service | Local service or sample mode |
| Sandbox | `https://console-exceptionhandlers.hack.digit.org/shared-calendar/` | The calendar’s data is in `shared_calendar_db` on `teamdb` and survives restarts and redeploys; the demo seed is a Flyway migration, so it is added once. Kalenda’s history is lost on redeploy |

There is no Helm chart; `health-campaign-devops` has nothing for this project.

**Licence.** The calendar (backend, website and chatbot) is open source under the MIT licence, in `shared-health-campaign-calendar/LICENSE`. Place names loaded from OpenStreetMap stay under the Open Database Licence (ODbL).

## Quality attributes

Reading is open to everyone; every write needs a signed-in partner, and no personal data beyond a partner’s account and a follower’s email is kept.

| Attribute | Design decision |
| --- | --- |
| Security | Google sign-in; the service checks Google’s ID token and issues its own bearer token. Reads are public; partner changes need the token, and a partner changes only their own campaigns. Calls from the HCM Console are not yet checked. A partner’s message goes only to a campaign the service itself finds overlapping, at most one per campaign a day and 10 a day. Secrets live in `.env` files and deployment secrets, never in the repository. |
| Privacy | Only campaign-level facts are stored, never data about people reached. Following an area needs email confirmation first. Telemetry drops anything that looks like an email and sends no user id. A partner’s organisation logo (512 KB at most) is stored by the service and shown to everyone with their campaigns. A message to another team is sent only after the partner agrees to share their campaign and their name and email; the owner’s address is never shown, and the owner answers by replying, if they choose. A campaign started before sign-in stays in the browser tab until Publish. In the service’s usage summary a count from 1 to 4 is left out and named in `suppressed` (`CALENDAR_TELEMETRY_MIN_COUNT`, default 5). |
| Accessibility | Every control is reachable by keyboard and named for screen readers. Dialogs carry their role and title, and errors use alert roles and move focus to the field. Layouts work down to 320 px wide, and buttons shrink instead of cutting their label. |
| Localization | English, French, Portuguese and Swahili, all bundled with the app. Content names (countries, campaign types) come from master data. |
| Performance | Public and console code load as separate chunks, and each language is its own chunk. Server data is cached for 60 s. The campaign search is paged at 200 rows. |
| Observability | GA4 (`G-H62L9W4QK7`) through Tag Manager (`GTM-W8NM265Q`) for product analytics, reported on a [Looker Studio dashboard](https://datastudio.google.com/reporting/29806636-4357-41df-96b0-4cfe18615645/page/hz0FG); a first-party telemetry sink; service logs. |
| Portability | One frontend build serves every environment through runtime configuration. The service runs in Docker. |

## Testing and release approach

Each part is tested on its own, mostly with unit and screen tests. The main gap is the calendar service’s SQL, which only the Postman run against a live service exercises. Send a Message needs a signed-in partner, so it is not in the Postman collection; it was run once against a local service on 24 Dec 2026.

| Part | Tests | Run in CI |
| --- | --- | --- |
| Website | Jest and Testing Library: 75 suites, 676 tests at commit 4ed24319 on 24 Dec 2026; lint; production build; checks that every language has the same keys and that master data matches its schemas | Yes |
| HCM share step | Jest: 5 files, 69 tests (building the record, 409 to sync, retry, sending edits, pop-ups, translations); lint | Yes |
| Calendar service | JUnit 5: 392 test methods in 67 classes (399 runs), no database; a Postman collection of 128 requests (283 checks) against a running service | Unit tests yes; Postman no |
| Kalenda | node:test with a Claude stand-in, 15 test files (132 tests); 29 real-Claude evaluation cases with a spend cap | Unit tests yes; evaluations no |
| Deploy scripts | 2 shell tests of the build and deploy scripts | No |

Two CI workflows run on pushes to exception-handlers and exception-handlers-\* branches and on pull requests into exception-handlers. The shared-calendar workflow checks the calendar service, the HCM share step and Kalenda, and scans for committed keys (gitleaks) and for vulnerable libraries (osv-scanner). The calendar frontend workflow runs the website's lint, tests and production build when the website or its master data changes.

**Release path**

1. Changes reach the team branch, exception-handlers, by pull request, and CI runs on the way.
2. ./deploy.sh deploys each part to the sandbox in order: calendar, assistant, console.
3. After a deploy, the service’s and Kalenda’s health checks confirm they are up. Flyway adds any new migration on start; the demo seed is added once, and the data stays in `teamdb`.

## Risks, gaps and next steps

The risk that blocks real use is unchecked calls from the HCM Console. The calendar’s data is now on a permanent database, but Kalenda’s file is still lost on each redeploy; the rest are smaller fixes or missing features.

### Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| HCM Console calls are not authenticated (`addToCalendar` and `syncToCalendar` accept calls without a token; DIGIT tokens are ignored) | Anyone who can reach the service could add or change HCM campaigns | Check a DIGIT token or a shared service key on HCM calls |
| Kalenda has no persistent disk on the sandbox (the calendar’s data is on the permanent `teamdb`) | Kalenda’s question log and usage counts are lost on every redeploy | A persistent volume for Kalenda, and database backups, before real use |
| Area lists are incomplete; the design doc rates this the biggest risk | Places that do not match cannot be compared, so overlaps are missed | Load HCM boundary exports; use OpenStreetMap for the rest; work through the match-review queue |
| CORS defaults to `*` and the service has no general rate limit | Open to scripted abuse | Set `CALENDAR_CORS_ORIGINS`; rate-limit at the edge |
| `CALENDAR_AUTH_TOKEN_SECRET` unset | Every restart signs all partners out | Set it in every environment |
| Messages between partners used to send unwanted email | Owners get mail they did not ask for | Only to a campaign that really overlaps, one per campaign a day and 10 a day per partner, and every message carries a link that stops emails about that campaign |
| Re-check guard is in-process only | Two instances could re-check at once | Run one instance, or take a database lock |
| French, Portuguese and Swahili are machine drafts | Wrong or awkward text for users | Review by native speakers |

### Known gaps

- CommCare and Reveal connectors are listed but not built; DHIS2 programmes are not re-synced after publishing.
- Some screens still use native dialogs and custom radio tiles where DIGIT PopUp and RadioButtons could fit.
- The overlap popup now follows the design prototype, Send a Message included. Two small differences remain: its Match tags keep DIGIT’s padding, and DIGIT’s dividers show when its content scrolls.
- Future scope: accept campaign data from other organisations in the format they already use, and convert it into the calendar’s format on our side. That is why the website does not offer a CSV or Excel upload today: a fixed template would make every organisation reshape its data to fit us first. For now, partners add campaigns through the form or from DHIS2. The upload screen is kept in the code, unused, and the service still imports files.
- The longer listening wait of Kalenda’s voice input has not been tried with a real voice yet.
- Kalenda’s usage page shows a count the service hides (1 to 4) as 0, not as “fewer than 5”.
- HCM changes reach the calendar only when they are made in HCM Console. When new dates for a district also move the campaign’s own dates, the calendar can get the old campaign dates if HCM has not finished saving them when HCM Console reads the campaign.
- The district filter, the campaign name and free dates go beyond the prototype and are waiting for design sign-off.

### Open questions

- [ ] How should the HCM Console prove who it is: a DIGIT token or a shared service key?
- [ ] Which countries’ area lists must be loaded before launch, and from which source?
- [ ] Who holds the admin key, and who reviews unmatched place names?
- [ ] Where will production run, with what database, backups and email sender?
- [ ] Should the design prototype take up the district filter, the campaign name and free dates, or should the website drop them?

## Glossary

| Term | Meaning |
| --- | --- |
| Overlap, flag, clash | A stored link between two campaigns that share places and fall within the window. The screens say overlap; the code says clash. |
| Overlap score | 0 to 100, from places (40), dates (30) and type (30). Flagged from 60; strong from 80. |
| Window | How many days apart two campaigns can be and still be compared; 14 by default. |
| Compared level | The level of a country’s area tree at which places are compared; District by default. |
| Area, area list | A place in a country’s tree (Country / Region / District). A country’s list comes from an HCM boundary export or from OpenStreetMap. |
| Area key | The normalised name path that identifies a place. |
| Source system, external id | Where a campaign came from (for example HCM) and its id there; together they identify the campaign. |
| Stage | How firm a campaign’s dates are: planned, confirmed, ongoing or completed. |
| Series, round | Campaigns sent with the same series id from the same source. Rounds on different days are not compared with each other. |
| Run by | The organisation a campaign is shown under. A campaign pulled in from DHIS2 is shown as run by DHIS2. |
| Contactable | A campaign whose owner gave an email and still takes emails about it, so a partner can send them a message. |
| Partner | A signed-in user who adds campaigns for an organisation. |
| Follower | Someone who gets emails about an area after confirming their address. |
| DIGIT | eGov Foundation’s open-source platform for public services; the website uses its UI components. |
| HCM, HCM Console | DIGIT Health Campaign Management, and its web app for setting up campaigns. |
| MDMS | DIGIT’s master data service. The calendar keeps its master lists the same way in its own database and answers MDMS-style searches (`POST /v1/mdms/_search`). It does not call HCM’s MDMS, where the team’s login can create a schema but not add records. |
| DHIS2 | A health information platform; the calendar can read its programmes and publish them as campaigns. |
| Kalenda | The calendar’s question-answering assistant. |
| OpenID Connect, ID token | The sign-in standard used with Google; the ID token is Google’s signed statement of who signed in. |
| .ics | The standard calendar-file format that Google, Outlook and phone calendars read. |
| Outbox | The table of emails waiting to be sent, so sending is retried and never holds up a request. |
