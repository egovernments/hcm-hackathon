# Identity

One Keycloak that signs people in to every tool. It says **who** someone is: tenant, role, areas, campaigns. [`../access`](../access/README.md) says **what** they may do.

- Keycloak 26.8.2: http://127.0.0.1:8520 (private network, plain http, made-up people)
- One realm per tenant, as in DIGIT 3: `HCMDEMO` and a small `HCMOTHER` that proves they stay apart
- What a token says: [CLAIMS.md](CLAIMS.md). It follows DIGIT 3's public documentation: one realm per tenant, roles in `realm_access.roles`

## Run

```bash
./identity up                      # makes .env and the realms, starts, waits. Safe to repeat
./identity check                   # health check
./identity password HCMDEMO state  # one made-up person's password, on your screen only
```

- **A new tenant:** copy `tenants/HCMOTHER.json` to `tenants/CODE.json`, change it, run `./identity add-tenant CODE`. Then restart the tools, so they read the new list, and add the tenant to the access policy.
- **A changed address or client:** edit `realm/make_template.py`, run it, then `./identity sync-clients`. People aren't touched.
- **From nothing:** `./identity rebuild`. It deletes changes made by hand in Keycloak, and gives everyone a new `sub`.
- A tenant's own admin screen is `/admin/HCMDEMO/console/`, for the person `admin`. The master one refuses plain http from other machines, on purpose.

## Use it in an app

A service that only receives tokens (Node):

```js
import { createVerifier, trusted, bearer } from "../identity/lib/node/index.mjs";
const verify = createVerifier({ issuers: trusted(), audience: "share" });
const person = await verify(bearer(req));   // throws SignInError with .status and .message
```

An app people open in a browser (Node). It adds `/auth/login`, `/auth/callback`, `/auth/logout` and `/auth/me`:

```js
import { createSignIn, load } from "../identity/lib/node/index.mjs";
const signIn = createSignIn({ client: load("share"), baseUrl: "http://127.0.0.1:8515" });
if (await signIn.handle(req, res)) return;
const a = await signIn.access(req);         // { person, token }, or null when nobody is signed in
```

Python has the same two, without a web framework:

```python
from hcm_identity import SignIn, Verifier, load, trusted
person = Verifier(trusted(), "writer")(token)
s = SignIn(load("writer"), "http://127.0.0.1:8527")
url, state = s.begin("HCMDEMO", next="/")            # redirect to url; set cookie s.login_cookie = state
path, key = s.finish(query, cookies.get(s.login_cookie))   # in /auth/callback; set cookie s.session_cookie = key
a = s.access(authorization, cookies.get(s.session_cookie), method, origin)   # (person, token), or None
```

**Beside today's "pick a role" mode:** use the token whenever there is one. If a token is bad, answer 401. **Never fall back to the picked role**, or a forged token becomes a free pass. Put the pick-a-role mode behind a setting that can be turned off.

**An app that has the switch today** can use [`lib/node/door.mjs`](lib/node/door.mjs): one line at the top of its request handler. It sends the person's token to the other services, and an ended sign-in never turns back into a demo role.

A tool without its own sign-in goes behind [`gateway/gateway.mjs`](gateway/gateway.mjs).

## What the libraries check

Signature (RS256 only), issuer on the trusted list, tenant matches issuer, audience, expiry, age under 10 minutes, and token type. New keys are fetched when Keycloak changes them. No role, area or campaign means no access.

## Tests

| Command | What | Time |
|---|---|---|
| `cd lib/node && npm ci && npm test` | Forged, expired and wrong-audience tokens, both tenants, real key change, lockout, PKCE | about 1.5 min |
| `cd lib/python && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python -m unittest discover -s test` | The same checks in Python | seconds |
| `node --test test/door.test.mjs` | Two apps, one sign-in: sign-out, a changed area, a lost role and a closed account reach both | about 2 min |
| `node test/walk.mjs` | The full walk in a real browser, as three people. Shows which steps work today | about 15 min; `QUICK=1` about 3 |
| `python3 superset/test/rehearse.py` | Moves a copy of the real Superset, turns sign-in on and off, and fails on purpose twice | about 20 min |
| `node --test gateway/gateway.test.mjs` | Forged headers, roles, websocket | seconds |
| `node clickhouse/prove.mjs` | A Keycloak person in ClickHouse, on a throwaway server | about 30 s |
| `python3 superset/test/try.py` | Superset sign-in, on a throwaway copy at 8529 | about 4 min |

## Limits

- **An `admin` can give themselves any role or area in their own tenant.** Accepted for the demo. Keycloak has no simple "not to yourself" rule: it would need a separate permission for each administrator. It also wouldn't help much, because an administrator can make a second account and give that one the role. What we do have is a record: every change by an administrator is kept in Keycloak's admin events, with who made it. Real use needs approval by a second person, outside Keycloak or in the access console.
- A changed role or area reaches a signed-in person within 10 minutes, not at once. The Node library asks Keycloak every 3 seconds whether a sign-in still stands, so a closed account or a sign-out in another tool ends it within seconds. The Python library, and a service that only receives tokens, notice it when the token ends.
- ClickHouse roles follow only after `./access apply`. See [clickhouse/RECIPE.md](clickhouse/RECIPE.md).
- **Secrets are kept apart by convention only.** In our demo every service runs as the same Linux user, so any of them could read another's file in `state/clients/`, and `.env`, which holds them all. Mode 600 keeps out other users, not other services. A break-in to one service is a break-in to all. A real DIGIT 3 set-up should instead:
  - run each service in its own pod, under its own service account, with only its own secret mounted;
  - keep client secrets in a secret store such as Vault or a cloud one, and change them on a schedule;
  - keep Keycloak's administrator password away from every reporting service;
  - use network rules, so a service can reach only what it needs.
- Usernames can be used again after someone leaves. Store tenant and `sub`, not the username.
- Sessions live in each app's memory, so a restart sends people through Keycloak again.
- Keycloak's page for looking after your own account (`/realms/HCMDEMO/account`) shows an error. People can't change their password there yet.
- No backup, no second copy, no email, no second factor. Memory: about 720 MB in use, 1.25 GB at most.

## Before it can be reached from outside

1. **https everywhere**, including between tools and to ClickHouse. Tokens and passwords cross the network readable today.
2. Set `sslRequired` to `external` in the template, and tell Keycloak its https address and its proxy (`KC_HOSTNAME`, `KC_PROXY_HEADERS`). The apps mark cookies Secure once their address is https.
3. **Give each tool its own host name.** Browsers share cookies between ports of one address, so today every tool on 127.0.0.1 receives the others' cookies.
4. Set `ALLOW_TEST_CLIENT=no` and delete the `tests` client from running realms. It signs in with only a password.
5. Remove the made-up people. Make real administrators use a second factor.
6. Don't publish `/admin`, the master realm or port 9000.
7. Move secrets from `.env` to a secret store, and change them all once.
8. Turn off the "pick a role" mode.
9. Back up the database, and practise restoring it.
10. Limit sign-in attempts at the proxy too. Keycloak only locks single accounts.
11. End tokens at once on sign-out, as DIGIT 3's gateway does, if 10 minutes is too long for the services that only receive them.
