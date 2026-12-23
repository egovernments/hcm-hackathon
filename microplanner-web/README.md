# Microplanner web (team Niramaya)

The screens of the Smart Microplanner, on top of the `microplanner/` API. Built against layers L0–L4; the L5 routes
(`/finalise`, `/outputs`, adding villages and sites) are not wired in yet. The look follows the design prototype
("Smart Microplanner.html"); the content is only what the API returns. Design features the API does not offer yet are
shown as dashed cards, never faked.

React 18 + TypeScript + Vite. No router, state or UI libraries.

## Run

```bash
# 1. The API, with the synthetic HCM tree of the tests (no running HCM needed)
cd microplanner
docker compose up -d db && uv run alembic upgrade head
uv run python ../microplanner-web/dev/run_api.py        # http://127.0.0.1:8000

# 2. The web app
cd ../microplanner-web
cp .env.example .env    # optional: API address and the X-User-Id to send
npm install
npm run dev             # http://localhost:5173 (forwards /api to the API)
```

Demo: create a plan with area `TST_DIST`, upload `microplanner/tests/fixtures/messy_microplan.csv`.

Checks: `npm run typecheck` and `npm run build`.

## Screens and the routes they use

| Step | Screen | API |
|---|---|---|
| Home | Your microplans | `GET /microplans`, `GET /campaign-templates` |
| Set up | Name, campaign, area code | `POST /microplans` |
| Your files | Upload (one request per file), sheets, raw rows | `POST/GET /files`, `GET /sheets/{id}/rows` |
| Columns | What each column and value means; confirm or leave out a sheet; header row | `POST/GET /mapping`, `PATCH /sheets/{id}/columns/{col}`, `PATCH /values/{id}`, `POST /sheets/{id}/confirm\|ignore\|mapping` |
| Places | One open place at a time: candidates, search, "new, not in HCM"; HCM levels | `POST/GET /boundaries`, `GET /boundaries/search`, `GET /boundaries/types`, `PATCH /boundaries/{id}` |
| Plan & improve | Totals with before → after, sites and villages, per-area table, suggestions (accept / reject with reason), rates (plan or one area), reopen | `POST/GET /plan`, `GET /plan/locations`, `GET /issues`, `POST /issues/{id}/decision`, `GET/PATCH /rates`, `POST /plan/reopen` |
| Drawer | "Where does this come from": file cell, formula, your value; choose a version; own value with reason | `GET /plan/locations/{id}`, `PATCH /plan/locations/{id}/values/{field}` |
| Output | The plan in plain words (written in the browser from the numbers), things to watch, copy / print, history | the plan routes + `GET /change-log` |

## Notes

- The API has no CORS headers, so the dev server proxies `/api`. A deployed build needs the same proxy (or CORS in the API).
- `X-User-Id` comes from `VITE_USER_ID` (an HCM id token). It is not authentication; neither is the API's header.
- Raw rows are only shown once a sheet has been mapped: before that the API still returns personal-data cells.
- `dev/run_api.py` only wires the sample boundary tree into `create_app`; it changes nothing in the backend.
- Backend gaps found while building this: [BACKEND_SUGGESTIONS.md](BACKEND_SUGGESTIONS.md).
