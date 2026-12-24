# Hackathon context: Supervisor Next Best Action

Living context file for the hackathon. Paths such as `mdms/` and `engine/` are relative to `health-campaign-services/insights-engine/`.
Last updated: 2026-12-22

- **Hackathon starts:** 2026-12-22
- **Source of problem statements:** Google Doc "Copy of Hackathon Usecases" (6 tabs)
  https://docs.google.com/document/d/1jyHb9a6mb5eNvNIwPwYB5fMvQVroYuUx4n_jNr5uBU0/edit?tab=t.oeq8qkegxswb
- **The Google Doc is a live source:** the team adds notes and clarifications to it as things become clearer. Re-read the Next Best Action tab before relying on this file.
- **Chosen use case:** #6 Supervisor Next Best Action Recommender (tab `t.oeq8qkegxswb`)
- **Team page (Claude artifact):** see the link in the "Links" section below; keep it in step with this file.

---

## 1. Decision

We picked **#6 Supervisor Next Best Action**. It was the runner-up in our analysis; #2 Focused Deduplication scored highest.

Why #6 is a good pick:
- Smallest and most fully specified statement: the rules, the stored-row design and the data source per rule are all given.
- Lowest risk of not finishing.
- Clear organizer interest (a mock already exists and the brief is detailed).

Known weaknesses to work around:
- The spec is so complete that it leaves little room to stand out. We need a sharp demo and good evidence on each recommendation.
- "Rules only, no learned ranking" limits the wow factor.
- It depends on access to the analytics tables (see section 6).

---

## 1a. What we're building (final scope, agreed 2026-12-22)

Full detail in `ARCHITECTURE.md`.

| # | We build | Who uses it | Priority |
|---|---|---|---|
| 1 | **Ruleset in MDMS**: 12 rules, each configured on its own and with **its own version**; one ruleset per campaign, copied from the default in `mdms/default-ruleset.json`. The draft names a metric per rule and keeps SQL out of MDMS (agreed); the generator is in `engine/` | Campaign manager, technical team | Must-have |
| 2 | **Daily cron job at 17:00**: one of its steps starts the insights engine, which turns the rules into SQL, runs them on the database and saves the results for Superset and the app | Automatic | Must-have |
| 3 | **Recommendations table**: one row per rule, per carré, per day (every check saved; triggered ones are the recommendations) | Read by Superset and the web page | Must-have |
| 4 | **Superset dashboard**: role-based (CS supervisor sees their CS; campaign manager sees their CSs); ranked insights, "came back" flag, time-range comparison, yesterday's decision vs today's result, active rules (read-only) | CS supervisors, campaign managers | Must-have |
| 5 | ~~Decision log web page~~: **replaced by the field app insights page**, see section 1b | | |
| + | **User → boundary table** for access | Setup | Must-have, small |

Not built: the field data (it exists). The field app *is* now changed: see section 1b.

---

## 1b. Change: insights and decisions in the field app (agreed 2026-12-22)

After the daily run, the CS supervisor gets the insights **in the field app** and records a decision on each one there.

### What changes

| # | We build | Notes |
|---|---|---|
| 6 | **Push notification after the daily run**: when the cron job has written the day's recommendations, every CS supervisor gets a push notification ("Insights received") | One per supervisor, for their CS |
| 7 | **Insights brief page in the app**: one **card per recommendation**, ranked by severity | Card fields are the mock's "Actions for tonight's review meeting" columns: **Severity · Team · Locality · Issue · Detail · Action for tomorrow** |
| 8 | **Accept / Reject on each card** | Accept is one tap. Reject opens a dialog: *what is your recommendation?* and *why are you changing it?* |
| 9 | **Decision log table**: every accept or reject, with time and audit details | Read by Superset for "yesterday's decision vs today's result" and by the team that tunes rules |
| 10 | **Small API** between the app and ClickHouse: get recommendations for my CS and day; post a decision | The app can't query ClickHouse directly |

### Change to accept / reject (2026-12-23, USER; replaces rows 8 and 9 above where they differ)
- Each supervisor accepts or rejects **a rule once per version**, not every card every day. After that, the option disappears for that rule until its version changes.
- Rejecting needs a reason.
- **Suggest a recommendation** was a separate option after the decision. Removed from the app on 2026-12-24; the API still has it.
- A decision is final: the Undo button goes.
- On a card with more than one rule (such as R03 and R04), **each rule has its own Accept / Reject buttons**.
- Three APIs for the app: fetch insights, accept or reject, suggest (the app no longer calls the last one). Contract: `APP_API_CONTRACT.md` in this folder.
- Effect: we no longer record a decision on each card each day, so "yesterday's decision vs today's result" can't be shown per card.

### Why the app (two purposes)
1. **Ease of use:** the supervisor sees the brief on the phone they already carry, in time for the meeting. Superset stays the place for full detail.
2. **Feedback and audit:** every rejection records what the supervisor would do instead and why. This is the decision log, and it is the input for improving the rules.

### Feedback engine (agreed 2026-12-22)
- The Reject popup will become **feedback per rule**. The supervisor's "today's insight" page stays, with an updated UI.
- Feedback from all supervisors goes to a **feedback engine**, which regularly generates a report for the **campaign manager**: which rules are working, and what supervisors say about each.
- The campaign manager can then change that campaign's ruleset in MDMS. A changed rule gets a new rule version.
- Not decided: feedback options, report frequency and format, and how the manager edits MDMS.

### What "the engine improves" means (rules only, no ML)
The engine stays rules only. Improvement is a human loop: the campaign manager reads the feedback report and changes a rule's threshold or action in MDMS, which raises that rule's version. Each feedback row stores the rule version it was made against, so before and after can be compared.

### Fit with the existing app (checked in the code)
- The app already has FCM push: `lib/notification_service.dart`, `lib/blocs/push_notification/push_notification.dart`.
- The device token is registered with the backend `NOTIFICATION` service, against the user's **current facility IDs** (`lib/blocs/project/project.dart` ~line 590). A CS *is* a health facility, so targeting "the supervisor of this CS" maps onto what is already registered.
- Tap handling is by type: `NotificationType` (`lib/models/entities/notification_data.dart`, today `STOCK`, `REFERRAL`) → `NotificationHandlerFactory` (`lib/notification_handlers/`). We add an `INSIGHTS` type whose handler opens the insights page.
- The role exists: `HEALTH_FACILITY_SUPERVISOR` (`lib/models/entities/roles_type.dart`).

### Decision row (draft)
| Field | Example |
|---|---|
| Decision ID | UUID, made on the device |
| Recommendation key | campaign, boundary code, campaign day, rule ID |
| Rule version | 1 |
| Decision | ACCEPTED / REJECTED |
| Supervisor's recommendation | "Send the religious leader instead; the mobiliser went yesterday" (reject only) |
| Reason | free text (reject only) |
| Decided by | user UUID, role |
| Decided at | device time; server received time |
| Audit | tenant, device ID, app version |

The log is append-only: if a supervisor changes their mind, a new row is added and the latest row counts.

### Scope note
The brief lists "sending recommendations to the field app" and "recording the owner, acceptance or outcome" as **not in the first release**. This change brings both in on purpose. The pitch should say so: it fixes problem 4.4 ("The meeting's decisions leave no trace").

---

## 1c. Penalty model (in scope, confirmed 2026-12-22)

The newer official brief lists "a penalty model" as baseline deliverable 3, with no definition. The team confirmed we build it. **How it works is not decided yet.** Nothing is proposed here until the team decides.

---

## 1d. Our team builds the whole product (2026-12-22, updated 2026-12-23)

**Teammates are building in parallel.** Whoever builds a part decides how. Before starting a part, check whether a teammate already has it, and agree only on what the parts exchange.

**There is no backend team, technical team or other team to hand work to.** Our six members design, build, deploy and test every part. "The technical team" anywhere in our notes means us. Organisers can give us access, data and answers, but they build nothing for us, and no part of the build should wait for them if a labelled stand-in will do.

| Part | State on 2026-12-22 |
|---|---|
| Default ruleset (`mdms/default-ruleset.json`) | Drafted |
| MDMS schema, and loading rulesets into MDMS | Schema written; loading to do |
| Insights engine, or rules job (`health-campaign-services/insights-engine/`) | Built; tested on made-up data only; 10 of 12 rules |
| Real campaign, facility and team assignments | To do; a sample file stands in |
| Insights and feedback API for the app | 2026-12-23: built in `recommendation-engine/` (its `README.md`, "App calls") from `APP_API_CONTRACT.md`; to deploy and connect to the app |
| Insights page in the field app | Basic UI built on sample data; to be updated and connected |
| Feedback per rule, replacing the Reject popup | To do |
| Feedback engine and the campaign manager's report | To do |
| A way for the campaign manager to change rules in MDMS | To do; not designed |
| Push notification: Firebase setup, sending and opening | To do |
| Superset dashboard | To do |
| Deployment and the 17:00 cron job, finishing before 18:00 | To do |
| Penalty model | In scope; not defined yet (section 1c) |
| `SUBMISSION.md`, video and deck | To do |

**What only others can give us:** sandbox access and seed data, a writable database if the sandbox stays read-only, carré and zone shapes, and the definition of a block.

---

## 1e. Ruleset JSON structure (final, confirmed 2026-12-22)

The keys are fixed. Values such as thresholds and wording can change later.

- **One MDMS record per campaign**, with `uniqueIdentifier` = campaign number and `data` = `{ campaignNumber, rules: [...] }`. The MDMS schema is `mdms/ruleset-schema.json`, code `HCM-INSIGHTS.Ruleset`; it isn't loaded into MDMS yet.
- **Each rule:** `ruleId`, `version`, `isActive`, `severity`, `group`, `subject`, `condition { metric, operator, threshold, unit }`, `params`, `preconditions [{ metric, operator, value }]`, `title`, `evidence { summary, unitLabel, thresholdLabel, context }`, `action`.
- **`group`:** rules in one group that fire for the same place show as one card, led by the most urgent rule. R03 and R04 share `REFUSALS`; R02 and R07 share `UNVISITED_AREA`. Results are still saved per rule. The app shows them as one card; Superset shows each rule.
- **Every key is read by the engine**; a test checks this. **Every rule has every key** (decided 2026-12-23): when a rule doesn't need `group`, `params`, `preconditions` or `evidence.context`, it holds `""`, `{}`, `[]` or `""`. Only the names inside `params` differ by rule. `code` was removed on 2026-12-23 because nothing read it.
- **No `sources` key** (removed 2026-12-23): nothing read it. Each rule's data source is in `README.md`, checked by a test.
- **No SQL in the JSON.** Text is in English for the demo. Feedback options are the same for every rule, so they aren't in the JSON.
- Switching a whole ruleset off is done with the MDMS record's own `isActive`.

Values suggested, **not agreed**: R01 wording "No vaccinations received yet"; R02 and R07 `isActive: false` until we have zone data.

### Outside review of a 12-rule setup (read 2026-12-22)

We were given a review and two example configurations. They propose replacing the 12 rules with six policies. They look AI-generated, use invented data, and the examples are marked as not validated by an engine. The screen they review isn't in our repo. We use them as advice only.

| Idea | Our view (not agreed unless marked adopted) |
|---|---|
| "No data" isn't "no work" | Take: a new rule that says "Confirm reporting" when a team hasn't synced |
| One problem, one card | **Adopted:** the `group` key |
| Give tomorrow's number, such as "420 left, 3 days to go: aim for 140 tomorrow" | Take: a new pace rule |
| Close delivery at 17:00, run at 17:30 | Consider when the cron time is settled |
| Replace the 12 rules | Don't: it postpones refusals and "another team's carré", which the official demo needs |
| Its JSON format | Don't: over 200 lines per policy, too complex to edit |

---

Key clarifications from the discussion:
- **Superset** is a dashboard tool: it reads the database and shows charts; it doesn't store our data and can't take input. Hence the separate web page for decisions.
- **Daily findings** are saved in the recommendations table in **Postgres** (changed 2026-12-22; was ClickHouse). How Superset reads them is open, see section 6.
- **Rules = queries + parameters + labels.** Thresholds stay outside the SQL. The doc doesn't say who edits rules, when or how; now the campaign manager, per campaign, in MDMS; we build that.
- **"CS"** = health facility (Centre de Santé) supervisor, not "campaign supervisor".
- **Boundary of a record: by GPS, not by the carré selected in the app** (corrected 2026-12-22; the brief requires it). A record counts in the carré its GPS point falls in. The app saves whatever carré is selected, so a team working in B with A selected would otherwise count for A. The selected carré is used only when GPS can't tell (missing, 0,0, a poor reading, or outside every outline), and each run logs how many records that was. Built in the engine (`metrics/placed_records.sql`), tested on made-up outlines.
  - **Still needed:** the real carré outlines (the mock says IASO or the boundary service). Without them every record falls back to the selected carré.
  - **Limits:** delivery records carry the household's saved GPS, not a new reading; that is fine for house-to-house delivery. Readings worse than `maxGpsAccuracyMetres` (a campaign setting, 50 m in the sample) count as no GPS; an accuracy of 0 means not reported and is kept. R08 reads a table already totalled per carré, so it can't be re-placed by GPS.
- **The mock** (`Supervisor End of Day Meeting.html`, received 2026-12-21) is a Superset-looking prototype with invented data; its "Metric definitions" tab gives real table and column names. Summary in `ARCHITECTURE.md` section 7.

---

## 2. All six problem statements (summary)

| # | Problem | What you'd build | Size |
|---|---|---|---|
| 1 | **Shared Campaign Calendar.** Ministries, donors and NGOs run 450+ campaigns a year on separate tools; no one sees them all. Campaigns piling up hurt routine care (one Cameroon region: antenatal care dropped about 70%). Combining campaigns depends on luck. | A calendar outside DIGIT, auto-filled from HCM, open to other partners, with clash detection, ICS export and reminders by email, SMS and WhatsApp. | Very large; success depends on partners adopting it. |
| 2 | **Focused Deduplication.** CDDs (field workers) re-register people who already exist. One child becomes two records: a possible double dose (safety risk) or a treated child who looks missed. The duplicates are spread across the LGA, so the cause is the app and training, not individuals. | Field-app changes: find faster than register (nearby households, Beneficiary ID or voucher scan, fuzzy names), household-first flow, a "warn, don't block" check before saving, and a post-sync duplicate list plus duplicate rates for supervisors. | Medium; steps spelled out; a named owner (Madhavan). Hypothesis section empty. |
| 3 | **User Activity Anomaly Flagging.** Supervisors find odd deliveries (wrong time or place, implausible numbers, no sync) too late. | A configurable rules engine, real-time dashboard and map, alerts on several channels, and a review-to-closure workflow with an audit trail. | Large; overlaps #2 and #6. |
| 4 | **Smart Microplanning.** Microplans arrive in mixed formats and population sources disagree. Kano recount: 38% more settlements, target halved, 56% less polio vaccine needed. | An AI tool that takes plan files in any format, validates against external population data, uses satellite imagery to find missed settlements and suggests fixes. | Very large; needs GIS and satellite data. |
| 5 | **Agentic Reporting Layer.** Anything beyond standard reports needs a technical team, so much data goes unused. | Reports from plain-language requests over the HCM database, with templates, insights, scheduled sharing, permissions and an audit trail. | Medium to large; easy to demo, hard to make accurate. |
| 6 | **Supervisor Next Best Action** (chosen). CS supervisors turn dashboard tiles into tomorrow's actions by hand; nothing is stored; rules live in page code. | A daily run of rules per carré, stored as ranked recommendations with evidence, shown in a Superset view. No ML, no field-app changes, no messaging. | Small and fully specified. |

### Scoring (1–5, 5 is best)

| | Impact | Organizer pull | Feasible in a hackathon | Demo wow | Fit for a field-app team |
|---|---|---|---|---|---|
| 1 Calendar | 4 | 3 | 2 | 3 | 1 |
| 2 Dedup | 5 | 5 | 4 | 4 | 5 |
| 3 Anomaly | 4 | 3 | 2 | 4 | 2 |
| 4 Microplanning | 5 | 4 | 1 | 5 | 1 |
| 5 Reporting | 3 | 3 | 4 | 5 | 2 |
| 6 Next Best Action | 3 | 4 | 5 | 2 | 2 |

The scores are judgement, not facts. They assume a hackathon of a few days, judging on working demo plus impact, and a team of mostly Flutter field-app developers.

Notes from the analysis:
- #1 and #4 are worth solving but too big to show convincingly in a hackathon.
- #3 and #6 overlap (rules engine, supervisor dashboard, out-of-area GPS checks). Ask the organizers whether they're one track or two.
- The doc's title is "Copy of Hackathon Usecases", so it may not be the latest version.

---

## 3. Terms

| Term | Meaning |
|---|---|
| **CS** | A health facility. The CS supervisor oversees several vaccination teams. Boundary level 4. |
| **Carré** | A small area (level 5) inside a CS, usually one team's assigned area. Example: "Carré 28" in "CS Démo". |
| **End-of-day meeting** | Each campaign evening, the supervisor meets the teams and decides what each team does tomorrow. |
| **Superset** | The analytics dashboard tool where the supervisor dashboard runs. |
| **The mock** | `Supervisor End of Day Meeting.html` (received 2026-12-21): a prototype Superset-style dashboard with invented data. Its "Actions for tonight's review meeting" table (Severity, Team, Locality, Issue, Detail, Action for tomorrow) is the model for the app's insight cards. |
| **Threshold** | The cut-off number that triggers a rule, such as "10 refusals". |
| **Social mobiliser** | A person who talks to communities to build trust and reduce refusals. |

---

## 4. The four problems today ("What this costs"), explained

### 4.1 Nothing is recorded
- **Today:** actions are calculated in the browser on every page load and never saved.
- **Example:** Day 3: "Carré 28: 18 refusals, send the social mobiliser." Day 4: the page shows only today; no one can see that Carré 28 got this action yesterday, or whether the problem is new or a repeat.
- **Why it matters:** follow-up is the point of a daily meeting. If refusals stay high after a mobiliser visit, the supervisor should try something else, such as a religious leader.
- **Fix:** store each recommendation as a row keyed by campaign, boundary, day and rule.

### 4.2 Actions follow a login, not a place
- **Today:** each action row belongs to a team's app login (for example `team_07`); the carré is only a label. The system assumes `team_07 = Carré 28`.
- **Problem:** teams record outside their assigned carré (the mock's own map shows this).
- **Example:** `team_07` spends half the day in Carré 29. Its 18 refusals all count against Carré 28; the mobiliser goes to the wrong place, and Carré 29's problem stays hidden.
- **Fix:** the boundary code is the key; the login is only an attribute. Group records by where they were recorded.

### 4.3 Rules are locked in page code
| Problem | Example |
|---|---|
| Can't be reviewed | A programme manager can't see the rules without reading code. |
| Can't be versioned | If 10 refusals becomes 8 mid-campaign, nothing shows which rule produced day 3's action and which produced day 5's. |
| Can't be tuned per campaign | Measles and polio, or large and small carrés, may need different thresholds; today that needs a developer to edit and redeploy. |
- **Fix:** rules live in versioned configuration; each stored row records its ruleset version.

### 4.4 The meeting's decisions leave no trace
- **Today:** the mock says to "agree an owner for each" action, but there's nowhere to record it.
- **Why it matters:** no one can check who was responsible, whether the action happened or whether it worked.
- **Note:** the brief puts this **out of scope for the first release**. We now build it anyway: supervisors accept or reject each recommendation in the field app, and every decision is logged (section 1b).

### Summary
| # | Problem | Effect | Fixed in first release? |
|---|---|---|---|
| 1 | Recalculated on each page load, never saved | No history, no follow-up | Yes: recommendations table |
| 2 | Tied to a login, not a carré | Actions go to the wrong place | Yes: boundary code is the key |
| 3 | Rules hard-coded in the dashboard | Can't review, version or tune | Yes: versioned rule configuration |
| 4 | Meeting decisions not recorded | Can't tell whether actions worked | Yes (beyond the brief): accept/reject in the field app, decision log table |

In one line: today the dashboard gives advice it forgets immediately, files it under the wrong key and can't be adjusted without a developer. The solution stores each piece of advice, filed by place and day, backed by evidence, using rules that can be changed in configuration.

---

## 5. What we submitted: "Your understanding of the use case"

Kept as submitted. It predates the change in section 1b and still says recommendations don't go to the field app and owners aren't recorded.

### Full version
> On every campaign day, health facility (CS) supervisors hold an end-of-day meeting with their vaccination teams to decide what each team does tomorrow. Today, the Superset supervisor dashboard shows only indicators, and supervisors turn tiles, tables and maps into actions by hand. Where actions are computed, they are calculated in the browser on every page load. They are tied to the team's login rather than the boundary, and the thresholds are hard-coded in the dashboard. So nothing is stored: no one can see tomorrow what each carré was told yesterday, whether the same issue came back, or tune the rules for a campaign.
>
> Our understanding of the solution is a daily run that checks a versioned, configurable rule set against every carré (level 5) and rolls the results up to the CS (level 4). Examples of rules are no vaccinations recorded, 10 or more refusals in a day, coverage more than 15 points behind plan, vial wastage above 25%, and planned zones with no visits. Each triggered rule is saved as one row in a recommendations table in the analytics store. The row is keyed by campaign, boundary code, campaign day and rule, and holds the severity, the evidence (for example, "18 refusals today, 54 since day 1"), the recommended action, the rule version and when it was generated. The boundary is the key and the team login is only an attribute, because teams sometimes record outside their assigned carré. A recommendations view in Superset, filtered by campaign, boundary and day and ranked by severity, gives supervisors a ready, evidence-backed list before the meeting.
>
> The first release uses rules only, with no machine-learning ranking. It does not send recommendations to the field app, SMS or messaging, does not record owners or outcomes, and does not change what the field app captures. Success means supervisors get the ranked list in time for the meeting, can look back at previous days to follow up on repeat issues, and thresholds can be changed per campaign without editing dashboard code.

### Short version (if the field has a character limit)
> CS supervisors decide tomorrow's actions in an end-of-day meeting, but today's dashboard shows only indicators, and actions are computed on page load, never stored, tied to logins instead of boundaries, with hard-coded thresholds. We will build a daily run of versioned, configurable rules per carré, rolled up to the CS. Each recommendation is stored with its evidence, severity and action, keyed by campaign, boundary, day and rule, and shown in Superset ranked by severity, so it can be followed up the next day.

### Optional extra line
> We note that the starting thresholds and some personas (vaccination teams, district managers) are still assumptions in the brief, so we will keep all thresholds in configuration rather than code.

---

## 6. Open questions and risks

- **Where we write (blocker):** the sandbox database (PostgreSQL and ClickHouse) is read-only for teams. We need somewhere to store recommendations, decisions and the readiness log that Superset can read. First choice: request a writable database. If that takes time, don't wait: run our own ClickHouse container on the sandbox and ask them to connect Superset to it; its data is lost on redeploy.
- **Recommendations in Postgres (decided 2026-12-22), open points:**
  - Layout: the team's idea is a separate table per supervisor. Suggested alternative: one shared table filtered by health facility, with changes saved in the decision log. Not decided.
  - The brief asks for the recommendations table "in the analytics store" that Superset reads. Either copy the rows from Postgres to ClickHouse, or connect Superset to Postgres; we decide and build it.
- **Ruleset history in MDMS:** confirm whether MDMS keeps old rule versions after an update. If it overwrites them, save a copy of the rule with each run, or keep each version as its own MDMS record.
- **Run time (decided 2026-12-22):** the insights engine starts as a step in a cron job at **17:00**, before the 18:00 meeting. We read this as the campaign's local time. The daily run itself is fixed; **17:00 is the working time and may change**, so keep it as a setting. If it moves, recheck R09's threshold, which must be earlier than the run. This replaces the 18:30 in older notes.
  - **R09's limit is 15:00, not the brief's 17:00** (decided 2026-12-23): a 17:00 run can't see a first sync that happens after 17:00. Teams that first sync after 17:00 are still missed. If the run time moves, recheck this.
  - **R01 can be wrong:** a team that worked but hasn't synced by 17:00 looks like a team with no vaccinations. Suggestion: word it as "no vaccinations received yet".
  - Records that arrive after 17:00 miss that evening's insights.
- **Penalty model:** definition open (section 1c).
- **Firebase:** the team will set it up and add `google-services.json`. Push needs that file in `android/app` and a build with `-PUSE_GOOGLE_SERVICES`.
- **Data access (blocker):** the rules read from `project_task_entity`, `dm_stock_transactions`, `dm_missed_children_daily_by_node`, `dm_cdd_sync_hourly`, `dm_suspected_fraud`, `dm_targets_base` and the microplan zones. Until we have access, we build and test against our own made-up data (`tests/seed.sql`).
- **Thresholds not agreed:** the brief says the starting rules are the mock's and "haven't been agreed". Keep every threshold in configuration.
- **Assumed personas:** vaccination teams and district/campaign managers are marked "(assumed)" in the brief.
- **Overlap with #3 (Anomaly Flagging):** confirm whether they're separate tracks.
- **Hackathon format:** 22–24 December; rules, criteria and submission items are in `HACKATHON_GUIDELINES.md`. The submission deadline is not announced.
- **The mock:** received 2026-12-21 (see `ARCHITECTURE.md` section 7).
- **Field app change (section 1b), open points:**
  - We send the push ourselves. Open: through the existing `NOTIFICATION` service (`egov-notification-push` and `health-notification-service` are both in `health-campaign-services`), or from the rules job straight to FCM.
  - Facility → boundary: the push targets a facility ID, but recommendations are keyed by boundary code; we need the CS's boundary code for each facility.
  - Offline: does a decision need to be saved offline and synced later, like other app data, or is online-only enough for the demo?
  - Reject reason: free text only, or a short preset list plus free text? A preset list is easier to analyse per rule.
  - Is the "owner" per action still needed, or do accept/reject plus the alternative cover it?
  - Wording: "campaign supervisor" in the change request is read as the **CS (health facility) supervisor**, role `HEALTH_FACILITY_SUPERVISOR`.
- **Full list of questions for the organizers:** `ARCHITECTURE.md` section 9 (carré outlines, block definition, rule ownership, ClickHouse write access, Superset version, user → boundary data, team-rule attribution, meeting time, decision log).

---

## 7. Decision log

Sources, checked against the user's own messages on 2026-12-23: **BRIEF** = the official brief requires it. **USER** = the user decided it. **CLAUDE** = a guess nobody has confirmed; don't treat it as settled. **UNTRACED** = no message found that decided it. **Event** = something that happened, not a decision.

| Date | Decision | Source |
|---|---|---|
| 2026-12-21 | Read all 6 problem statements; analysis ranked #2 Dedup first and #6 Next Best Action second. | Event |
| 2026-12-21 | Team chose #6 Supervisor Next Best Action. | USER |
| 2026-12-21 | Wrote the "Your understanding of the use case" text for the registration form. | Event |
| 2026-12-21 | Created this context file and the team page (Claude artifact). | Event |
| 2026-12-21 | Architecture: ClickHouse is the analytics store; rules live in a versioned table in ClickHouse; a scheduled job runs SQL rules. | CLAUDE; replaced |
| 2026-12-21 | Source data will be provided by the organizers; no data generator. | USER, BRIEF |
| 2026-12-21 | Wrote the high-level architecture: `ARCHITECTURE.md` and the architecture page. | Event |
| 2026-12-21 | Received the mock ("Supervisor End of Day Meeting.html"); took its table and column names as working assumptions. | CLAUDE: the names are assumptions |
| 2026-12-22 | Final scope agreed: rules table, daily cron job, recommendations table, Superset dashboard (view only), decision log web page (differentiator). | USER; partly replaced |
| 2026-12-22 | Rules are per campaign, loaded from the backend with versioning and audit; no rule-editing screen in the first release. | USER for per campaign, versioning and audit; UNTRACED for no editing screen |
| 2026-12-22 | Every daily check is saved (not only failures), so improvement and time-range comparisons are possible. | UNTRACED |
| 2026-12-22 | ~~Boundary of a record: use the record's boundary code first; GPS check only if carré outlines are provided.~~ Replaced the same day, see next row. | CLAUDE: wrong, against the brief |
| 2026-12-22 | **Boundary of a record: the carré its GPS point falls in, as the brief requires.** The selected carré is only the fallback, and every run logs how often it was used. | BRIEF, USER; the fallback is CLAUDE |
| 2026-12-22 | Change: after the daily run, every CS supervisor gets a push notification and sees an insights brief page in the field app, one card per recommendation (Severity, Team, Locality, Issue, Detail, Action for tomorrow). | USER; beyond the brief |
| 2026-12-22 | Change: each card can be accepted or rejected; a rejection captures the supervisor's own recommendation and reason; every decision goes to an append-only decision log with time and audit details. Replaces the separate decision log web page. | USER; beyond the brief |
| 2026-12-22 | Penalty model confirmed in scope (baseline deliverable 3 in the newer brief). How it works is not decided yet. | BRIEF, USER |
| 2026-12-22 | We push only to the `the-daily-dozen` branch, no other branch. | USER |
| 2026-12-22 | The team will set up Firebase and add `google-services.json` for push notifications. | USER |
| 2026-12-22 | Team size confirmed as 6: Sruthi, Jatin, Bhaswat, Salaudeen, Pranav, Mayank. Matches the master sheet and `teams.yml` on `main`. The guidelines say 3 to 5, so check with the organisers. | USER |
| 2026-12-22 | Change: recommendations are stored in **Postgres**, not ClickHouse, and kept separate per supervisor, who can modify their own. Supersedes the earlier "saved in ClickHouse" notes. Table layout is open (section 6). | USER; **differs from the brief**, see below |
| 2026-12-22 | The app gets two APIs: read insights (from ClickHouse) and save an accept, or a reject with a reason. Requirements doc is in Links (we build both APIs); it proposes writing decisions to one shared Postgres `decision_log`, which the team still has to confirm. | USER; the shared `decision_log` is CLAUDE |
| 2026-12-22 | Change: no version per rule. Each campaign has one ruleset in MDMS, with audit details and a version for the whole ruleset. Reason: the original problem was rules hard-coded in the dashboard, and MDMS solves that. Recommendation and decision rows store the ruleset version. | USER; replaced |
| 2026-12-22 | Change: every rule is configured independently and has its own version; every campaign has its own ruleset in MDMS, starting from a default. Supersedes the "no version per rule" row above. | USER, BRIEF |
| 2026-12-22 | Change: the Reject popup becomes feedback per rule, sent to a feedback engine that regularly reports to the campaign manager, who can change the campaign's ruleset in MDMS. | USER; beyond the brief |
| 2026-12-22 | Built a first version of the insights engine, `insights-engine/`: turns each rule into a ClickHouse query, saves insights to Postgres, and keeps a readiness log. 10 of 12 rules work on made-up data; R02 and R07 need zone and block data. Not yet run on real data. Its README lists scope, gaps and assumptions. | Event |
| 2026-12-22 | Drafted the default ruleset, `mdms/default-ruleset.json`: the brief's 12 rules and thresholds, each at version 1. Awaiting team review. | BRIEF for rules and thresholds; CLAUDE for wording and `params` |
| 2026-12-22 | The insights engine is started by a step in a cron job at 17:00. It converts the ruleset JSON to SQL, runs the queries, saves the results, and the insights show in the Superset dashboard. | USER, BRIEF |
| 2026-12-22 | The daily cron run is fixed. Its time is 17:00 for now and may change later, so it stays a setting. | USER |
| 2026-12-22 | Keep all three result tables: `insights`, `insights_run` and `insights_run_rule`. | USER |
| 2026-12-22 | Read an outside review of a 12-rule setup. Three ideas proposed for us; nothing adopted yet (section 1e). | Event |
| 2026-12-22 | Ruleset JSON structure confirmed as final, with an optional `group` key so that one problem gives one card (section 1e). Applied to the JSON, engine and guide, and the MDMS schema is written. | USER |
| 2026-12-22 | We are the only ones building: assume no backend team or other team. Every part of the product is ours (section 1d). | USER |
| 2026-12-23 | Set up `CLAUDE.md`, a local copy of the official brief, decision sources in this log, and the `/verify-answer` command. | USER |
| 2026-12-23 | Rework on uncommitted hackathon work is never a reason against an option. | USER |
| 2026-12-23 | Removed `sources` from the ruleset JSON and schema. Data sources are documented in the engine README instead, as deliverable 6 asks. | USER questioned the key; the README table and test are CLAUDE |
| 2026-12-23 | The ruleset JSON holds no key that nothing reads. Removed `code` and all empty keys. | USER |
| 2026-12-23 | Keep `condition.unit` (`COUNT`, `PERCENT`, `PERCENTAGE_POINTS`, `LOCAL_TIME`). The engine uses it only to tell a time from a number. | USER |
| 2026-12-23 | R09's limit is `15:00`. The cron job stays at 17:00. Differs from the brief's 17:00. | USER |
| 2026-12-23 | Every rule has every key, with an empty value when unused. Replaces "removed all empty keys" above. | USER |
| 2026-12-23 | Engine fixes: any number of `preconditions`; a repeated `ruleId` fails only those rules, not the run; assigned teams with no records count as 0; `params` must be more than 0 (engine and schema). Tested with 46 variations of the ruleset, on made-up data. | USER |
| 2026-12-23 | Accept / reject is once per supervisor, per rule, per version. A suggestion can be sent any time after deciding. Three app APIs: fetch, decide, suggest. | USER |
| 2026-12-23 | Nothing of ours goes in a `hackathon` folder: the whole repo exists for the hackathon, so each part goes in the repo folder it belongs to. Engine, ruleset (`mdms/`) and our docs (`docs/`) are in `health-campaign-services/insights-engine/`; `CLAUDE.md` and the `/verify-answer` command (`.claude/skills/`) are at the repo root; the app screens stay in the field app. Moved 2026-12-23. | USER |
| 2026-12-23 | Merged the team branch locally. It also has teammates' `recommendation-engine/` (with feedback, app API and a penalty model) and `health-campaign-services/utilities/airflow-dags/dags/supervisor_nba/`. | Event |
| 2026-12-23 | `insights-engine` is basically a query generator and `recommendation-engine` is different. Leave both as they are for now; no merging or choosing between them. | USER |
| 2026-12-23 | No Undo after accept / reject. On a grouped card, each rule has its own buttons. | USER |
| 2026-12-23 | The app sends the boundary the supervisor selected. | USER |
| 2026-12-23 | Bhaswat builds the three app APIs from a contract file in the repo, `APP_API_CONTRACT.md`. | USER |
| 2026-12-23 | The API contract stays short and flexible: it says what the app needs, and whoever builds the APIs chooses how (engine, tables, service, error codes). | USER |
| 2026-12-23 | The whole team is building, each member on their own parts. Replaces "we are the only ones building" where it was read as one person doing everything. | USER |
| 2026-12-23 | Push rules now cover every leaderboard area: steady progress, reuse of HCM/DIGIT services, synthetic data only, scans kept in CI, branch prefix, and a `SUBMISSION.md` reminder. In `CLAUDE.md`, the push-pr skill and `HACKATHON_GUIDELINES.md` section 4. | USER |
| 2026-12-23 | The household's saved GPS is good enough to place a delivery record, because delivery is house to house. | USER |
| 2026-12-23 | Poor GPS readings are filtered out using `location_accuracy`; those records count in the selected carré. Corrects our earlier note that no accuracy is available. | USER |
| 2026-12-23 | The accuracy limit is a campaign setting, `maxGpsAccuracyMetres`, 50 m in the sample (the limit the team's analytics tables use). An accuracy of 0 means not reported, and the point is kept. | CLAUDE |
| 2026-12-23 | For now, a record counts in the carré selected in the app, because we have no carré outlines. How to use the coordinates is decided later. The GPS code stays and starts working when outlines are added. | USER; **differs from the brief** (deliverable 4, demo step 3) until then |
| 2026-12-23 | All insights-engine queries match the pipeline's real tables. Before, R06, R08, R10 and R12 failed on them. Checked on tables filled by the pipeline's own views from made-up records, not on the real database. R02 and R07 stay blocked: the pipeline has no planned zones or blocks. | USER asked for it |
| 2026-12-23 | The carré's boundary level is a campaign setting, `carreLevel`, default 5 as in the brief. The AZT data has facilities at level 5 and communities at level 6. | CLAUDE; which level the demo campaign uses is open |
| 2026-12-23 | The statuses that mean vaccinated are a campaign setting, `vaccinatedStatuses`. Default as in the mock (`ADMINISTRATION_SUCCESS`, `VISITED`). The app code backs this: `VISITED` is saved only by the redose form, with a product and a quantity. The AZT dashboard counts it as not treated; not checked on AZT data. | CLAUDE |
| 2026-12-23 | Vials used = `RECEIVED` minus everything `DISPATCHED` by the team. Refusals also count `ADMINISTRATION_FAILED` with the reason `REFUSED`. "To date" starts at the campaign file's `startDate`. | CLAUDE |
| 2026-12-23 | Finding, read in the app code: the polio flow saves vials issued and returned as user actions, not stock, so R06 (which reads `dm_stock_transactions`, as in the use case) finds nothing for polio teams. Whether R06 should also read the user actions is open. | CLAUDE |
| 2026-12-23 | Finding, read in code and team notes, not checked on real data: in the AZT hierarchy the area under the health facility is level 6 (community), so `carreLevel` would be 6 and the CS level 5. In another AZT campaign all staff are assigned to the facility, not to a community. Which campaign the demo uses is open. | CLAUDE |
| 2026-12-23 | Finding: nothing in this repo stores which area is planned for which day. `plan_activity` in plan-service has date fields, but the code that creates plans leaves it empty, and the pipeline does not load it. What R02 and R07 use instead is open. | CLAUDE |
| 2026-12-23 | Finding: `recommendation-engine` notes that AZT community targets are facility totals, while the AZT dashboard uses them as community targets. If the note is right, R05 at level 6 reports communities as far behind plan when they are not. How to fix R05 is open. | CLAUDE |
| 2026-12-23 | The three app APIs are built in `recommendation-engine/`, on its own Postgres tables, so that the answers reach its penalty and AI. Its rules now have a version each. | USER (bhaswatmandal-egov) |
| 2026-12-23 | A reject may send words, a reason code, or both. The penalty counts only codes. | CLAUDE: a proposal, to be confirmed |
| 2026-12-23 | The daily job is an Airflow DAG, `supervisor_next_best_action_daily` (`utilities/airflow-dags/dags/`), around this engine used as it is: MDMS ruleset, `sqlgen` queries, ClickHouse read directly, results persisted through Kafka and egov-persister (`persister/supervisor-nba-insights-persister.yml`). Schedule 16:00 UTC; the campaign day is taken in the campaign's time zone. | USER |
| 2026-12-23 | Postgres is insert-only: no UPDATE, no DELETE. A run is shown only after its `insights_run_finish` row, sent after every rule row is saved. `insights` unique key now includes `run_id`. This breaks the engine's direct-Postgres `Store.save_rule` (its ON CONFLICT key) and `test_rerun_adds_no_rows...`; the DAG does not use them. | USER (insert-only); the finish table and key are CLAUDE, to agree with the engine's author |
| 2026-12-23 | `insights` carries `level_one_code` .. `level_nine_code`, from the campaign file's `boundaries[].levelCodes` (level four defaults to the CS, level five to the carré). | USER (all nine levels); source = campaign file is CLAUDE |
| 2026-12-23 | The engine's own `Store` now follows the insert-only schema: a rerun adds a new run, and only the last finished run is shown. This replaces the "breaks" note above. | CLAUDE: needed so both teams' changes work together |
| 2026-12-23 | Level codes that the campaign file does not give follow `carreLevel`: the carré goes in at that level and its CS one level above. Default 5, so nothing changes for level 5 campaigns. | CLAUDE: to be confirmed |
| 2026-12-23 | MDMS schema: `params` uses `"minimum": 0, "exclusiveMinimum": true`; DIGIT MDMS rejected the draft-07 `"exclusiveMinimum": 0`. The engine's MDMS search URL is the v2 one (`/mdms-v2/v2/_search`). | Event (found in the local test) |
| 2026-12-23 | Local end-to-end test on `tests/seed.sql` passed: 17 scenarios (days in a row, rerun, Kafka replay, hidden until finished, campaign record over DEFAULT, change without new version, version raised, rule off, table missing, outside days, unknown campaign, duplicate rule, invalid param, level codes). Found and fixed: a failed campaign left the DAG run green. Not tested: persister down, real ClickHouse data. | Event |
| 2026-12-23 | Campaign start date, days, time zone and meeting time come from the campaign JSON file, not MDMS. Whether to read dates from the HCM project service or a second MDMS schema is open. | UNTRACED; open |
| 2026-12-23 | The old NBA DAG is removed: `dags/supervisor_nba/`, `supervisor_nba_daily.py`, `persister/supervisor-nba-persister.yml` and their two test files. `supervisor_next_best_action_daily` is the only NBA DAG; `recommendation-engine` has no schedule until the team picks one. | USER |
| 2026-12-23 | The console's severity rulesets page edits the campaign's ruleset of `recommendation-engine` (MDMS `HCM.NBA_RULES`), not the `insights-engine` one. Default rules are defined per campaign type. | USER |
| 2026-12-23 | A campaign configured for the first time shows its type's default rules; the first save makes them the campaign's own ruleset, also when nothing was changed. | USER; saving without a change is CLAUDE |
| 2026-12-23 | The page refuses to save over a newer version. | CLAUDE |
| 2026-12-23 | Superset and the app use `nba.recommendation` of `recommendation-engine/`. It gets the limit of the rule and a mark for solved problems, as the `insights` table has. | USER (bhaswatmandal-egov); to agree with the owner of `insights` |
| 2026-12-23 | A solved problem gets no row of its own: the view `nba.action_list` works it out from the saved lists. | CLAUDE: to be confirmed |
| 2026-12-23 | `HCM.NBA_RULES` has default rules for the console's four campaign types: AZT, MR-DN (SMC), Bednet and POLIO. The engine works for any campaign type; a new type needs only a record. | USER (bhaswatmandal-egov) |
| 2026-12-23 | The default limits come from past campaigns. | USER (bhaswatmandal-egov) |
| 2026-12-23 | A limit should list about 1 in 10 facilities, or facilities that mostly ended badly. The data has no past polio campaign, so POLIO takes the AZT limits; its 20% stock loss is a planning number for 50-dose vials. `MISSED_CHILDREN` is off for Bednet. | CLAUDE: to be confirmed |
| 2026-12-23 | Finding, on totals of past campaigns: `VISITED` with vomiting or redose is a new dose, because these children also have a dose record. Only `BENEFICIARY_REFUSED` counts as a refusal in `HCM.NBA_RULES`. | Event |
| 2026-12-23 | Finding, not built: polio refusals can be saved as `ADMINISTRATION_FAILED` with the reason `REFUSED`. The POLIO default rules do not count them yet. | CLAUDE: open |
| 2026-12-23 | Bhaswat makes the changes to the app APIs himself. Our uncommitted changes to them in `recommendation-engine/` are taken back; `APP_API_CONTRACT.md` says only the body and the response of each call. | USER |
| 2026-12-23 | Asked for in the contract: an `action` for each rule of a card, and `team` as the login name instead of the short id. Built by bhaswatmandal-egov the same day (#228). | CLAUDE asked, built by bhaswatmandal-egov |
| 2026-12-23 | The field app's insights page calls the three app APIs. The address is the app setting `INSIGHTS_API_URL`; without it the page shows labelled sample data. | USER; the setting is CLAUDE |
| 2026-12-23 | In the app, a rejection needs a reason code from the API's list; words are needed only for `OTHER`. Without a code the penalty does not count it. | CLAUDE: to be confirmed |
| 2026-12-23 | The insights page is one ranked list, without the To review / Done tabs: an answer counts for a rule on all days, so the Done tab would hide the next day's card of an answered rule. | CLAUDE: to be confirmed |
| 2026-12-23 | MDMS holds a default ruleset for every campaign type that has a campaign template. Configuring a campaign starts from its type's default, and the result is stored in MDMS for that campaign. | USER |
| 2026-12-23 | Finding, read on the demo server: templates exist for seven campaign types, not four. `Immunisation`, `CO-DELIVERY` and `Oncho` have no default rules yet, and neither the schema `HCM.NBA_RULES` nor any record is loaded for the `demo` tenant. | Event |
| 2026-12-23 | The console's tests run in CI, in their own workflow `console.yml`, so a console change does not start the engine's database and scans. | USER asked for the tests in CI; the separate file is to be confirmed |
| 2026-12-23 | The score check (`check_score.py`) gets no test file. | USER |
| 2026-12-23 | The Airflow insights DAG writes its results into the recommendation engine's tables (nba.recommendation, nba.facility_day, nba.run) through Kafka and egov-persister, insert-only; our insights_* tables and the insights-rule / insights-run-finish topics are no longer used. A column the cards need and that table lacks is added to it (first: cleared, the solved mark; the limit goes in the existing rule_limit). Schema changes to be agreed with the recommendation-engine owner. | USER |
| 2026-12-23 | Each rule's result per run (OK, DISABLED, BLOCKED, FAILED and why) is kept in its own rule-level table nba.run_rule, with the columns of insights_run_rule and no link to insights_run. Facility numbers (nba.facility_day.facts) stay empty for now; added later. Re-running a saved day is not decided: the first finished run of a day is kept. | USER |
| 2026-12-23 | No nba schema for the insights DAG: its cards go into our own table recommendation (public, same columns as the recommendation engine's card table plus rule_limit and cleared), its run log stays in insights_run, insights_run_rule and insights_run_finish; nba.facility_day and nba.run are not written. The recommendation engine's app reads nba.recommendation, so it does not show these cards until that is agreed. Supersedes the 'cards into nba.recommendation' row above. | USER |
| 2026-12-23 | recommendation.areas, area_names and workers are plain comma-separated text ("C28, C29"), not text[] lists, so people reading the table see no { }. This differs from the recommendation engine's card table, where they stay text[]; its code would need to split the text if it ever reads our table. | USER |
| 2026-12-23 | The insights DAG inserts its cards and run log straight into Postgres (db_store.py), in one transaction per run, instead of through Kafka and egov-persister. Why: on the hackathon server we cannot access the core services (Kafka, egov-persister) to add our topic and mapping. It also means a run is saved whole or not at all, and a failed save fails the task at once. The Kafka code stays commented in the same file and its persister mapping stays in the repo, for later use. Supersedes the Kafka / egov-persister part of the rows above. | USER |
| 2026-12-23 | The insights DAG's tables move from public to the schema nba (one setting, INSIGHTS_DB_SCHEMA, default nba), under their own names: nba.insights_recommendation, nba.insights_run, nba.insights_run_rule, nba.insights_run_finish (utilities/airflow-dags/dags/supervisor_next_best_action/tables.sql). The recommendation engine's nba.recommendation is not touched, so its app does not show these cards. The engine's command line keeps its tables in public (schema.sql). Supersedes the 'No nba schema' row above. | USER |
| 2026-12-23 | `insights-engine` does only the query generation (rule to ClickHouse query). Results are saved only in the `nba` tables of `recommendation-engine`; the `insights` tables are not used. Not built yet: `recommendation-engine` still uses its own queries. | USER (bhaswatmandal-egov); to agree with JatinS-eGov |
| 2026-12-23 | The app's search gives a supervisor only the recommendations of the own health facility (or of a community of it). The backend checks this for every shared login, and no setting switches it off. A demo login therefore needs a project of the campaign. | USER (bhaswatmandal-egov) |
| 2026-12-23 | The app service checks roles as the health campaign services do: by the gateway's access list in MDMS, exact API and exact role. | USER (bhaswatmandal-egov) |
| 2026-12-23 | While our APIs are not in that list, only `HEALTH_FACILITY_SUPERVISOR` may call them. | CLAUDE: to be confirmed |
| 2026-12-23 | The app service follows the new app contract: each rule of a card has its own evidence and action, the most severe card is first, and `team` is the login name. | USER (bhaswatmandal-egov), from the contract of JatinS-eGov |
| 2026-12-23 | The campaign data in the sandbox keeps the login names encrypted. We do not decrypt or look them up, because the data rules forbid finding out who someone is. The app shows `Team ` and the start of the id there. | CLAUDE: to be confirmed; **differs from the contract** (login name) for this data |
| 2026-12-23 | Login names of teams are taken out of the supervisors' words before the AI reads them. | CLAUDE: to be confirmed |
| 2026-12-23 | The `nba` tables are kept in the team's own Postgres with a permanent disk. The earlier database without a disk is removed. | USER (bhaswatmandal-egov) |
| 2026-12-23 | One set of result tables: the Airflow job saves the insights engine's results in the `nba` tables of `recommendation-engine` (`run`, `signal`, `facility_day`, `recommendation`), where the app, Superset and the penalty read them. The `insights*` tables and views, the job's own `tables.sql`, `INSIGHTS_DB_SCHEMA`, the engine's `init-db`, `run` and `brief` commands, and the unused Kafka code and persister mapping are removed. Supersedes the rows above that give the job tables of its own, comma-separated text, or Kafka code kept for later. | USER (JatinS-eGov); to tell salaudeenn-egov and bhaswatmandal-egov |
| 2026-12-23 | The job keeps the insights-engine rules (R01-R12). What the console edits (`HCM.NBA_RULES`) does not reach the job. | USER |
| 2026-12-23 | Every try of a run has its own row in `nba.run`, also a failed one; the result of each rule is kept in its `rules` column, so `nba.run_rule` is not made. `nba.run` gets `meeting_at`. A problem that is not known to be solved (no data today, or a precondition not met) is not shown as solved. | USER (JatinS-eGov) confirmed the four tables; these details are CLAUDE, to be confirmed |
| 2026-12-23 | The field app uses the hackathon sandbox with tenant `kb`, not `health-demo` with tenant `demo`. The organisers' briefing deck gives each team its HCM app logins for `kb` on the sandbox. The address stays out of this repo: it goes in the app's local `.env`. | USER; source: Event |
| 2026-12-23 | The team uses its own deployed console (tenant `kb`, on the sandbox's HCM), not the organisers' console. | USER |
| 2026-12-23 | Where the login name is encrypted, the cards name a team with the same `TM-` code as the Superset dashboards, not `Team ` and the start of the id. So a team has one name in the app, in our tables and in Superset. A readable login is shown as it is. | CLAUDE, asked by bhaswatmandal-egov to show the user name; to be confirmed |
| 2026-12-23 | An action that the AI wrote gets its own accept or reject on every card. The rule's own action stays once per supervisor and rule version, so this adds to the row about accept / reject above. Answers to an AI text go to the AI only: they do not count in the penalty or for a rule change. | USER (bhaswatmandal-egov), sent to JatinS-eGov; the second sentence about the penalty is CLAUDE |
| 2026-12-23 | A problem of a worker always has its own row in `nba.recommendation`, and `team_names` is the name of this one worker, as plain text. Several places with one problem are still one row. The row about teams that have not synced is about the facility, so its `team_names` is empty. | USER (bhaswatmandal-egov); the empty name for that row is CLAUDE |
| 2026-12-23 | The penalty and AI layers are changed after the review of the engine: the list is saved before the AI writes, the most urgent facilities come first, missing AI texts are written in `nba.run`, and the AI's sentences are checked, not only their numbers. | USER (bhaswatmandal-egov) asked for the change; the details are CLAUDE, to be confirmed |
| 2026-12-23 | The learning step never changes a value that the campaign manager wrote, never makes `REPEAT_DELIVERIES` less important, and may take one change back but not go back and forth. Whether it may change rules without approval is still open. | CLAUDE, to be confirmed |
| 2026-12-23 | Days in a row survive one missed run, and each stock product has its own count and its own row. | CLAUDE, to be confirmed |
| 2026-12-23 | The DAG can be configured with one JSON Airflow Variable, `supervisor_nba_config`. It wins over the environment. `MDMS_SCHEMA_CODE` can be set in either (default `HCM-INSIGHTS.Ruleset`). | USER |
| 2026-12-23 | The variable `supervisor_nba_config` may also hold the ClickHouse and Postgres passwords, so that all settings are in one place (this replaces the earlier rule that refused them). Whoever may read Variables may then see them. | USER |
| 2026-12-23 | The rules of every campaign are read from one default MDMS tenant, set with `MDMS_TENANT_ID`. When it is not set, the campaign's own tenant is used, as before. | USER; the setting's name and the fallback are CLAUDE |
| 2026-12-23 | In `HCM.NBA_RULES` the insights-engine reads only the records with the code `INSIGHTS.<campaign number>` or `INSIGHTS.DEFAULT`, so the rules of `recommendation-engine` stay apart. | CLAUDE |
| 2026-12-23 | On the console's ruleset page, each rule is its own card and everything has one format. Rules cannot be added, deleted or renamed for now, only switched on and off (this replaces the earlier wish for "Add rule"). A further severity uses the rule's own measure in one direction that makes sense: only the number and the severity change. Each of the four severities is used once per rule; every line's severity stays a dropdown and can change to a free one (this replaces the earlier wish to fix it once chosen). A rule shows only `levels` or only `plansByCause`, whichever it has; with neither, `levels`. Dropdowns are the console's own component. | USER |
| 2026-12-23 | How: the recommendation engine is not changed. Rules that have both `levels` and `plansByCause` keep and show both. Default conditions joined by "and" stay, with editable numbers. Severity and cause lines can still be deleted. Which measure a further severity uses, per check: `LEVEL_CONDITION` in `severityRulesets.js` (coverage: the expected final coverage; late first dose: days in a row). A new action has a short list of causes. "A team has time to spare" is not offered there, because it never holds in an evening run. A new action for a cause gets the standard effect + 0.1. | CLAUDE, to be confirmed |
| 2026-12-23 | The ruleset page shows no message on a severity line that is less severe than the first line: it was unclear to read, and the user may add lines in any order. | USER |
| 2026-12-23 | The ruleset page shows no help text above the severity lines, because it would confuse. So the page does not say that the rule starts at the first line, or that the engine can raise a severity by itself. | USER |
| 2026-12-23 | `recommendation-engine`: severity of a problem = importance x size x days in a row. Importance is the severity of the rule in MDMS. | USER |
| 2026-12-23 | How: a special severity of a rule (`levels`) is the least that a problem gets. | CLAUDE |
| 2026-12-23 | `recommendation-engine`: the second standard deviation decides whether a problem is considered. | USER |
| 2026-12-23 | How: used only for the four rules about how a team works, together with the limit, and only with 30 teams or more. Not for coverage, children, doses and stock: on the real days it would have left out most facilities that ended below 80% coverage. | CLAUDE |
| 2026-12-23 | The severity rulesets card works like the other cards of a campaign: after a save the page goes back to the campaign, and the button then says "Edit severity rulesets". | USER |
| 2026-12-23 | Only `recommendation-engine` makes the lists. `insights-engine` is not used. | USER |
| 2026-12-23 | `recommendation-engine` starts by itself every evening, as its own service (`engine.daily`), for every campaign that runs today. The Airflow job is not changed. | USER |
| 2026-12-23 | A campaign without its own rules in MDMS uses the default rules of its type. | USER |
| 2026-12-23 | How: HCM's campaign search says which campaigns run today; the lists are made at 17:30 and again at 17:50; the copy of the default rules is used only for the run and not saved. | CLAUDE |
| 2026-12-24 | The DAG names a team by its login (`user_name`), not by the user UUID. An encrypted login becomes the same `TM-` code as in Superset, also in the text and evidence of the card. | USER |
| 2026-12-24 | The ruleset page says at the top why the rules exist: the next best actions are based on them. | USER; the wording is CLAUDE, to be confirmed |
| 2026-12-24 | An opened rule card always shows a short note on what the rule affects in the next best action. No separate info button, no line about switching the rule off on every card, and nothing about single numbers, because a rule has several. | USER; the wording is CLAUDE, to be confirmed |
| 2026-12-24 | The default rules of all four campaign types use easier, common words ("repeat dose" is now "double dose", "to date" is "since day 1", "team-days" is "extra time needed, in days of work for one team"). Limits and severities stay the same; the versions go up by 1. For bed nets it stays "recorded twice". | USER asked for easier words and gave "double dose"; the other words are CLAUDE, to be confirmed |
| 2026-12-24 | A run can cover every health facility of the campaign, not only the areas listed in its file. | USER |
| 2026-12-24 | How: a campaign file with an empty `boundaries` list takes its areas from the campaign's targets and visits in ClickHouse. A team without an area in the file gets the one with most of its visits so far, an estimate, so R11 (records in another team's carré) is weaker there. | CLAUDE |
| 2026-12-24 | New rule names in the default rules: "Potentially missed children", "Children with potential double doses", "Community Drug Distributors deviating from target areas", "Late first dose of the day". The notes on what the sync rule and the coverage rule affect now say what a higher or lower limit does. | USER gave the texts; the versions for bed nets (households, "Late first net of the day"; "Households recorded twice" stays) and polio ("Late first vaccination of the day") are CLAUDE, to be confirmed |
| 2026-12-24 | The four default rulesets were uploaded to the shared MDMS (`HCM.NBA_RULES`), and the new rule names were put in the saved rules of one test campaign. Other campaigns with their own saved rules keep the old texts. | USER |
| 2026-12-24 | AZT dashboard: only 15 fixed campaign days, the 5 with the most treatments in each round (15–19 Feb 2025, 5–9 Sep 2025, 12–16 Feb 2026); silver keeps every day. | USER |
| 2026-12-24 | The AZT data has no HCM campaign number, so it gets the synthetic `CMP-2026-02-12-999001`: in silver `campaign_number` of every AZT row, and as a column of every `su_azt_*` mart (from `su_azt_days.sql`). Bronze stays a plain copy of Postgres. Documented in `azt_supervisor_eod/DATA.md`. | USER |
| 2026-12-24 | AZT dashboards show only round 3 (Feb 2026, the round with next-best-action cards) of campaign `CMP-2026-02-12-999001`: every dataset is limited to it and the Round filter is removed, so the Campaign day filter lists 5 days. | USER |
| 2026-12-24 | AZT next-best-action tables: actions show one row per card with all its teams (the Team filter matches any of them) and community names instead of codes; repeated recommendations split a card per team, count up to the picked day and show the rule's name and severity; rule feedback lists every rule of the campaign, read from the job's latest run, with "Recommendations made". | USER |
| 2026-12-24 | nba_to_bronze copies nba.run by default (NBA_TABLES recommendation,decision,run), so the rule-feedback chart can list every rule and threshold of the latest run from stg_nba_run. | USER |
| 2026-12-24 | The app's insights page follows the design "Tonight's review redesign" (a canvas of the team): severity label, new or repeated, large Accept and Reject, evidence always visible, filters by severity, progress at the bottom. It replaces the expandable cards of the same day. | USER |
| 2026-12-24 | On the app's cards, only a repeated problem is marked; a new one has no "New" label. The severity is small, with only its first letter a capital, and the Accept and Reject buttons are lower. | USER |
| 2026-12-24 | After a Submit that worked, the app shows a success popup, and the footer with the Submit button is gone for that list. It comes back when a new list has actions without an answer. | USER; that the whole footer goes, not only the button, is CLAUDE |
| 2026-12-24 | No Suggest in the app any more: the button after a decision is removed. This replaces "A suggestion can be sent any time after deciding" (2026-12-23). The API and its table stay, but get no new suggestions from the app, so the penalty and the AI learn from accept, reject and the reject reasons only. | USER; the second part is what follows from it |
| 2026-12-24 | Accept and Reject are sent together with "Submit review" and can be changed until then; after that they are final. This changes the moment of "No Undo" (row of 2026-12-23), not the rule. No "Accept all", because accepted answers feed the penalty and the AI. | USER |
| 2026-12-24 | How: Submit works only when every action has an answer; the same action of the same rule version on several cards is one decision; leaving with answers that are not sent asks first; if sending fails, what is saved stays saved and the rest can be sent again. | CLAUDE: to be confirmed |
| 2026-12-24 | The design's large number ("0 of 120 expected") is not built: the API sends the evidence only as a sentence, so the app shows that. It needs the value and the limit as separate fields in the contract. | CLAUDE: to be confirmed |
| 2026-12-24 | In the app, a supervisor needs to see only the team, whether the problem is repeated and for how many days, the issue, the evidence, and accept / reject. The rule and its version are not shown in the app; they are still in the API and saved with each row. | USER |
| 2026-12-24 | The app cards also keep the action and the place, which that list does not name: accept / reject is about the action, the brief asks for "a short, ranked list of actions for tomorrow", and a problem about a place has no team. | CLAUDE: to be confirmed |

### Where we differ from the brief, or may (found 2026-12-23, not decided)

| Brief | Ours | To settle |
|---|---|---|
| Deliverable 2: "A recommendations table in the analytics store" that Superset reads from | Saved in Postgres | Copy the rows to the analytics store, or confirm that Superset reading Postgres is acceptable |
| Deliverable 4: records assigned "to the carré they fall in, using location, with the login kept only as a label" | R06, R09, R10 and R12 count by login and show on the team's assigned carré | Is that acceptable for rules about a team? |
| Starting rule: "all records synced after 17:00" (marked "not yet agreed") | R09 uses 15:00 | Decided; recheck when the organisers' frozen rule table arrives |
| Deliverable 4: assigned "using location" | R08 reads a table already totalled per carré, so it can't count by GPS | Accept it, or work out missed children from single records if the data allows |

---

## Links

- Insights engine: `../README.md`
- Rules, submission and official brief: `HACKATHON_GUIDELINES.md` in this folder
- **Official brief, word for word:** `brief/OFFICIAL_BRIEF.md`, a local copy that git ignores. `brief/evaluation-not-the-brief.md` is an evaluation, not the brief.
- Newer official brief (Google Doc): https://docs.google.com/document/d/16kShwc8FoPdYb_DBjCjXfdsAumJ8z4Jh_Z0iFGNp4nE/edit

- Problem statements (Google Doc): https://docs.google.com/document/d/1jyHb9a6mb5eNvNIwPwYB5fMvQVroYuUx4n_jNr5uBU0/edit?tab=t.oeq8qkegxswb
- Architecture: `ARCHITECTURE.md` in this folder · page: https://claude.ai/artifact/1bku4PcPd99azv2WXkzJmc
- **App API contract:** `APP_API_CONTRACT.md` in this folder
- Older insights API requirements, replaced by the contract: https://claude.ai/artifact/FBfC87CMtjALU2cu8KFnRb (private until shared)
- Ruleset JSON guide, explains every key in `mdms/default-ruleset.json`: https://claude.ai/artifact/7sLEs1kAAkgyf45jEpHoGj (private until shared)
- Team page (Claude artifact): https://claude.ai/artifact/FEc2t8pjA4cnKFidAjNvVN (slug `73463323-6d34-4b54-94c3-428bef53b8e9`, private until shared from claude.ai)

---

## Appendix: the Next Best Action brief, word for word

**Superseded:** this is the 21 December version. The newer brief adds a penalty model and a 6 PM meeting time; see `HACKATHON_GUIDELINES.md` section 5.

Copied from the tab "Supervisor Next Best Action Recommender" on 2026-12-21. Tables are reformatted as Markdown; the words are unchanged.

### Supervisor Next Best Action Recommendations

#### The problem
Health facility (CS) supervisors run an end-of-day meeting with their vaccination teams on every campaign day. For each boundary they oversee, they need a short, ranked list of next best actions for tomorrow, with the evidence behind each one.

Today the Superset supervisor dashboard shows indicators only. The supervisor turns tiles, tables and a map into actions by hand, or a page computes them on the fly. No recommendation is stored against a boundary and a day, so none can be revisited, compared or followed up.

#### What this costs
- Nothing is recorded. Actions are computed in the browser each time the page loads. Tomorrow, no one can see what each carré was told yesterday, or whether the same issue came back.
- Actions follow a login, not a place. Each row is tied to the team's app login, with the carré only as a label. The mock's own map flags teams recording outside their assigned carré, so the login doesn't reliably identify the boundary.
- Rules are locked in page code. Thresholds such as 10 refusals, 15 points behind plan or 25% wastage can't be reviewed, versioned or tuned per campaign without editing the dashboard.
- The meeting's decisions leave no trace. The mock asks the meeting to "agree an owner for each" action, but there's nowhere to record it.

#### Hypothesis: why is this valuable
Supervisors will act on recommendations that arrive ready for the meeting: ranked, tied to a carré and backed by the evidence that triggered them. Storing them by boundary and day lets the next meeting see what each carré was told and whether the same issue came back. That turns the dashboard from a set of indicators into a tool for following up.

#### What should be true at the end
For each persona
- CS supervisors see a ranked list of next best actions for their CS (level 4) and each of its carrés (level 5), with the evidence, in time for the end-of-day meeting. From it they decide what each team does tomorrow: revisit, move zones, bring a social mobiliser or call the team tonight.
- Vaccination teams (assumed) get the action for their assigned carré in the meeting. They don't use the dashboard.
- District or campaign managers (assumed) see several CSs, and decide where to send extra teams, vaccine or mobilisers the next day.

About the recommendations
- A daily run evaluates the rule set for every carré in a campaign and rolls the results up to the CS.
- Results are stored in a recommendations table in the analytics store that Superset reads from. The table is keyed by campaign, boundary code, campaign day and rule.
- Rules and thresholds are held as versioned configuration, not in dashboard code.
- The Superset supervisor dashboard has a recommendations view, filtered by campaign, boundary and day, and ranked by severity.

A recommendation is one stored row:

| Field | Example from the mock | Purpose |
|---|---|---|
| Boundary code and level | Carré 28, level 5 (rolls up to CS Démo, level 4) | The key. The team login is an attribute, not the key |
| Campaign and campaign day | nOPV2 R1, day 3 | Drives the daily view |
| Rule and severity | 10 or more refusals today; High | Ranking and filtering |
| Evidence | 18 refusals today, 54 since day 1 | Lets the supervisor check the trigger |
| Recommended action | Send the social mobiliser with the chef de carré or a religious leader tomorrow morning | What the team is asked to do |
| Rule version and generated-at time | v1; day 3, 18:40 Chad time | Traceability when rules or data change |

Starting rule set. The rules and thresholds are the mock's, as written, and haven't been agreed.

| Trigger (per carré, per day) | Severity | Action for tomorrow | Source |
|---|---|---|---|
| No vaccinations recorded | Critical | Call the team tonight; confirm vaccine and an on-time start | project_task_entity |
| Whole planned zone with no visits | Critical | Send the team to that zone first | Microplan zones, project_task_entity |
| 10 or more refusals today | High | Social mobiliser with the chef de carré or a religious leader | project_task_entity |
| 15 or more refusals to date | High | Target the mobiliser visit where refusals cluster on the map | project_task_entity (GPS) |
| Coverage more than 15 points behind plan | High | Move a second team in, or extend hours | project_task_entity, dm_targets_base |
| Implied vial wastage above 25% | High | Check opened-vial handling and end-of-day returns | dm_stock_transactions |
| 4 or more planned blocks with no visits | High | Revisit skipped streets before moving on | Microplan zones, project_task_entity |
| 30 or more missed children outstanding | Medium | Start with revisits before new streets | dm_missed_children_daily_by_node |
| All records synced after 17:00 | Medium | Ask the team to sync at midday | dm_cdd_sync_hourly |
| Minutes with 4 or more entries | Medium | Ask how entries were made; check the paper tally | dm_suspected_fraud |
| Records inside another team's carré | Medium | Check for double coverage with the host team | project_task_entity (GPS) |
| First vaccination after 09:00 | Low | Check the team reached the take-off point on time | project_task_entity |

Not in the first release
- Recording the owner, acceptance or outcome of each action agreed in the meeting.
- Sending recommendations to the field app, SMS or messaging.
- Learned or model-based ranking. The first release uses only the stated rules.
- Changes to what the field app captures.
