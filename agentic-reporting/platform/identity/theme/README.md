# Sign-in pages in the DIGIT look

```bash
theme/install            # one step, safe to repeat
theme/install --check    # says what would change, changes nothing
theme/install --undo     # back to Keycloak's own look
```

Installing restarts Keycloak, so nobody can sign in for 1 to 4 minutes. People already signed in stay signed in (tested), but a page that checks its sign-in in those minutes may show an error. Restart each app afterwards: that is when it shows the new "Choose your organisation" page.

- **`digit/`** is the Keycloak theme: sign in, new password, sign out, signed out, errors, out-of-date page. All other Keycloak pages get the same frame and colours, but we didn't rewrite their words.
- **`../lib/node/page.mjs`** is the page apps show before Keycloak.
- **Words** are in `digit/login/messages/messages_en.properties`.
- **After a change in `ui/shared`:** run `theme/sync.py`, then `docker compose up -d --force-recreate --no-deps keycloak`. After a plain restart, browsers still got the old style file in our test.
- **"Demo: made-up people"** shows only for a tenant with `"madeUpPeople": true` in `tenants/CODE.json`. Remove that line for a real tenant.
- **Logo:** the dashed box marks its place, in `digit/login/template.ftl` and `page.mjs`. No real logo is used here.
- **After a Keycloak upgrade:** compare `template.ftl` with Keycloak's own `base/login/template.ftl`. Ours copies its scripts from 26.8.2.
