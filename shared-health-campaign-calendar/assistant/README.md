# Campaign assistant

The **Shared Health Campaign Calendar** shows which health campaigns are planned, where and when, from HCM and from other organisations. This folder is one part of it: the chat. People type or speak a question and get an answer from the calendar's own data.

It only reads. It cannot add, change or cancel a campaign, and it never says which team should move.

> "Any clashes in Kanam?" → "3 clashes in Kanam, Plateau, Nigeria", with the campaigns listed one under the other and the shared days said.

## See it now
Needs Node 24 or later.
```
npm install
npm run demo
```
Open http://localhost:8090. All campaigns there are made up. It works without a Claude key: short English questions, answered without AI. With `ANTHROPIC_API_KEY` set, Claude answers, in the language of the question. The words on the screen come in English, Hindi, French, Portuguese, Swahili, Arabic and Spanish.

The chat has no page of its own: it lives on the calendar's page. `/assistant/` leads there (`CALENDAR_URL`); only the demo has a bare page to try it.

## What people can ask
| Question | Answer |
|---|---|
| How many polio campaigns are there, and where? | Number, districts, dates |
| What is running in Plateau this month? | List with dates, places and sources |
| Which platform is this campaign on? | HCM, DHIS2, paper plan, and who runs it when known |
| Any clashes in Kanam? | Campaigns in the same district on the same days |
| Is Kanam free from 15 to 19 January? | Yes or no, and the nearest free days |
| What changed this week? | Added, moved, removed |
| Why do these two overlap? | How the score came together, whose dates are not final, what the teams can still do |
| Which overlaps are over, and how did they end? | Run together, or dates, places or status changed |
| Who works in Nampula? | Organisations, their campaigns, and overlaps that wait for them |
| What begins or ends this week? | Day by day, with the steps inside a campaign |
| Which districts are free from 1 to 7 March? | Free and taken districts |
| Which campaigns are not final yet? Which have the tag global fund? | List |
| How is an overlap worked out? | The calendar's own rules, also a country's own |
| How do I add my campaign? | From the guide in `knowledge/help.md` |

If the place is missing, it asks for it first. If it does not know, it says so.

## Where is everything?
| I want to | Open |
|---|---|
| Change how it talks | `prompts/rules.md` |
| Change how many days a medicine needs between rounds | `daysBetweenRounds` in `knowledge/types.json`. With it, a question about planned dates also shows which later rounds would move. It needs each round in the calendar as its own campaign, all with one `seriesId` |
| Change what it knows about the calendar | `knowledge/help.md`, `knowledge/types.json` |
| Change the look | `public/parts/style.js` (all colours are at the top) |
| Change or translate the screen words | `public/parts/words.js` |
| Set who gets "Reach out to us" messages | `REACH_OUT_EMAIL` in `.env.example` |
| See which data it can look up | `src/assistant/tools.js` |
| Change a number of the usage page | `src/usage/overview.js` |
| Change the made-up data of the demo | `demo/calendar.js` |
| Connect the real data | `src/hcm/`, `src/calendar-source.js`, `.env.example` |
| Read about AI risks and limits | `docs/AI system card.md` |

## Put it on the calendar page
```html
<script type="module" src="https://YOUR-HOST/assistant/campaign-assistant.js"></script>
<campaign-assistant></campaign-assistant>
```
This gives a button at the bottom right. `<campaign-assistant mode="panel">` fills the box it is placed in. `name="..."` gives the helper a name; without one it says "Ask the calendar". With `shows="campaigns"`, a click on a campaign's name fires `campaign-assistant:open` with its id, so the page can open its details. Set `context = { place: 'Nigeria' }` on the element and "here" means that place; the greeting, the question box and the suggested questions follow it. Add the page's address to `ASSISTANT_ALLOWED_ORIGINS`. The page's `lang` (en, hi, fr, pt, sw, ar, es) sets the screen language; when it changes, the chat changes with it. A language picked in the chat holds until then.

The chat changes nothing itself. For an action it gives a link: set `CALENDAR_URL` and `HCM_CONSOLE_URL`. "Add a campaign" opens `my/add` and "Open my campaigns" opens `my/campaigns`, both under `CALENDAR_URL`; `CALENDAR_ADD_URL` changes the first. A link without an address is not shown. A link to a page of the same site first fires `campaign-assistant:go` with its `url`: a page that calls `preventDefault()` opens it itself, in the same tab, so a signed-in person stays signed in. Tried inside a React page on another address: on, off, and with this service down.

After an answer the chat fires `campaign-assistant:answer` with the campaign ids, so the calendar can highlight the same campaigns. It also fires `campaign-assistant:ask` when a question goes out and `campaign-assistant:look` for each look-up. If this part is down, the calendar page keeps working.

**Reach out to us.** When the chat cannot help, the person writes a message and their email in the chat and presses Send. It arrives by email at `REACH_OUT_EMAIL`, and a reply goes straight to that person. Set also `MAIL_HOST`, `MAIL_USERNAME` and `MAIL_PASSWORD` (`.env.example` has all of them). Without them the link is not shown. The message is not kept here and never goes to Claude. At most 10 an hour from one address and `REACH_OUT_PER_DAY` (100) in all. Behind a proxy or an ingress, set `ASSISTANT_PROXIES` (usually 1), or everyone counts as one address. The code is `src/mail.js`; `npm run demo` sends nothing.

## Connect the data
Set one of these, see `.env.example`:
- `CALENDAR_SERVICE_URL`: the address of `campaign-calendar-service`, up to `/campaign-calendar`. Campaigns, district names and flags are read from it. It only reads. Areas are asked for only when a campaign is new or changed.  
- `CALENDAR_SEARCH_URL`: the calendar's own search address. Best, because it already holds every source. Organisation names are read from `organisations` next to it, when the campaigns carry only an `org_id`.  
  Its neighbours `organisations` and `clashes` are read too: names of organisations, and whether a pair is a clash or can be combined. The calendar decides that, the chat repeats it. Snake or camel case, bare lists or pages. Try it with `npm run demo:team`, a stand-in with the addresses and fields of the architecture document.
- `HCM_URL` with a login: reads campaigns straight from HCM.

A copy is refreshed every 15 minutes (`SYNC_MINUTES`). With `CALENDAR_SERVICE_URL` or `CALENDAR_SEARCH_URL` it is also read again when a question comes and the copy is older than 10 seconds (`CALENDAR_FRESH_SECONDS`), so a campaign added a moment ago is in the answer. If the calendar is slow or down, the question waits 3 seconds at most and the last good copy answers. An answer is reused for the same question only while nothing in the calendar has changed. Campaigns that are cancelled, draft or waiting for approval are never shown.

**One rule for overlaps.** With `CALENDAR_SERVICE_URL` the calendar decides what an overlap is and gives the score. The chat and the usage page repeat it and never score anything themselves. Without it, an overlap is the same district on the same days (`src/clash.js`), with no score.

## The usage page
A second, separate page for the team that runs the calendar: `/assistant/usage/` (`/usage/` leads there). It is off unless `USAGE_PAGE=on`, has its own access code (`USAGE_KEY`), and a fault in it does not reach the chat. On the sandbox it is reached at `/kalenda/dashboard/` (`../DEPLOY.md`).

**All numbers are made in one file**, `src/usage/overview.js`. The page only draws them, and the question box reads the same ones.

| Call | Gives |
|---|---|
| `GET /assistant/usage/v1/overview?days=30` | Every number, each beside the same number of days before it |
| `GET /assistant/usage/v1/records?days=30` | Every campaign, overlap, organisation and place behind them |
| `POST /assistant/usage/v1/ask` `{question, days, filters}` | An answer from these numbers only. One with a number that is not in them is not shown. Shares `ASSISTANT_DAILY_CENTS` with the chat |
| `POST /assistant/usage/v1/website` `{events}` | Takes the website's own events. Set the website's `TELEMETRY_BACKEND_URL` to this address. Only counts per day are kept |

The same calls also answer under `/usage/v1/`.

The code goes in the header `X-Api-Key`, except for `website`. `days` is 7, 30 or 90. Narrow with `country`, `region`, `type`, `source`, `organisation`, `stage`, `strength`, `state` and `q` (words). `filters.choices` lists what can be chosen, and `filters.ignoredBy` the parts a choice does not change.

**Website visits.** Set `USAGE_REPORT_URL` to the embed address of a report (Data Studio: File > Embed report) and the Use view shows it under "Who visits the website?". Whoever has that address can open the report, so keep only totals in it. Without the setting that part is not there, and nothing else changes.

What it tells:
- `findings`: several numbers joined into one point, most urgent first: what to decide now, which two teams have to talk, where it gets crowded, whose dates are old.
- `decide`: open overlaps, each `now`, `soon` or `later`. Now means it begins within 14 days, or within 30 days and is strong. Soon means within 60 days.
- `impact`: with and without the calendar. The side without is an estimate: it assumes nobody would have noticed in another way.
- `overlaps`, `combine`, `countries`, `partners`, `content`, `health`, `reach`, `website`, `questions`, `trend`, `recent`.

`null` means not known and is never shown as 0. A part that could not be read is named in `missing`, and the others stay.

**Without the calendar service** it compares each reading of the campaigns with the one before (`src/usage/watch.js`) and notes what was added, moved, found or settled. Then there are no scores, emails or downloads.

## Run it on a server
```
docker build -t campaign-assistant .
docker run -p 8080:8080 --env-file .env campaign-assistant
```
Check: `/assistant/v1/health`. It listens on `PORT` (default 8080). It keeps its own small file, `data/assistant.db`: the campaign copy, questions with personal details removed, and ratings. Losing that file loses only the question history.

**On the team's calendar website** (`../frontend`):
1. There, set `ASSISTANT_URL` in `globalConfigs.js` to this app's address, up to `/assistant`. `src/components/Assistant.js` does the rest: one chat for the whole visit, "here" is the country on screen, and a click on a campaign opens it.
2. Here, set `ASSISTANT_ALLOWED_ORIGINS` to the website's address, `CALENDAR_SERVICE_URL`, `USAGE_PAGE=on`, `USAGE_KEY`, `ASSISTANT_PROXIES=1`, and `ANTHROPIC_API_KEY` as a secret. `../DEPLOY.md` has the whole list for the sandbox.
3. For website counts on the usage page, set the website's `TELEMETRY_BACKEND_URL` to `https://<this app>/assistant/usage/v1/website` (on the sandbox, `/kalenda/dashboard/v1/website`).

If this app is down, the website works as before and the chat button does not appear.

## Cost
`CLAUDE_MODEL` is `claude-haiku-5-5`. Change only that line for a stronger model. After `ASSISTANT_DAILY_CENTS` (100) or `ASSISTANT_DAILY_LIMIT` (1000 questions) in a day it answers without AI. The same first question asked again on unchanged data is answered from memory, free.

## Tests
```
npm test                 free, uses a stand-in for Claude (132 tests)
npm run evals -- --dry   shows the real-Claude questions, free
npm run evals            asks them, costs money, stops near $0.25
```
The key goes in a file called `.env` (never in git), as `ANTHROPIC_API_KEY=...`.

A question that passed is not asked again until the rules, look-ups or model change.

## Not done or not tested
- The numbers of the usage page were compared with the team's calendar service, which held 11 campaigns and 7 overlaps then. No team had decided anything there yet, so decisions and agreements were tried on made-up data only. No website events have reached it yet.
- The limits (14, 30 and 60 days for urgent, 30 days without a change for old dates) are a first proposal.
- When the calendar service runs in another time zone than its data was saved in, its number of shared days can be one higher than the one shown here.
- Rounds inside an HCM campaign are not shown: the calendar service does not give them out.
- Tried with the real Claude (Haiku) on made-up campaigns and, with a few dozen questions, on the team's calendar service.
- The number check catches a figure that was never looked up. It cannot catch a real date used in the wrong place, so read the cards under the answer, which are filled from the data.
- Listening waits 15 seconds for the first words and ends after 4 seconds of quiet, at most 90 seconds in all (`LISTEN` in `public/parts/voice.js`). The longer wait has not been tried with a real voice yet.
- Listening and reading aloud were tried by one person in Chrome. The voices differ by browser: the most natural one it has is picked, in the language of the answer. The line being read is marked, and the word too where the voice reports it (Google's voices do not). Online voices (Google in Chrome, Microsoft in Edge) receive the text that is read.
- The Docker image was built and run on one laptop, with the calendar service read live and messages sent to a test mail server. It has not run on the shared server, and no message has gone through a real mail provider yet.
- Without AI it understands only short English questions.
- French and Portuguese screen words need a check by a speaker.
