# Recommendation engine: Supervisor Next Best Action

Every evening it reads the campaign data, applies the campaign's rules, lets the AI improve the plan, and gives each health facility supervisor a short ranked list for tomorrow.

```
17:00 job: rules of the campaign (MDMS) -> queries on ClickHouse -> penalty and AI -> Postgres -> Superset
                                                                                               -> app service -> APK
supervisor accepts, rejects or suggests -> app service -> Postgres -> penalty of the next day
                                                                  -> AI changes the campaign's own rules in MDMS
                                                                  -> AI suggests changes to the default rules -> dashboard -> campaign manager
```

| Step | File |
|---|---|
| Rules: severity, limits, `planOfAction`. One default record per campaign type, one own record per campaign | `mdms/`, `engine/mdms.py`, `engine/ruleset.py` |
| A new campaign gets a copy of the default rules of its type. The campaign manager can edit the copy | `engine/autofill.py` |
| Start the job every evening for each campaign that runs today. A campaign without its own rules uses the default ones of its type | `engine/daily.py`, `engine/campaigns.py` |
| Read the data | `engine/facts.py`, `engine/sql/` |
| Priority of each problem, penalty and score of each plan | `engine/score.py`, `engine/feedback.py` |
| Find the cause, choose the plan, set severity and order | `engine/evaluate.py` |
| AI: one call per facility, after the list is saved. Code checks the answer; if the check fails, the plan from the rules stays | `engine/ai.py`, `engine/wording.py` |
| Save in Postgres, serve the app | `engine/store.py`, `engine/postgres_tables.sql`, `engine/app_api.py`, `engine/brief.py` |
| Learn from the feedback: change the campaign's rules, suggest changes to the default rules | `engine/learn.py` |

Postgres is the only place where our results are kept. The Airflow job `supervisor_next_best_action_daily` saves the results of `insights-engine` in the same tables; run only one of the two engines for a campaign, because `engine.run` replaces the rows of the day. This engine copies nothing to ClickHouse or Kafka: the app and the penalty read Postgres. The Airflow job `nba_to_bronze` copies the rows to ClickHouse for the dashboard, so the dashboard shows a new list only after the next copy. ClickHouse holds the campaign data, and this engine only reads it.

## Priority and penalty

The formulas come from the product specification. All numbers are in MDMS (`penalty`, and `effect` and `teamHours` of each plan).

```
priority of a problem = importance x size x days factor                                 at most 100
   importance: from the severity of the rule in MDMS: critical 100, high 60, medium 30, low 10
   size:   how many times over the rule's limit, at most 2
   days:   +10% for each more day in a row, at most +30%
severity of a problem = the highest severity whose number the priority reaches: 100 critical, 60 high, 30 medium, else low
score of a plan       = priority x effect - 3 x team hours - penalty
   priority: the highest of the same group (coverage, no deliveries and missed children are one group; refusals are one)
   effect:   share of the problem the plan may solve, 0 to 1
penalty of a plan     = 10 x (1 - suitability) + shown again (0, 2 or 5) + wrong time (0 or 5)
   suitability: (4 + accepted) / (5 + accepted + unsuitable). Answers of the same facility count fully, the same LGA 2/3, others 1/3
```

- So the severity in MDMS is the importance of the rule, and the list shows the severity of the problem. A medium rule that is twice over its limit gives a high problem. When the rule sets a special severity for a case (`levels`), the problem gets at least that one. `nba.recommendation.score_parts` keeps the importance and the size.
- How a team works (`MANY_ENTRIES_PER_MINUTE`, `OUTSIDE_ASSIGNED_AREA`, `LATE_FIRST_DELIVERY`, `LATE_SYNC`) is a problem only when the team is over the limit **and** unusual: more than 2 standard deviations worse than the average team of the campaign that day. With fewer than 30 teams only the limit counts. The other rules use only the limit: when most facilities are behind the plan, none of them is unusual, and all of them need help.
- The plan with the best score is used. Problems of one severity are sorted by score. Without feedback every plan has the same suitability (0.8), so the rules decide.
- Each supervisor answers a version of a rule once, so one supervisor counts once per version. An action that the AI wrote is answered on its own card. Those answers go to the AI only: they do not count in the penalty or for a rule change.
- Only the reason `UNSUITABLE_ACTION` counts against a plan. `NO_RESOURCES` leaves the plan out for one day, `WRONG_TIME` costs points for one day. The points for "shown again" and "wrong time" are not used for critical problems. The AI sees all reasons.
- A plan is left out when its own facility just rejected it as unsuitable, or when suitability falls below 0.5. If no other plan fits, it stays with a warning for the AI, so a problem is never hidden.
- Feedback never changes that day's list, and a supervisor cannot change a rule. A plan with a new text in MDMS starts without a penalty.
- `effect` and `teamHours` are first guesses. The campaign experts must approve them.
- Not used from the specification: the choice between phone and dashboard (nothing records who viewed what), sharing extra teams between facilities (the data has staff and attendance, but we have not found which team is free), and its waiting time of 20 answers in 5 days with at most 0.05 change a day (a campaign here is only 4 days).

The AI gets no names, logins or GPS points. Workers are "Team A", "Team B". Phone numbers, mail addresses and the teams' login names are removed from the supervisors' texts.

The AI's text is refused, and the rule's own action stays, when it
- has a number, place or team that is not in the facts, or gives a number to the wrong team
- sends one team to two places at the same time
- gives medical advice, blames somebody, has a link or phone number, or says that nothing has to be done. Such words are allowed only when the rule's own action has them
- is too long for a card

These checks look for known patterns. They cannot prove that a sentence is true.

## How the rules learn

With `--learn-model` the job first reads what supervisors said about the lists of the days before, and one AI call per campaign proposes changes. The code decides what is allowed:

- A rule needs at least 5 answers from 3 facilities about its present version. At most 3 changes a day, and only once a day.
- The AI changes only the severity and the action. It never changes a limit and never switches a rule off, so an alert can become less important, but supervisors cannot make it disappear by rejecting it.
- Severity moves one step at a time and stays at most one step from the default of the campaign type. Only people give or take away `critical`.
- A new plan text has no new numbers, no new placeholders, no phone numbers or links, says nothing new about medicine, blames nobody and always asks for a step.
- A child with two doses (`REPEAT_DELIVERIES`) never becomes less important.
- The AI may take one change back. After that the value is for the campaign manager, so it cannot go back and forth.
- What the campaign manager wrote is never changed. The engine sees this when a value is not the default of the type and not the AI's last value. So after a change of the default rules, older campaigns keep their own values too. If the manager edits the rules at the same moment, the AI change is dropped.

Each change is used at once: the rule gets a new `version` in the campaign's record in MDMS, with the reason in `changeNote`, and supervisors are asked about it again. The console shows the new severity and action already filled in, and the campaign manager can change them. The console must also raise the rule's `version` with each change, or supervisors are not asked again. Postgres (`nba.rule_change`) keeps the old value, the new value and the number of answers.

The default rules of a campaign type are never changed by the AI. AI changes that are in force in a campaign become suggestions (`nba.rule_suggestion`). When the campaign manager takes one over into the default rules, it disappears from the list.

## Default rules per campaign type

`mdms/rules/` has one list for each campaign type of the console: `AZT`, `MR-DN` (SMC), `Bednet` and `POLIO`. All have the same 13 rules. The limits, texts and status words differ.

- Most limits come from past campaigns: a rule should list about 1 in 10 facilities, or facilities that mostly ended badly. `changeNote` says what the past campaigns showed; a rule without it has a chosen limit. A rule that the records of a type cannot answer is off (`MISSED_CHILDREN` for `Bednet`).
- Only `BENEFICIARY_REFUSED` counts as a refusal. `VISITED` with vomiting or redose is a new dose for a child that already has a dose record.
- `status.laterDoses` (SMC: `DELIVERED`) names records of doses that the family gives on the next days. They are saved together with dose 1 and are not visits.
- `OUTSIDE_ASSIGNED_AREA` works only where the code of a community starts with the code of its facility.

Another campaign type needs its own record `<type>.DEFAULT` in MDMS, no code.

## Run

```
pip install -r requirements.txt
python mdms/load_rules.py                                   # local MDMS only (MDMS_URL)
python -m engine.autofill                                   # waits for new campaigns
python -m engine.app_api                                    # http://127.0.0.1:8095/docs
python -m engine.daily --at 17:30,17:50 [--ai-model claude-opus-5-6 --ai-top 10]      # waits, and makes the lists of all campaigns that run today; --once: now
python -m engine.run --campaign NUMBER --from 2026-02-14 --to 2026-02-14 [--ai-model claude-opus-5-6 --ai-top 10 --ai-facility CODE --max-calls 12] [--learn-model claude-opus-5-6]
python -m engine.learn --campaign NUMBER --day 2026-02-15 --dry-run      # show the rule changes, save nothing
python -m pytest tests                                      # needs NBA_PG
python -m ruff check .                                      # style and security checks
```

`--ai-top 10` asks the AI for the 10 most urgent facilities: worst severity, then most days in a row, then priority. The list is saved first and the AI's texts follow, so a slow AI never delays the list. When texts are missing, `nba.run` stays a `success` and its `error` says how many and why.

Settings come from the environment, never from a file in this repo:

| Setting | Use |
|---|---|
| `CH_HOST, CH_PORT, CH_DATABASE, CH_USER, CH_PASSWORD, CH_SCHEME` | campaign data, read only |
| `MDMS_URL`, or `HCM_BASE_URL, HCM_USERNAME, HCM_PASSWORD`; and `HCM_TENANT_ID` | rules |
| `KAFKA_BOOTSTRAP` | only `engine.autofill`: news about new campaigns |
| `NBA_PG` | our Postgres: recommendations, the supervisors' feedback, rule changes and suggestions |
| `HCM_BASE_URL, HCM_USERNAME, HCM_PASSWORD, HCM_TENANT_ID` | also for the app service: it asks HCM who the app user is (`NBA_LOCAL=1` on a laptop) |
| `NBA_TIMEZONE` | only `engine.daily`: the clock for its start times, for example `Asia/Kolkata` |
| `ANTHROPIC_API_KEY` | only when `--ai-model` or `--learn-model` is used |

## Daily start

`engine.daily` asks HCM which live campaigns run today and makes the list of each one, one after the other. The second time adds what the teams synced in between.

- The rules are the campaign's own record in MDMS. When there is none, the default rules of its type are used with the campaign's dates. This copy is not saved, and `nba.run.rules_source` says `mdms default`.
- A campaign without delivery records today gets no list, and the log says so. One failed campaign does not stop the others. When HCM does not answer, the next time tries again.
- The HCM login needs the campaign search (`/project-factory/v1/project-type/search`).

## Superset

Superset reads Postgres directly and needs the package `psycopg2-binary`. Give it its own login that can only read what the dashboard shows:

```sql
CREATE ROLE superset_read LOGIN;      -- set the password with \password, not in a file
GRANT USAGE ON SCHEMA nba TO superset_read;
GRANT SELECT ON nba.action_list, nba.facility_list, nba.rule_change, nba.rule_suggestion TO superset_read;
```

- `nba.action_list`: the meeting table (Severity, Team, Locality, Issue, Detail, Action for tomorrow), the `Limit` of the rule, a `status`, and filters
  - `status` is `new`, `repeated` (also in the list of the day before) or `solved`. Sort by `severity_rank`, `rank`: solved problems come last and have no rank.
  - Solved: the problem was in a list of the last two days, and the first newer check of the same rule does not find it. A rule that was not checked again, or got other limits, does not solve anything. It is worked out in the view, not saved, so the app and the penalty never see it.
  - `level_five_code` is the health facility. In the tables of `insights-engine` it is the area below the facility.
- `nba.facility_list`: opening lines and main numbers of each facility, also of those without a problem
- `nba.rule_suggestion`: suggested changes to the default rules of a campaign type; `nba.rule_change`: what the AI changed in a campaign

## App calls

Three calls, as written in the team's contract (`health-campaign-services/insights-engine/docs/APP_API_CONTRACT.md`, with examples). Each body has `RequestInfo.authToken`. The supervisor is taken from this login, never from the message.

| Call | Body | What it does |
|---|---|---|
| `POST /insights/v1/_search` | `campaignNumber`, `boundaryCode` | The newest list of a health facility, or only the cards of one community |
| `POST /insights/v1/decision/_create` | `insightId`, `decision` (`ACCEPTED`, `REJECTED`), `reason`, `reasonCode` | Saves the answer, once per supervisor, rule and version of the rule, or once per card when the AI wrote its action. It is final |
| `POST /insights/v1/suggestion/_create` | `insightId`, `suggestion`, `id` | Saves the supervisor's own idea, as often as wanted after the answer |

- The service has no home page: `/` answers 404. `/health` tells if it and its database work, `/docs` lists the calls.
- `campaignDay` is `null`: the list is not ready yet. `insights` is empty and `campaignDay` is set: no issues.
- A rejection needs a `reasonCode`, or words in `reason`. **The penalty counts only codes**; words reach only the AI. Codes: `UNSUITABLE_ACTION`, `NO_RESOURCES`, `WRONG_TIME`, `INACCURATE_EVIDENCE`, `ALREADY_DONE`, `DUPLICATE`, `OUTSIDE_RESPONSIBILITY`, `OTHER_PRIORITY`, `OTHER` (needs words too).
- `insights` starts with the most severe card. Each rule in `rules` has its own `evidence` and `action`.
- `team` is the login name of one worker (`team_names` in the table), also in the texts of the card and in Superset. A problem of a worker always has its own row, also when many workers have it. Where the campaign data keeps the login encrypted, it is the short code of the Superset dashboards (`TM-1A2B3C4D`); we do not decrypt it. It is empty when the problem is about a place, or about several teams that have not synced.
- `id` of a suggestion is a UUID that the phone makes, so sending twice saves it once. Without it the service makes one.
- Errors: `{"Errors": [{"code": "...", "message": "..."}]}` with `INVALID_REQUEST` or `REASON_REQUIRED` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `BOUNDARY_NOT_FOUND` or `INSIGHT_NOT_FOUND` (404), `ALREADY_DECIDED` or `DECISION_REQUIRED` (409), `SERVICE_UNAVAILABLE` (503). The same decision sent again is not an error.
- Which role may call which API is checked as the DIGIT gateway does it for the health campaign services: the exact address and role in the access list of MDMS (`ACCESSCONTROL-ACTIONS-TEST`, `ACCESSCONTROL-ROLEACTIONS`), read again every five minutes. Until our three APIs are in that list, only `HEALTH_FACILITY_SUPERVISOR` may call them.
- A supervisor sees only boundaries of projects assigned to them in that campaign. The service asks HCM for this with its own login, and no setting switches it off. A demo login needs a project of the campaign too. If HCM has no project with the campaign's number (older projects have a number each), the campaign type must be the same instead.

## Known limits

- Campaigns of one type that run in one tenant on the same days are kept apart by their campaign number. Older projects have a number per project; there only the campaign type tells them apart.
- The code writes rules only to a local MDMS (`MDMS_URL`). In a shared environment the learning step stops with an error and the list is made with the rules as they are.
- Most default limits of AZT, SMC (`MR-DN`) and bed nets (`Bednet`) come from past campaigns. The data has no past `POLIO` campaign, so its limits are taken from AZT and must be checked in the first round.
- In the evening many records are still on the phones (on one past day only 37% had arrived at 18:00). So a live run judges coverage, unreached communities and missed children up to yesterday, and only where at least 75% of the teams have synced today (`TEAMS_NOT_SYNCED`, limit in MDMS). Other facilities are first told which teams must sync. Run it several times in the evening, for example every 30 minutes, so the list gets complete as teams sync.
- At 18:00 most lists are therefore only partly complete. What they show agreed with the complete data in about 6 to 9 of 10 cases on two past days.
- A supervisor login without a project in the campaign gets 403 from the app service, because it checks that the facility is theirs.
- Tables from before 23 December have no place for the new answers. Drop the schema `nba` and run the job again; there was no real feedback yet.
