# Microplanner web (team Niramaya)

The screens of the Smart Microplanner, on top of the `microplanner/` API. Covers every route of layers L0–L8. The look follows the design prototype
("Smart Microplanner.html"); the content is only what the API returns. Design features the API does not offer yet are
shown as dashed cards, never faked.

React 18 + TypeScript + Vite, and Leaflet for the map. No router, state or UI libraries.

## Run

```bash
# 1. The API, with the synthetic HCM tree, WorldPop grid and buildings of the tests (no running HCM needed)
cd microplanner
docker compose up -d db && uv run alembic upgrade head
uv run python ../microplanner-web/dev/run_api.py        # http://127.0.0.1:8000

# 2. The web app (Node 20 or newer; .nvmrc says 22)
cd ../microplanner-web
nvm use                 # or any Node >= 20
cp .env.example .env    # optional: API address, X-User-Id, map tiles
npm ci
npm run dev             # http://localhost:5173 (forwards /api to the API)
```

Demo, all with synthetic files:

1. Create a plan with area `TST_DIST`, upload `microplanner/tests/fixtures/messy_microplan.csv`, confirm the sheet,
   mark "New Settlement" as new, build.
2. In Decisions, "Show sites, rates and own files", load last campaign's households with `microplanner/tests/fixtures/golden_set.csv`: it finds
   Tikem Sud missing and Kalgoa 1 too low, and WorldPop (sample grid) flags the health area.
3. In the same place load village outlines with `microplanner/tests/fixtures/shapes.geojson`. Buildings are checked by
   themselves if the API has a file of them; "Stop checking" switches that off. On each site, "Where is it?": Site Alpha 1 stands in Kalgoa 1, Site Beta 1 in Mouroum. The map and the building colours
   update; a missed settlement and extra camps are suggested.
4. Accept or edit those (the missed settlement needs a number of people), add a site, move a village to it.
5. Final check: run it. Final plan: the map, the first plan next to the final one, the package and the workbook.
6. "Send the targets to HCM" needs an HCM campaign file. A synthetic one comes from the tests:
   `cd microplanner && uv run python -c "from tests.hcm_file import hcm_file; open('/tmp/campaign.xlsx','wb').write(hcm_file())"`.

## Checks

The same as CI (`.github/workflows/microplanner-web.yml`, on every change to this folder):

```bash
npm run typecheck      # TypeScript, strict
npm run lint           # ESLint: recommended rules and React's rules of hooks
npm run format:check   # Prettier (npm run format fixes it)
npm test               # Vitest: helpers, API client and key components, with a fake API
npm run build
npm audit
```

CI also runs a secret scan (gitleaks). Add a test next to the code it covers (`*.test.ts(x)`); fixtures are in
`src/test/fixtures.ts` and are synthetic.

## Code layout

| Folder            | What is in it                                                                                                                                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/api/`        | `types.ts` mirrors the backend's schemas; `client.ts` has one function per route and turns errors into readable messages                                                                                                                                               |
| `src/lib/`        | Logic without UI, all tested: reading form input (`parse`), showing values (`format`), issue rules and fixes (`issues`), questions in simple words (`questions`), what changed (`story`), our numbers next to others (`comparison`), the plan in words (`planInWords`) |
| `src/components/` | Shared pieces: `ReasonForm` (every change asks "Why?"), `PositionFields`, and small helpers (`useLoad`, `useAction`, `ErrorNote`…)                                                                                                                                     |
| `src/screens/`    | One file per step; First plan (`plan/`), Decisions, Suggestions, Final check and Final plan have their own folders, one component per card                                                                                                                             |
| `src/config.ts`   | Every setting, from `VITE_*` variables, checked at start                                                                                                                                                                                                               |
| `src/labels.ts`   | Plain words for every code the API sends                                                                                                                                                                                                                               |

## Screens and the routes they use

| Step                              | Screen                                                                                                                                                                                                                                                                                                                                                                                                                                                                | API                                                                                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home                              | Your microplans; a button to the districts overview                                                                                                                                                                                                                                                                                                                                                                                                                   | `GET /microplans`, `GET /campaign-templates`                                                                                                                    |
| Districts overview (`#/overview`) | Every built plan's district next to the outside sources, those to act on first; one district by health area (`#/overview/<plan>`), an area opens the plan screen filtered to it                                                                                                                                                                                                                                                                                       | `GET /microplans`, `GET /dashboard` per plan                                                                                                                    |
| Set up                            | Name, campaign, and the area picked by typing its name (HCM's tree; accents and typos are fine), or a code                                                                                                                                                                                                                                                                                                                                                            | `GET /boundaries/search`, `POST /microplans`                                                                                                                    |
| Files                             | Upload (one request per file), replace a file with a new version, sheets, raw rows (personal cells left out by the API)                                                                                                                                                                                                                                                                                                                                               | `POST/GET /files`, `GET /sheets/{id}/rows`                                                                                                                      |
| Columns                           | What each column and value means; keep a column the plan does not use as extra information, under a name; confirm or leave out a sheet; header row                                                                                                                                                                                                                                                                                                                    | `POST/GET /mapping`, `PATCH /sheets/{id}/columns/{col}`, `PATCH /values/{id}`, `POST /sheets/{id}/confirm\|ignore\|mapping`                                     |
| Places                            | One open place at a time: candidates, search, "new, not in HCM"; HCM levels                                                                                                                                                                                                                                                                                                                                                                                           | `POST/GET /boundaries`, `GET /boundaries/search`, `GET /boundaries/types`, `PATCH /boundaries/{id}`                                                             |
| First plan                        | The plan as the files gave it, to look at only: totals, our numbers next to the last campaign and WorldPop, per-area table, sites and villages (search by name or HCM code, filter by health area), a button to "where to look first", back to the files                                                                                                                                                                                                              | `POST/GET /plan`, `GET /plan/locations`, `GET /comparison`, `GET /dashboard`, `POST /plan/reopen`                                                               |
| Decisions                         | What the planner can answer at the desk. One question at a time, always in the same five parts: what we found, how we know, why it matters, the map, what you can do (values and places are entered inside the question, by hand or with a pin on the map). "I don't know": use an answer for now and ask the team. The list by importance, with "Yes to all"; every answer with what it changed, and Undo; below it, changes by hand: rates and the parts marked "…" | `GET /issues`, `POST /issues/{id}/preview`, `POST /issues/{id}/decision`, `POST /issues/{id}/undo`, `POST /issues/decide-all`, `GET /story`, `GET/PATCH /rates` |
| Suggestions                       | What somebody should check on the ground: a list by where it stands (new, with the team, confirmed, not needed) and a map with the houses. Ask the team, an Excel list for them, enter what they found. Nothing here stops the plan                                                                                                                                                                                                                                   | `POST /issues/ask-team`, `DELETE /issues/{id}/ask-team`, `GET /field-checks`, and the routes of Decisions                                                       |
| … the shape                       | Add a village or a site (or a camp), move a village to another site, remove what a user added; where a site stands (a village, a position, or a place of an earlier campaign from HCM's facilities) or a village is                                                                                                                                                                                                                                                   | `POST /plan/settlements`, `POST /plan/sites`, `PATCH/DELETE /plan/locations/{id}`, `PATCH /plan/locations/{id}/position`, `GET /plan/earlier-places`            |
| … buildings and map               | Switch buildings on/off, colours by meaning, villages without buildings, what extra camps would bring; a map of outlines, buildings (the whole area, or all of them around a chosen village), villages and sites, with the data's licence credited                                                                                                                                                                                                                    | `GET/POST/DELETE /buildings`, `GET /camps`, `GET /buildings/points`, `GET /boundary-shapes`                                                                     |
| … outside data                    | Last campaign's households and the outlines come from HCM at build ("From HCM, loaded automatically"); a file of one's own can still be loaded instead; villages without past data                                                                                                                                                                                                                                                                                    | `GET /reference-datasets`, `GET /comparison/without-past-data`, `POST/DELETE /reference-datasets/golden-set`, `POST/DELETE /reference-datasets/boundary-shapes` |
| Drawer                            | "Where does this come from": file cell, formula, your value; choose a version; own value with reason                                                                                                                                                                                                                                                                                                                                                                  | `GET /plan/locations/{id}`, `PATCH /plan/locations/{id}/values/{field}`                                                                                         |
| Final check                       | Nine checks with details; if all pass, the plan is final                                                                                                                                                                                                                                                                                                                                                                                                              | `POST /finalise`, `GET /checks`                                                                                                                                 |
| Final plan                        | The big map with what was changed at each place and why; first plan and final plan side by side; what is still to check on the ground; the package and the workbook; reopen for a new version                                                                                                                                                                                                                                                                         | the plan routes, `GET /story`, `GET /outputs`, `GET /outputs/{id}/file`, `POST /reopen-review`                                                                  |
| … HCM                             | HCM's campaign file: preview what goes where and what is left out, change a column, download the filled file                                                                                                                                                                                                                                                                                                                                                          | `POST /hcm-export/preview`, `POST /hcm-export`                                                                                                                  |
| … words                           | The plan in plain words (written in the browser from the numbers), things to watch, copy / print, history                                                                                                                                                                                                                                                                                                                                                             | the plan routes + `GET /change-log`                                                                                                                             |

## Notes

- The API has no CORS headers, so the dev server proxies `/api`. The Docker image does the same with nginx
  (`nginx.conf.template`): `API_URL` says where the API runs, `PORT` where the web app listens (8080). How to deploy it:
  `microplanner/docs/deploy.md` on the `microplan` branch.
- `X-User-Id` comes from `VITE_USER_ID` (an HCM id token). It is not authentication; neither is the API's header.
- Raw rows can be seen from upload on: the API leaves out cells that look like names, phone numbers or e-mail
  addresses, also before the sheet is mapped.
- `dev/run_api.py` only wires the sample boundary tree, WorldPop grid and buildings into `create_app`; it changes nothing in the
  backend.
- The map's background tiles come from OpenStreetMap ("Map") and Esri World Imagery ("Satellite"). Those servers
  only see which squares are shown; outlines, buildings and places are drawn from the API. Offline, the map still
  draws everything except the background.
- HCM's campaign file has the campaign's users and passwords. The browser sends it only to the preview and fill routes;
  it is not stored on either side.
- Backend gaps found while building this: [BACKEND_SUGGESTIONS.md](BACKEND_SUGGESTIONS.md).
