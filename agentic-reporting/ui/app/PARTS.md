# Adding a part to v1

Three parts belong to other owners: `src/chat/` + `server/chat.mjs`, `src/superset/` + `server/superset.mjs`, and `src/read/` + `server/read.mjs`. Everything else belongs to the v1 owner: ask for a change, don't edit it.

| You own | The app calls | Server route |
|---|---|---|
| `src/chat/` | `<Chat />`, on every page (`Shell.tsx`). `View.tsx` and `look.css` are how a conversation looks, here and in Report setup | `/chat/*` goes to `chat(req, res, rest, url)` |
| `src/superset/` | `openDraft(id)`, `<DraftLine>`, `<Supplied>`, `<SuppliedCounted>`, `<ShareExtra>` | `/superset/*` goes to `superset(req, res, rest, url)` |
| `src/read/` | nothing: the page is made on the server and doesn't load the app | `/r/*` goes to `read(req, res, rest, url)` |

**Keep the export names and arguments.** Behind them, do as you like. Put CSS in your own folder and start every class with `ch-` or `ss-`. Use the tokens in `ui/shared`, no fixed colours.

## What is open, and changing it

```ts
import { openReport, openPlace } from "../openReport";
const r = openReport.value;                 // null unless a report is open; a component that reads it follows changes
r.add([{ title: "Refused visits by ward", note: "", show: "bar", query: { kind: "breakdown", measure: "refusal_rate", dimension: "ward" } }], r.selected);
r.change((spec) => ({ ...spec, title: "New title" }));
r.undo();
```

- One `add` or `change` is one Undo step, for the person's own Undo button too. Make one call for one accepted proposal.
- Always return a new object from `change`; never edit the old one.
- Leave campaign and area out of a part's filters: the report's own are added.
- Read figures from `r.view`, which is limited to the role. `r.spec` is not.
- No report open? `bridge.add(sections, title, campaign, area)` in `src/guide/store.ts` starts one and opens the editor.

Also there to use: who is asking (`src/access.ts`: `person`, `may("share.email")`, `credentials()`), the campaign and area (`ctx`, `home` in `src/guide/store.ts`), answers with charts (`src/guide/parts.tsx`), the sentence checker (`../shared/claims/claims.ts`), Undo-safe toasts (`toast` in `src/guide/store.ts`).

## Trying it without touching 8518

Server parts are loaded when first asked for, so a fault in yours answers 503 and never stops the app. After changing one, it needs a restart to show.

Don't write to `dist/` and don't restart `hack-app`. Build elsewhere and run your own copy on a port of your own:

```sh
npx tsc --noEmit && npx vite build --outDir /tmp/your-folder/dist --emptyOutDir
DIST=/tmp/your-folder/dist PORT=<your port> node server/server.mjs
APP=http://127.0.0.1:<your port>/ SHARE_AT=http://127.0.0.1:<your sharing service> MAIL_AT=http://127.0.0.1:<your mailbox> TRUTH=http://127.0.0.1:8535 node test/role.mjs district Excel state
```

Tell the v1 owner when it's ready. They build it into 8518 and run every journey.
