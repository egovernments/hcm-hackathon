# Privacy

Status: 23 December 2026. Everything here runs on made-up data. "Known limits of the access rules" in the [README](README.md#known-limits-of-the-access-rules) lists what must be closed before real data comes in.

## What data is here

- **No real person's data is in this folder.** The campaign records are made by `app/sql/generate.sql`: visits, children, refusals, stock. They have no names or phone numbers, and distributors are codes such as `CDD-0412`. The places and the people who sign in are made up too.
- Each commit is scanned for keys and passwords (`ci/`). Setup scripts make passwords at random and keep them in files that git ignores.

## Who sees what

[`platform/access/policy.yaml`](platform/access/policy.yaml) decides, for every tool. No role, no area or an unreadable policy means no access.

| Role | Area | Lowest level |
|---|---|---|
| National | the whole campaign | health facility |
| State, analyst | their state | community |
| District, supervisor | their district; their ward | community |
| Partner | the states they support, in partner versions only | district |
| Access administrator | none: looks after people and access | no campaign figures |

- **Small counts:** for partners, counts from 1 to 9 are held back, and so are some larger counts and percentages. Other roles see exact counts. Some of these held-back figures can still be worked out from the ones that are shown. This must be closed before a real partner gets an account.
- **Partners** get refusals, referrals and deaths only as totals by area. They never get single visits or distributors, the reasons for a single refusal or referral, side effects, stock, phone sync or data-quality checks.
- Exact places of homes are closed to every role.
- National, state, district, supervisor and analyst can see single visits in their area, without names and with a grouped result; rare results are shown without the hour. All of these except national can also see figures for one distributor, by code. State and analyst can download whole datasets for their area too, without the exact time or result of a visit.
- **Rare results can still be counted:** state, district, supervisor and analyst can count a rare result, such as a death, by community and day in their area; national by health facility and day. Such a count can be about one child. This must be closed before real data comes in.
- Started with `start.sh`, the app, the report writer, the share service and the data service let the made-up people in without a password. That is a simulation, not protection.

## What goes to an AI model

Anthropic is the provider, except for the call page's voice. Without a key and a model name nothing is sent, and that is how this copy starts.

| | Sent | Not sent |
|---|---|---|
| **Report writer**, only when somebody presses "Improve the wording" | the report's sentences, the totals and place names they refer to, and which kind of reader it is for | campaign records, the person's name, sign-in details |
| **Ask AI** (its code isn't in this copy) | the question and the conversation so far; the person's role, area and campaigns; the open report's titles, texts and settings; titles and descriptions of reports the person can open; explanations of the available figures; results of look-ups, at most 40 rows each, and up to 14 results for an open report; up to 50 names of places or other values; possible recipients by role, place and id | tokens, other people's conversations |
| **Call page** (`platform/call`), only with `CALL_LINE=voice` and a Deepgram key; otherwise people type and nothing is sent. The provider is Deepgram, at its EU address, not Anthropic | the sound of the call, the words the desk says, and names of places and medicines as hints for the recogniser. Names somebody speaks are not masked | the person's name, sign-in details |
| **Call page, understanding callers** (`platform/call`), only with `CALL_MIND=on` and an Anthropic key. Switched off on our running system. A check in front of the model holds back what may be about somebody's health, but it is no guarantee: [what we measured](platform/call/README.md#decisions-and-limits). The page says so before a call | what the caller says or types, and the conversation so far; their role and places; the campaign and its day; reports and requests of the day in their area. Names somebody speaks are not masked | the person's name, sign-in details; phone numbers and email addresses it recognises; the words of other people's reports that seem to be about somebody's health |
| **Event log and replay** (`platform/engine`), only with `ENGINE_REAL_MODEL` set, and with `ENGINE_SPEND_FILE` or, through a LiteLLM server, `ENGINE_MODEL_URL`; otherwise a stand-in answers on this machine. What a check recognises as being about somebody's health, or isn't sure about, goes to a person and not to the model. The check is no guarantee: [what we measured](platform/engine/README.md#known-limits) | the text of a report from the field, with its place and time, and the figures the rule looked up. A name that is on neither list stays in the text | the names of the accounts in `platform/identity/tenants` and of whoever is signed in; if the accounts can't be read, no text goes at all (not on our running system yet: there names aren't masked). Phone numbers and email addresses it recognises: they are masked before a report is stored, and again before a text goes to the model. The filter can miss some |

So Ask AI can send more than totals. If a role may see single visits or distributors and the person asks for them, the results sent hold those rows, without names and with the grouped result, and distributor codes. Whatever a person types into a question is sent as it is.

## What is kept

| What | Holds | For how long |
|---|---|---|
| Who opened what: data service, access console, app, report writer, files service, SQL page, front door | time, organisation, person id, action, id of the thing, refused or not; no figures, nothing typed | 30 days |
| Log of questions of the data service, only with `ASKED_DIR` set. Not live yet, and this copy's version hasn't been started on ClickHouse with it | for each request: time, organisation, person's account name and number, role, area, the question with its filters, answered or refused, time taken; beside it the SQL, for analysts only. On the audit page people see their own lines and nobody else's. No figures. Only names from the catalogue are kept, and values of open filters in answered questions if they are in the data; codes of distributors, typed searches and anything unknown are left out, so a limit such as "at least 80" mostly shows as "not known" | 30 days |
| Activity list of the share service | who did what with which report, its title, who it was sent to, and why something was refused | no end yet; it can't be changed or deleted |
| Call page (`platform/call/state`) | words the engine didn't take yet, with the caller's id, until that person passes them on; the count of call minutes; the model's costs, without words. No sound is stored | words: until they are passed on; no other end yet |
| Table of calls in ClickHouse, only if `platform/warehouse/calls.mjs` is started. Not live yet, waits for a decision on the access rules | one row per call: campaign, place down to the ward, day, kind, confirmed or not, what became of it. No name, role, clock time or words. In a ward with one supervisor, colleagues can still guess who called | as long as the engine's log |
| Comments on the screens (`platform/feedback`, folder `STATE`), only if it is started | the comment, the writer's GitHub login, the screen's address, the place on it, window size, made-up person and role; no figures or pictures of the page | no end yet; a comment taken back is hidden, not erased |
| Page about the AI chat (`platform/chat-log`), only if it is started | nothing of its own: it reads the chat's records (who, when, look-ups, cost) and shows them to the national role; no questions or answers | as long as the chat keeps its records |
| Log of the engine (`platform/engine/state`) | every event with its text, also reports about a child's health, and the messages its stand-ins show. If email to the test inbox is on, the share service keeps those emails with its sent messages | no end yet; delete the folder to begin again |
| Reports, templates, schedules and sent messages, with their figures | what people saved or sent | no end yet |
| SQL page | each statement as typed, with the person's account name | no end yet |
| Files service | links given out and files received, with the person's id; uploaded data files | no end yet; uploaded data files 7 days |
| Access console | proposed and approved changes to the rules | no end yet |
| Report writer | its documents, and who changed what | no end yet |
| Export service | one line for each file: who asked, their role, the report's id, the type, size and time taken; no title and no figures. An unexpected error can put a piece of the report into it | no end yet |
| Ask AI: conversations | questions, answers and results, in memory only | 2 hours after the last use, or until a restart |
| Ask AI: costs | time, person id, amount of text, cost | 30 days |
| Ask AI: look-ups | time, role, which figure and places, number of rows; no figures, no question, no person | no end yet |
| Ask AI: opened, saved, sent, refused | time, person id, action, id of the thing or recipients, reason for a refusal | no end yet |
| Unfinished work in the app, for people who really signed in | drafts and questions | 90 days after the last change |

**Keycloak** holds the most personal data here: names, usernames, email addresses, places, campaigns and roles. The people are made up, and their addresses end in `example.org`. Whoever runs it with real people has real names and addresses in it.

- Sign-in events are set to be kept for 30 days: the time, usually the account, and the IP address, which can be a real visitor's.
- Changes by administrators are kept with their IP address and what was changed, with no end yet.
- Its own log lists failed sign-ins and other failed requests with IP addresses, with no end yet.

This page doesn't yet cover the logs of Superset and ClickHouse, or the usage data kept by the server underneath Ask AI.

The export service doesn't keep finished files. The report and the file lie in a temporary folder while the file is made.

Email reaches a test inbox on the same machine and nobody outside. The app loads nothing from other websites. A map in Superset loads its background from OpenStreetMap, which then sees the part of the world being looked at.

## Before real data

- Decide how long everything marked "no end yet" and the logs this page doesn't cover are kept, and who may delete them.
- End the made-up people everywhere: `SIGN_IN=token` for the app, `WRITER_SIGN_IN=token`, `SHARE_SIGN_IN=token` instead of the `both` in `start.sh`, and `DEMO_HEADERS=no` for the data service.
- Use https, one account for each service, backups, and an address of its own for Superset.
- Agree with the ministry whether figures may go to an outside model at all. Everything but Ask AI and "Improve the wording" works without one.
