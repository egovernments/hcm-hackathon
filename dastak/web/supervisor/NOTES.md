# web/supervisor

The supervisor page at `/supervisor`. The server side, the flags and the known
issues are in `server/supervisor/NOTES.md`.

| File | What it is |
|---|---|
| `index.html` | The page and its styles. Leaflet 1.9.4 from unpkg, pinned by SRI. |
| `main.ts` | Sign-in, the two tabs, live refresh, door cards, the map and its popups. Builds the DOM with `textContent` only. |
| `view.ts` | Pure helpers: words, styles, `tel:` links, the revisit text. Tested in `view.test.js`. |

`main.js` and `view.js` are compiled from the `.ts` beside them and committed,
like the other web modules; CI checks they match.

## Views

Two tabs, under one day row and one set of colour filters.

- **Day row**: Live (today; the list refreshes on its own) and each day of
  the cycle ("Day 2 · 23 Dec"). It drives the Map, the Live list and the
  revisit list. A picked day is read once. The Map never refreshes on its
  own: "Reload map".
- **Filters**: Critical, Flagged and Passed show or hide those doors on the
  Map and those cards on Live, on by default and kept across tabs until the
  page is reloaded. They do not change the revisit list, which is the text
  sent to the team. Live only lists flagged visits, so Passed changes the
  Map only.
- **Rules panel** (Live): every rule with what sets it off, red or orange, and
  its source. Beside the list from 704 px wide; above it and closed on a phone.
- **Live tab**: the day's flagged doors, critical first; on Live refreshed every
  `liveRefreshSeconds` (30). Each card: worker, time, the HCM household id
  with Copy, children as "Child 1 of 2 (12-59 months): dosed" (numbered among the
  visit's children only, not by place in the household), and for each flag
  what happened, "Why it matters" and "Do now". "Call worker" only when
  config has a phone for that worker. Tapping a card, or its "Show on map"
  button, opens the Map on that door with its card. Below the cards, the
  revisit list with Copy: each door with "What happened" and "If not sorted
  today", then the possibly missed buildings as one group.
- **Map tab**: every door of the day, red critical,
  orange flagged, green passed, a dashed ring for a skip. Tapping a door
  opens the same card; a green card says why it passed. Opens fitted to the
  day's doors (48 px padding, at most zoom 18), or on `map.center` with none.
  Doors within 6 m are one dot with a count, coloured by the worst; tapping
  it fans them out, each with its own card (`groupDoors`, `fanOffsets`).
  Possibly missed buildings (no door within 30 m, one within 60 m) are
  dashed orange, others plain grey; the headline count is the number
  shaded.

The passcode is kept in session storage only: closing the tab signs out.

## How to run and test

```bash
SUPERVISOR_PASSCODE=<value> npm start   # http://localhost:8080/supervisor
npm test                                # includes view.test.js
```
