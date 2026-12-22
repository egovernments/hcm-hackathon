# FieldWatch: field activity and anomaly flagging (HCM Hackathon use case 05)

Team Unknown. Watches frontline delivery activity, **flags anomalies with configurable
rules, and follows each flag through review, validation, action and closure** with a
full audit trail. Flags are signals for a supervisor to check, never findings against a worker.

## Run it (Python 3.10+, `pip install -r requirements.txt`)

```bash
python -m fieldwatch.cli generate --out data/seed   # synthetic SMC campaign day, planted anomalies
python -m fieldwatch.cli demo --data data/seed --out out
python -m pytest -q                                  # 18 tests
```

`demo` runs the whole loop: raise flags with the default rules, send alerts (to an outbox
folder), simulate supervisors validating real issues and dismissing false alarms, **suggest
rule changes from those dismissals**, apply them without code, and re-score on the same
day *and on a held-out day with a different random seed*.

## What is built (baseline deliverables)

| # | Deliverable | Where |
|---|---|---|
| 1 | HCM-shaped ingestion (**synthetic replay**; live adapter documented) | `fieldwatch/generate.py`, `dataset.py`, `docs/DATA_MAPPING.md` |
| 2 | Activity per worker/team (counts, timestamps, GPS pings, coverage of assigned households) | `dataset.py`, `checks.py` |
| 3 | **Seven** anomaly checks across five data types (brief asks for 3) | `checks.py` |
| 4 | Rules as config, no code: anomaly, severity, who acts, scope per campaign/setting | `rules/default.yml`, `engine.py` |
| 5 | Supervisor view: dashboard + map | **Not built yet** (see below) |
| 6 | Alert beyond in-app, routed to the responsible supervisor only | `alerts.py` (email outbox; pluggable channel) |
| 7 | Tracked workflow with audit trail; dismissal needs a reason | `workflow.py`, `store.py` |
| 8 | Dismissal feedback per rule, threshold suggestions | `tune.py` |
| 9 | Metrics computed by the system, plus accuracy vs planted anomalies | `metrics.py` |
| 10 | Guardrails enforced in code and tested | `workflow.py`, `explain.py`, tests |
| 11 | Reusable: repo, README, MIT licence, seed generator | this folder |

Checks: `location_outside_area`, `delivery_time_window`, `delivery_rate`, `load_mismatch`,
`device_not_synced`, `skipped_households`, `duplicate_beneficiary`.

## Results on the seed data (reproducible: seed 7)

* Planted anomalies caught: **12/12**. Default rules raise 18 flags, 6 of them false alarms
  that mimic legitimate unusual cases (precision 66.7%).
* After supervisor dismissals, suggested thresholds remove those false alarms while still
  catching all 12. On a held-out day (seed 8): default 19 flags / precision 63.2%,
  tuned 12 flags / precision 100%, recall 100% in both.
* **Read these honestly:** the near-miss cases were written by us to be separable, so this
  shows the feedback loop works, not real-world accuracy. Real data will be messier.
* Median event-to-flag is ~40 min because end-of-day checks (load, skipped, sync) fire at
  the end of the shift, and phones sync every 12-28 min. Per-event checks are faster.
  Skipped-household detection happens at end of day in this version; a mid-day progress
  check is a stretch.

## Guardrails

Flag wording is "Worth checking: ..." with a possible innocent reason; no check can
penalise a worker; a supervisor can only see and act on their own teams' flags
(`AccessDenied`); dismissal needs a reason; every step is audited.

## AI

Detection is deterministic (reproducible and measurable). AI sits around it:
`explain.explain_with_claude()` rewrites a flag in plain words and falls back to the
template if the API is unavailable. It is untested against the live API in this repo's
test suite (no network in CI); send only pseudonymised facts (worker id and numbers), and
confirm with the organisers that calling an external API is allowed.

## Not built yet

Supervisor dashboard + map (Streamlit/Folium or React/MapLibre), natural-language rule
drafting, a real Telegram/WhatsApp/SMS channel, a live ClickHouse adapter, and
per-worker history on the flag card. The data model and engine already expose
everything those need.
