# Report setup

The part of the HCM console where a programme manager chooses what goes into each report, who gets it, when and in which format. Port 8540. Made-up data. The page keeps no reports of its own: `server.mjs` calls the other services as the person who asks, for reports, people and schedules (share, 8515), finished campaigns and figures (reports app, 8518) and the chat (`CHAT`).

## Run and test

    node build.mjs                      # src/ → web/, with the packages of ui/app
    SHARE=<sharing service> node test/flow.mjs <address>    # the whole round; also roles, types, explain. There is no default address

- The tests use the running copy you name as the made-up people with real Keycloak tokens (`test/who.mjs`) and send only to the test inbox. What they make is titled "Console test …"; `test/tidy.mjs` removes it.
- All settings are explained at the top of `server.mjs`.
- It imports `src/access.ts`, `src/chat/api.ts` and `server/chat.mjs` from `ui/app`. Rebuild and restart after they change.

## How it works

- **Setup** has sections, preview, recipients and timing. **Validate** shows beside the same preview where each number comes from: words and formula from the catalogue, the calculation from the data pack (`explain.mjs`). It shows numbers in a calculation only if they give the very figure in the report.
- **Opening a type makes nothing.** Saving, a test or a schedule makes the person's own copy; the official type never changes. A report can be kept as a draft, sent once or on a schedule, with several files in one email.
- **The preview is the real PDF** from share's `/export`, turned into pictures with `pdftoppm`: the last 40, in a private temporary folder, only for the person who made it.
- **Dates** (the last 1, 7 or 30 days with data) are worked out at each sending by `services/share/ranges.mjs`. Changing them in the preview changes only the preview.
- **Partners** get a second report, made by share from the parts that are safe for them, with its own schedule and always for the whole campaign.
- **Own report types** are templates marked `unofficial`, saved without campaign, place and dates. Offering one to others needs `approve_template`.
- **Rights** come from `platform/access/policy.yaml`, read at every request, and never go beyond what share allows. The server checks every change.
- **Sign-in:** with `SIGN_IN=token` there is no menu of made-up people, and `x-demo-…` headers from a browser are dropped. On the names in `OUTSIDE` no private address reaches the page.
- **Who opened what** is one line a request in `state/opened/`, kept 30 days: ids and results, no names, typed words or figures.
- **Not real:** WhatsApp and SMS are not connected, their messages are only a preview. Email goes to the test inbox.
