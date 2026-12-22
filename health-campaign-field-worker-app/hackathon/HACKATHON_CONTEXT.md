# Hackathon context: Supervisor Next Best Action

Living context file for the hackathon. Copy this folder into the hackathon project so it starts with full context.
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
| 1 | **Rules table**: 12 rules, each a SQL query plus thresholds; per campaign, versioned, with audit fields; loaded from the backend (no screen) | Technical team | Must-have |
| 2 | **Daily cron job**: runs the rule queries every evening and saves the results | Automatic | Must-have |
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

### Why the app (two purposes)
1. **Ease of use:** the supervisor sees the brief on the phone they already carry, in time for the meeting. Superset stays the place for full detail.
2. **Feedback and audit:** every rejection records what the supervisor would do instead and why. This is the decision log, and it is the input for improving the rules.

### What "the engine improves" means (rules only, no ML)
The engine stays rules only. Improvement is a human loop: the technical team reviews rejection rates and reasons per rule (in Superset) and publishes a new rule version with changed thresholds or a changed action. Each decision row stores the rule version it was made against, so before and after can be compared.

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
| Rule version | v1 |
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

Key clarifications from the discussion:
- **Superset** is a dashboard tool: it reads the database and shows charts; it doesn't store our data and can't take input. Hence the separate web page for decisions.
- **Daily findings** are saved in the recommendations table in ClickHouse, the same database Superset reads.
- **Rules = queries + parameters + labels.** Thresholds stay outside the SQL. The doc doesn't say who edits rules, when or how; default is the technical team, per campaign, from the backend.
- **"CS"** = health facility (Centre de Santé) supervisor, not "campaign supervisor".
- **Boundary of a record:** start with the boundary code on the record (`locality` / `level_five_code`); add a GPS check only if the organizers give carré outlines.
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
- **Fix:** rules live in versioned configuration; each stored row records its rule version.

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

- **Where we write (blocker):** the sandbox database (PostgreSQL and ClickHouse) is read-only for teams. We need somewhere to store recommendations, decisions and the readiness log that Superset can read. First choice: ask the organisers for a writable ClickHouse database of our own. Fallback: run our own ClickHouse container on the sandbox and ask them to connect Superset to it; its data is lost on redeploy.
- **Run time:** the brief assumes the supervisor's end-of-day meeting is at 18:00 local time. The current Airflow job is set to 18:30, so it must move earlier and finish before 18:00.
- **Penalty model:** definition open (section 1c).
- **Firebase:** the team will set it up and add `google-services.json`. Push needs that file in `android/app` and a build with `-PUSE_GOOGLE_SERVICES`.
- **Data access (blocker):** the rules read from `project_task_entity`, `dm_stock_transactions`, `dm_missed_children_daily_by_node`, `dm_cdd_sync_hourly`, `dm_suspected_fraud`, `dm_targets_base` and the microplan zones. Ask the organizers early for access, or for sample data.
- **Thresholds not agreed:** the brief says the starting rules are the mock's and "haven't been agreed". Keep every threshold in configuration.
- **Assumed personas:** vaccination teams and district/campaign managers are marked "(assumed)" in the brief.
- **Overlap with #3 (Anomaly Flagging):** confirm whether they're separate tracks.
- **Hackathon format:** 22–24 December; rules, criteria and submission items are in `HACKATHON_GUIDELINES.md`. The submission deadline is not announced.
- **The mock:** received 2026-12-21 (see `ARCHITECTURE.md` section 7).
- **Field app change (section 1b), open points:**
  - Who sends the push? The existing backend `NOTIFICATION` service (we need its send API), or the cron job calling FCM directly.
  - Facility → boundary: the push targets a facility ID, but recommendations are keyed by boundary code; we need the CS's boundary code for each facility.
  - Offline: does a decision need to be saved offline and synced later, like other app data, or is online-only enough for the demo?
  - Reject reason: free text only, or a short preset list plus free text? A preset list is easier to analyse per rule.
  - Is the "owner" per action still needed, or do accept/reject plus the alternative cover it?
  - Wording: "campaign supervisor" in the change request is read as the **CS (health facility) supervisor**, role `HEALTH_FACILITY_SUPERVISOR`.
- **Full list of questions for the organizers:** `ARCHITECTURE.md` section 9 (carré outlines, block definition, rule ownership, ClickHouse write access, Superset version, user → boundary data, team-rule attribution, meeting time, decision log).

---

## 7. Decision log

| Date | Decision |
|---|---|
| 2026-12-21 | Read all 6 problem statements; analysis ranked #2 Dedup first and #6 Next Best Action second. |
| 2026-12-21 | Team chose #6 Supervisor Next Best Action. |
| 2026-12-21 | Wrote the "Your understanding of the use case" text for the registration form. |
| 2026-12-21 | Created this context file and the team page (Claude artifact). |
| 2026-12-21 | Architecture: ClickHouse is the analytics store; rules live in a versioned table in ClickHouse; a scheduled job runs SQL rules. |
| 2026-12-21 | Source data will be provided by the organizers; no data generator. |
| 2026-12-21 | Wrote the high-level architecture: `ARCHITECTURE.md` and the architecture page. |
| 2026-12-21 | Received the mock ("Supervisor End of Day Meeting.html"); took its table and column names as working assumptions. |
| 2026-12-22 | Final scope agreed: rules table, daily cron job, recommendations table, Superset dashboard (view only), decision log web page (differentiator). |
| 2026-12-22 | Rules are per campaign, loaded from the backend with versioning and audit; no rule-editing screen in the first release. |
| 2026-12-22 | Every daily check is saved (not only failures), so improvement and time-range comparisons are possible. |
| 2026-12-22 | Boundary of a record: use the record's boundary code first; GPS check only if carré outlines are provided. |
| 2026-12-22 | Change: after the daily run, every CS supervisor gets a push notification and sees an insights brief page in the field app, one card per recommendation (Severity, Team, Locality, Issue, Detail, Action for tomorrow). |
| 2026-12-22 | Change: each card can be accepted or rejected; a rejection captures the supervisor's own recommendation and reason; every decision goes to an append-only decision log with time and audit details. Replaces the separate decision log web page. |
| 2026-12-22 | Penalty model confirmed in scope (baseline deliverable 3 in the newer brief). How it works is not decided yet. |
| 2026-12-22 | We push only to the `the-daily-dozen` branch, no other branch. |
| 2026-12-22 | The team will set up Firebase and add `google-services.json` for push notifications. |
| 2026-12-22 | Team size confirmed as 6: Sruthi, Jatin, Bhaswat, Salaudeen, Pranav, Mayank. Matches the master sheet and `teams.yml` on `main`. The guidelines say 3 to 5, so check with the organisers. |

---

## Links

- Rules, submission and official brief: `HACKATHON_GUIDELINES.md` in this folder
- Newer official brief (Google Doc): https://docs.google.com/document/d/16kShwc8FoPdYb_DBjCjXfdsAumJ8z4Jh_Z0iFGNp4nE/edit

- Problem statements (Google Doc): https://docs.google.com/document/d/1jyHb9a6mb5eNvNIwPwYB5fMvQVroYuUx4n_jNr5uBU0/edit?tab=t.oeq8qkegxswb
- Architecture: `ARCHITECTURE.md` in this folder · page: https://claude.ai/artifact/1bku4PcPd99azv2WXkzJmc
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
