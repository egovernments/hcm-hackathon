# Shared Health Campaign Calendar

Team Exception Handlers. Use case 1. Branch: `exception-handlers`.

One calendar for the health campaigns of every organisation, whichever tool they plan in. When two campaigns land in the same districts at nearly the same time, it says so, shows why, and lets the two teams agree what to do.

_Last updated: 23 December 2026. What works and what is planned are kept apart._

## The problem

More than 450 health campaigns a year have run since 2020, planned in different tools, spreadsheets and emails. Nobody sees them together. In Far North Cameroon, nine campaigns ran in one year, and in the busiest periods outpatient visits fell by 18% and antenatal care by about 70%. When teams do find each other it works: a combined campaign in Tanzania reached 97% and 93% coverage. (Figures from the use case brief.)

## Who it is for

**A programme manager at a partner organisation**, planning a polio round in two districts. The ministry has a polio round there the same week, but that plan sits in HCM, so she doesn't know. Before she fixes her dates, she needs to see who else is there and how serious it is.

District health officers are the second reader. They never log in: the calendar reaches them by email or in their own calendar app.

## What is different

- **A score anyone can check by hand:** place 40, dates 30, campaign type 30. Every flag shows its own sum. Fixed rules decide, not AI.
- **Both teams have to agree** before two campaigns are marked as combined.
- **It never blocks anyone.** If the calendar is down, the campaign is still created in HCM.

## run

You need Git and Docker. No key or login. From a clean copy, the first build took about 4 minutes on a laptop.

```bash
git clone --depth 1 --branch exception-handlers https://github.com/egovernments/hcm-hackathon.git
cd hcm-hackathon
```

```run
cd shared-health-campaign-calendar/Backend/campaign-calendar-service && docker compose up --build
```

It starts the calendar service with made-up campaigns, its database, and a test mailbox at `http://localhost:8025` that catches every email. To stop it and clear its data: `docker compose down -v` in the same folder.

## journey

```journey
1. Open http://localhost:8080/campaign-calendar/actuator/health. It shows "status":"UP".
2. Run command A to see what is planned in Moma district. It lists five campaigns: three from HCM, one from DHIS2 and one a partner added by hand.
3. Run command B to check a new polio round, 6 to 11 February 2027 in Moma and Mogovolas. It meets three campaigns, scored 96%, 80% and 76%, each with its sum. Nothing is saved.
4. Run command C to see the open flags. There are four, each with the choices the teams have.
5. Open http://localhost:8080/campaign-calendar/v1/calendar/area/MZ_NAMPULA_MOMA.ics. The district's campaigns open in Google Calendar, Outlook or a phone.
6. Run command D to follow the district by email. Wait 20 seconds and open http://localhost:8025. The confirmation email is there.
```

```bash
# A: what is planned in Moma
curl -s -X POST http://localhost:8080/campaign-calendar/v1/campaign/_search \
  -H 'Content-Type: application/json' \
  -d '{"SearchCriteria":{"boundaryCodes":["MZ_NAMPULA_MOMA"],"status":"PLANNED"}}'
```

```bash
# B: are these dates a problem
curl -s -X POST http://localhost:8080/campaign-calendar/v1/clash/_check \
  -H 'Content-Type: application/json' \
  -d '{"CampaignDetails":{"campaignName":"Polio round, planned","projectType":"POLIO","hierarchyType":"ADMIN",
       "startDate":1801872000000,"endDate":1802390399999,
       "boundaries":[{"code":"MZ_NAMPULA_MOMA","type":"District"},{"code":"MZ_NAMPULA_MOGOVOLAS","type":"District"}]}}'
```

```bash
# C: open flags
curl -s -X POST http://localhost:8080/campaign-calendar/v1/clash/_search \
  -H 'Content-Type: application/json' -d '{"SearchCriteria":{"limit":20}}'
```

```bash
# D: follow a district by email
curl -s -X POST http://localhost:8080/campaign-calendar/v1/subscriptions/_subscribe \
  -H 'Content-Type: application/json' \
  -d '{"Subscription":{"email":"officer@example.org","area":"MZ_NAMPULA_MOMA"}}'
```

**The 96% from step 3, worked out:** same two districts, 40 × 2/2 = 40. Six shared days out of seven, 30 × 6/7 = 25.71. Both polio, 30. Total 95.71, shown as 96%. From 60% it is flagged, from 80% it is a strong match.

**The website** is in `shared-health-campaign-calendar/frontend` and **the chat assistant** in `shared-health-campaign-calendar/assistant`. Each has its own README with the start commands.

**On the sandbox** (open over HTTPS, no login to look around; it may run an older version than this branch, so some numbers can differ):

| Part | Host | Path |
|---|---|---|
| Website | `console-exceptionhandlers.hack.digit.org` | `/shared-calendar/` |
| Calendar service | `calendar-exceptionhandlers.hack.digit.org` | `/campaign-calendar` |

## The ten baseline items

"Works" is used only for what was run on 22 or 23 December 2026. On 23 December the service's 327 unit tests, its 106 Postman requests and the website's 431 tests passed.

| # | Item | State | How to see it, or what is missing |
|---|---|---|---|
| 1 | HCM campaigns appear by themselves | **Partly** | HCM Console asks whether to share a new campaign and sends it in HCM's own shape. Tested on our sandbox on 22 December 2026: a campaign created in HCM Console showed up in the live calendar. Older HCM campaigns are not read in |
| 2 | Partners add campaigns easily | **Partly** | The website has a form and a CSV or Excel upload, both after Google sign-in. The upload's check was run on the service: it says row by row what is wrong. The two screens are covered by tests, not yet by a full run with a partner's Google account |
| 3 | Common record for every tool | **Works** | Command A: HCM, DHIS2 and hand-added campaigns in one shape |
| 4 | One view, filters, district view | **Partly** | The website shows day, week, month and year, by country, disease, organisation and platform. By district: command A or the assistant; the website has no district filter yet |
| 5 | Overlaps found and explained | **Works** | Commands B and C. On the website a mark shows them, and a campaign's details list the others with the days they share |
| 6 | Calendar file or feed | **Works** | Step 5 of the journey |
| 7 | One notification | **Works** | With the test mailbox: both owners get an email when a flag starts. Not yet tried with a real mail provider |
| 8 | Edit only your own campaigns | **Partly** | The service refuses a change to another partner's campaign (`403 NOT_YOUR_CAMPAIGN`). The website has no edit or delete button yet |
| 9 | Telemetry | **Works** | `POST /v1/telemetry/_summary` with `{"country":"default"}`: campaigns added, flags, decisions, downloads, emails, share from outside HCM. A usage page shows the same for the team |
| 10 | Runnable and reusable | **Partly** | README, demo data and one start command. An open licence is missing |

## How it fits HCM

```mermaid
flowchart LR
  H[HCM Console] -->|shares a new campaign| C[Campaign calendar service]
  P[Partners without HCM] -->|add theirs| C
  C --> D[(Its own PostgreSQL)]
  C -->|flags and choices| T[Both teams]
  C -->|email and calendar feed| O[District officers]
```

| Choice | Why |
|---|---|
| A separate service with its own database | Partners who don't use HCM need it too, and it can't disturb HCM's data |
| HCM's own campaign shape and area codes | HCM Console sends what it already has |
| Fixed rules for the score | A planner can check the sum and explain it to the other team |
| Weights, limits and the 14-day window as country settings | A new country changes settings, not code |
| Java 17, Spring Boot, PostgreSQL | The same line as the HCM services, so an HCM team can take it over |

**Data:** all campaigns here are made up, and no sandbox data was copied. Keys and passwords come from environment variables.

## Known gaps

- One district inside a state-wide campaign scores low and may not be flagged, because the score divides by all the areas of both. Dividing by the smaller campaign fixes it.
- The whole period between first and last day counts as busy, even when teams work only some of those days.
- A draft campaign can still be found by the service's search. It is never compared with others and raises no flag, and the website hides it.
- Days are cut in one time zone for the whole service (`CALENDAR_TIMEZONE`, UTC unless set).
- Calls from HCM Console are not checked for a sign-in, so anyone who can reach the service could change an HCM campaign.

## What comes next

| Order | Step | Done when |
|---|---|---|
| 1 | This version on the sandbox, with the chat assistant | A campaign made in HCM Console reaches an officer's inbox, and the assistant answers on the live page |
| 2 | Close the baseline: a district filter, edit and delete on the website, older HCM campaigns, a licence, the small-campaign fix | Every row above says "Works" |
| 3 | Medicine rounds as separate dates | A planner sees which later rounds move when one date moves |

## Where to look

| For | Open |
|---|---|
| Every call, setting and error | `shared-health-campaign-calendar/Backend/campaign-calendar-service/README.md` |
| The website, its screens and start commands | `shared-health-campaign-calendar/frontend/README.md` |
| The chat assistant and the usage page | `shared-health-campaign-calendar/assistant/README.md` |
| All calls ready to run | `postman/campaign-calendar.postman_collection.json` in that folder |
| Scope, user journeys and research | `shared-health-campaign-calendar/design-docs` |
| How HCM Console shares a campaign | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager/src/utils/campaignCalendar.js` |
