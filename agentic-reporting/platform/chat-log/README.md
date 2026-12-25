# What the AI chat did: /chat-log/

For the national role, on the reports address, and only to read. Who asked something, how it ended, what the chat looked up and what it cost.

**The AI chat itself isn't in this repository.** The page reads three record files that the chat writes; the tests bring made-up ones.

- **Every answer**, opened to its look-ups and model calls. Today's use against the chat's limits.
- **No second log.** `records.mjs` reads what the chat writes anyway and joins it by the number of the answer.
- **Questions and answers aren't stored**, so the page can't show them, and says so.
- **Sign-in:** the cookie of the reports app is passed to the reports app, which asks Keycloak. `share` says which role that is. National: yes. Everyone else: 403.
- **Names:** the page asks the audit page's own address, as the same person. Whom the audit doesn't show is "Person 1", "Person 2". A `share` that can't be asked by account name yet names nobody but the reader.
- **Nothing writes.** Only GET and HEAD are answered.

Settings: `APP` (address of the reports app), `STATE` (folder with the records), `FROM` (first day), `PORT`, `CHAT_SETTINGS` (optional, for the limits), `MORE` (optional, a file that adds pages).

Tests: `node --test test/chat-log.test.mjs`. They need no data and no sign-in service.

Limit: it knows the sign-in cookie only under the name it has on the https address of the reports app (port 443), so on another port nobody gets in.
