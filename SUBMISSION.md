# Shared Health Campaign Calendar

Team Exception Handlers. Use case 1. Branch: `exception-handlers`.

One calendar for the health campaigns of every organisation, whichever tool they plan in. When two campaigns land in the same districts at nearly the same time, it says so, shows why, and lets the two teams agree what to do.

_Last updated: 24 December 2026. What works and what is planned are kept apart._

## The problem

More than 450 health campaigns a year have run since 2020, planned in different tools, spreadsheets and emails. Nobody sees them together. In Far North Cameroon, nine campaigns ran in one year, and in the busiest periods outpatient visits fell by 18% and antenatal care by about 70%. When teams do find each other it works: a combined campaign in Tanzania reached 97% and 93% coverage. (Figures from the use case brief.)

## Who it is for

**A programme manager at a partner organisation**, planning a polio round in two districts. The ministry has a polio round there the same week, but that plan sits in HCM, so she doesn't know. Before she fixes her dates, she needs to see who else is there and how serious it is.

District health officers are the second reader. They never log in: the calendar reaches them by email or in their own calendar app.

## What is different

- **A score anyone can check by hand:** place 40, dates 30, campaign type 30. Every flag shows its own sum. Fixed rules decide, not AI.
- **Both teams have to agree** before two campaigns are marked as combined. The service checks this; the website has no button for it yet, there a team writes to the other one.
- **Medicine rounds move together.** When new dates fall on a medicine round, the assistant shows every later round of that series that would start later if that team waits, and by how many days.
- **It offers a way out.** When new dates overlap, one click gives the nearest dates, before and after, on which the calendar finds no overlap, and puts them in the form.
- **It never blocks anyone.** If the calendar is down, the campaign is still created in HCM.

## run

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

## journey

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

**On the sandbox** (open over HTTPS, no login to look around; it may run an older version than this branch, so some numbers can differ):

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

"Works" is used only for what was run on 22 to 24 December 2026. On 24 December the service's 388 unit tests and 128 Postman requests, the website's 666 tests and the assistant's 134 tests passed, and the steps above were run on an empty database.

| # | Item | State | How to see it, or what is missing |
|---|---|---|---|
| 1 | HCM campaigns appear by themselves | **Partly** | HCM Console asks whether to share a new campaign and sends it in HCM's own shape. Tested on our sandbox on 22 December 2026: a campaign created in HCM Console showed up in the live calendar. Older HCM campaigns are not read in |
| 2 | Partners add campaigns easily | **Partly** | The website has a form and can read campaigns from DHIS2. The form asks the dates and the disease first and Google sign-in after that. On 23 December it was opened on the sandbox after a real Google sign-in and filled to its last step. A CSV or Excel file can be sent to the service (command A): it says row by row what is wrong. The website does not offer the file upload yet |
| 3 | Common record for every tool | **Works** | Campaigns from HCM, DHIS2, a file and the form are kept in one shape. Command B shows the ones from a file; the Postman collection adds the others |
| 4 | One view, filters, district view | **Works** | The website shows day, week, month and year, by country, state, district, disease, organisation and platform. A district shows its own campaigns and those that run in its whole state |
| 5 | Overlaps found and explained | **Works** | Commands C and D. On the website a mark shows them, and a campaign's details list the others with the days they share. When a partner adds a campaign that overlaps, the website says so before it is saved, finds the nearest free dates and can send the other team a message |
| 6 | Calendar file or feed | **Works** | Step 6 of the journey |
| 7 | One notification | **Works** | With the test mailbox: when a flag starts, each owner gets one email about their campaign's best match. On the sandbox the service is set up with a real mail server |
| 8 | Edit only your own campaigns | **Works** | The service refuses a change to another partner's campaign (`403 NOT_YOUR_CAMPAIGN`). On the website, My Campaigns lists only your own, each with Edit, Delete and a change log |
| 9 | Telemetry | **Works** | `POST /v1/telemetry/_summary` with `{"country":"Nigeria"}`: campaigns added, flags, decisions, downloads, emails, share from outside HCM. A usage page shows the same for the team |
| 10 | Runnable and reusable | **Works** | README, a sample file, one start command and an MIT licence |

## How it fits HCM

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
| Fixed rules for the score | A planner can check the sum and explain it to the other team |
| The assistant only reads | It answers questions, drafts a message to the other team and links to the right form. It never adds, moves or deletes a campaign, so a wrong answer can't change the calendar |
| Weights, limits and the 14-day window as country settings | A new country changes settings, not code |
| Java 17, Spring Boot, PostgreSQL | The same line as the HCM services, so an HCM team can take it over |

**Data:** the sample campaigns are made up and say "(sample)" in their organisation's name, and no sandbox data was copied. Keys and passwords come from environment variables.

## Messy data

| What comes in | What happens |
|---|---|
| A place name spelled differently ("Torro" for Toro) | It is matched to the area list, and the match is recorded |
| A place that is not on the area list | It is never guessed: the campaign is refused with the reason, or the place waits for an administrator |
| A place that is taken out of the area list later | The campaign keeps the places it was saved with |
| The same campaign sent twice, or the same file again | One record is updated, or the row is reported as already in the calendar |
| Cancelled, failed or completed campaigns | They are not checked for overlaps |
| An end date before the start date, or a missing type | Refused, with every problem named at once |

## People's data

- About campaigns, only facts are stored: type, dates, places and organisation. There is nothing about the people a campaign reaches, not even as counts, so there are no small numbers to hide.
- About users, only what they give: a partner's Google name and email with their organisation, and a follower's email, which is removed if they do not confirm it.
- HCM Console does not send the user's name, phone or email.
- The usage page counts actions a day, not visitors. The chat takes names, emails and phone numbers out of a question before it is saved or sent to Claude.
- The website uses Google Analytics to count visits, with advertising switched off.
- The automatic overlap email gives each owner the other team's organisation and contact address, so that they can talk.

## Another state or country

- Places come from HCM's own boundary export, or from OpenStreetMap when there is none.
- The compared level, the 14 days, the weights and the limits are settings per country.
- Campaign types, statuses and the other lists are files in the MDMS shape, each with a schema (`shared-health-campaign-calendar/master-data`).

## Known gaps

- The lists in the MDMS shape are built into the website. They are not read from an MDMS service yet.
- Test campaigns are not recognised as such: somebody has to delete them.
- The sample campaigns are the only made-up part. The sandbox shows what its users have added.
- On a slow phone connection the first page takes long to load, mostly because of the size of the DIGIT UI library (about 2.4 MB). Lighthouse on 24 December, phone: accessibility 100, best practices 100, performance 34.
- The whole period between first and last day counts as busy, even when teams work only some of those days.
- A draft campaign can still be found by the service's search. It is never compared with others and raises no flag, and the website hides it.
- Days are cut in one time zone for the whole service (`CALENDAR_TIMEZONE`, UTC unless set).
- Rounds are seen as one series when they carry the same series id, or when their names end in "round 1", "round 2" and the organisation and type are the same. HCM does not send rounds as a series by itself.
- The assistant uses Claude for most questions. After its daily budget it answers only short questions in English.
- Calls from HCM Console are not checked for a sign-in, so anyone who can reach the service could change an HCM campaign.

## What comes next

| Order | Step | Done when |
|---|---|---|
| 1 | This version on the sandbox | A campaign made in HCM Console reaches an officer's inbox |
| 2 | Close the baseline: older HCM campaigns, a file upload on the website | Every row above says "Works" |
| 3 | Rounds as one series from HCM itself | A campaign with four cycles in HCM shows as four linked rounds without anyone typing a series id |

## Where to look

| For | Open |
|---|---|
| Set-up and settings of the service | `shared-health-campaign-calendar/Backend/campaign-calendar-service/README.md` |
| Every call and error, with examples | `docs/API.md` in that folder |
| The website, its screens and start commands | `shared-health-campaign-calendar/frontend/README.md` |
| The chat assistant and the usage page | `shared-health-campaign-calendar/assistant/README.md` |
| All calls ready to run | `postman/campaign-calendar.postman_collection.json` in that folder |
| High-level and low-level design, scope, user journeys and research | `shared-health-campaign-calendar/design-docs` |
| How HCM Console shares a campaign | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager/src/utils/campaignCalendar.js` |
