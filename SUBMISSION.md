# Shared Health Campaign Calendar

Team Exception Handlers · Use case 1 · Branch `exception-handlers`

One calendar for the health campaigns of every organisation, whichever tool they plan in. When two campaigns land in the same districts at nearly the same time, it says so, shows why, and lets the two teams agree what to do.

_Last updated: 24 December 2026. What works and what is planned are kept apart._

## The problem

More than 450 health campaigns a year have run since 2020, planned in different tools, spreadsheets and emails. Nobody sees them together. In Far North Cameroon, nine campaigns ran in one year, and in the busiest periods outpatient visits fell by 18% and antenatal care by about 70%. When teams do find each other it works: a combined campaign in Tanzania reached 97% and 93% coverage. (Figures from the use case brief.)

## Who it is for

**A programme manager at a partner organisation**, planning a polio round in two districts. The ministry has a polio round there the same week, but that plan sits in HCM, so she doesn't know. Before she fixes her dates, she needs to see who else is there and how serious it is.

District health officers are the second reader. They never log in: the calendar reaches them by email or in their own calendar app.

## What is different

- **A score anyone can check by hand:** place 40, dates 30, campaign type 30. Every flag shows its own sum. Fixed rules decide, not AI.
- **Both teams have to agree** before two campaigns are marked as combined.
- **Medicine rounds move together.** When new dates fall on a medicine round, the assistant shows every later round of that series that would start later if that team waits, and by how many days.
- **It offers a way out.** When new dates overlap, one click gives the nearest dates, before and after, on which the calendar finds no overlap, and puts them in the form.
- **The two teams can talk at once.** From the overlap popup, a partner writes to the other campaign's owner. The owner's address stays hidden; the owner answers by replying, if they choose.
- **Three questions before any sign-in.** Adding a campaign starts with its date, its disease and how long it runs. Google sign-in comes only for the last details.
- **A chat assistant that only reads.** Kalenda answers questions about the calendar with Claude, drafts a message to the other team and links to the right form. It never adds, moves or deletes a campaign, so a wrong answer can't change the calendar.
- **It never blocks anyone.** If the calendar is down, the campaign is still created in HCM.

## How to run it

You need Git, Docker and a Bash shell (on Windows, Git Bash). No key or login. A first build took about 4 minutes on a laptop.

```bash
git clone --depth 1 --branch exception-handlers https://github.com/egovernments/hcm-hackathon.git
cd hcm-hackathon
```

Once, before the first start: the service needs three local passwords. This makes random ones in a `.env` file that git ignores.

```bash
for k in DB_PASSWORD CALENDAR_ADMIN_KEY CALENDAR_MAIL_TOKEN_SECRET; do echo "$k=$(openssl rand -hex 24)"; done > shared-health-campaign-calendar/Backend/campaign-calendar-service/.env
```

```run
cd shared-health-campaign-calendar/Backend/campaign-calendar-service && docker compose up --build
```

It starts the calendar service, its database, and a test mailbox at `http://localhost:8025` that catches every email. To stop it and clear its data: `docker compose down -v` in the same folder. Run the commands below in a second terminal, from that folder.

## The user journey

```journey
1. Open http://localhost:8080/campaign-calendar/actuator/health. It shows "status":"UP".
2. Run command A to add 16 made-up campaigns in India and Nigeria from a spreadsheet file, as a partner would. It answers "added":16.
3. Run command B to see what is planned in Toro district, Bauchi. It lists six campaigns: polio, vitamin A and four rounds of malaria medicine.
4. Run command C to check a new polio round, 23 to 26 January 2027 in Toro and Ningi. It meets another team's polio round (88%) and a vitamin A week (64%), each with its sum. Nothing is saved.
5. Run command D to see the open flags. There are four, scored 89%, 83%, 66% and 64%, each with the choices the teams have.
6. Open http://localhost:8080/campaign-calendar/v1/calendar/area.ics?area=Nigeria/Bauchi/Toro. The district's six campaigns open in Google Calendar, Outlook or a phone.
7. Run command E to follow the district by email. Wait 20 seconds and open http://localhost:8025. The confirmation email is there.
```

```bash
# A: add the sample campaigns from a file
curl -s -F file=@demo/sample-campaigns.csv http://localhost:8080/campaign-calendar/v1/campaign/_import
```

```bash
# B: what is planned in Toro
curl -s -X POST http://localhost:8080/campaign-calendar/v1/campaign/_search \
  -H 'Content-Type: application/json' -d '{"SearchCriteria":{"area":"Nigeria/Bauchi/Toro"}}'
```

```bash
# C: are these dates a problem
curl -s -X POST http://localhost:8080/campaign-calendar/v1/clash/_check \
  -H 'Content-Type: application/json' \
  -d '{"CampaignDetails":{"campaignName":"Polio round, planned","projectType":"POLIO","sourceSystem":"MANUAL",
       "organisationName":"Example partner","startDate":1800662400000,"endDate":1801007999999,
       "areas":[{"path":["Nigeria","Bauchi","Toro"]},{"path":["Nigeria","Bauchi","Ningi"]}]}}'
```

```bash
# D: open flags
curl -s -X POST http://localhost:8080/campaign-calendar/v1/clash/_search \
  -H 'Content-Type: application/json' -d '{"SearchCriteria":{"limit":20}}'
```

```bash
# E: follow a district by email
curl -s -X POST http://localhost:8080/campaign-calendar/v1/subscriptions/_subscribe \
  -H 'Content-Type: application/json' \
  -d '{"Subscription":{"email":"officer@example.org","area":"Nigeria/Bauchi/Toro"}}'
```

**The 88% from step 4, worked out:** place is measured against the smaller campaign, and both of its districts are shared, 40 × 2/2 = 40. Three shared days out of five, 30 × 3/5 = 18. Both polio, 30. Total 88. From 60% it is flagged, from 80% it is a strong match.

**The website** is in `shared-health-campaign-calendar/frontend` and **the chat assistant** in `shared-health-campaign-calendar/assistant`. Each has its own README with the start commands.

## On the sandbox

Open over HTTPS, with no login to look around. The sandbox may run an older version than this branch, so some numbers can differ.

| Part | Host | Path |
|---|---|---|
| Website | `console-exceptionhandlers.hack.digit.org` | `/shared-calendar/` |
| Chat assistant | the same | the "Ask Kalenda" button on the website |
| Calendar service | `calendar-exceptionhandlers.hack.digit.org` | `/campaign-calendar` |

Is it up? Each line prints `200`:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://console-exceptionhandlers.hack.digit.org/shared-calendar/
curl -s -o /dev/null -w "%{http_code}\n" https://calendar-exceptionhandlers.hack.digit.org/campaign-calendar/actuator/health
curl -s -o /dev/null -w "%{http_code}\n" https://console-exceptionhandlers.hack.digit.org/kalenda/campaign-assistant.js
```

## The ten baseline items

"Works" is used only for what was run between 22 and 24 December 2026. The full run, on 24 December from a clean copy of this branch (commit eef23975):
- The service built, and its 386 unit tests passed.
- Journey steps 1 to 7 gave the answers written above.
- The 128 Postman requests (282 checks) passed.
- Send a Message was run with two made-up partners. The email reached the owner with the partner as the address to reply to, and each refusal (no sign-in, no agreement, too long, no overlap, sent twice) gave its own code.
- No answer from the service contained any of the stored email addresses.
- The website's 663 tests passed, and its production build finished.
- The assistant's 132 tests passed on Node 24.

That run used Java 17 and a local PostgreSQL 16 instead of Docker. The Docker start itself was last run on 23 December.

Later runs on 24 December:
- At commit d08bece2: the website's 74 suites, 668 tests passed.
- After the master lists moved to the database: the service's 399 unit tests, the website's tests and its production build, and the 128 Postman requests (283 checks) passed. With the lists in the database the service showed India, Nigeria and Sierra Leone from them, and fell back to `CALENDAR_COUNTRIES` when they were switched off.
- At commit 4ed24319, which also stopped offering Spreadsheet as a platform: the service's 399 tests and the website's 75 suites, 676 tests passed.

| # | Item | State | How to see it, or what is missing |
|---|---|---|---|
| 1 | HCM campaigns appear by themselves | **Partly** | HCM Console asks whether to share a new campaign and sends it in HCM's own shape. Tested on our sandbox on 22 December 2026: a campaign created in HCM Console showed up in the live calendar. Older HCM campaigns are not read in |
| 2 | Partners add campaigns easily | **Partly** | The website's form asks the date, the disease and how long the campaign runs before Google sign-in, then the last details. A file of campaigns goes to the service (command A), which says row by row what is wrong; the website does not offer the upload for now. On 23 December the earlier form was opened on the sandbox after a real Google sign-in and filled to its last step. The new order passed the website's tests on 24 December; it came after that sandbox run |
| 3 | Common record for every tool | **Works** | Campaigns from HCM, DHIS2, a file and the form are kept in one shape. Command B shows the ones from a file; the Postman collection adds the others |
| 4 | One view, filters, district view | **Works** | The website shows day, week, month and year, by country, state, district, disease, organisation and platform. A district shows its own campaigns and those that run in its whole state |
| 5 | Overlaps found and explained | **Works** | Commands C and D. On the website a mark shows them, and a campaign's details list the others with the days they share. When a partner adds a campaign that overlaps, the website says so before it is saved, finds the nearest free dates, and lets the partner write to the other team |
| 6 | Calendar file or feed | **Works** | Step 6 of the journey |
| 7 | One notification | **Works** | With the test mailbox: when a flag starts, each owner gets one email about their campaign's best match. On the sandbox the service is set up with a real mail server |
| 8 | Edit only your own campaigns | **Works** | The service refuses a change to another partner's campaign (`403 NOT_YOUR_CAMPAIGN`). On the website, My Campaigns shows only your own, as cards or a list, each with Edit, Delete and a change log |
| 9 | Telemetry | **Works** | `POST /v1/telemetry/_summary` with `{"country":"Nigeria"}`: campaigns added, flags, decisions, downloads, emails, share from outside HCM; a count from 1 to 4 is left out and named in `suppressed`. A usage page shows the same for the team, with a hidden count shown as 0 (see Scope of this version). The website also sends visits and its own events (campaign viewed, filter applied, sign-in, campaign added and others) to Google Analytics 4 through Google Tag Manager (`GTM-W8NM265Q`, tag `G-H62L9W4QK7`); they are reported on a [Looker Studio dashboard](https://datastudio.google.com/reporting/29806636-4357-41df-96b0-4cfe18615645/page/hz0FG) |
| 10 | Runnable and reusable | **Works** | README, a sample file and one start command. MIT licence in `shared-health-campaign-calendar/LICENSE`. Place names from OpenStreetMap stay under the ODbL |

## Designed for the people who use it

- **Partners** answer three questions (the date, the disease and how long it runs) before any sign-in. They see an overlap before they save, and get the nearest free dates in one click.
- **District health officers** never log in. Their district's campaigns reach them by email or in their own calendar app (journey steps 6 and 7).
- **HCM users** stay in HCM Console. It asks whether to share a new campaign, and still creates the campaign in HCM if the calendar is down.
- **The website** is in English, with French, Portuguese and Swahili drafts (see Sample and mocked parts).

### On a phone

Checked on 24 December on the sandbox, on a 360×740 screen:
- No page scrolls sideways.
- The day and week views are one column of cards: what runs, where, and which day of it ("Day 5 of 12").
- The month view is wider than a phone and scrolls sideways inside its card.
- A district officer needs no login on a phone. The email (step 7) and the calendar file (step 6) put the district's campaigns in the phone's own calendar app.
- On the sandbox, the round "Ask Kalenda" button covered the last line of some screens. This branch moves it above a page's own Back and Continue buttons at every window size; other text can still sit under it.
- Adding a campaign on a phone was not timed.

## Messy data

Real campaign lists arrive twice, half-finished, or with places the calendar does not know. This is what it does with each.

| What comes in | What the calendar does |
|---|---|
| The same campaign twice | Importing the same file again adds nothing: `"added":0,"alreadyInCalendar":16` (run on 24 December). The same name and dates from another source are added with a `POSSIBLE_DUPLICATE` warning. A partner's own campaign sent twice is refused |
| One organisation's own campaigns | Compared like any others. Partners type their organisation's name themselves, so who added a campaign and its name never decide whether two are compared. Only rounds sent with one series id from one source, on different days, are left out |
| Drafts, test and failed campaigns | Drafts and failed campaigns are never compared and raise no flag; a draft is only previewed. The website and calendar files leave them out. The sample campaigns say "(sample)", and the Postman tests cancel their own campaigns at the end |
| Deleted or cancelled campaigns | A deleted campaign leaves search, calendar files and feeds, and its flags go with it. The audit log keeps a `DELETED` entry without any email address. A cancelled campaign shows as cancelled, and its open flags close |
| Places missing from the area list | A place name that is not in the list is refused with `AREA_NOT_FOUND`. An HCM boundary code that is not in the list is kept and compared by its code, with a note. When a new area list moves a place, a re-check finds it again by its names; a place it cannot find keeps the campaign's saved places |
| Bad dates | An end before the start, or a date after 2100, is refused (`INVALID_DATES`). A calendar file skips a date it cannot print instead of failing |
| Coordinates | Campaigns carry boundary codes or place names, not GPS points. A country the world map does not know is still listed, but not on the globe |

## How it fits HCM

The calendar runs next to HCM and speaks its language: HCM's campaign shape, its boundary codes and boundary file, and master data kept the DIGIT MDMS way.

```mermaid
flowchart LR
  H[HCM Console] -->|shares a new campaign| C[Campaign calendar service]
  P[Partners without HCM] -->|add theirs| C
  C --> D[(Its own PostgreSQL)]
  C -->|flags and choices| T[Both teams]
  C -->|email and calendar feed| O[District officers]
  C -->|read only| K[Chat assistant and usage page]
```

| Choice | Why |
|---|---|
| A separate service with its own database | Partners who don't use HCM need it too, and it can't disturb HCM's data |
| HCM's own campaign shape and area codes | HCM Console sends what it already has |
| HCM's boundary codes and boundary file | HCM sends boundary codes. `POST /v1/areas/_upload` reads the boundary file HCM exports (83,000 rows in about 15 seconds). Where that file is not loaded, places come from OpenStreetMap |
| Master data the DIGIT MDMS way | The 11 lists (campaign types, statuses, countries, languages, the countries shown, and the others in `shared-health-campaign-calendar/master-data`) are kept as DIGIT MDMS keeps them: one schema per list, one record per row, module `campaign-calendar`, tenant `kb`, in the calendar's own database (migration `V20261224120000`). The website reads them from `POST /campaign-calendar/v1/mdms/_search`, which is asked and answered like MDMS's `/mdms-v2/v1/_search`, and the service reads the countries it shows from them. If they cannot be read, the website uses the JSON files and the service its `CALENDAR_COUNTRIES` setting |
| Weights, limits and the 14-day window as country settings | A new country changes settings, not code |
| Java 17, Spring Boot, PostgreSQL | The same line as the HCM services, so an HCM team can take it over |

### Another state or country

A new district or state needs nothing new once it is in the area list. A new country needs three things:
- its area list: HCM's boundary file, or `POST /v1/areas/_fetchOsm` for OpenStreetMap
- a row in the `ShownCountries` master list (a new migration), or its name in `CALENDAR_COUNTRIES`
- if it wants, its own weights, cut-offs and window (`POST /v1/settings/_update`)

## Technical soundness

| Choice | Why |
|---|---|
| Fixed rules for the score | A planner can check the sum and explain it to the other team |
| The assistant only reads | It answers questions, drafts a message to the other team and links to the right form. It never adds, moves or deletes a campaign, so a wrong answer can't change the calendar |
| Secrets only in environment variables | No key or password is in the repo. `.env` is ignored by git, and the sandbox reads its own secrets file. Checked on 24 December |
| Parameterised SQL | Every value from a request goes into SQL as a `?` placeholder. Checked on 24 December |
| Paged reads | Every search takes `limit` (1 to 200) and `offset`, and the website pages through the results |
| Checks on every push | GitHub Actions runs on the team's branches: the service's build and unit tests (`mvn verify`), the website's lint, tests and production build, the HCM Console share step's lint and tests, and the assistant's tests. It also looks for keys and passwords with gitleaks, and checks the assistant's libraries for known security issues with OSV-Scanner |

## Data and privacy

- The usage figures are totals: counts per event, organisation and source (`POST /v1/telemetry/_summary`). Its log holds no names, emails or user ids.
- No answer from the service contains an email address. An owner's email can be sent in but is never given back. The email list that admins can read shows addresses masked (`a***@example.org`). Checked on 24 December on the search, flag, change-history and usage answers.
- The change history records only what kind of user made a change (HCM, partner or admin). For a signed-in partner it adds their id in this service, never a name or email.
- A message to another team is sent only after the partner ticks two agreements: to share their campaign, and to share their name and email. The owner's address is never shown to the partner. One message per campaign a day, 10 a day per partner, and each message has a link that stops emails about that campaign.
- A partner's logo is public: it shows with their campaigns. A campaign started before sign-in stays in the browser tab until it is published. Both are listed in the website's `PRIVACY.md`.
- The website's analytics send only the fields listed for each event, and drop any value that looks like an email.
- Chat questions are kept with personal details removed. A message to the team is passed on, not kept.
- The sample campaigns are made up and say "(sample)" in their organisation's name. No sandbox data was copied.
- Small counts are hidden: in the usage summary a number from 1 to 4 is left out and named in `suppressed` (`smallCountsBelow: 5`), so it cannot point to one organisation (setting `CALENDAR_TELEMETRY_MIN_COUNT`). Added on 24 December after the run above; the service's 399 unit tests and the 128 Postman requests (283 checks) passed with it. Kalenda's usage page still shows a hidden count as 0, not as "fewer than 5" (see Scope of this version).

## Ready for what comes next

### Sample and mocked parts

- The 16 sample campaigns are made up.
- On a laptop, emails go to a test mailbox (Mailpit). The sandbox uses a real mail server.
- The website can show made-up campaigns with `CALENDAR_DATA_SOURCE=sample`, marked as samples on the page. By default it shows what the service holds.
- Places come from OpenStreetMap wherever HCM's boundary file has not been loaded.
- Master data is kept the DIGIT MDMS way in the calendar's own database and served in MDMS's shape, not by HCM's own MDMS service: there our team's login can create a schema but not add records to it.
- Country settings are changed with a shared admin key, not a login.
- The website's French, Portuguese and Swahili text is a machine draft for a speaker to check.

### Scope of this version

Each point says what this version does today, and where it grows next. Numbered steps are in "What comes next".

- **Busy days.** A campaign holds its whole period, first day to last, so a possible overlap is flagged rather than missed, even when teams work only some of those days.
- **Drafts.** A draft stays with its planner: it is never compared with other campaigns, raises no flag and is hidden on the website. The service's search can still return it.
- **Time zone.** Days are cut in one time zone per deployment, set with `CALENDAR_TIMEZONE` (UTC unless set).
- **Rounds.** Rounds are linked as one series when they carry the same series id, or when their names end in "round 1", "round 2" with the same organisation and type. HCM does not send rounds as a series, so linking them from HCM itself is step 3.
- **Assistant.** The assistant answers most questions with Claude, inside a daily budget that keeps its cost fixed. Past that budget it still answers short questions in English.
- **Calls from HCM Console.** These are accepted without checking HCM's sign-in, so anyone who can reach the service could change an HCM campaign. Checking HCM's token on these calls is step 4.
- **Who can edit.** A campaign is changed only by the person who added it. Roles and shared editing within an organisation are not part of this version.
- **Owner emails.** The owner of an HCM campaign gets emails when HCM Console sends `ownerEmail` with the campaign.
- **Other platforms.** DHIS2 is connected today. A DHIS2 campaign is taken in when it is published and is not updated after that.
- **Usage page.** Kalenda's usage page keeps small counts (1 to 4) hidden and shows them as 0, where "fewer than 5" would read more clearly.
- **Files from partners, by design.** The website offers no CSV or Excel upload, because a fixed template would make every organisation reshape its data to fit us first. Partners add campaigns through the form or from DHIS2, and files can still go to the service directly, as in command A. Taking each organisation's data in the format it already uses is step 6.
- **Send a Message.** It needs a signed-in partner, so the Postman collection has no request for it. It was run once on a laptop.
- **From our own code review of the website on 24 December**, three items to fix next:
  - Changing the dates of a campaign that has activities is refused when the activities no longer fit the new dates.
  - Follow does not work for about 15 countries whose map name is short, such as DR Congo, Tanzania and the Central African Republic.
  - A place name that starts with `=` can run as a formula when the places file is opened in Excel.

### What comes next

| Order | Step | Done when |
|---|---|---|
| 1 | This version on the sandbox | A campaign made in HCM Console reaches an officer's inbox |
| 2 | Close the baseline: older HCM campaigns | Every row above says "Works" |
| 3 | Rounds as one series from HCM itself | A campaign with four cycles in HCM shows as four linked rounds without anyone typing a series id |
| 4 | Check HCM's sign-in on calls from HCM Console | A call without a valid HCM token is refused |
| 5 | Master data from HCM's own MDMS | The same lists are read from HCM's `/mdms-v2` once teams may add records to their own schemas (small counts are already hidden) |
| 6 | Take other organisations' campaign data as they keep it | A partner's own file or export, in its own columns, becomes calendar campaigns without the partner reshaping it first |

## How the team worked

Five people. The four who wrote code each worked on their own branch and merged into `exception-handlers`, so the git history shows who did what. Niharika's research and design are in `design-docs`.

| Who | Part |
|---|---|
| Naveen (lead) | Hosting on the HCM sandbox: deploys, the console build that serves the website and Kalenda, and loading the area lists |
| Ritik | The calendar service: overlap score, area lists, email, sign-in and audit log, and its CI |
| Swathi | The website and its CI, and the share step in HCM Console |
| Shivam | Kalenda, the chat assistant, and its usage page and CI |
| Niharika | Research and design: the scope, user experience and competitor check in `design-docs`, and the overlap cases sheet the score follows |

## Where to look

| For | Open |
|---|---|
| Backend code (Java, Spring Boot) | `shared-health-campaign-calendar/Backend/campaign-calendar-service/src/main/java/org/egov/calendar` |
| Frontend code (React website) | `shared-health-campaign-calendar/frontend/src` |
| Starting, testing and deploying the service | `shared-health-campaign-calendar/Backend/campaign-calendar-service/README.md` |
| Every call, setting and error | `docs/API.md` in that folder |
| How the service is built: tables, flows and diagrams | `docs/DESIGN.md` in that folder |
| The website, its screens and start commands | `shared-health-campaign-calendar/frontend/README.md` |
| What the website keeps and sends | `shared-health-campaign-calendar/frontend/PRIVACY.md` |
| The chat assistant and the usage page | `shared-health-campaign-calendar/assistant/README.md` |
| Website analytics (Google Analytics 4) | [Looker Studio dashboard](https://datastudio.google.com/reporting/29806636-4357-41df-96b0-4cfe18615645/page/hz0FG) |
| All calls ready to run | `postman/campaign-calendar.postman_collection.json` in that folder |
| Scope, user journeys, research, and the high-level and low-level design (HLD and LLD) | `shared-health-campaign-calendar/design-docs` |
| Licence | `shared-health-campaign-calendar/LICENSE` |
| How HCM Console shares a campaign | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager/src/utils/campaignCalendar.js` |
