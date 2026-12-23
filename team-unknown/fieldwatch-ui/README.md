# FieldWatch dashboard (fieldwatch-ui)

The supervisor dashboard for **FieldWatch**, hackathon use case 05 (Field
Activity & Anomaly Flags), Team Unknown. It shows flags worth checking, walks
each flag from *New* to *Closed* or *Dismissed* with an audit trail, lets rules
owners tune thresholds without code, and shows how fast flags are handled.

The engine (Spring Boot and Postgres, reading ClickHouse) is in
[`../fieldwatch`](../fieldwatch/README.md). It has built sign-in and the flag calls; the
stream, replay, rules, suggestions and metrics are still to come. The
dashboard calls the engine's API (the engine lists the calls it has at `/docs`)
and copes with the calls that are not built yet.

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
| Mock (default) | nothing | Mock API | Every call the dashboard uses, mocked: replay clock, access by area and level, escalation, emails, rules, suggestions, scoreboard |
| Mock: engine today | `VITE_MOCK_PROFILE=engine` | Mock: engine today | Only the engine's flag calls, with their exact fields and error codes. No passwords or access by area |
| Engine | `VITE_USE_MOCK=false` | Engine | The FieldWatch engine, through the dev server's proxy |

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
it warns when the campaign day is not loaded, so an empty list is not mistaken
for "nothing to check".

While the engine has only sign-in and the flag calls:

- **No map:** areas with open flags are listed in a table until the engine
  serves `GET /api/areas`.
- **No replay bar or live stream:** screens refresh every 15 seconds, and
  timers show the deadline time ("Start review by 12 Jun, 11:12").
- **Rules** lists the nine rules from the engine's `rules.yaml` (seven are
  switched on); changing them needs the rules API.
- **Scoreboard** and the day's brief say they are not built yet.

The dashboard tells "not built yet" from a real answer by the status: a 404
without a `code` is Spring's answer for a path the engine does not have.

`VITE_API_BASE` calls the engine on another origin. The engine must allow the
dashboard's address in `FIELDWATCH_ALLOWED_ORIGINS`, and the `/health` checks
are skipped, because the engine allows other origins on `/api` only.

### All variables

| Variable | Default | Meaning |
|---|---|---|
| `VITE_USE_MOCK` | `true` | `false` calls the engine instead of the mock |
| `VITE_MOCK_PROFILE` | `full` | `engine`: mock only what the engine has built |
| `VITE_API_PROXY` | `http://localhost:8080` | Where the dev server proxies `/api` and `/health` |
| `VITE_CAMPAIGN_TIMEZONE` | `Asia/Kolkata` | Time zone for showing times; the engine does not send it |
| `VITE_API_BASE` | (empty) | Call the engine on another origin |
| `VITE_MAP_TILE_URL` | OpenStreetMap | Street tiles; off by default in the UI, needs internet |
| `FIELDWATCH_ANTHROPIC_API_KEY` | (empty) | Claude API key for the comment check. Read by the dev server only, never bundled |
| `FIELDWATCH_AI_REAL_COMMENTS` | (empty) | `on` lets the check send engine comments to Claude. Leave empty until that is approved |
| `FIELDWATCH_AI_MODEL` | `claude-opus-5-5` | Claude model for the comment check |

### Comment check

Before a flag step is saved, each comment the supervisor typed is checked,
one by one; nothing is scored and **"… anyway"** always saves it as written.

- **Used before**: the same text this user wrote on another flag (case,
  spacing and punctuation ignored). Runs in every mode. Only a hash of each
  saved comment is kept, in the tab's `sessionStorage`.
- **Doesn't fit this flag / Too vague**: Claude (`server/ai`) reads the
  comment with the rule, the measured value and the chosen reason, never the
  worker, area or evidence. Only `npm run dev` with
  `FIELDWATCH_ANTHROPIC_API_KEY` set answers it; with `VITE_USE_MOCK=false`
  it is off unless `FIELDWATCH_AI_REAL_COMMENTS=on`. A built site skips it. If
  Claude does not answer, the step is saved and the toast says the comments
  were not checked. Each check costs about US$0.002 to 0.01 and is logged in
  the dev server's terminal.

## The mock

Demo users in the full mock:

| User | Role | Sees | Can |
|---|---|---|---|
| Aisha Bello | Field supervisor (level 1) | Wards 1–3 | Act on level-1 flags in her wards |
| Ravi Teja | Field supervisor (level 1) | Wards 4–5 | Act on level-1 flags in his wards |
| Meera Nair | District supervisor (level 2) | All wards | Act once a flag escalates to district; change rules |
| Samuel Mensah | Campaign manager (level 3) | All wards | Act once a flag escalates to campaign; change rules |

The day is 12 June 2026 (synthetic, shown in IST). The full mock opens at 11:00
with some flags already handled. Use **Play** in the replay bar to run the
clock (up to 15 campaign minutes per second); escalations and new flags arrive
as it runs. **Reset day** goes back to 05:00. The engine-today mock starts with
the whole day processed. Both mocks switch rules on and off as the engine's
`rules.yaml` does, so the sample day has no flags from R-AREA-01 or R-DUP-01.

Both mocks use the engine's rule ids, checks, explanations, error codes and
their order, UTC times and worker pseudonyms (`W-` and 10 hex digits). All the
data is made up.

Mock limits worth knowing:

- State lives in the page. **A full page reload starts the day again** (you
  stay signed in); moving between pages inside the app keeps it.
- Each browser tab has its own copy, so two tabs never see each other's changes
  and a `409` conflict can't be produced across tabs.
- AI wording is canned text and the rule drafter is a pattern matcher; both are
  labelled as AI output in the UI, as the real ones will be.

Other scripts: `npm run build` (production build in `dist/`), `npm run preview`.

## Tests

`npm test` runs the tests in `test/`. They fake the engine and need no backend.
They cover sign-in and the token, the fields each move asks for, stale flags,
hidden evidence and the hourly counts.

## What's where

```
src/
  main.jsx, App.jsx           React Query client, router, routes
  services/
    http.js                   one api() call: mock or fetch; the mode flags
    errors.js                 ApiError, notBuilt()
    fieldwatch/
      FieldWatchService.js    one function per API call
      engineSession.js        sign-in against the engine, and its health check
      localSession.js         the tab-only demo sign-in of the engine-today mock
      stream.js               Server-Sent Events, the mock's subscription, or polling
    ai.js                     the dev server's AI helper: status and calls
    commentCheck.js           the comment check: used before, then Claude
  hooks/fieldwatch/index.js   React Query hooks, cache keys, live updates, not-built handling
  mock/
    seed.js                   synthetic day: wards, users, rules, scripted flags
    server.js                 the mock engine, both profiles
  pages/employee/
    SignIn.jsx                demo user picker
    Home.jsx                  counters, flag list, area map or table, flag panel
    FlagDetails.jsx           full flag card: evidence, the day's activity, notes, trail
    Rules.jsx                 rules, threshold editor + preview, suggestions, drafting
    Scoreboard.jsx            response numbers, by rule, by area, brief
  components/                 DIGIT-styled UI pieces (ui.jsx) and flag parts
  utils/                      labels and codes (rule info, checks), time and number formatting
  styles/fieldwatch.css       DIGIT tokens (colours, type) and layout
server/ai/                    dev-server plugin that asks Claude to check comments (key stays in Node)
```

## Design choices

- **The server decides permissions.** Buttons come from the flag's
  `allowed_actions`; the dashboard never works out who may act.
- **Flags are signals, not verdicts.** Every card starts "Worth checking", shows
  a possible innocent reason, and says nothing about the worker beyond a
  pseudonym. A flag about a whole area shows no worker at all. The map shades
  areas by count, never single points.
- **Response numbers, not accuracy.** Real data has no confirmed anomalies, so
  the scoreboard shows how fast flags are raised, reviewed and closed and how
  many are dismissed; subject-matter experts review a sample instead.
- **Writes are safe to retry and to race.** Every write sends `row_version`; on a
  `409` the flag reloads and the user's text is kept.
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
