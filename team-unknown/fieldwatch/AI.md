# AI insights

Claude reads the flag history of a district and points out what is easy to miss one flag at a time, while the campaign is
still running. Supervisors accept or reject each insight, and the next run is told what they decided.

| Insight | What it means |
|---|---|
| `FREQUENT` | The same flag keeps coming up |
| `COMPLEX_CASE` | Different flags that make sense as one story |
| `SIMILAR_OR_DUPLICATE` | Flags that are probably the same event |
| `WEAK_CLOSURE` | Finished flags whose cause may not be solved |
| `SUPPORT_NEEDED` | A field supervisor who may need help |
| `EARLY_WARNING` | A pattern that may spread if nothing changes today |
| `FALSE_ALARM_PATTERN` | Often dismissed for the same reason |

An insight never changes a flag by itself. "Learning" means that past decisions are part of the next request. No model is trained.

## Try it on a laptop

This starts a throw-away database with **made-up** flags. It never touches a real one. `ANTHROPIC_API_KEY` must be in `.env`.

```sh
set -a; . ./.env; set +a
FIELDWATCH_AI_ENABLED=true mvn spring-boot:test-run -Dspring-boot.run.main-class=org.egov.fieldwatch.ai.AiLocalDemo
```

Open `http://localhost:8090/docs` and sign in as `d` with the password `demo`. Call `POST /api/insights/run`, wait about half a
minute, then `GET /api/insights`. Sign in as `s1` or `s2` to see what a field supervisor sees. Each run costs money.

## Calls

- `GET /api/insights?status=OPEN` (or `ACCEPTED`, `REJECTED`)
- `POST /api/insights/run`: levels 2 and 3 only. Returns at once.
- `POST /api/insights/{id}/decision` with `{"decision": "ACCEPT"}`, or `{"decision": "REJECT", "reason_code": "WRONG_CAUSE", "note": "..."}`

## The AI agent

The agent is a service of its own, `../fieldwatch-agent`. Only the engine calls it, with masked data of one tenant, and the engine checks every
answer. It does three jobs:

| Job | When | What the supervisor sees |
|---|---|---|
| Rule suggestions | After a campaign | "Learned rules", for the campaign manager |
| Advice for the day | Once each morning, from 06:00 | "Before you start today", at the top of the home page |
| Flag order | Every 10 minutes, for new flags | "Look at first" beside a flag, and a switch between "Suggested" and "By severity" |

**How it learns.** The model's own weights are not changed. The engine remembers what was normal in the last campaign and how supervisors decided
about earlier flags, and sends the matching part, masked, with every call. So each decision changes later answers, and each tenant's
experience stays in that tenant's database.

**Advice for the day.** The engine reads the last campaign day that has records, counts each worker's day, and compares each area with the last campaign, or
with all areas of that day when there is no earlier campaign. It marks what stands out. The agent explains it and suggests one step. Areas
with fewer than 5 workers are never sent, so the engine words those itself. On the first campaign day there is no advice.

**Flag order.** Overdue flags stay on top. Then come first, normal and later, and within each the usual order. A flag of high severity is never
"later". A reason that is not true for the flag is left out, and a priority without a true reason is not used. Start with
`FIELDWATCH_AGENT_SHOW_FLAG_ORDER=false`: priorities are saved but not shown. Show them only when "first" flags are confirmed clearly more often than "later" ones:

```sql
SELECT o.priority, count(*) AS decided, round(avg((f.status <> 'DISMISSED')::int) * 100) AS confirmed_pct
FROM flag_order o JOIN flag f ON f.id = o.flag_id WHERE f.status IN ('VALIDATED', 'ACTION', 'CLOSED', 'DISMISSED') GROUP BY o.priority;
```

**When the agent fails.** The engine tries again after 2, 10 and 30 seconds, so four times in all. It does this when the agent cannot be reached, is too
slow, is busy (429) or has a problem (408, 5xx). It does not repeat a request that was refused (400, 401, 413, 422). After that the flag list keeps
its usual order and the day's advice is the engine's own text. New flags are asked about again in the next round. Supervisors see no error.

| Variable | Default | Meaning |
|---|---|---|
| `FIELDWATCH_AGENT_URL` | | The agent's address. Empty: no AI, and everything else works the same. |
| `FIELDWATCH_AGENT_TOKEN` | | This tenant's token, the same as in the agent's `AGENT_TOKENS`. Only in `.env` or `secrets/engine.env`. |
| `FIELDWATCH_AGENT_SHOW_FLAG_ORDER` | `false` | Show the suggested order to supervisors |
| `FIELDWATCH_AGENT_EVERY` | `10m` | How often new flags are sent |

## End-of-campaign analysis

At the end of a campaign, a campaign manager opens "Learned rules" in the dashboard and starts the analysis. It suggests rules for the next
campaign. It adds rules, or raises a limit that caused false alarms. It never removes a rule and never changes the campaign that is running.

```
Dashboard ──> Engine ──> its own database (flags, reviews, suggestions)
                │ ─────> HCM's database, read only (deliveries)
                └ ─────> AI, AI agent, optional: masked totals out, picks and reasons back
```

The dashboard calls only the engine. The AI can be taken out: without `FIELDWATCH_AGENT_URL` every check works the same and the
analysis suggests by counting. `DetachableAiTest` fails when a check, a flag or an alert starts to need the AI layer.

1. **Start.** `POST /api/learning/run` answers `202` at once. The work runs in its own thread, so checks and alerts never wait for it.
2. **Count.** The engine reads the campaign one day at a time and counts each worker's day, and what supervisors decided about the flags.
3. **Offer.** It lists options: a new rule for an unusual pattern, or a higher limit that avoids false alarms and keeps every confirmed flag.
   A pattern is left out when a rule of today already finds 80% or more of the same worker days.
4. **Choose.** The AI, if there is one, picks options and says why. It cannot invent a limit or hide an option: what it leaves out is shown too. A reason that blames somebody, promises
   something or has an unknown number is replaced by the engine's own.
5. **Decide.** The manager accepts, picks another checked limit, or rejects with a note.
6. **Use.** Accepted rules join `rules.yaml` when the engine starts with another `FIELDWATCH_CAMPAIGN`.

### Masking

The agent gets one text for each job: `MaskedBrief`, `MaskedDay` or `MaskedFlags`. Each is a fixed list of fields, so nothing else can be added by accident.

| Sent | Never sent |
|---|---|
| Rule titles, and what each pattern measures | Workers, supervisors, children, households, also not as a hash |
| Usual value and the limits to choose from | The highest value, because it belongs to one worker |
| Flags raised, confirmed and dismissed, and the dismissal reason codes | Areas, GPS, dates, campaign number, state |
| Number of worker days, rounded to 10 | Single records and what supervisors wrote |

A count of 1 to 4 is sent as "under 5". The exact text is kept with the analysis, and the manager can read it under "What the AI was given".
Totals are still campaign data, and masking lowers the risk without making it zero. So the agent is off by
default, and may use an outside model on a real campaign only after the organisation has approved it. With `AGENT_MODEL_PROVIDER=OWN` it refuses any
address outside our network.

### Memory

| Memory | Tables | Holds | Who reads it |
|---|---|---|---|
| One campaign's own | `rule_learning_run`, `rule_suggestion` | Counts, reasons, notes, who decided, the AI brief | Only the engine that runs this campaign |
| Shared | `rule_memory` | Rule, limit, accepted or rejected, campaign number, time | Later campaigns of the same state (tenant) |

The AI has no memory of its own, and no model is trained. A rejected limit is not offered again in a later campaign.

### Calls

All three are for campaign managers (level 3). Others get `403`.

`POST /api/learning/run` has no body. `202` with the same answer as the next call, `409 NOT_READY` or `409 BUSY`.

`GET /api/learning`. Ask again until `last_run.status` is `DONE` or `FAILED`:

```json
{"campaign": "...", "ready": true, "agent": false,
 "last_run": {"id": 1, "status": "DONE", "started_at": "...", "finished_at": "...", "days": 4, "worker_days": 400, "suggested": 2,
              "duplicates": [{"rule": "...", "covered_by": "..."}], "source": "STANDARD", "brief": null, "problem": null},
 "suggestions": [{"id": 7, "rule_id": "L-SPACE-01", "kind": "NEW_RULE", "rule": {}, "limit_now": null, "limit_value": 53,
                  "options": [{"limit": 53, "would_flag": 8}], "reason": "...", "source": "STANDARD", "status": "PENDING",
                  "decided_by": null, "decided_at": null, "note": null}],
 "memory": [{"learned_from": "...", "rule": {}, "limit_value": 26, "accepted": true, "decided_at": "..."}]}
```

`POST /api/learning/{id}/decision` with `{"decision": "ACCEPT", "limit": 53}` or `{"decision": "REJECT", "note": "..."}`. `limit` is optional
and must be one of the options. `409 CHANGED` when somebody decided first.

The agent gets `MaskedBrief` and answers `{"rules": [{"ref": "C1", "limit": 53, "severity": "medium", "reason": "..."}]}`. Its contract is
`../fieldwatch-agent/openapi.yaml`.

### New rules from configuration

- **A rule of your own:** add it to `rules.yaml`, or to a file named in `FIELDWATCH_RULES_FILE`, with `check: worker_pattern` and `params`
  such as `{measure: longest_gap_minutes, limit: 180, min_deliveries: 10}`. Then restart the engine.
- **Something new to look for:** add it to `patterns.yaml`, or to a file named in `FIELDWATCH_LEARNING_PATTERNS_FILE`. The analysis finds the limit.

`patterns.yaml` lists the building blocks. Only a new kind of building block needs code. A mistake in either file stops the engine at start.

| Variable | Default | Meaning |
|---|---|---|
| `FIELDWATCH_LEARNING_DAYS` | `30` | Campaign days to learn from, up to and with `FIELDWATCH_DAY` |

Limits of this version: set `FIELDWATCH_DAY` to the campaign's last day, because later days are not read. Supervisor decisions exist only for days
on which the engine raised flags. New rules look at one worker's day. It never suggests a lower limit. A rule changed later in `rules.yaml`
(a higher `version`) wins over a learned limit. Reading the days has not been timed on HCM's database.

Try it with two made-up campaigns. For the AI parts, start the agent first (see its README) and set `FIELDWATCH_AGENT_URL` and
`FIELDWATCH_AGENT_TOKEN`. Sign in as `cm` with the password `demo`, and open `http://localhost:8094` to start the second one:

```sh
mvn spring-boot:test-run -Dspring-boot.run.main-class=org.egov.fieldwatch.ai.RuleLearningDemo
```

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `FIELDWATCH_AI_ENABLED` | `false` | Call Claude, every 30 minutes and on request. When off, a request gives standard insights. |
| `ANTHROPIC_API_KEY` | | Read by the Claude client. Only in `.env` or `secrets/engine.env`. |
| `FIELDWATCH_AI_SEND_NOTES` | `false` | Also send what supervisors wrote. Their words can hold names, so ask for approval first. |
| `FIELDWATCH_AI_MODEL`, `FIELDWATCH_AI_EFFORT` | `claude-opus-5-6`, `medium` | |
| `FIELDWATCH_AI_EVERY_MS`, `FIELDWATCH_AI_HISTORY_DAYS`, `FIELDWATCH_AI_MAX_FLAGS` | 30 minutes, 30, 300 | |

## Safeguards

- **What Claude sees:** rules, counts, times and choices from lists. Workers, supervisors and areas are replaced by labels made for
  that run. No names, worker references, area codes, GPS points or beneficiary data. Notes only when switched on.
- **What is checked:** an insight is dropped if it names a flag that was not sent, uses a number that is not in the data, shows a
  label, or uses accusing words. This does not catch every mistake, so a person always decides.
- **Supervisors:** `SUPPORT_NEEDED` needs at least 3 of the supervisor's own flags. Only levels 2 and 3 see it, never the supervisor
  it is about. It suggests help, not a penalty. Field workers are never judged.
- **Without Claude:** the engine uses its own simple counting. These insights say `source: STANDARD`, and `last_run.problem` says why.
- **Cost:** nothing is sent when no flag or decision has changed.
- `claude-opus-5-6` needs 30-day data retention at Anthropic. Confirm that this is allowed before using real data.
- If a safety check declines a request, the API tries once more on another Claude model.
