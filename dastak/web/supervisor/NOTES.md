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

Two tabs.

- **Live**: today's flagged doors, critical first, refreshed every
  `liveRefreshSeconds` (30). Each card: worker, time, the HCM household id
  with Copy, children as "Child 1 of 2 (12-59 months): dosed" (numbered among the
  visit's children only, not by place in the household), and for each flag
  what happened, "Why it matters" and "Do now". "Call worker" only when
  config has a phone for that worker. Tapping a card, or its "Show on map"
  button, opens the Map on that door with its card. Below the cards, the
  revisit list with Copy: each door with "What happened" and "If not sorted
  today", then the possibly missed buildings as one group.
- **Map**: every door of the picked day (today by default), red critical,
  orange flagged, green passed, a dashed ring for a skip. Tapping a door
  opens the same card; a green card says why it passed. Opens fitted to the
  day's doors (48 px padding, at most zoom 18), or on `map.center` with none.
  Possibly missed buildings (no door within 30 m, one within 60 m) are
  dashed orange, others plain grey; the headline count is the number
  shaded.

The passcode is kept in session storage only: closing the tab signs out.

## How to run and test

```bash
SUPERVISOR_PASSCODE=<value> npm start   # http://localhost:8080/supervisor
npm test                                # includes view.test.js
```
