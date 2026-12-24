# AI insights

The AI reads the flag history of a district, through the AI agent below, and points out what is easy to miss one flag at a time, while
the campaign is still running. Supervisors accept or reject each insight, and the next run is told what they decided. The engine never
calls a model itself and holds no model key. Without the agent, or with `FIELDWATCH_AI_ENABLED=false`, the engine makes the standard
insights by counting, labelled `STANDARD`.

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

This starts a throw-away database with **made-up** flags. It never touches a real one. Start the agent first (see
`../fieldwatch-agent/README.md`), then put its address and this tenant's token (`aa`) in `.env`.

```sh
set -a; . ./.env; set +a
FIELDWATCH_AI_ENABLED=true FIELDWATCH_AGENT_URL=http://localhost:8095 mvn spring-boot:test-run -Dspring-boot.run.main-class=org.egov.fieldwatch.ai.AiLocalDemo
```

Open `http://localhost:8090/docs` and sign in as `d` with the password `demo`. Call `POST /api/insights/run`, wait about half a
minute, then `GET /api/insights`. Sign in as `s1` or `s2` to see what a field supervisor sees. Each run costs money.

## Calls

- `GET /api/insights?status=OPEN` (or `ACCEPTED`, `REJECTED`)
- `POST /api/insights/run`: levels 2 and 3 only. Returns at once.
- `POST /api/insights/{id}/decision` with `{"decision": "ACCEPT"}`, or `{"decision": "REJECT", "reason_code": "WRONG_CAUSE", "note": "..."}`

## The AI agent

```
              masked fields, this state's token
   Engine  ─────────────────────────────────────>  AI agent  ──>  our own model (default), or Claude once approved
 counts, masks,                                  no database,
 checks, saves  <─────────────────────────────────  no memory
              labels (F1, A1, S1, C1), choices, short texts
```

The agent is a service of its own, `../fieldwatch-agent`. Only the engine calls it, with masked data of one tenant, and the engine checks every
answer. It does five jobs:

| Job | When | What the supervisor sees |
|---|---|---|
| Insights | Every 30 minutes, or when a district supervisor asks | "AI insights", accepted or rejected by supervisors |
| Rule suggestions | After a campaign | "Learned rules", for the campaign manager |
| Advice for the day | Once each morning, from 06:00 | "Before you start today", at the top of the home page |
| Questions | When a user types one in "Ask FieldWatch" | The answer that the engine looked up |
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

The calls between engine and agent carry masked fields only, so they have no `RequestInfo`: it names the signed-in user. The token is in the
`Authorization` header, and the agent takes the tenant from it.

| Engine asks | Fields | Answer |
|---|---|---|
| `POST /fieldwatch-agent/flag/v1/_prioritize` | `MaskedFlags` | A priority and reasons for each flag |
| `POST /fieldwatch-agent/advice/v1/_create` | `MaskedDay` | One or two pieces of advice for each area |
| `POST /fieldwatch-agent/rule/v1/_suggest` | `MaskedBrief` | Which offered rules to take, and why |
| `POST /fieldwatch-agent/question/v1/_interpret` | The question after `QuestionMask`, and the names of the rules | Which lookup answers it |
| `POST /fieldwatch-agent/insight/v1/_create` | `Facts` | Insights about one district, with the labels of their flags |

The dashboard asks the engine, in the style of the HCM services (see `README.md`):

| Call | Does |
|---|---|
| `/fieldwatch/advice/v1/_search` | The day's advice for the user's areas |
| `/fieldwatch/flag/v1/_search` with `sortBy: SUGGESTED` | Flags in the suggested order, with `priority` and `because`. Only when the answer says `suggestedOrder: true` |
| `/fieldwatch/suggestion/v1/_search`, `_create`, `_update` | Learned rules, see below |

The older `GET /api/flags?sort=suggested` gives the same order.

| Variable | Default | Meaning |
|---|---|---|
| `FIELDWATCH_AGENT_URL` | | The agent's address. Empty: no AI, and everything else works the same. |
| `FIELDWATCH_AGENT_TOKEN` | | This tenant's token, the same as in the agent's `AGENT_TOKENS`. Only in `.env` or `secrets/engine.env`. |
| `FIELDWATCH_AGENT_SHOW_FLAG_ORDER` | `false` | Show the suggested order to supervisors |
| `FIELDWATCH_AGENT_EVERY` | `10m` | How often new flags are sent |
| `FIELDWATCH_AI_ENABLED` | `false` | Also ask the agent for insights |
| `FIELDWATCH_AGENT_KEEP` | `90d` | What was sent to the AI, its answers and the record of calls are removed after this long |
| `FIELDWATCH_AGENT_TIMEOUT`, `FIELDWATCH_AGENT_RETRIES`, `FIELDWATCH_AGENT_MAX_ANSWER_SIZE` | `120s`, `2s,10s,30s`, `256KB` | Waits, tries, and the largest answer that is read |
| `FIELDWATCH_AGENT_ADVICE_LEVELS` | `1` | Supervisor levels whose areas get the day's advice. `1,2` adds districts. A facility usually has 4 or 5 workers, below the smallest count, so its advice is the engine's own words; a district is large enough for the AI's |
| `FIELDWATCH_AI_SMALLEST_COUNT` | `5` | The smallest group of workers, flags or decisions that the AI sees as a number. Smaller ones are "under 5" or not sent. It can be raised; below 5 the engine does not start |
| `FIELDWATCH_AI_DISTRICT_LEVEL` | `2` | Lowest level that sees insights and may ask for new ones |
| `FIELDWATCH_LEARNING_DECIDE_FROM_LEVEL` | `3` | Lowest level that may run the end-of-campaign analysis and decide on learned rules |

Every other number the engine decides with is under `fieldwatch.limits` in `src/main/resources/application.properties`, each with its own
`FIELDWATCH_` variable: how the day's advice is ranked, text lengths, how many rows an answer has, the case sample, how far a late flag is
escalated (`FIELDWATCH_ESCALATION_*`), and more. Who may make which call is in `role-actions.yaml`; another file can be given with
`FIELDWATCH_ROLE_ACTIONS_FILE=file:/config/role-actions.yaml`, and the roles of each level with `FIELDWATCH_ROLES`.

## Ask FieldWatch

A supervisor asks anything about the flags and numbers of the campaign, such as "Which of my supervisors left serious flags waiting since 12 June?". **No flag,
count or result ever goes to the AI:**

1. The engine takes worker codes, flag numbers, areas and days out of the question, and also other codes, long numbers and capitalised words that
   may be names. They become `{WORKER}`, `{FLAG}`, `{AREA}`, `{DATE}` and `{HIDDEN}`.
2. The agent gets that text, up to three earlier questions treated the same way, and the names of the rules and of the campaign's numbers. It builds one lookup: what to list
   (flags, workers, areas, their own areas or the areas inside one, supervisors below, problems, days, statuses, severities or dismissal reasons), which flags
   count (problem, state, severity, escalated, overdue, days), in which order, and whether only a number is asked for. It cannot write a query of its own.
3. The engine runs the lookup in the user's own areas and writes the answer. The answer never goes back to the AI, and no question is kept.

The answer says which words were not used. "About this answer" opens how the question was understood and exactly what the AI read (`sentToAi`). The lookups only read.
A new rule can be asked about at once, without a change in the code.

**Only what was asked.** "How many ..." gets one sentence, such as "3 high open flags.", and "Which worker has the most?" gets the name.
A list shows each flag or name with its count. Measured values and the possible innocent reason are shown only for a single flag.
Other answers start with three rows (`FIELDWATCH_ASK_FIRST_ROWS`), and a click shows the rest, up to ten.
Days, statuses and severities are shown whole.

**Numbers of the campaign.** Questions such as "How many home visits were recorded?", "Where do most families refuse?" and "How much stock was sent to
the workers?" are answered from `campaign_figure`: one number for each figure, area and day, and nothing about a worker or child. What can be asked is a
list in `src/main/resources/figures/*.yaml`, not code. Each entry has a code, a title and how the answer calls it, and each file has one SELECT that
says where the numbers are in HCM. The AI gets only the codes and titles, and picks one.

| File | Figures |
|---|---|
| `visit_results.yaml` | All visits, and those with medicine given, without medicine, refused, absent, referred and not eligible |
| `worker_stock.yaml` | Units sent to field workers, and returned by them |

- **A new number** is a new entry or file, without new code. `FIELDWATCH_FIGURE_FILES=file:/config/figures/*.yaml` uses a folder of your own. The engine does
  not start with a file that cannot run. Test a new query on HCM first: all teams share that database.
- **When they are read:** once the day has loaded, then every 30 minutes (`FIELDWATCH_FIGURES_EVERY`) until its last records are in. After that the earlier
  days of this campaign, up to 30 (`FIELDWATCH_FIGURES_DAYS`), and the same of the last campaign. Each day is read once and kept. A failed read is tried again
  later and never holds back a check, and a day that was not read is never shown as zero.
- **What they count:** one visit is one child for each worker and day, not one home. What single workers recorded is known only for the loaded day and only for
  medicine given, and stays in memory.
- **What is not there** is said plainly, "I have no numbers for that.": targets, coverage, stock that is left, households, registrations. The engine checks the words of the
  question too, so a wrong choice of the AI does not turn into a wrong number.
- **The last campaign** is read from HCM when `FIELDWATCH_LAST_CAMPAIGN` and `FIELDWATCH_LAST_CAMPAIGN_DAY` (its last day) are set. Without them, only a campaign that
  ran on this FieldWatch database can be asked about. A user sees it for areas that have the same codes in both campaigns.

**Nothing but this campaign.** A model knows a lot from its own training, and that cannot be cleared. It is never used: the agent can only name a lookup, and
keeps nothing between calls. When no lookup fits, the engine says "I only have information about this campaign: its flags and its numbers,
such as how many visits were recorded. I don't have any other context."
`fieldwatch-agent/src/test/resources/questions.json` holds 88 made-up questions with the right lookup for each, 36 of them on other subjects. Run them after each
change of the instructions or the model.

**Only downwards.** `FlagScope` adds the state, the campaign and the user's own areas to every query, whatever the question or the AI says:

| A question about | Answer |
|---|---|
| Their own areas, and the areas and workers below | Yes. District supervisors and campaign managers get only the flags that were reported to them |
| Supervisors below them, for district supervisors and campaign managers | Yes: the next level, or everyone below in an area that the question names |
| Numbers of the last campaign, in their own areas | Yes |
| Supervisors at their own level or above, other areas, flags of other campaigns | No, and the answer says so. A code that is not in their areas stops before the AI is asked |

**The ready-made questions change with the flags.** They name the worker, problem and area with the most open flags in the user's own areas, and
offer overdue flags, supervisors or days only when there is something to see. Each answer brings up to three `next` questions that look closer.
All of them work without the agent.

- `POST /fieldwatch/question/v1/_search`: the ready-made questions for this user now, and `typed`: whether users may type their own
- `POST /fieldwatch/question/v1/_answer` with `"Question": {"text": "...", "earlier": ["..."]}` or `"Question": {"readyMade": "FIRST"}`. The id can come
  from `_search` or from `next` in an answer, such as `WORKER:` with a worker code

| Variable | Default | Meaning |
|---|---|---|
| `FIELDWATCH_ASK_TYPED` | `true` | Let users type questions, when there is an agent. `false`: only the ready-made ones |
| `FIELDWATCH_ASK_TIMEOUT` | `30s` | The longest wait. The agent is asked once, because somebody is waiting |
| `FIELDWATCH_ASK_PER_MINUTE` | `10` | Typed questions for each user. All of them also count towards the agent's `AGENT_CALLS_PER_MINUTE` (30) |

Limit: a name typed in small letters cannot be recognised, so the page asks people not to type names.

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

1. **Start.** `POST /fieldwatch/suggestion/v1/_create` answers `202` at once. The work runs in its own thread, so checks and alerts never wait for it.
2. **Count.** The engine reads the campaign one day at a time and counts each worker's day, and what supervisors decided about the flags.
3. **Offer.** It lists options: a new rule for an unusual pattern, or a higher limit that avoids false alarms and keeps every confirmed flag.
   A pattern is left out when a rule of today already finds 80% or more of the same worker days.
4. **Choose.** The AI, if there is one, picks options and says why. It cannot invent a limit or hide an option: what it leaves out is shown too. A reason that blames somebody, promises
   something or has an unknown number is replaced by the engine's own.
5. **Decide.** The manager accepts, picks another checked limit, or rejects with a note.
6. **Use.** An accepted rule is saved as a draft next to all other rules, with `proposedBy: AI`. It starts to run when the engine starts with another
   `FIELDWATCH_CAMPAIGN`. Once this campaign has ended, a manager can also approve or reject the draft with `/fieldwatch/rule/v1/_update`.

### Masking

The agent gets one text for each job: `MaskedBrief`, `MaskedDay` or `MaskedFlags`. Each is a fixed list of fields, so nothing else can be added by accident.

| Sent | Never sent |
|---|---|
| Rule titles, and what each pattern measures | Workers, supervisors, children, households, also not as a hash |
| Usual value and the limits to choose from | The highest value, because it belongs to one worker |
| Flags raised, confirmed and dismissed, and the dismissal reason codes | Areas, GPS, dates, campaign number, state |
| Number of worker days, rounded to 10 | Single records and what supervisors wrote |

A count of 1 to 4 is sent as "under 5". The exact text is kept with the analysis, and the manager can read it under "What the AI was given".
Totals are still campaign data, and masking lowers the risk without making it zero. So the agent is off by default, and it uses a model on
our own network (`AGENT_MODEL_PROVIDER=OWN`) unless Claude is chosen. Claude, an outside service, starts only with
`AGENT_OUTSIDE_MODEL_APPROVED=true`. Before using it with a real campaign, get approval and have zero data retention (ZDR) switched on for
our Anthropic organization: without that agreement Anthropic may keep data for up to 30 days.

### Memory

| Memory | Tables | Holds | Who reads it |
|---|---|---|---|
| One campaign's own | `rule_learning_run`, `rule_suggestion` | Counts, reasons, notes, who decided, the AI brief | Only the engine that runs this campaign |
| Shared | `rule_memory` | Rule with its draft version, limit, accepted or rejected, campaign number, time | Later campaigns of the same state (tenant) |

The AI has no memory of its own, and no model is trained. A rejected limit is not offered again in a later campaign.

### Calls

All three are for campaign managers. Others get `403`. Each body also has `RequestInfo`, and the address has `tenantId`.

`POST /fieldwatch/suggestion/v1/_create` starts an analysis. `202` with the same answer as the search, or `503` with `NOT_READY` or `BUSY`.

`POST /fieldwatch/suggestion/v1/_search`. Ask again until `lastRun.status` is `DONE` or `FAILED`:

```json
{"ResponseInfo": {}, "TotalCount": 1, "campaignNumber": "...", "ready": true, "aiOn": false,
 "lastRun": {"status": "DONE", "startedAt": 0, "finishedAt": 0, "days": 4, "workerDays": 400, "suggested": 2,
             "duplicates": [{"rule": "...", "coveredBy": "..."}], "source": "STANDARD", "brief": null, "problem": null},
 "Suggestions": [{"id": 7, "ruleId": "R-EVEN-01", "kind": "NEW_RULE", "title": "...", "severity": "medium", "innocentReason": "...",
                  "limitNow": null, "limit": 53, "options": [{"limit": 53, "wouldFlag": 8}], "reason": "...", "source": "STANDARD",
                  "status": "PENDING", "comments": null, "decidedBy": null, "decidedAt": null}],
 "Memory": [{"campaignNumber": "...", "ruleId": "R-RATE-01", "title": "...", "limit": 26, "accepted": true, "decidedAt": 0}]}
```

`POST /fieldwatch/suggestion/v1/_update` with `"Suggestion": {"id": 7, "limit": 53}` and `"workflow": {"action": "ACCEPT"}`, or
`{"action": "REJECT", "comments": "..."}`. `limit` is optional and must be one of the options. `MISMATCHED_ROW_VERSION` when somebody decided
first, or when the rule has a newer version than the one that was analysed.

The agent gets `MaskedBrief` and answers `{"rules": [{"ref": "C1", "limit": 53, "severity": "medium", "reason": "..."}]}`. Its contract is
`../fieldwatch-agent/openapi.yaml`.

### New rules from configuration

- **A rule of your own:** see "Rules" in `README.md`. The signal `worker_day` measures the shape of a worker's day.
- **Something new to look for:** add it under `patterns` in `rules.yaml`. It names a signal and a metric, and
  the analysis finds the limit. A mistake in the file stops the engine at start.

| Variable | Default | Meaning |
|---|---|---|
| `FIELDWATCH_LEARNING_DAYS` | `30` | Campaign days to learn from, up to and with `FIELDWATCH_DAY` |
| `FIELDWATCH_LEARNING_RUN_AT_START` | `false` | `true`: the engine starts the analysis once by itself when the campaign day has loaded, if this campaign was never analysed. It sends the same masked brief, and a campaign manager still decides on every rule |

Limits of this version: set `FIELDWATCH_DAY` to the campaign's last day, because later days are not read. Supervisor decisions exist only for days
on which the engine raised flags. New rules look at one worker's day. It never suggests a lower limit. A rule with a limit of 0 or with
`GTE` keeps its limit. Rule versions have no tenant, so each state needs a schema of its own. Reading the days has not been timed on HCM's database.

Try it with two made-up campaigns. For the AI parts, start the agent first (see its README) and set `FIELDWATCH_AGENT_URL` and
`FIELDWATCH_AGENT_TOKEN`. Sign in as `cm` with the password `demo`, and open `http://localhost:8094` to start the second one:

```sh
mvn spring-boot:test-run -Dspring-boot.run.main-class=org.egov.fieldwatch.ai.RuleLearningDemo
```

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `FIELDWATCH_AI_ENABLED` | `false` | Ask the AI agent for insights, every 30 minutes and on request. When off, or without an agent, a request gives standard insights. |
| `FIELDWATCH_AI_EVERY_MS`, `FIELDWATCH_AI_HISTORY_DAYS`, `FIELDWATCH_AI_MAX_FLAGS` | 30 minutes, 30, 300 | |

The model, its key and its effort are settings of the agent, not of the engine: see `../fieldwatch-agent/README.md`.

## Safeguards

- **What the AI sees:** rules, counts, times and choices from lists. Workers, supervisors and areas are replaced by labels made for
  that run. No names, worker references, area codes, GPS points, beneficiary data or anything supervisors wrote: only whether a finding
  or an outcome was written.
- **What is checked:** an insight is dropped if it names a flag that was not sent, uses a number that is not in the data, shows a
  label, or uses accusing words. This does not catch every mistake, so a person always decides.
- **Supervisors:** `SUPPORT_NEEDED` needs at least 3 of the supervisor's own flags. Only levels 2 and 3 see it, never the supervisor
  it is about. It suggests help, not a penalty. Field workers are never judged.
- **Without the AI:** the engine uses its own simple counting. These insights say `source: STANDARD`, and `last_run.problem` says why.
  Insights from the agent say `source: AI`.
- **Cost:** nothing is sent when no flag or decision has changed.
- No fallback to another model: the agent asks one model, and the engine decides what happens without an answer.

## Security

Every way to the AI goes through one door: the engine masks, the agent checks, and only the agent talks to a model.

| Risk | What stops it | Where |
|---|---|---|
| Personal data reaches the model | The engine sends fixed, masked fields only. The agent refuses any unknown field, and any text that looks like a phone number, an email, a link, a long id or hash, a place on a map or markup (`SENSITIVE_DATA`). What supervisors wrote is never sent | `Masked*`, `FactCollector`, agent `DataGuard`, `Contract` |
| Data goes outside our network by mistake | The agent uses our own model by default. Claude starts only with `AGENT_OUTSIDE_MODEL_APPROVED=true`, and only to an https host in `AGENT_CLAUDE_HOSTS`. The key is read from `ANTHROPIC_API_KEY` by the agent only | agent `ChatModels`, `ClaudeChat` |
| One state sees another's data | The tenant comes from the agent token, never from the request. Every AI query reads its own tenant's flags exactly; older flags without a tenant get the engine's tenant at start | `TokenFilter`, `FlagTenants`, AI queries |
| Somebody else calls the agent | One secret token per tenant, at least 32 characters, compared in constant time; the agent is not routed through the dashboard; calls per minute are limited | `TokenFilter`, nginx |
| The AI's words harm or mislead | Answers must keep the contract's limits and hold no link, markup, email or phone number. The engine checks them again: unknown labels, untrue reasons, blaming words and invented numbers are dropped | agent `DataGuard`, `FlagOrder`, `DayAdvice`, `RuleLearning`, `InsightChecker` |
| The AI acts alone | It cannot change, close or hide a flag, or switch on a rule. A campaign manager accepts each rule; the engine switches it on at the next campaign and records that as its own step | `RuleLearning` |
| A huge or endless answer | The engine reads at most `FIELDWATCH_AGENT_MAX_ANSWER_SIZE`; the agent reads at most `AGENT_MAX_REQUEST_SIZE` | `AgentClient`, `TokenFilter` |
| Nobody knows what was used | Every call is recorded in `ai_call`: job, model, size, outcome. Never what was sent or answered | `AgentCallStore` |
| Data is kept too long | What was sent, flag orders, advice and the call record are removed after `FIELDWATCH_AGENT_KEEP` (90 days) | `AgentCallStore.cleanUp` |

On the sandbox every service gets a public address, so the token is what protects the agent there. Where a NetworkPolicy can be set, let only
the engine reach the agent, and only the agent reach Anthropic.

