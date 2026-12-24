# FieldWatch dashboard (fieldwatch-ui)

The supervisor dashboard for **FieldWatch**, hackathon use case 05 (Field
Activity & Anomaly Flags), Team Unknown. It shows flags worth checking, walks
each flag from *Raised* to *Closed* or *Dismissed* with an audit trail, lets the
campaign manager change rules without code, and shows how fast flags are handled.

The engine (Spring Boot and Postgres, reading ClickHouse) is in
[`../fieldwatch`](../fieldwatch/README.md). The dashboard calls the engine's
v1 API, in the HCM style of the engine design's API reference: every call is
`POST /fieldwatch/<thing>/v1/_search|_create|_update|_preview?tenantId=`, with
`RequestInfo` (and the token) in the body, and errors come back as
`Errors[{code, message, params}]`. Sign-in is `POST /fieldwatch/user/oauth/token`
with a form, as in HCM's user service. Until the engine has a call, the
dashboard says that part is not built yet.

## Run it

Needs Node 20 or later.

```bash
npm install
npm run dev
```

Open http://localhost:5173 and pick a demo user (no password). By default the
dashboard answers from an **in-browser mock** with a synthetic campaign day, so
it works offline with no backend.

## Three ways to run

| Mode | Set in `.env.local` | Header shows | What answers |
|---|---|---|---|
| Mock (default) | nothing | Mock API | Every call the dashboard uses, mocked: replay clock, map, access by area and level, escalation, emails, rules and drafts, scoreboard, brief |
| Mock: engine calls | `VITE_MOCK_PROFILE=engine` | Mock: engine calls | Only the engine's v1 calls, with the contract's fields and error codes. No map, replay, brief, AI drafts or per-person numbers; demo users have no password |
| Engine | `VITE_USE_MOCK=false` | no badge | The FieldWatch engine, through the dev server's proxy |

Copy `.env.example` to `.env.local` to set these. `.env` and `.env.local` are
git-ignored; never commit either.

### Against the engine

1. Start the engine (see its README); by default it listens on
   `http://localhost:8080`. It needs at least one user in
   `FIELDWATCH_AUTH_USERS`, with areas in its `assignment` table.
2. In `fieldwatch-ui/.env.local`:

   ```bash
   VITE_USE_MOCK=false
   VITE_API_PROXY=http://localhost:8080
   ```

3. Run `npm run dev` (restart it after changing `.env.local`) and sign in with
   the engine's user id and password.

The engine's token is kept in memory only, so **reloading the page signs you
out**. It also ends after 12 hours or when the engine restarts; the dashboard
then shows the sign-in screen again.

Before it sends a password, the dashboard checks `/health` to make sure the
address is the engine and not another program on the same port. After sign-in
it warns when the campaign day is not loaded or not analysed yet, so an empty list is not mistaken
for "nothing to check".

The calls the dashboard uses:

| Screen | Calls |
|---|---|
| Sign-in, header | `user/oauth/token`, `user/_logout`, `supervisor/v1/_search` |
| Flags, flag card | `flag/v1/_search` (list, and one flag by id), `flag/summary/v1/_search`, `flag/activity/v1/_search`, `flag/v1/_update` (a move with `workflow`, or notes alone), `flag/v1/_stream` |
| Rules | `rule/v1/_search`, `signal/v1/_search`, `rule/v1/_create` (a draft), `rule/v1/_preview`, `rule/v1/_update` (ACTIVATE, PAUSE, REJECT) |
| Scoreboard, campaign review | `metrics/v1/_search` |
| Analyse button (campaign review) | `analysis/v1/_create`, `analysis/v1/_search` |
| Choose a campaign (campaign managers) | `campaign/v1/_search`, `campaign/v1/_open`, both proposed; without them see below |

A login belongs to one campaign, so a campaign manager chooses one after the
login and changes it from the header. An engine that cannot list campaigns has
only the campaign of the login there: log in as `user@campaign` for another one, which an engine with
`FIELDWATCH_CAMPAIGNS_MORE` takes.

Only the mock has these, and against the engine the screens do without them:

- **No map:** areas with open flags are listed in a table (`GET /api/areas`).
- **No replay bar:** timers show the deadline time ("Start review by 12 Jun,
  11:12"). Without the live stream (`503 TOO_MANY_OPEN`, or not built),
  screens refresh every 15 seconds.
- **No day's brief** on the scoreboard, and no rule drafting from a sentence.
- **Rules** lists the rules from the engine's `rules.yaml` while
  `rule/v1/_search` is not built.

The dashboard decides by the error's `code`, not the HTTP status. A 404 with
no `Errors` is Spring's answer for a path the engine does not have, so it
reads as "not built yet".

`VITE_API_BASE` calls the engine on another origin. The engine must allow the
dashboard's address in `FIELDWATCH_ALLOWED_ORIGINS`, and the `/health` checks
are skipped, because the engine allows other origins on its API calls only.

### All variables

| Variable | Default | Meaning |
|---|---|---|
| `VITE_USE_MOCK` | `true` | `false` calls the engine instead of the mock |
| `VITE_MOCK_PROFILE` | `full` | `engine`: mock only the engine's v1 calls |
| `VITE_API_PROXY` | `http://localhost:8080` | Where the dev server proxies `/fieldwatch`, `/api` and `/health` |
| `VITE_CAMPAIGN_TIMEZONE` | `Asia/Kolkata` | Time zone for showing times; the engine does not send it |
| `VITE_API_BASE` | (empty) | Call the engine on another origin |
| `VITE_MAP_TILE_URL` | OpenStreetMap | Street tiles; off by default in the UI, needs internet |
| `FIELDWATCH_ANTHROPIC_API_KEY` | (empty) | Claude API key for the comment check and dismiss suggestions. Read by the dev server only, never bundled |
| `FIELDWATCH_AI_REAL_COMMENTS` | (empty) | `on` lets engine comments and flag counts go to Claude. Leave empty until that is approved |
| `FIELDWATCH_AI_MODEL` | `claude-opus-5-5` | Claude model for both |

### Comment check

Before a flag step is saved, each comment the supervisor typed is checked,
one by one; nothing is scored and **"… anyway"** always saves it as written.
A group's dialog has the same check: Claude is then told the rules, how many flags
the comment is for and their range of values, not which flags or workers.

- **Used before**: the same text this user wrote on another flag (case,
  spacing and punctuation ignored). Runs in every mode. Only a hash of each
  saved comment is kept, in the tab's `sessionStorage`.
- **Doesn't fit this flag / Too vague**: Claude (`server/ai`) reads the
  comment with the rule, the measured value and the chosen reason, never the
  worker, area or evidence. Only `npm run dev` with
  `FIELDWATCH_ANTHROPIC_API_KEY` set answers it; with `VITE_USE_MOCK=false`
  it is off unless `FIELDWATCH_AI_REAL_COMMENTS=on`. A built site skips it, unless
  it is built with `VITE_AI_HELPER=on` and its server has the helper with
  `sharedWithEngine` (`server/ai`): then only users signed in at the engine are
  answered, with a limit for each and a cap on the total cost. If
  Claude does not answer, the step is saved and the toast says the comments
  were not checked. Each check costs about US$0.002 to 0.01 and is logged in
  the dev server's terminal. Phone numbers, emails and worker codes are taken
  out of the comment first; typed names cannot be recognised.

### Dismiss suggestions

A dismissal needs a reason; the note is always optional, for one flag and for
a group, in the engine (`FlagService`, `CaseService`) too.
When the dialog opens, Claude writes up to three harmless reasons for this flag,
below four base reasons (*Recorded later in bulk*, *GPS error*, *Threshold too
strict*, *Other*). The engine knows seven fixed reasons, so each of Claude's is
filed under one of them and its words are saved in front of the note; the dialog
says so. Choosing a reason shows a line about it for this flag. While Claude is
thinking the base reasons can already be used, and without AI all seven fixed
reasons show. Claude chooses nothing and never fills the note box. A group's
dialog has the seven fixed reasons only. Claude
gets the rule, severity, measured value, limit and the counts listed in
`src/services/dismissFacts.js`: no worker, area, flag id, product, time, note
or other text. It runs under the same conditions as the comment check.

## The mock

Demo users in the full mock:

| User | Role | Sees | Can |
|---|---|---|---|
| Aisha Bello | Field supervisor (level 1) | Wards 1–3 | Act on level-1 flags in her wards |
| Ravi Teja | Field supervisor (level 1) | Wards 4–5 | Act on level-1 flags in his wards |
| Meera Nair | District supervisor (level 2) | All wards | Act once a flag escalates to district |
| Samuel Mensah | Campaign manager (level 3) | All wards | Act once a flag escalates to campaign; change rules; campaign review |

The day is 12 June 2026 (synthetic, shown in IST). The full mock opens at 11:00
with some flags already handled. Use **Play** in the replay bar to run the
clock (up to 15 campaign minutes per second); escalations and new flags arrive
as it runs. **Reset day** goes back to 05:00. Samuel Mensah also has round 1 of
the campaign, 9 to 13 May 2026, which is already over. Rules can change only before a campaign's
first day and after its last, so round 2 shows them read-only and round 1 can be changed. The engine-calls mock starts with
the whole day processed. Both mocks have the rules of the engine's
`rules.yaml`. R-DUP-01 and R-STRENGTH-01 are on, but the sample day has no repeats.

Both mocks use the engine's rule ids, signals, explanations, error codes and
their order, times in milliseconds and worker pseudonyms (`W-` and 10 hex digits) with a demo account name (`distributor_12`). All the
data is made up.

Mock limits worth knowing:

- State lives in the page. **A full page reload starts the day again** (you
  stay signed in); moving between pages inside the app keeps it.
- Each browser tab has its own copy, so two tabs never see each other's changes
  and a `MISMATCHED_ROW_VERSION` conflict can't be produced across tabs.
- AI wording is canned text and the rule drafter is a pattern matcher; both are
  labelled as AI output in the UI, as the real ones will be.

Other scripts: `npm run build` (production build in `dist/`), `npm run preview`.

## Tests

`npm test` runs the tests in `test/`. They fake the engine and need no backend.
They cover sign-in and the token, the shape of each v1 call and its error
codes, the live stream reader, the fields each move asks for, stale flags,
rule drafts and who may decide them, the campaign review's sums, hidden
evidence and the hourly counts.

## What's where

```
src/
  main.jsx, App.jsx           React Query client, router, routes
  services/
    http.js                   digit() for the v1 calls, oauthToken(), api() for mock-only calls; the mode flags
    errors.js                 ApiError, isCode(), the codes that reload or mark fields, notBuilt()
    fieldwatch/
      FieldWatchService.js    one function per API call
      session.js              sign-in, who am I (supervisor search), sign-out, health check
      stream.js               the flag stream (fetch POST, server-sent events), the mock's subscription, or polling
    ai.js                     the dev server's AI helper: status and calls
    commentCheck.js           the comment check: used before, then Claude
    dismissFacts.js           the only facts Claude gets for dismiss suggestions
  hooks/fieldwatch/index.js   React Query hooks, cache keys, live updates, not-built handling
  mock/
    seed.js                   synthetic day: wards, users, rules, scripted flags
    server.js                 the mock engine, both profiles
    days.js                   moves the sample day to the date of an earlier campaign
  pages/employee/
    SignIn.jsx                demo user picker
    Campaigns.jsx             a campaign manager's choice of a campaign, after the login
    Home.jsx                  counters, area map or table, filters, flag table
    FlagDetails.jsx           full flag card: evidence, the day's activity, notes, trail
    GroupDetails.jsx          a group's page: why the flags are together, the flags, one decision for them
    Rules.jsx                 one line per rule with an on/off switch; dialogs to change one; waiting changes on top
    CampaignReview.jsx        campaign manager's look back: outcome, rule review, areas for next round, CSV
    Scoreboard.jsx            response numbers, by rule, by area, brief
  components/                 DIGIT-styled UI pieces (ui.jsx) and flag parts
  utils/                      labels and codes (rule info, checks), time and number formatting
  styles/fieldwatch.css       DIGIT tokens (colours, type) and layout
server/ai/                    dev-server plugin that asks Claude to check comments and suggest dismiss reasons (key stays in Node)
```

## Design choices

- **The server decides permissions.** Buttons come from the flag's
  `allowedActions`; the dashboard never works out who may act.
- **Flags are signals, not verdicts.** Every card starts "Worth checking", shows
  a possible innocent reason, and says nothing about the worker beyond the
  name the engine sends (`workerName`, so far only its demo accounts) or else a pseudonym. Neither goes to Claude. A flag about a whole area shows no worker at all. The map shades
  areas by count, never single points.
- **Response numbers, not accuracy.** Real data has no confirmed anomalies, so
  the scoreboard shows how fast flags are raised, reviewed and closed and how
  many are dismissed; subject-matter experts review a sample instead.
- **Writes are safe to retry and to race.** Every flag write sends its
  `rowVersion`; on `MISMATCHED_ROW_VERSION` the flag reloads and the user's text
  is kept. A rule draft names the version it is `basedOnVersion`.
- **Private data is held back twice.** The engine should send none; the evidence
  table also hides nested values and keys that suggest a name, GPS point or
  child data, and says how many items it hid.
- **Live, then polling.** The stream invalidates the flag, list and counters
  (batched every 400 ms); without a stream the dashboard polls every 15 s, and
  skips the calls the engine does not have.
- **Accessible.** Severity and status carry an icon and a label, not colour
  alone; the map has a table with the same numbers; the activity chart has a
  table view; dialogs close on Escape and return focus to where it was; layout
  works from phone width up.

### Why not `@egovernments/digit-ui-components`

The DIGIT component library was tried first. Outside the DIGIT webpack shell it
fails at runtime (it expects the shell's shared webpack chunk) and adds about
7 MB of JavaScript. The dashboard uses its own small components with DIGIT
colours, type and prop names (`label`, `variation`, `onClick`), so they can be
swapped for the library if this moves into the DIGIT console.

## Moving into the DIGIT console later

The pieces map onto a micro-ui module in
`DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/`: services and
hooks move as they are (React Query is already used there), pages become the
module's routes, `ui.jsx` components are replaced by
`@egovernments/digit-ui-components`, and sign-in moves to the console's
employee login with roles mapped to the three levels.

## Opening a flag starts its review

A new flag's page starts the review by itself when the user may do so, which stops the start-review
timer and is recorded in the history. It does not when the flag was opened from its group: the group's
one decision covers it. If the start fails, the page says why and keeps the Start review button.

## Grouped flags

The Home page lists single flags first. When the engine has `/case/v1/_search`, the switch above the list shows the open flags in groups. Each
group has its own page, `/groups/{id}`, with its flags and one decision for all of them. The
in-browser mock has groups too (`src/mock/groups.js`, with the engine's rules and limits), made from the sample flags in
`src/mock/groupFlags.js`. With `VITE_MOCK_PROFILE=engine` it has none, and the list shows single flags.
