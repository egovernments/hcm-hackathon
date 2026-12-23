# The reading pages

A finished report as one small page, made on the server (`server/read.mjs`). It does not load the app.

| Address | Opens |
|---|---|
| `/r/<report id>` | a saved report, for the reader's own area |
| `/r/smc-2026`, `/r/bed-nets-2026` | the end-of-campaign report of any campaign in the data |
| `/r/<either>?place=State/District/Ward` | one place in it, with a saved report's own parts cut to that place |
| `/r/draft`, `/r/draft?from=<id>` | the draft in this browser; a draft Superset's button made |
| `/r/t_<ready-made report>?campaign=<id>&facility=<name>` (also `from`, `to`) | that report about one place, as a draft of the reader's own |
| `/r/campaigns` | completed campaigns |
| any of them with `?as=<person id>` | the same, read as that made-up person (a simulation) |

`/r/<report id>@<version>` is one version, `/r/<report id>@now` the present one.

`facts.mjs` holds the rules (shares, statuses, which place comes first), `map.mjs` draws a map part (health facilities only, by the rules of `src/MapFigure.tsx`; partners get none), `html.mjs` the pages, `completed.mjs` and `completed.css` the part for the HCM console. Test: `node src/read/test.mjs` (about half a minute on a quiet machine, several on a busy one; `FILES=no` leaves out making a file).

## Who reads what

- Every figure is asked for as the reader, through `callData()` and `whoAsks()` in `server/lens.mjs`. Everything kept in memory is kept under `who.key`. Nothing is read when nobody asks, and nothing is written to disk.
- The data service limits the answer. This page then drops anything outside the reader's area as a second lock, and logs it.
- Partners get totals by state and district. A count too small to show arrives as null and is held back. So are some totals and percentages.
- Figures up to 15 minutes old are shown at once, with their time, while newer ones are read.

## One report, one period, one place

- The dates come from `rangeOf()` of the sharing service, so messages and the page agree. The place is the one most of its figures are about. Both stand above the headline, and the headline, the places and the reasons follow them.
- A part about other dates or places says so in its title. A part without dates gets the report's, by the catalogue's rule for that figure (`applyRange`).
- "Look here first" (`look()`), on the page, in files and in messages: first the places that sent no records, then those with the most still to treat, with the share beside each. Places at 95% or more come last, and only if the problem log names them. A place whose start is later or postponed is left out. The problem log knows only whole cycles, so for other dates the list has no findings from it.
- Communities that sent nothing in the last cycle: `sync_cycles` with `place_state` and its dates, asked only when 8535 lists those names for this person, and on its own, so a refusal costs only that card. The words are `placeState()`'s. The page never names the community or shows a login date. Where fewer than 5 communities sent nothing, or share a reason about signing in, it says only "Some communities here sent no records." The reason then stands at the smallest area above with 5 or more (`quietList()`); a postponed or later start stands at the ward. `coverage_where_started` stands beside the share of the target only when `coverageWhereStarted()` has something to say. Partners get "No records" and nothing more.
- The Anomalies card: `anomalySentence()` over the sections of the catalogue's end-of-campaign report. A section with `opens` links each row to `/r/t_<report>?campaign=…&facility=…`, which makes a draft about that one place, for the same dates when the report has them. Partners get neither.
- A filter that targets are not set by (such as an outcome), dates between two cycles, or parts hidden from this person: no share of the target. The page then shows the report's own title and first figure.

## A sent report

The reader keeps seeing the version that was sent. When the report changed since, the page says so and links to the present one. The version comes from `version` on the message if it is there, or else from the time it was sent. "90% now, 88% when sent" uses the figures the sharing service keeps with a sending, and only when they are about the same dates and place. A message from before that was kept may still have a "Target achievement" line.

`/r/<id>?v=2`, as messages link it, leads to `/r/<id>@2`, for the report's author too. The version stays in the address in every place, and the page offers the present one.

## Download

PDF, Word and Excel, whichever the person's role allows, made by the sharing service (`/reports/:id/export`, or `/export` for a draft, a built-in report or an older version). `POST /r/<id>?download` starts one and answers at once; `GET /r/files/<job>` says if it is ready. The file is kept in memory for ten minutes, for that person only, three at a time. Without a script the form answers with the file itself.

## The v1 owner

Restart after a change here: Node keeps the old code. The folder `state/` is no longer used and can go after that restart.

## The HCM console

`<completed-campaigns src="…/r/campaigns.json">` draws the cards. A console that has its own cards needs only `result(campaign)`: the status, one sentence, and "See the report". It needs `ui/shared/tokens.css` for colours. From another address it also needs that address allowed (CORS), which is not set up.

## Ask about this report

A button and three questions under the headline, for everyone while people are a demo menu; without the menu only signed-in people get this far. The questions come from `questions()` in `facts.mjs`, by rule and without AI.
Nothing of the chat loads before a tap. Then `page.js` imports `ask.tsx` (its built address is read from `dist/.vite/manifest.json`; with no such build there is no button) and fetches `/r/<id>?ask`, the report cut to the place on the page. `ask.tsx` shows the app's own chat panel in a shadow root.
The assistant applies the person's own limits again; the page never sends a role. For a sent report whose share has changed, the difference stands beside each answer.
Test, with a stand-in and no paid calls: `PORT=<free> node src/chat/test/replay.mjs`, the app with `CHAT` pointing at it, then `APP=<app> node src/read/test-ask.mjs`.
