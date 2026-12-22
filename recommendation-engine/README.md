# Recommendation engine: Supervisor Next Best Action

Every evening it reads the campaign data, applies the campaign's rules, lets the AI improve the plan, and gives each health facility supervisor a short ranked list for tomorrow.

```
ClickHouse (campaign data) -> rules from MDMS -> penalty from earlier feedback -> AI -> our ClickHouse -> Superset
                                                                                              -> Kafka -> app service -> APK
supervisor's feedback and reason -> app service -> Postgres -> penalty and AI of the next day
```

| Step | File |
|---|---|
| Rules: severity, limits, `planOfAction`. One default record per campaign type, one own record per campaign | `mdms/`, `engine/mdms.py`, `engine/ruleset.py` |
| A new campaign gets a copy of the default rules of its type. The campaign manager can edit the copy | `engine/autofill.py` |
| Read the data | `engine/facts.py`, `engine/sql/` |
| Priority of each problem, penalty and score of each plan | `engine/score.py`, `engine/feedback.py` |
| Find the cause, choose the plan, set severity and order | `engine/evaluate.py` |
| AI: one call per facility. Code checks every number, place and team in the answer; if the check fails, the plan from the rules stays | `engine/ai.py` |
| Save, send to Kafka, serve the app | `engine/store.py`, `engine/publish.py`, `engine/app_api.py` |

## Priority and penalty

The formulas come from the product specification. All numbers are in MDMS (`penalty`, and `effect` and `teamHours` of each plan).

```
priority of a problem = weight of its severity x size x days factor                     at most 100
   weight: critical 100, high 60, medium 30, low 10
   size:   how many times over the rule's limit, at most 2
   days:   +10% for each more day in a row, at most +30%
score of a plan       = priority x effect - 3 x team hours - penalty
   priority: the highest of the same group (coverage, no deliveries and missed children are one group; refusals are one)
   effect:   share of the problem the plan may solve, 0 to 1
penalty of a plan     = 10 x (1 - suitability) + shown again (0, 2 or 5) + wrong time (0 or 5)
   suitability: (4 + accepted) / (5 + accepted + unsuitable). Answers of the same facility count fully, the same LGA 2/3, others 1/3
```

- The plan with the best score is used. Problems of one severity are sorted by score. Without feedback every plan has the same suitability (0.8), so the rules decide.
- Only the reason `UNSUITABLE_ACTION` counts against a plan. `NO_RESOURCES` leaves the plan out for one day, `WRONG_TIME` costs points for one day. The points for "shown again" and "wrong time" are not used for critical problems. The AI sees all reasons.
- A plan is left out when its own facility just rejected it as unsuitable, or when suitability falls below 0.5. If no other plan fits, it stays with a warning for the AI, so a problem is never hidden.
- Feedback never changes the rules, the severity, the priority or that day's list. A plan with a new text in MDMS starts without a penalty.
- `effect` and `teamHours` are first guesses. The campaign experts must approve them.
- Not used from the specification: the choice between phone and dashboard (nothing records who viewed what), sharing extra teams between facilities (the data has staff and attendance, but we have not found which team is free), and its waiting time of 20 answers in 5 days with at most 0.05 change a day (a campaign here is only 4 days).

The AI gets no names, logins or GPS points. Workers are "Team A", "Team B". Phone numbers and mail addresses are removed from the supervisors' texts.

## Run

```
pip install -r requirements.txt
python mdms/load_rules.py                                   # local MDMS only (MDMS_URL)
python -m engine.autofill                                   # waits for new campaigns
python -m engine.app_api                                    # http://127.0.0.1:8095/docs
python -m engine.run --campaign NUMBER --from 2026-02-14 --to 2026-02-14 [--ai-model claude-opus-5-6 --ai-facility CODE --max-calls 3]
python -m pytest tests                                      # needs NBA_PG; also KAFKA_BOOTSTRAP for the Kafka test
```

Settings come from the environment, never from a file in this repo:

| Setting | Use |
|---|---|
| `CH_HOST, CH_PORT, CH_DATABASE, CH_USER, CH_PASSWORD, CH_SCHEME` | campaign data, read only |
| `OUT_CH_...` (same names) | our ClickHouse for the results |
| `MDMS_URL`, or `HCM_BASE_URL, HCM_USERNAME, HCM_PASSWORD`; and `HCM_TENANT_ID` | rules |
| `KAFKA_BOOTSTRAP`, `NBA_TOPIC` | list for the app (topic `nba-recommendations`) |
| `NBA_PG` | copy of the recommendations for the app, and the supervisors' feedback |
| `USER_URL` | DIGIT user service, checks the login of the app user (`NBA_LOCAL=1` on a laptop) |
| `ANTHROPIC_API_KEY` | only when `--ai-model` is used |

## App calls

- `GET /nba/v1/recommendations?campaignNumber=&day=&facility=` gives the summary, the main numbers and the ranked list.
- `POST /nba/v1/decisions` takes a list of decisions: `ACCEPTED`, `CHANGED` or `REJECTED`. Changed and rejected need a `reasonCode` (`UNSUITABLE_ACTION`, `NO_RESOURCES`, `WRONG_TIME`, `INACCURATE_EVIDENCE`, `ALREADY_DONE`, `DUPLICATE`, `OUTSIDE_RESPONSIBILITY`, `OTHER_PRIORITY`, `OTHER`); `reason` is free text, needed only for `OTHER`; `finalAction` is the supervisor's own action, needed for `CHANGED`. A severity cannot be sent. Sending twice is safe.

## Known limits

- Only the AZT default rules are tuned with data. Another campaign type needs its own default record.
- In the evening many records are still on the phones (on one past day only 37% had arrived at 18:00). So a live run judges coverage, unreached communities and missed children up to yesterday, and only where at least 75% of the teams have synced today (`TEAMS_NOT_SYNCED`, limit in MDMS). Other facilities are first told which teams must sync. Run it several times in the evening, for example every 30 minutes, so the list gets complete as teams sync.
- At 18:00 most lists are therefore only partly complete. What they show agreed with the complete data in about 6 to 9 of 10 cases on two past days.
- The app service checks who the user is, but not yet whether the facility is theirs.
