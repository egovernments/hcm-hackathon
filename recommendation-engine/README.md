# Recommendation engine: Supervisor Next Best Action

Every evening it reads the campaign data, applies the campaign's rules, lets the AI improve the plan, and gives each health facility supervisor a short ranked list for tomorrow.

```
ClickHouse (campaign data) -> rules from MDMS -> penalty from earlier feedback -> AI -> our ClickHouse -> Superset
                                                                                              -> Kafka -> app service -> APK
supervisor's decision and reason -> app service -> Postgres -> penalty and AI of the next day
```

| Step | File |
|---|---|
| Rules: severity, limits, `planOfAction`. One default record per campaign type, one own record per campaign | `mdms/`, `engine/mdms.py`, `engine/ruleset.py` |
| A new campaign gets a copy of the default rules of its type. The campaign manager can edit the copy | `engine/autofill.py` |
| Read the data | `engine/facts.py`, `engine/sql/` |
| Penalty: 0 without feedback, so the rules decide. It grows when supervisors reject or change a plan | `engine/feedback.py` |
| Find the cause, choose the plan, set severity and order | `engine/evaluate.py` |
| AI: one call per facility. Code checks every number, place and team in the answer; if the check fails, the plan from the rules stays | `engine/ai.py` |
| Save, send to Kafka, serve the app | `engine/store.py`, `engine/publish.py`, `engine/app_api.py` |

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
| `NBA_PG` | recommendations and decisions |
| `USER_URL` | DIGIT user service, checks the login of the app user (`NBA_LOCAL=1` on a laptop) |
| `ANTHROPIC_API_KEY` | only when `--ai-model` is used |

## App calls

- `GET /nba/v1/recommendations?campaignNumber=&day=&facility=` gives the summary, the main numbers and the ranked list.
- `POST /nba/v1/decisions` takes a list of decisions: `ACCEPTED`, `CHANGED` or `REJECTED`. Changed and rejected need a `reason`; `finalAction` is what the supervisor will do instead. Sending twice is safe.

## Known limits

- Only the AZT default rules are tuned with data. Another campaign type needs its own default record.
- In the evening many records are still on the phones (on one past day only 37% had arrived at 18:00). So a live run judges coverage, unreached communities and missed children up to yesterday, and only where at least 75% of the teams have synced today (`TEAMS_NOT_SYNCED`, limit in MDMS). Other facilities are first told which teams must sync. Run it several times in the evening, for example every 30 minutes, so the list gets complete as teams sync.
- At 18:00 most lists are therefore only partly complete. What they show agreed with the complete data in about 6 to 9 of 10 cases on two past days.
- The app service checks who the user is, but not yet whether the facility is theirs.
