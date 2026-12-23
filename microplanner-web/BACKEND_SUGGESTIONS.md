# Backend suggestions (from building the web app)

Nothing here is changed yet. First written against L4, checked again against L8 and L7; items the backend now covers are
marked. Ordered by what blocks the demo
most. Each item says what the web app does today.

## Fix soon

1. **Raw rows leak personal data before mapping.** _Done on `microplan` (2885926a)_: cells that look personal are
   left out before mapping; the web app shows the preview from upload on. Was: `GET /sheets/{id}/rows` returns every cell until the sheet has a
   mapping: on the fixture, row 4 comes back with `H: "Test Person"` (the "Contact Person" column). With a real file
   that is names and phone numbers (D8). Suggest: run the rule-based personal-data detection at upload, or return no
   raw rows before the first mapping.
   _Web app today:_ hides the row preview until the sheet is mapped.

2. **CORS.** The API sends no CORS headers. Suggest: `CORSMiddleware` with origins from a setting (`MP_CORS_ORIGINS`),
   empty by default. _Web app today:_ the Vite dev server proxies `/api`.

3. **A dev boundary source by setting.** _Done on `microplan` (`MP_HCM_BOUNDARY_FILE`)._ Was: Without a running HCM, `POST /microplans` fails. Suggest:
   `MP_HCM_BOUNDARY_FILE=tests/fixtures/boundaries.json` → `StaticBoundarySource`. _Web app today:_
   `dev/run_api.py` passes it to `create_app`.

## Needed for the flow in the design

4. **Finish and export.** _Done in L5_ (`/finalise`, `/checks`, `/outputs`, `/reopen-review`) and L8
   (`/hcm-export`); the Output step uses all of them. Was: There is no route to move a plan to `final`, and the Microplan Package / HCM sheets exist only
   in the legacy in-memory `/plans/{id}/package`. Suggest: `POST /microplans/{id}/finalize` (refuses while blocking
   issues are open) and `GET /microplans/{id}/package` from the DB tables. _Web app today:_ the Output step shows the
   plan in words and the history; export is a "not yet" card.

5. **Pick the area before a plan exists.** _Done on `microplan` (`GET /boundaries/search`); the setup screen uses
   it._ Was: `/boundaries/search` needs a plan id. Suggest:
   `GET /boundaries/search?q=&level=` at the top of the tree for the setup screen. _Web app today:_ the area code is
   typed in.

6. **Template fields without the mapping screen.** The plan screen calls `GET /mapping` only to get the vehicle codes
   for "Use your own vehicle". Suggest: `GET /campaign-templates/{id}/fields` (or the codes in `PlanOut`).

7. **Coordinates.** _Done in L7_ (`PATCH /plan/locations/{id}/position`, and `located_in_id` for sites); the plan
   screen has "Where is it?" and "Place". Was: A file's `lat`/`lon` columns already become `location.point` (`build.py`), but the fixture has
   none and no route sets a point later (pin a new village, or a site's own point). The map, straight-line distances
   and the "distance not known" fallback need this. Suggest: `PATCH /plan/locations/{id}/point`, and a fixture with
   coordinates. _Web app today:_ "not yet" card; distances come from the file's column only.

8. **Totals have no lineage.** The district `location` has no numbers, so a headline total cannot open the drawer.
   Suggest: store district totals as `location_value` (computed, formula `sum_*`), or add a totals detail route.

9. **"What changed" from the server.** The web app computes before → after by keeping the previous totals in the
   browser, so the recap is lost on reload. Suggest: `GET /plan/changes?since=<seq>` (the change log already has the
   `recalculate` events), which would also give Undo.

10. **Issue decision `edited`.** _Done in L5_ (`edit` on the decision); the issue cards have "Edit". Was: `DecideIssue` takes only `accepted`/`rejected` (L5 note). The design has "Edit"
    (e.g. pick-up instead of tricycle). _Web app today:_ points to the number on the site, where
    `PATCH /values/transport_mode` works. The transport rule is re-checked after recalculation, so the issue should
    close on its own when the trips drop (not verified in the UI).

## Later (Layer 6 and beyond)

11. **Outside sources / denominator dashboard.** _Done: L6, L7, and `GET /dashboard` (Ch 10.12, added on
    `microplan-web`)_ (golden set, WorldPop, outlines, buildings,
    `/comparison`, `/camps`); the plan screen shows them. Still open: a per-area summary row (today the browser counts
    the rows of `/comparison`).
12. **Field tasks and notifications** ("send for field check").
13. **Long AI mapping.** `POST /mapping` blocks until the AI answers (up to the timeout per sheet). For many sheets,
    a job + status route would let the screen show progress.
14. **Home cards.** `MicroplanOut` has no counts (files, villages, open issues), so the home cards show status only.
    `GET /microplans` lists only the caller's plans (`created_by`). Fine for now; a team list needs more.
15. **Closing metrics** (raw files → ready plan time, missed settlements found) can come from `change_log`
    timestamps. A small `GET /microplans/{id}/metrics` would keep that logic on the server.

## Found while wiring L5–L8

16. **The HCM preview needs the whole file every time.** Changing one column's measure re-sends the campaign file
    (it is never stored, by design). Fine for the file sizes we have; if real files are large, a short-lived,
    in-memory preview token would avoid the re-upload. _Web app today:_ keeps the chosen `File` and re-sends it.
17. **No sample for the golden set.** The upload asks for four CSV columns; a `GET` that returns an empty template
    (headers only) would save users from guessing. _Web app today:_ the form lists the columns.
18. **`/outputs` after reopening.** After `/reopen-review` the newest files still belong to the last final version.
    That is right, but `OutputOut` does not say whether it matches the current plan; a `is_current` flag would let the
    screen say "these files are of version 1, the plan has changed since". _Web app today:_ shows them with their
    version.

19. **A place to draw each place.** Villages without their own position, and sites that stand in one, come back with
    `latitude`/`longitude` empty, although the buildings check knows where they are (outline, or the village). _Web
    app today:_ draws a village at the middle of its outline's points and a site beside its village. A
    `display_latitude/longitude` (or the same in `/buildings/points`) would keep the map and the checks in step.
20. **Issues on the map.** `issue.map_point` is stored (camps, missed settlements) but `IssueOut` does not return it.
    The fix often has the position, but not every issue has a fix. Suggest: `latitude`/`longitude` on `IssueOut`.

21. **The gap limit, from the API.** _Done: `/dashboard` reports `gap_limit_percent`; the web app uses it and
    no longer has its own setting._ Was: The comparison highlights differences above `MP_SOURCE_GAP_PERCENT`, but the
    API does not say what that is. _Web app today:_ `VITE_SOURCE_GAP_PERCENT` (default 15) must be kept equal by
    hand. Suggest: return it with `/comparison` (or on `DatasetOut`).

## Doc drift noticed

- `ARCHITECTURE.md §6` says computed wins on a mismatch, while `recalculate.py` keeps the submitted value and flags
  `mismatch`. The L4 spec ("who wins") should be the single source.
