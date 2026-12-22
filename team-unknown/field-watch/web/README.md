# FieldWatch dashboard (web)

The supervisor dashboard for **FieldWatch**, hackathon use case 05 (Field
Activity & Anomaly Flags), Team Unknown. It shows flags worth checking, walks
each flag from *New* to *Closed* or *Dismissed* with an audit trail, lets rules
owners tune thresholds without code, and shows how fast flags are handled.

The engine (Spring Boot and Postgres, reading ClickHouse) is on the
`team/unknown/engine-starter` branch. It has built the flag calls; sign-in, the
stream, replay, rules, suggestions and metrics are still to come. The
dashboard calls the API in [`../api-contract/openapi.yaml`](../api-contract/openapi.yaml)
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
| Mock (default) | nothing | Mock API | The whole contract, mocked: replay clock, access by area and level, escalation, emails, rules, suggestions, scoreboard |
| Mock: engine today | `VITE_MOCK_PROFILE=engine` | Mock: engine today | Only what the engine has built, with its exact fields and error codes |
| Engine | `VITE_USE_MOCK=false` and `FIELDWATCH_ACCESS_TOKEN` | Engine | The FieldWatch engine, through the dev server's proxy |

Copy `.env.example` to `.env.local` to set these. `.env` and `.env.local` are
git-ignored; never commit either.

### Against the engine

1. Start the engine (see its README on the engine branch); by default it
   listens on `http://localhost:8080`.
2. In `web/.env.local`:

   ```bash
   VITE_USE_MOCK=false
   VITE_API_PROXY=http://localhost:8080
   FIELDWATCH_ACCESS_TOKEN=<the engine's access token>
   ```

3. Run `npm run dev` (restart it after changing `.env.local`).

The engine wants `Authorization: Bearer <token>` on every `/api` call. The Vite
dev proxy adds it (`vite.config.js`); the variable has no `VITE_` prefix, so
it never reaches the browser bundle. Without it, or with a wrong one, every
screen says the engine refused the request. If the engine is not running, the
screens say it did not answer.

While the engine has only the flag calls:

- **Sign-in** stays in the browser tab. You still pick a demo user, but the
  engine shows every area, lets everyone act and records every step as
  `demo-supervisor`. Set `VITE_ENGINE_SIGN_IN=true` once the engine has
  `POST /api/login` and `GET /api/me`.
- **No map:** areas with open flags are listed in a table until the engine
  serves `GET /api/areas`.
- **No replay bar or live stream:** screens refresh every 15 seconds, and
  timers show the deadline time ("Start review by 12 Jun, 11:12").
- **Rules** lists the seven rules from the engine's `rules.yaml` (only
  R-RATE-01 is switched on); changing them needs the rules API.
- **Scoreboard** and the day's brief say they are not built yet.

The dashboard tells "not built yet" from a real answer by the status: a 404
without a `code` is Spring's answer for a path the engine does not have.

`VITE_API_BASE` (calling the engine on another origin) does not work while the
engine needs the token, since only the dev proxy adds it. Hosting the
dashboard is not set up; the design plan has its nginx pass `/api` to the
engine, which would also have to add the token.

### All variables

| Variable | Default | Meaning |
|---|---|---|
| `VITE_USE_MOCK` | `true` | `false` calls the engine instead of the mock |
| `VITE_MOCK_PROFILE` | `full` | `engine`: mock only what the engine has built |
| `VITE_API_PROXY` | `http://localhost:8080` | Where the dev server proxies `/api` |
| `FIELDWATCH_ACCESS_TOKEN` | (empty) | The engine's token, added by the dev proxy only |
| `VITE_ENGINE_SIGN_IN` | `false` | `true` once the engine has sign-in |
| `VITE_CAMPAIGN_TIMEZONE` | `Asia/Kolkata` | Time zone for showing times until `GET /api/me` exists |
| `VITE_API_BASE` | (empty) | Call the engine on another origin (not usable with the token) |
| `VITE_MAP_TILE_URL` | OpenStreetMap | Street tiles; off by default in the UI, needs internet |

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
the whole day processed and raises only R-RATE-01 flags, as the engine does.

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

## What's where

```
src/
  main.jsx, App.jsx           React Query client, router, routes
  services/
    http.js                   one api() call: mock or fetch; the mode flags
    errors.js                 ApiError, notBuilt()
    fieldwatch/
      FieldWatchService.js    one function per contract operation
      localSession.js         the tab-only demo sign-in while the engine has none
      stream.js               Server-Sent Events, the mock's subscription, or polling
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
