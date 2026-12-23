# Future scope: Supervisor Next Best Action

> **Ideas for later, not a task list.** Work that is due now is in [IMPROVEMENT.md](IMPROVEMENT.md), which replaces section 4 where they differ.
>
> Out of date since this was written: only `recommendation-engine` makes the lists now, started by its own service at 17:30 and 17:50 (decision log, lines 444 to 446 at commit `062bcf6e`, USER). So "two engines" and "which engine is scheduled" are settled, and rules saved in the Console do reach the lists. Nobody has checked yet that the service runs on the server. The app page is connected to the service in code since pull request #313, but nobody has recorded a check on a phone.

What could come after the present build, why it helps, and how each part fits the flow we already have.
Written on 23 December 2026 against commit `eb9a06e7`. The state of the code at that commit is described in [RESEARCH.md](RESEARCH.md). Line numbers belong to that commit.

**Changed on the team branch since then** (seven commits, up to `71551916`): the severity of a problem is now importance × size × days in a row; four rules about how a team works count only when the team is also unusual (above the second standard deviation, with 30 teams or more).

**Everything here is a proposal by Claude until the team decides.** The official brief is not in this checkout, so no item could be checked against its words.

## 1. Short summary

- **14 additions are worth keeping.** Twelve leave the phone app unchanged in their first version; only 5 and 12 change it. Each first version can be switched off, and the list is then as today.
- **Start with four that do not need the app to be connected:** an alarm for a late list, a line that says how complete the data is, a preview of rule changes, and a district view.
- **The most useful single idea is "Was yesterday's action done?"** Today we know that a supervisor agreed, not that anything happened. It needs the connected app first.
- **The five starting ideas are all here** (marked ★). Two of them, the LLM adapter and the channel adapter, are easy to fit but should wait for a real second provider or channel.
- **Machine learning conflicts with a recorded line, "rules only, no ML".** That line must be reopened by the team first (section 8).
- **Some work must come before all of this** (section 4). It is unfinished present work, not future scope.

| # | Addition | Who gains | Components changed in the first version | Ships alone? | Effort | When |
|---|---|---|---|---|---|---|
| 1 | Alarm for a late or missing list | Administrator, supervisor | Airflow, one outside check | Yes | S | Next |
| 2 | "How complete is today's data?" line | Facility supervisor | One engine | Yes | S–M | Next |
| 3 | Safer rule changes: replay, preview, history | Campaign manager | One engine | Yes | S, later M | Next |
| 4 | District view: who needs help most | District (LGA) supervisor | Superset | Yes | S | Next |
| 5 | "Was yesterday's action done?" | Facility supervisor, health worker | Postgres, app service, field app | After the app is connected | M | After the app |
| 6 | Was the list opened? | Campaign manager | Postgres, app service, Superset | After the app is connected | S | After the app |
| 7 | Cards in the reader's language | Supervisors and teams | Rule texts, engine, app service, Postgres | Yes | M | Later |
| 8 | Morning refresh with fuller data | Facility supervisor | Airflow, Postgres, engine | Yes | M | Later |
| 9 | End of campaign: review, then clean-up | Programme lead, health worker | Postgres, Superset | Yes, but needs real answers | S, clean-up M | Later |
| 10 | ★ Approved guidance on the card (RAG) | Facility supervisor | MDMS, engine | Yes | S–M | Later |
| 11 | ★ Machine learning beside the LLM | Campaign manager, supervisor | One engine | After 3 | M | Later |
| 12 | ★ Telemetry with device information | Supervisor, health worker | Field app, project service, MDMS, engine | Yes, needs an app release | M or more | Later |
| 13 | ★ LLM adapter: any approved AI provider | Administrator | One engine | Yes | S | When a second provider is named |
| 14 | ★ Channel adapter: mail, SMS, app and others | Facility supervisor, manager | Airflow, Postgres, MDMS, notification service, a gateway | After the first push message | M | When a second channel has an owner and a budget |

**Effort:** S = a few files in one component. M = several components, or careful testing on phones or with experts. L = new infrastructure, or several campaigns of data. These are judgements from reading code, not estimates in days.

## 2. How this was made

1. **Ideas.** Five readers each took one area: AI, channels, telemetry, machine learning, and product. They read the diagrams and the code.
2. **Evaluation.** Three others judged every idea: does it fit the code, does it help a person, is it safe and proven.
3. **This document.** Overlaps were merged, disagreements settled, and the main code claims opened again.

| Word | Meaning |
|---|---|
| **Tested** | Our code was run on made-up data. This shows what can happen, not how often |
| **Read** | Seen in the code, not run |
| **Opinion** | Judgement. All rankings, efforts and "stop if" lines are opinion |

If nothing is marked, statements about today's code are *read* and statements about the future are *opinion*. No supervisor was asked. Watching two evening meetings would improve this list more than another round of analysis.

**Short file names.** `run.py`, `ai.py` and other bare names are in `recommendation-engine/engine/`. `job/…` means `health-campaign-services/utilities/airflow-dags/dags/supervisor_next_best_action/`. "Log line" means a line of `health-campaign-services/insights-engine/docs/HACKATHON_CONTEXT.md`.

## 3. Today's flow, and where each addition plugs in

Teams record visits on their phones. The records go to Postgres and are copied to ClickHouse, a database for fast counting. Before the evening meeting an engine applies the rules and saves a ranked list. The app service, and copies in Superset (dashboards), show it.

There are **two engines** that write to the same tables, so only one of them may run for a campaign:

- the **scheduled engine** (`insights-engine`), started by Airflow, without AI;
- the **recommendation engine**, started by hand, with ranking, feedback and optional AI texts.

The rules live in MDMS, the platform's store for settings. An **LLM** is an AI that writes text; here it only words an action and may suggest a rule change.

```mermaid
flowchart LR
  phone["Field app of the teams"] --> hcm[("HCM Postgres")] --> ch[("ClickHouse")]
  console["Console: rule page"] --> mdms["MDMS: rules"]
  mdms --> eng["Two engines"]
  ch --> eng
  air["Airflow job"] --> eng
  eng --> nba[("Postgres: nba tables")]
  eng -.-> llm["LLM, optional"]
  nba --> svc["App service"]
  svc -. "not connected yet" .-> sup["Supervisor page in the app"]
  nba --> ss["Superset"]

  n1(["1 Late-list alarm"]) --- air
  n8(["8 Morning refresh"]) --- air
  n2(["2 Data completeness"]) --- eng
  n3(["3 Replay and preview"]) --- eng
  n11(["11 Machine learning"]) --- eng
  n13(["13 LLM adapter"]) --- llm
  n7(["7 Reader's language"]) --- mdms
  n10(["10 Approved guidance"]) --- mdms
  n4(["4 District view"]) --- ss
  n9(["9 Review and clean-up"]) --- ss
  n5(["5 Was it done?"]) --- svc
  n6(["6 List opened?"]) --- svc
  n14(["14 Channel adapter"]) --- nba
  n12(["12 Telemetry"]) --- phone

  classDef add fill:#e8f1fb,stroke:#2563a8,color:#10263f
  class n1,n2,n3,n4,n5,n6,n7,n8,n9,n10,n11,n12,n13,n14 add
```

**Where the architecture diagrams differ from the code.** The code was followed. The full comparison is in RESEARCH.md, section 6.

| Team's draft diagrams (`claude/architecture-*.puml`, not in the repo yet) | Code |
|---|---|
| One engine, from query generator to AI layer | Two engines. The scheduled one has no AI (`job/db_store.py:180`) |
| The rules edited in the Console feed the scheduled queries | They do not: the job reads its own rule records (log line 423) |
| Starts at 5:30 PM | Checks every hour and runs a campaign in the two hours before its meeting (`supervisor_next_best_action_daily.py:49-50`) |
| Importance, size and persistence are AI | They are plain formulas (`score.py`) |
| List reaches the app through Kafka and persister | A web service exists; the app still shows sample cards |
| Suggestions for the default rules on the last day | Made at every learning run, and no screen shows them |

## 4. What must come first (not future scope)

These are fixes, or work the team has already decided. Details are in RESEARCH.md, sections 5, 11 and 12.

| What | Why it matters for the additions |
|---|---|
| **Connect the app, with offline use.** The page still uses `SampleInsightsRepository` (`insights_brief.dart:32`) and keeps answers in memory. Whether decisions are saved offline is open (log line 309) | Without it there are no real answers: 5 and 6 cannot start, 9 stays empty |
| **Decide which engine and rules are scheduled** | 3, 10, 11 and 13 reach supervisors only through the recommendation engine |
| **The "list is ready" push message** is decided (log line 336, USER) and marked "To do" (log line 133). It needs a lookup from facility to supervisor, because the push service's web call takes users or phones, not facilities | It is the present first step of 14 |
| **The feedback report for the campaign manager** (log line 346, USER) and **the share of days on which the list was ready in time** (`HACKATHON_GUIDELINES.md:129`) | Basis of 1 and 9 |
| **Daily job:** check that today's data arrived; do not let one broken campaign block the others; do not treat a partial list as final | 1 and 8 build on this |
| **"No vaccinations recorded" can be wrong** for a team that has not synced (log line 296). Word it as "received yet" | 2 goes further than this wording |
| **Privacy before real data:** copy only the needed columns to ClickHouse (today whole tables, `nba_to_bronze.py:41,131`); keep names typed by supervisors out of AI input (`feedback.py:14-19` removes numbers, mail addresses, links and logins, not names); do a data protection impact assessment | Condition for 6, 9, 12 and 13 |
| **Safety:** decide whether the AI may change rules without approval (log line 429, open); filter feedback by country before countries share a database; use fixed versions of outside packages; keep the push service behind the platform gateway | Condition for 13 and 14 |
| **Places missed before are left out.** Expected children are worked out only for communities seen in *every* earlier round (`evaluate.py:113`). Tested: 200 children in one round and none in the other gives no expectation and no card. Smallest fix: use communities seen in *any* round. Only the recommendation engine has this problem | A fairness fix, not machine learning |

**Parts of the brief that are not finished.** They come before any addition. The brief itself is not in this checkout; these points come from the team's review against it and from `SUBMISSION.md`.

| What | State |
|---|---|
| **Places are read from the shape of their code. This is a bug today for SMC (`MR-DN`).** The engine cuts a place code at its underscores to find the facility and district above it, in seven places, for example `evaluate.py:118`, `store.py:35` and `app_api.py:145` | A read-only check by the team found that the SMC projects in the sandbox have codes without underscores. So the critical rule "no children treated today" can never fire there, and saved SMC cards have no district. The place tree with parents is already in ClickHouse (`pg_to_bronze.py:112-121`): look the parent up there, keep the cut as fallback, and compare both on AZT before switching. Effort M. Fix it before any SMC demo |
| **Records counted by GPS place** | Partly. The code is there but needs the real area outlines (log line 376) |
| **Superset view** | Partly. `nba.action_list` is ready; the dashboard uses its own queries |
| **Two rules on planned zones and blocks** | Not built: there is no microplan data (log line 377) |
| **Running a saved day again** | The brief's demo changes a limit and runs again. The scheduled job refuses a second run of a day (`job/campaigns.py:64-68`); the recommendation engine allows it. Show this step with the recommendation engine, or decide log line 409 |

**One trap for every success measure.** A supervisor answers the rule's own action once per rule version (log line 363, USER). An action written by the AI is asked again on every card (log line 426 on the current branch, USER). Later cards with the rule's own action then still count as `NO_RESPONSE`. So measure "supervisors who were asked", never "cards without an answer".

## 5. The additions

**Agreements that apply to all of them**

- **Release order:** engine first, then the MDMS record, then the Console. The recommendation engine refuses a rule with a key it does not know (`ruleset.py:76-77`), and then there is no list.
- **At most one added line per card.** The rest goes behind a tap. The meeting is short.
- **Show places lost, not only cards saved.** A place that disappears from the list is the danger nobody notices.
- **Facts about a worker help the meeting.** They are never used for pay, discipline or the penalty. A penalty model is built in the recommendation engine (`score.py`) and scores actions, not people; the scheduled job always saves 0. The log still calls it undecided (line 338) and should be updated. Nothing here changes its design.
- **Name an owner** for every alarm, mail, gateway or server before it is built.

### 5.1 Alarm for a late or missing list

- **What it is:** A named person gets one message when no complete list exists shortly before the meeting. It covers a failed, partial or never started run.
- **Better than today:** A failure is only visible to someone who opens Airflow or the run log. Otherwise the supervisor finds it at the meeting.
- **Who notices:** The administrator has time to repair it. The supervisor has a list.
- **Fit:** A small separate check reads `nba.run` and the campaign list. Both engines, tables, rules and apps stay untouched. Switched off, today's behaviour returns.
- **Needs first:** A person on duty.
- **Risk and guardrail:** Too many alarms are ignored, so at most one per campaign and day, after the hourly retries. No campaign data in the message. One check runs outside Airflow, because Airflow cannot report its own failure.
- **First version:** "No complete list 5 minutes before the meeting", with the run's status. It must come after the last run of the evening (17:50); an earlier check would raise a false alarm every day.
- **Works if:** Stopping the job on purpose produces the message in time. **Stop if** false alarms come more than once a week.
- **Effort:** S. It only reads what is already saved.

### 5.2 "How complete is today's data?" line

- **What it is:** One sentence such as "4 of 6 teams have synced; 1 team has sent nothing this round."
- **Better than today:** A card made from part of the records looks as certain as one made from all. The recommendation engine knows which teams are waiting (`evaluate.py:96-103`), but not teams that never sent a record.
- **Who notices:** The supervisor sees whether to send someone or to sync first. A team is less often taken for absent.
- **Fit:** One query in the engine, comparing the staff list with the records. The sentence goes into the text of an existing card, because the facility summary does not reach the app (`brief.py:45-51`). App, Console, MDMS and tables stay untouched. Without the sentence the card is as today.
- **Needs first:** A check on real data that the staff list is complete and its ids match the records.
- **Risk and guardrail:** Staff lists hold spare people. Write "not on record", never "did not work".
- **First version:** The sentence on "no records" and "not synced" cards only.
- **Works if:** Fewer cards are rejected as inaccurate. **Stop if** the "never seen" teams are mostly spare staff.
- **Effort:** S–M. Little code; checking the staff list takes the time.

### 5.3 Safer rule changes: replay, preview, then history

- **What it is:** Run past days again with changed limits and show what the list would have been. Later, show who changed a rule and restore an earlier version.
- **Better than today:** A new limit goes live without anyone seeing its effect. Past checks were done by hand and stand only as notes in the default rules.
- **Who notices:** The campaign manager sees, for example, "this limit lists 60 of 80 facilities" (made-up numbers) before every supervisor does.
- **Fit:** Finding and ranking already work without saving, and a past evening can be replayed as it looked at a given hour (`facts.py:61-62`). Only `run_day` always saves (`run.py:70`), so the preview is a new command that stops before that. Airflow, MDMS, Postgres and both apps stay untouched. Not using it leaves saving as it is.
- **Needs first:** Read access to finished campaigns. It previews the recommendation engine only, and must say so.
- **Risk and guardrail:** Limits could be tuned to have fewer cards. Always show facilities lost, and leave safety rules out. Do not run it near the meeting: it shares the ClickHouse query limit.
- **First version:** A command that prints old count, new count and changed facilities per rule. Next: the preview in the Console, and history with "restore", saved as a new higher version. Both need one manager-only service.
- **Works if:** It reproduces the numbers noted in the default rules. **Stop if** it cannot.
- **Effort:** S for the command; M with Console and history.

### 5.4 District view: who needs help most

- **What it is:** One Superset table per district (LGA): facilities with critical and high cards, and the longest repeated problem.
- **Better than today:** Standard actions of the recommendation engine say "ask the LGA supervisor", but that person has no list. The dashboard has two roles: all facilities, or one.
- **Who notices:** The district supervisor, who can move a team tomorrow.
- **Fit:** For AZT the copied cards already carry district codes (`store.py:33-36`, `postgres_tables.sql:28`). SMC cards do not, until the place bug in section 4 is fixed. The dashboard already limits a login to one facility; the same method can limit it to one district. Only Superset changes. Removing the role restores today.
- **Needs first:** A list of which login belongs to which district. For SMC, the place fix.
- **Risk and guardrail:** It can become a ranking of "bad" facilities. Sort by help needed, show no team names, and show a sync warning on each row.
- **First version:** The table for one campaign type. Next: a daily Superset *alert* with a link and no attachment, if that Superset has mail set up.
- **Works if:** District supervisors open it before moving teams. **Stop if** it is used to rank facilities.
- **Effort:** S. The data is already copied.

### 5.5 "Was yesterday's action done?"

- **What it is:** The next evening starts with open actions from yesterday: done, partly, or not done. For a card about a worker, the supervisor can also pick the worker's explanation from a short list, such as "shared phone" or "helped another team".
- **Better than today:** An accept means "I agree". "Solved" is only worked out from later data (`postgres_tables.sql:71-80`). So a poor action and an action never done look the same.
- **Who notices:** The supervisor, because nothing is forgotten; the health worker, because a harmless reason is remembered.
- **Fit:** One new insert-only table, one new call in the app service, one block on the app page. Engines, Airflow, MDMS, Console and Kafka stay untouched. No answer, or switched off, is today's behaviour.
- **Needs first:** The connected app.
- **Risk and guardrail:** Extra taps, and "done" ticked without doing. The supervisor is the owner, never a worker. Codes only, no free text about a person. The explanation never hides or lowers a card. Results stay out of the penalty unless the team decides otherwise. It is a new question, not a second accept, so it respects log line 69.
- **First version:** One question, only on *repeated* critical and high cards. Next: the explanation codes, then a morning reminder made by the phone itself, without a server.
- **Works if:** Most of these cards get an answer, and "done" cards are solved more often. **Stop if** "done" is high while problems stay.
- **Effort:** M. Small on the server; the screen, offline sending and texts are the work.

### 5.6 Was the list opened?

- **What it is:** Store the first time each facility's list was fetched on a day.
- **Better than today:** The app service records nothing when a list is read (`app_api.py:142-157`). A list nobody opened and a list nobody found useful look the same.
- **Who notices:** The campaign manager, who learns whether to fix the delivery or the rule. It is also the only way to judge a new channel (5.14).
- **Fit:** One small insert in the existing search call, one table, one chart. Engines, Airflow, rules and Console stay untouched. If the insert fails, the list is still returned.
- **Needs first:** The connected app; written limits on what is stored and for how long.
- **Risk and guardrail:** Supervisors may feel watched. Store the facility, not the user. Say "fetched", not "read".
- **First version:** The share of facilities that fetched the list before the meeting.
- **Works if:** Every campaign day has this share. **Stop if** anyone builds a ranking of supervisors from it.
- **Effort:** S on the server. Offline opens need a small app change later.

### 5.7 Cards in the reader's language

- **What it is:** Issue, evidence and action in the campaign's language, from texts approved by people.
- **Better than today:** The app's labels can be translated, but the card text arrives finished, in English (`insight_models.dart:5-6`). Log line 152 says English "for the demo".
- **Who notices:** Supervisors and teams who do not work in English; actions are read aloud.
- **Fit:** Issue, detail and action are already texts inside the campaign's rule record. So one language per campaign needs translated texts there, and no new structure. A few fixed English sentences in the engine, app service and one database view must move to a word list. Finding and ranking stay untouched. Going back means restoring the English texts.
- **Needs first:** The languages, translators, and health staff who approve.
- **Risk and guardrail:** A wrong translation is a wrong instruction. **AI texts must stay off for other languages:** our safety checks understand only English. Tested: an unsafe English text was refused, the same text in French passed. Make the code refuse this, not only a rule on paper.
- **First version:** One language, one campaign type, no AI. Later: each person chooses, using the platform's localisation service; then messages.
- **Works if:** Supervisors explain the action back correctly. **Stop if** a translation back into English changes the meaning.
- **Effort:** M. Little code, much careful text.

### 5.8 Morning refresh with fuller data

- **What it is:** Make yesterday's list once more, early next morning, when more records have arrived.
- **Better than today:** In the scheduled job the first saved list of a day is final (`job/campaigns.py:64-68`), even when many records were still on phones.
- **Who notices:** The supervisor, before teams leave.
- **Fit:** One extra run at a fixed time, and a save step that keeps answered cards; the recommendation engine already keeps them (`store.py:88-91`). Rules, ranking, MDMS and Console stay untouched. Switched off, there is one list a day.
- **Needs first:** The data-arrived check, and a team decision on running a saved day again.
- **Risk and guardrail:** A list that changes under discussion confuses. One fixed time only, answered cards stay, and the time is shown clearly.
- **First version:** Morning only, for facilities whose teams had not synced. An evening refresh helps only if data is loaded more often than every hour.
- **Works if:** "Not synced" cards are cleared before work starts. **Stop if** hardly any card changes.
- **Effort:** M. The save step must accept a second run.

### 5.9 End of campaign: review, then clean-up

- **What it is:** One table per campaign type: rule, supervisors asked, accepted, rejected, main reason, problem gone at the next check. Afterwards, remove personal data at an agreed date and keep the totals.
- **Better than today:** Ideas for better default rules are saved and shown on no screen. No clean-up was found, so personal data has no end date.
- **Who notices:** The state or national lead, before the next campaign. Supervisors, if the review also tells them "your comments changed this rule". Workers, whose ids do not stay for ever.
- **Fit:** One narrow database view, one more name in the copy setting `NBA_TABLES`, one dashboard tab. Engines, MDMS, Console and app stay untouched. The clean-up is a separate job.
- **Needs first:** Real answers. For the clean-up: a period and an owner.
- **Risk and guardrail:** "Gone the next day" does not prove that the action worked; say "was followed by". Hide percentages for small numbers. The clean-up cannot be undone and conflicts with the append-only log (section 8).
- **First version:** The table, without AI. Later the LLM may group many comments into themes, each linked to its original comments.
- **Works if:** Default rules change with a recorded reason. **Stop if** it is quoted as proof of effect.
- **Effort:** S for the review; M for the clean-up.

### 5.10 ★ Approved guidance on the card (the RAG idea)

- **What it is:** RAG means that a system first looks up approved text and then uses it. Here each rule gets one to three short passages from the campaign's own field guide, and the card shows "Guidance: field guide, page 12".
- **Better than today:** An action rests on the authority of the software. This rests it on the programme's own document.
- **Who notices:** The supervisor, when a team asks why.
- **Why no search engine or vector database:** The card already knows its rule, so the passage can be *attached*, not searched for. We found no guidance documents in the repo, so there is nothing to search. A simple form of RAG already runs: past answers are looked up for the AI (`feedback.py:56-67`).
- **Fit:** An optional key on a rule in MDMS, copied to the card's text by the engine. Airflow, ranking, tables and Kafka stay untouched. No passage means today's card.
- **Needs first:** Documents, permission to use them, and a programme person who chooses passages.
- **Risk and guardrail:** Old guidance looks official, so store version, date and approver. **Keep guidance out of the text that the AI safety check compares with** (`wording.py:41-43`). Tested: one passage about a repeat dose let unsafe medical wording pass.
- **First version:** Three common rules, shown to people and not sent to the AI. A trial without code: the manager adds the page to the rule's action text.
- **Works if:** Fewer actions are rejected as unsuitable. **Stop if** a passage is out of date, or an AI action contradicts one.
- **Worth more when:** There are many documents or free questions. Then try Postgres text search first, and a vector database only if that fails.
- **Effort:** S in the engine; M with editing in the Console.

### 5.11 ★ Machine learning beside the LLM

- **What it is:** Learn from past campaigns with statistics, to say how sure we are. It adds a note or a range. It never removes, lowers or delays a card.
- **Better than today:** The forecast is one straight line without a range (`evaluate.py:135-137`), and only the recommendation engine has it. An LLM cannot be checked for how sure it is.
- **Who notices:** At first only the team. Later the manager and supervisor see, for example, "41 of 50 similar facilities ended below 80%" (made-up numbers).
- **Fit:** An offline command on the replay of 5.3; later a step after the rules have run. An error leaves the list as it is. Airflow, MDMS, Console, app and Kafka stay untouched in the first version.
- **Needs first:** The team reopens "rules only, no ML" (section 8). Then 5.3, and a count of finished campaigns with usable targets, which nobody has made yet.
- **Order inside:** (1) a counted table of how similar facilities ended; (2) a range for records still on phones, because the true number arrives by itself the next day; (3) "unusual for its size", which must allow for more variation than pure chance.
- **When a trained model is worth it:** Several finished campaigns of the same type, and a model that beats the counted table on a campaign it has not seen, at the same number of alerts, also for small and late-syncing facilities. **Today no trained model is justified.**
- **Risk and guardrail:** Our own records can overstate coverage, so compare with survey results where they exist. Never estimate work for a silent team. Show a low forecast only together with the help needed. No score about a person or a child.
- **First version:** The counted table for one campaign type, as a report, shown to no supervisor.
- **Works if:** It beats the straight line on a campaign left out. **Stop if** it does not, or misses more often in hard-to-reach places.
- **Effort:** M. The sums are easy; clean past data is the work.

### 5.12 ★ Telemetry with device information

- **What it is:** At each sync the phone sends one small message: last contact, number of records waiting, app version, phone time. It is sent even when there is nothing to upload.
- **Better than today:** "Synced" means "a record arrived". The phone counts its waiting records (`sync_service.dart:131-134`) and sends that count nowhere. The app sends a fixed version and device number (`constants.dart:476-478`).
- **Who notices:** The supervisor reads "online at 16:40, 35 records waiting" (made-up) instead of "no records". The worker is not taken for absent.
- **Fit:** The end of the existing sync, then the platform's route for user actions into ClickHouse, then the engine's "not synced" text. That route demands a GPS position (`UserAction.java:44-75`), so it needs a type without one. `nba` tables, Console, Superset and Airflow stay untouched. Phones without the new version keep today's logic, so versions can mix.
- **Needs first:** 5.2, which uses data we already have; an impact assessment; an app release.
- **Risk and guardrail:** This is the item closest to watching workers. The server refuses any field not on the list below. A phone is not a person: phones are shared. "Unknown" is never shown as "absent". The message must never delay campaign records.
- **First version:** Before any app release, count records that were "made" after they reached the server, which proves a wrong phone clock. Then last contact and records waiting only.
- **Works if:** More "no record" teams have a known cause at the meeting. **Stop if** it is used in any personnel matter.
- **Effort:** M at least. It crosses the app, a shared library and an engine.

| Collect | For support only | Never |
|---|---|---|
| Last contact, records waiting, phone time, app version | Phone model, Android version, count of failed records | Location track, hardware numbers, contacts, other apps, screen time, battery as a sign of effort |

### 5.13 ★ LLM adapter: any approved AI provider

- **What it is:** The few lines that are tied to one AI provider move behind one small, common call. A country can use the provider its government approves, a model on its own servers, or none.
- **Better than today:** Only three models of one provider can be chosen (`ai.py:11`, `run.py:109`).
- **Who notices:** The administrator or data protection officer. Supervisors notice nothing.
- **Fit:** All AI calls already pass through one function (`ai.py:117-133`), with two callers. Checks, saved answers and prompts stay. Every other component stays untouched. Without the AI option, or when a call fails, the rule's own action stays.
- **Two evaluators disagreed.** One ranked it among the five best for *fit*, because it touches one file. Another rated it lowest for *value*, because no supervisor decision changes. Both are right. **Recommendation: write down the seam now, and build the adapter when a second provider is named.** Until then it would have one user.
- **Needs first:** A test set of made-up cases that compares models, read partly by a person. Build this first; it is also useful for any prompt change. Record the legal basis for sending data to each provider.
- **Risk and guardrail:** A new model may write worse text. The same checks apply to every provider; an unknown price is stored as "unknown", not 0. We advise a thin layer of our own over a large library: one popular library was compromised twice in 2026.
- **First version:** Two clients, one log row per call without the prompt text, and one made-up day run on each.
- **Works if:** Both clients pass the same tests and the test set. **Stop if** no second provider is named by the next campaign.
- **Own servers:** Needed only where data may not leave the country. That is L, not S: a server, an operator and weaker results in some languages.
- **Effort:** S for the layer; S–M for the test set.

### 5.14 ★ Channel adapter: mail, SMS, app and others

- **What it is:** One delivery step after the list is saved. It tells the platform's notification service "the list is ready", and that service chooses the channel.
- **Better than today:** Nobody is told that a list exists. After the decided push message, each further channel would otherwise need its own code.
- **Who notices:** The supervisor, on a channel that works there; the manager, by mail.
- **Fit:** Do not build a new service. `health-notification-service` already has the adapter pattern (`NotificationProcessorService.java:18-28`). The engines never learn that SMS exists. App service, Console and rules stay untouched. Switched off per campaign, the list waits in the app and in Superset as now.
- **Needs first:** The decided push, sent directly. A platform environment with Kafka. For SMS, a repair: the service marks a scheduled SMS as `SENT` without passing it to the SMS topic, as far as this repo shows.
- **Risk and guardrail:** Messages show on locked and shared phones. **Only counts leave the app, never places, teams, names or children.** One message per facility and evening, sent once, expiring next morning. A partial list is announced as partial.
- **Why not now:** With one channel, a direct call is enough. **Build the adapter when a second channel has an owner and a budget.**
- **First version:** Second channel with four settings: channel, role, lowest severity, latest time. Good order: manager's mail through Superset (5.4), one reminder for unopened lists (needs 5.6), then SMS where a count shows facilities with SMS but no data.
- **Works if:** Each facility gets exactly one message, also after a repeated run, and more lists are opened. **Stop if** messages arrive twice or late, or opening does not rise.
- **Effort:** M. Small code; contracts, phone numbers and tests on real phones take the time.

## 6. Which component each addition touches

First version only; "–" means none. The last column names what later steps add.

| # | Airflow job | Engines | Postgres (`nba`) | MDMS | Console | App service | Field app | Superset and copy | Kafka, persister, HCM services | Outside | Later steps add |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | small | – | – | – | – | – | – | – | – | small | – |
| 2 | – | change | – | – | – | – | – | – | – | – | – |
| 3 | – | change | – | – | – | – | – | – | – | – | Console, app service, Postgres |
| 4 | – | – | – | – | – | – | – | change | – | – | Mail server |
| 5 | – | – | change | – | – | change | change | – | – | – | Superset |
| 6 | – | – | small | – | – | small | – | small | – | – | Field app |
| 7 | – | small | small | change (texts) | – | small | – | – | – | – | Localisation service, Console |
| 8 | change | small | small | – | – | – | – | – | – | – | "Changed" mark in the app |
| 9 | – | – | small (view) | – | – | – | – | change | – | – | Clean-up job in Airflow and Postgres |
| 10 | – | change | – | small | – | – | – | – | – | – | Console |
| 11 | – | change | – | – | – | – | – | – | – | – | Postgres, app service, app, Superset |
| 12 | – | small | – | small | – | – | change | – | change | – | – |
| 13 | – | change | – | – | – | – | – | – | – | small (key) | Own model server |
| 14 | small | – | small | change | – | – | – | – | change | change (gateway) | Field app |

**What this shows:** only 5 and 12 change the phone app at first. Only 12 and 14 touch Kafka or shared HCM services. None changes the Console at first.

## 7. Suggested order

| Step | Do | Depends on |
|---|---|---|
| 0 | Section 4 | Team decisions on the engine and on AI rule changes |
| 1 | **1, 2, 3, 4**, in any order | 3: read access to past campaigns. 4: list of district logins |
| 2 | **5**, then **6** | Connected app. Add one new tap at a time |
| 3 | **7, 8, 10** | 7: translators. 8: decision on running a day again. 10: documents |
| 3 | **9** | Answers from one real campaign |
| 4 | **11** | 3, and the "rules only" line reopened |
| 4 | **12** | 2, impact assessment, app release |
| On an event | **13** | A second provider is named; its test set |
| On an event | **14** | Decided push, a second channel with owner and budget; 6 for reminders |

**If the schedule stays as it is:** 1, 4, 5, 6, 9 and 14 work with either engine. 2, 7 and 8 can serve the scheduled engine too, but partly as separate work. 3, 10, 11 and 13 reach supervisors only when the recommendation engine is scheduled; 3 and 11 are still useful as offline reports.

## 8. Conflicts with recorded decisions

`USER` and `BRIEF` rows in the log are settled. `CLAUDE` rows and lines without a source are not.

| Line and source | What it says | Effect here |
|---|---|---|
| 81–82, **no source given** | "What 'the engine improves' means (rules only, no ML)" and "The engine stays rules only. Improvement is a human loop" | **Direct conflict with 5.11** once its result is shown or used. The user has since asked for machine learning as future scope. **Open, not settled.** The replay in 5.3 fits the human loop |
| 528, older copy of the brief | "Learned or model-based ranking. The first release uses only the stated rules." (listed as not in the first release) | 5.11 is later work and does not rank |
| 346, USER; 429, CLAUDE | The report goes "to the campaign manager, who can change the campaign's ruleset in MDMS". "Whether it may change rules without approval is still open." | An open conflict in **today's** learning step, not caused by this list |
| 366, USER | "Leave both as they are for now; no merging or choosing between them." | We propose no merge. Line 414 (USER) points towards one shared path, so the team must clarify |
| 423, USER | "What the console edits (`HCM.NBA_RULES`) does not reach the job." | The preview in 5.3 does not describe the scheduled list |
| 342, USER; 292 | "recommendations are stored in **Postgres**, not ClickHouse". Line 292: the brief asks for the table "in the analytics store" that Superset reads; copy the rows or connect Superset to Postgres, "we decide and build it" | 5.4, 5.6 and 5.9 use the copy in ClickHouse (`nba_to_bronze.py`). Postgres stays the only place we write results to, but **no log line records the decision to copy**. The team should confirm it |
| 409, USER | "Re-running a saved day is not decided: the first finished run of a day is kept." | 5.8 needs this decision, and so does the brief's demo step (section 4) |
| 388, USER | "Postgres is insert-only: no UPDATE, no DELETE." | The clean-up in 5.9 needs a stated exception |
| 337, USER | "every decision goes to an append-only decision log" | Same. Keep the row; remove only identity and typed text |
| 277, our registered text | "It does not send recommendations to the field app, SMS or messaging" | Line 336 (USER) changed this for app and push. **Nothing decides on SMS, mail or WhatsApp** (5.14) |
| 367, USER | "No Undo after accept / reject." | No accept button inside a message: a slip would be final |
| 338, BRIEF and USER | The penalty model is in scope. "How it works is not decided yet." | Outdated: the model is built in `score.py`. 5.5, 5.6 and 5.12 are independent of it only while their results stay out of it |

## 9. Considered and left out

| Idea | Reason |
|---|---|
| Chat helper for supervisors | Open medical questions, needs a network, hardest to check. A few fixed questions answered by code would do |
| WhatsApp now | Consent, contract, cost and policy work for the same sentence. Possible later through 5.14 |
| Answers by SMS, or an accept button in a message | Answers are final, and a sender's number proves little |
| Reports to the next level about unopened lists | Punishes people without a network. The district view serves the need |
| Suspicion score per team or worker | No confirmed cases to learn from, and real harm if wrong |
| Learning which action works | Nothing records that an action was done; 5.5 is the first step |
| Merging the two engines | A team decision. A written common format with a test is a cheap start |
| Stock run-out date | A plain rule, not machine learning, and useful. First check whether stock counts are recorded often enough |
| Approval by a second person for each rule change | May be too slow for a campaign of a few days. History and restore come first |
| Sending tasks to team phones | New rights and screens to repeat a spoken instruction. A "read to the team" view may be enough |
| Page for old app versions and lost records | Useful for the whole platform. Offer it to the HCM platform team |
| Vector database, AI gateway server, model server for forecasts | Nothing to search, and too much to run for a few calls each evening |

## 10. Not checked, open questions, sources

### Not checked

- Real campaign data: data quality for 5.2, 5.11 and 5.12, and the number of usable past campaigns.
- Anything running: Airflow, databases, Superset, Kafka, a phone, a live AI, an SMS or mail gateway.
- The official brief, and any law beyond the Nigerian texts and the Mozambican bill below. Nothing here is legal advice.
- Costs of channels, servers or AI providers.
- Tests used made-up data and hand-written sentences. The repo's own test suites were not run.

### Questions for the team

1. Is "rules only, no ML" reopened, and for what: reports only, or also notes on cards?
2. Which engine and rules will the schedule use?
3. May a saved day be made again with fuller data?
4. Which languages do supervisors work in, and who approves health texts?
5. Does any country already require another AI provider, or data kept in the country?
6. Is there a second channel with an owner and a budget? How many facilities have SMS but no data at 17:30?
7. Who receives the late-list alarm? Who is the district supervisor for each facility?
8. How long may personal data be kept, and who owns that decision?

### Sources

Web pages were read by the earlier layers, not again for this document. "Checked" = the evaluation confirmed the claim. "Summary" = only an abstract or search summary was read.

| Supports | Source | Status |
|---|---|---|
| Late-list alarm: Airflow 3.0.6 can call a function on failure | [Airflow callbacks](https://airflow.apache.org/docs/apache-airflow/3.0.6/administration-and-deployment/logging-monitoring/callbacks.html) | Checked |
| Manager's mail: only a Superset *alert* can go without content; a *report* always has content. Off by default | [Superset documentation](https://raw.githubusercontent.com/apache/superset/master/docs/admin_docs/configuration/alerts-reports.mdx) | Checked; not for the version in use |
| LLM adapter: an AI library was compromised twice | [LiteLLM, March 2026](https://docs.litellm.ai/blog/security-update-march-2026), [Help Net Security, October 2026](https://www.helpnetsecurity.com/2026/10/22/litellm-compromised-supply-chain-attack-pypi-docker/) | Checked |
| LLM adapter: a nearby cloud region does not by itself keep data there | [Claude on Bedrock](https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock), [data residency](https://platform.claude.com/docs/en/manage-claude/data-residency) | Checked; Bedrock's older endpoint not settled |
| Own servers: gaps between English and African languages | [AfroBench](https://mcgill-nlp.github.io/AfroBench) | Checked; older than current models |
| Guidance: text search built into Postgres; vector extension | [Postgres](https://www.postgresql.org/docs/16/textsearch-intro.html), [pgvector](https://github.com/pgvector/pgvector) | Not opened by the evaluation |
| Machine learning: start simple, with models people can interpret | [Google's Rules of ML](https://developers.google.com/machine-learning/guides/rules-of-ml/) | Checked |
| Machine learning: pure ML methods did not beat a simple combination in a large forecasting competition | [M4 competition](https://ideas.repec.org/a/eee/intfor/v34y2018i4p802-808.html) | Summary |
| Machine learning: campaign records can show higher coverage than surveys | [PMC6636779](https://pmc.ncbi.nlm.nih.gov/articles/PMC6636779) | Checked; full text not read |
| "Unusual for its size": real data varies more than pure chance, so plain limits flag too many places | [PMC1744077](https://pmc.ncbi.nlm.nih.gov/articles/PMC1744077) | Checked; full text not read |
| Estimating reports that arrive late (disease reports, not campaign records) | [PMC7162546](https://pmc.ncbi.nlm.nih.gov/articles/PMC7162546/) | Summary |
| Human control and fairness for AI in health | [WHO, six principles](https://www.who.int/news/item/28-06-2021-who-issues-first-global-report-on-ai-in-health-and-six-guiding-principles-for-its-design-and-use) | Checked |
| Follow-up with the worker: visits rose with personal feedback in Mali; effects on timeliness and quality were not significant | [PMC6162089](https://pmc.ncbi.nlm.nih.gov/articles/PMC6162089/) | Checked; full text not read |
| Channels: a successful send is not proof of delivery; undelivered messages can wait up to 28 days unless an expiry is set | [Firebase delivery](https://firebase.google.com/docs/cloud-messaging/understand-delivery), [message lifespan](https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan) | Checked |
| Channels: WhatsApp needs consent and charges per delivered message | [Policy](https://whatsappbusiness.com/policy/), [pricing](https://developers.facebook.com/docs/whatsapp/pricing) | Checked |
| Telemetry: use a resettable id of the app installation, not hardware numbers | [Android](https://developer.android.com/identity/user-data-ids) | Not listed as checked |
| Nigeria: stated purpose, minimum data, no longer than needed (section 24); impact assessment (28). Section 41 forbids sending personal data abroad unless protection is adequate or a condition of section 43 applies, and the basis must be recorded | [Data Protection Act 2023](https://ncc.gov.ng/media/801/view) | Checked, in the quoted parts |
| Nigeria: an impact assessment is mandatory and filed for scoring, monitoring, health care services and transfer abroad, among others | [2025 directive](https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf) | Checked, in the quoted parts |
| Mozambique: parliament approved a data protection bill in December 2026; final vote, promulgation and publication were still open | [ppc.land](https://ppc.land/mozambique-bill-treats-everyone-under-18-as-a-child-for-data-consent/) | Checked; a news site |
