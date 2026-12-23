# Frontend

The chat screen for the reporting layer: React, built with Vite, using the DIGIT UI components
(`@egovernments/digit-ui-components`).

## Run

`../backend/run.sh` builds this folder into the backend, at http://127.0.0.1:8100. That is all you need to use it.

To work on the screen with live reload (Node 20 or later), start the backend as above, then:

```
npm ci --ignore-scripts
npm run dev      # the address is printed; data comes from the backend on port 8100
npm run check    # lint, format check, tests and build
```

`../backend/run.sh test` runs the backend tests and this folder's lint and tests in Docker.

## Report Assistant prototype

A second page with made-up data, for UI and UX review: see [the prototype note](../docs/report-assistant-prototype.md).

## Layout

| Folder               | What it holds                                                                           |
| -------------------- | --------------------------------------------------------------------------------------- |
| `src/components/`    | One component per file, each with a short note on what it is for. Tests sit beside them |
| `src/hooks/`         | State: the campaign, the conversation, the report columns                               |
| `src/api/client.js`  | Every call to the backend                                                               |
| `src/utils/`         | Small pure functions                                                                    |
| `src/ui/index.js`    | The DIGIT components in use. Import them from here                                      |
| `src/setup/digit.js` | What the DIGIT components need before they render                                       |
| `src/styles/`        | Colours and type, layout, animations                                                    |

## Rules

- Use a DIGIT component when one fits; style only what they do not cover (the table, the progress bar, the chat).
- Server and database text is rendered as text, never as HTML.
- `npm run check` passes before a commit. Add a test beside new code.
- Animations respect the reduced-motion setting.

## Known limits

- The DIGIT library ships as one bundle, about 2 MB compressed. The first load is slow on a weak connection;
  later loads come from the browser's cache.
- `npm audit` reports high-severity advisories in packages the DIGIT library pins (for example `xlsx` and
  `react-router`). This screen does not call those features. Update when the library does.
- The library logs "Icon not found" in the browser console for buttons without an icon. It is harmless.
- Light theme only, English only.
