# web/supervisor

The supervisor page at `/supervisor`. The server side, the flags and the known
issues are in `server/supervisor/NOTES.md`.

| File | What it is |
|---|---|
| `index.html` | The page and its styles. Leaflet 1.9.4 from unpkg, pinned by SRI. |
| `main.ts` | Sign-in, tabs, live refresh, end of day, map. Builds the DOM with `textContent` only. |
| `view.ts` | Pure helpers: words, styles, `tel:` links, the revisit text. Tested in `view.test.js`. |

`main.js` and `view.js` are compiled from the `.ts` beside them and committed,
like the other web modules; CI checks they match.

## Views

- **Live**: flagged visits only, critical first, refreshed every
  `liveRefreshSeconds` (30). Worker id, time, the flags in plain words and
  "Call worker" (a `tel:` link when config has a phone for that worker).
- **End of day**: visits, new households, children dosed, referrals, skips
  and flagged visits against `dailyTargets`; the revisit list with Copy.
- **Map**: visits green, skips blue, flags as a red (critical) or amber ring.
  Buildings with no door within 30 m are dashed orange: "Possibly missed:
  people may live here".

The passcode is kept in session storage only: closing the tab signs out.

## How to run and test

```bash
SUPERVISOR_PASSCODE=<value> npm start   # http://localhost:8080/supervisor
npm test                                # includes view.test.js
```
