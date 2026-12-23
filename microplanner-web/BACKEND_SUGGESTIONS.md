# Backend suggestions (from building the web app)

Nothing here is changed yet. Written against L4; items L5 already covers are marked. Ordered by what blocks the demo
most. Each item says what the web app does today.

## Fix soon

1. **Raw rows leak personal data before mapping.** `GET /sheets/{id}/rows` returns every cell until the sheet has a
   mapping: on the fixture, row 4 comes back with `H: "Test Person"` (the "Contact Person" column). With a real file
   that is names and phone numbers (D8). Suggest: run the rule-based personal-data detection at upload, or return no
   raw rows before the first mapping.
   *Web app today:* hides the row preview until the sheet is mapped.

2. **CORS.** The API sends no CORS headers. Suggest: `CORSMiddleware` with origins from a setting (`MP_CORS_ORIGINS`),
   empty by default. *Web app today:* the Vite dev server proxies `/api`.

3. **A dev boundary source by setting.** Without a running HCM, `POST /microplans` fails. Suggest:
   `MP_HCM_BOUNDARY_FILE=tests/fixtures/boundaries.json` → `StaticBoundarySource`. *Web app today:*
   `dev/run_api.py` passes it to `create_app`.

## Needed for the flow in the design

4. **Finish and export.** *Done in L5* (`/finalise`, `/checks`, `/outputs`); the web app does not call them yet. Was: There is no route to move a plan to `final`, and the Microplan Package / HCM sheets exist only
   in the legacy in-memory `/plans/{id}/package`. Suggest: `POST /microplans/{id}/finalize` (refuses while blocking
   issues are open) and `GET /microplans/{id}/package` from the DB tables. *Web app today:* the Output step shows the
   plan in words and the history; export is a "not yet" card.

5. **Pick the area before a plan exists.** `/boundaries/search` needs a plan id. Suggest:
   `GET /boundaries/search?q=&level=` at the top of the tree for the setup screen. *Web app today:* the area code is
   typed in.

6. **Template fields without the mapping screen.** The plan screen calls `GET /mapping` only to get the vehicle codes
   for "Use your own vehicle". Suggest: `GET /campaign-templates/{id}/fields` (or the codes in `PlanOut`).

7. **Coordinates.** A file's `lat`/`lon` columns already become `location.point` (`build.py`), but the fixture has
   none and no route sets a point later (pin a new village, or a site's own point). The map, straight-line distances
   and the "distance not known" fallback need this. Suggest: `PATCH /plan/locations/{id}/point`, and a fixture with
   coordinates. *Web app today:* "not yet" card; distances come from the file's column only.

8. **Totals have no lineage.** The district `location` has no numbers, so a headline total cannot open the drawer.
   Suggest: store district totals as `location_value` (computed, formula `sum_*`), or add a totals detail route.

9. **"What changed" from the server.** The web app computes before → after by keeping the previous totals in the
   browser, so the recap is lost on reload. Suggest: `GET /plan/changes?since=<seq>` (the change log already has the
   `recalculate` events), which would also give Undo.

10. **Issue decision `edited`.** *Done in L5* (`edit` on the decision); not used by the web app yet. Was: `DecideIssue` takes only `accepted`/`rejected` (L5 note). The design has "Edit"
    (e.g. pick-up instead of tricycle). *Web app today:* points to the number on the site, where
    `PATCH /values/transport_mode` works. The transport rule is re-checked after recalculation, so the issue should
    close on its own when the trips drop (not verified in the UI).

## Later (Layer 6 and beyond)

11. **Outside sources / denominator dashboard.** `reference_sources` lists `hcm_golden_set` and `worldpop`, but no
    route compares them. Needed: per-area comparison (file vs golden vs WorldPop vs rooftops, gap %), missed
    settlements, coverage suggestions.
12. **Field tasks and notifications** ("send for field check").
13. **Long AI mapping.** `POST /mapping` blocks until the AI answers (up to the timeout per sheet). For many sheets,
    a job + status route would let the screen show progress.
14. **Home cards.** `MicroplanOut` has no counts (files, villages, open issues), so the home cards show status only.
    `GET /microplans` lists only the caller's plans (`created_by`). Fine for now; a team list needs more.
15. **Closing metrics** (raw files → ready plan time, missed settlements found) can come from `change_log`
    timestamps. A small `GET /microplans/{id}/metrics` would keep that logic on the server.

## Doc drift noticed

- `ARCHITECTURE.md §6` says computed wins on a mismatch, while `recalculate.py` keeps the submitted value and flags
  `mismatch`. The L4 spec ("who wins") should be the single source.
