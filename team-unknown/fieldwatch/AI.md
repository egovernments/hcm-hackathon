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

- `GET /api/flags/{id}/wording`: why the flag was raised, in plain words, with `source` `AI` or `RULE`

## Wording of one flag

When a supervisor opens a flag, Claude can say in one or two sentences what the rule saw. The rule still decides the flag, and its
own sentence stays on the card. Claude gets the rule's texts, settings and the flag's counts and times. It does not get the worker,
the area, the campaign, a product or any note.

The engine shows the rule's own sentence when Claude needs more than 5 seconds, uses a number that is not in the data, leaves out the
measured number, or uses accusing words. It then says `source: RULE`. It cannot notice two correct numbers in swapped places, so the
card keeps both texts. Each text is saved, and asked for again only when the evidence changes. After a problem the engine waits a
minute before it asks Claude again.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `FIELDWATCH_AI_ENABLED` | `false` | Call Claude, every 30 minutes and on request. When off, a request gives standard insights. |
| `ANTHROPIC_API_KEY` | | Read by the Claude client. Only in `.env` or `secrets/engine.env`. |
| `FIELDWATCH_AI_WORDING` | `false` | Also let Claude word the flags that people open. Needs `FIELDWATCH_AI_ENABLED` too. |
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
