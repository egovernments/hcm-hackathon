# HCM console: report setup (prototype)

`http://127.0.0.1:8540`, unit `hack-console`. The part of the campaign console where a programme manager chooses what goes into each report, who gets it, when and in which format. Made-up data.

It keeps nothing of its own. `server.mjs` calls the other services as the person who asks: reports, templates, people and schedules from share (8515), figures through it from 8535, finished campaigns from the reports app (8518), chat from the assistant (`CHAT`).

- **Report setup:** 32 types. Opening one makes nothing. "Send Me a Test" and "Save and Start" save the person's own copy; the official type never changes.
- **Preview:** the PDF from `POST /export`, turned into pictures with `pdftoppm`. Kept in a private temporary folder, last 40, only for the person who made it.
- **Partners** get a second report, made by share from the parts that are safe for them, with its own schedule.
- **Who may do what:** `platform/access/policy.yaml`, read at every request, and never more than share allows. No role is named in the code. The server checks every change.
- **Not real:** the menu of demo people; WhatsApp and SMS are not connected, so their messages are a preview; email goes only to the test inbox.

Build: `node build.mjs` (uses `ui/app/node_modules`). Tests, against the running app, as the made-up people with real Keycloak tokens (`test/who.mjs`, which also says how to run them on the rehearsal copy): `test/flow.mjs` (the whole round), `test/roles.mjs` (all six roles), `test/types.mjs` (own report types, dates, partner titles), `test/signin.mjs [--renew]` (Keycloak in a browser). They send only to the test inbox. Everything they make has a title starting with "Console test"; `test/tidy.mjs` removes it before, after and when a test is stopped, and can be run alone.

It imports three files of v1: `src/access.ts`, `src/chat/api.ts`, `server/chat.mjs`. Rebuild and restart after they change.

- **Dates:** "Dates in each report" becomes the schedule's `range` (the last 1, 7 or 30 days with data, worked out at each sending). The preview shows the same dates; changing them there changes only the preview. `services/share/ranges.mjs` applies them, part by part, by the catalogue's rules.
- **Own report types:** kept in the sharing service as templates marked `unofficial`. Campaign, place and dates are taken out when a type is saved. Offering one to the team needs `approve_template`.
- **Chat:** `CHAT` in `hack-console.service` is the assistant's address, called only by this server. Signed in, it gets the person's token and no role from the page. The label "Stand-in, not AI" comes from the assistant's own status, so it goes when the address changes. Asked for a whole new report, the panel suggests a name and a question; only the Create button makes the type.
- **Public name:** on the names in `OUTSIDE`, no private address reaches the page. "See the Report" links to `APP_OUTSIDE`; the sign-in and the test inbox are not linked. The Host is only compared with that list. Everywhere else nothing changes.
- **Who opened what:** one line for each request in `state/opened/DAY.jsonl` (`LOG`), readable by this account only, kept for 30 days: time, tenant, person id, what was asked, ids of the things, status, refused or not. No names, typed words or figures.
- **Only Keycloak (`SIGN_IN=token`):** no menu of demo people; the page asks for a sign-in; every `x-demo-...` header from a browser is dropped before anything reads it or passes it on. `switch.sh go | check | back` changes the live service to this and to its public address. The tests work before and after it. `signin.mjs` needs an address its browser can reach, so not one behind another sign-in.
