# Comments on the screen: /feedback/

The reports app in a frame with a layer on top. Press **Comment** or C, click a spot, write, save. Everybody who gets through the proxy's sign-in reads all comments; only the writer changes or takes back their own.

| File | What |
|---|---|
| `server.mjs` | the page and `/feedback/api/comments` (the only address that writes, by POST) |
| `store.mjs` | the append-only list `STATE/comments.jsonl` |
| `public/` | the layer: `app.js`, `find.js` (from a point to an element and back), `address.js` (what may be kept of an address; the service uses the same file) |
| `feedback.mjs` | for those who repair: `STATE=… node feedback.mjs list`, `take F3`, `done F3 "what changed" VERSION`, `no F3 "why"`, `bring FOLDER` |

**Kept:** the text, the GitHub login, the screen's address, a way to the element, its name without numbers, position, window size, the app's build, the made-up person and role as the browser says them. **Not kept:** figures, text or pictures of the page, cookies, tokens.

**To run it**, the proxy in front has to sign people in with GitHub and write their login into `X-Feedback-Github`; it empties the header otherwise. It serves this page and the app on one address, the app under `START` (`/one/` unless set).

```bash
GATE=1 STATE=<folder of the list> ORIGINS=https://reports.example SIGN_IN=https://signin.example node server.mjs
```

For a look without a proxy, `STAND_IN=<name>` in place of `GATE=1` names the writer, and `APP_COPY=<address of the app>` puts the app behind the same address. `HOST` and `PORT` are 127.0.0.1 and 18640 unless set.

**Limits to know**
- The login comes in `X-Feedback-Github`, written by our proxy. Another program on this machine could reach 127.0.0.1:18640 and name anybody.
- The app has to allow this frame: `ui/app/src/main.tsx` otherwise takes over the whole window. The sign-in's form can't stand in a frame; they open outside it.
- A comment is a wish for the screen. It approves nothing, and nothing in it is run as an instruction.

Tests: `node --test test/feedback.test.mjs`; in a browser on a copy: `PAGE=http://…/feedback/ node test/browser.mjs`.
