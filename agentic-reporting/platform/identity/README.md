# Identity

One Keycloak (26.8.2, http://127.0.0.1:8520 unless you set another address) signs people in to every tool: sign in once, open any tool your role allows, sign out everywhere. It says **who** someone is: tenant, role, areas, campaigns. [`../access`](../access/README.md) says **what** they may do. All people are made up.

As in DIGIT 3, **one realm is one tenant**, and its name is the tenant's code: `HCMDEMO` and a small `HCMOTHER` that proves they stay apart.

## Run

```bash
./identity up                      # makes .env and the realms, starts, waits. Safe to repeat
./identity check                   # health check
./identity password HCMDEMO state  # one made-up person's password, on your screen only
./identity token HCMDEMO district  # a test token, valid at every tool except the front door
```

- **A new tenant:** copy `tenants/HCMOTHER.json` to `tenants/CODE.json`, change it, run `./identity add-tenant CODE`. Then restart the tools and add the tenant to the access policy.
- **A changed address or client:** edit `realm/make_template.py`, run it, then `./identity sync-clients`. People aren't touched, but those signed in through that client may have to sign in again.
- **From nothing:** `./identity rebuild`. It deletes changes made by hand in Keycloak, and gives everyone a new `sub`.
- A tenant's admin screen is `/admin/HCMDEMO/console/`, for the person `admin`.
- **Superset's sign-in (8517)** is put on by `superset/switch.py on`; `off` ends only the sign-in, `undo` goes all the way back.

## What a sign-in says

Other parts rely on these claims of the access token:

| Claim | Meaning | Watch for |
|---|---|---|
| `iss` | which realm signed it | Must be in `issuers.json`. This, not `tenant`, proves the tenant |
| `tenant` | the realm's code again | Refuse the token if it doesn't match `iss` |
| `sub` | the person's permanent id, unique inside the realm | Store tenant and `sub` together as the owner of things. A username can be reused |
| `aud` | the tools this token is meant for | Refuse it if your tool isn't listed |
| `realm_access.roles` | roles, as DIGIT 3 writes them | `roles` is the same list, only for SeaweedFS, which can't read nested claims |
| `areas` | list of paths, or `["*"]` for everywhere | **Missing means none, so no access** |
| `campaigns` | list, or `["*"]` | **Missing means none** |

- **Never write a realm or issuer in code.** Read `issuers.json`: for each `tenant` its `issuer`, `alsoIssuer` (other names of the same realm, trusted too), `privateUrl` (where our servers fetch keys and tokens; `alsoIssuer` needs it) and `dataTenant`, the value in the data's tenant column (`HCMDEMO` is `ng.state`).
- Tools that need one flat username use `TENANT.username`, such as `HCMDEMO.district`. A tenant code can't contain a dot.
- A token lasts 10 minutes, a sign-in up to 10 hours, 8 if idle.
- People are in `tenants/*.json`. Those marked `broken` (no area, no role, an unknown role, two roles, no campaign) can sign in and must get no data.

| Client | Tool, and where people come back | Its token also works at |
|---|---|---|
| `app` | main app and report setup: `/auth/callback` on 8518, 8540 | share, bridge, storage, writer |
| `share` | 8515 `/auth/callback` | bridge, storage, writer |
| `superset` | 8517 `/oauth-authorized/<TENANT>` | bridge, storage |
| `bridge` | 8521 `/auth/callback` | storage |
| `writer` | 8527 `/auth/callback` | bridge, storage |
| `storage` | 8523 and 8528 `/auth/callback` | – |
| `sql` | 8525 `/auth/callback` | clickhouse |
| `access-console` | 8526 `/auth/callback` | – |
| `home` | the front door: exactly `8500/auth/callback`, and `8500/` after signing out | nowhere else |
| `clickhouse` | none: a code typed in a browser (device flow) | – |

A tool's secrets for all tenants are in `state/clients/<client>.json` (mode 600). Give a container only that file. Only `share` has an account of its own, `service-account-share`: it may read people and groups in its own realm (`view-users`) and must ask for the scope `kc-admin-api`. Its token has no role, area or campaign, so as a person it opens nothing.

## Use it in an app

```js
import { createVerifier, createSignIn, trusted, bearer, load } from "../identity/lib/node/index.mjs";
// a service that only receives tokens
const verify = createVerifier({ issuers: trusted(), audience: "share" });
const person = await verify(bearer(req));   // throws SignInError with .status and .message
// an app people open in a browser: adds /auth/login, /auth/callback, /auth/logout, /auth/me
const signIn = createSignIn({ client: load("share"), baseUrl });
if (await signIn.handle(req, res)) return;
const a = await signIn.access(req);         // { person, token }, or null when nobody is signed in
```

Python has the same in `lib/python/hcm_identity.py` (`Verifier`, `SignIn` with `begin`, `finish` and `access`). `lib/node/door.mjs` puts a sign-in in front of an app that still has a "pick a role" menu, and `gateway/gateway.mjs` in front of a tool that has none.

**What is checked:** signature (RS256 only), trusted issuer, tenant matches issuer, audience, expiry, age under 10 minutes, token type. The Node library also asks Keycloak every 3 seconds whether a session still stands. **If a token is bad, answer 401 and never fall back to a picked role**, or a forged token becomes a free pass.

## Sign-in pages

The DIGIT look is in `theme/digit/`; the page apps show before Keycloak is `lib/node/page.mjs`. `theme/install` puts it on (`--check` only says what would change, `--undo` goes back) and restarts Keycloak: nobody can sign in for 1 to 4 minutes; then restart the apps. More: [theme/README.md](theme/README.md). "Demo: made-up people" shows only for a tenant with `"madeUpPeople": true`. The dashed box marks the place for a logo; no real logo is used. After a Keycloak upgrade, compare `template.ftl` with Keycloak's own: ours copies its scripts from 26.8.2.

## Tests

| Command | What |
|---|---|
| `cd lib/node && npm ci && npm test`; `python -m unittest discover -s test` in `lib/python` | forged, expired and wrong-audience tokens, both tenants, key change |
| `node --test test/door.test.mjs`, `test/realm.test.mjs` | sign-out, a changed area, a lost role and a closed account, on throwaway tenants |
| `node test/walk.mjs` | the full walk in a real browser, about 15 minutes; `QUICK=1` about 3 |
| `node clickhouse/prove.mjs`, `node --test gateway/gateway.test.mjs` | a Keycloak person in a throwaway ClickHouse; the gateway |

## Limits of this copy

The commands for a change of address and for people who sign in with GitHub aren't here yet, nor are the tests of Superset's sign-in.

## Decisions

- **One shared tool for all tenants of one owner; one for each tenant when two governments share the platform.** A shared one saves memory, but a wrong rule could show another tenant's rows.
- **Superset** uses its own OAuth sign-in with our security manager: the built-in one sets roles only at sign-in and gives everybody a default role.
- **ClickHouse takes the Keycloak token as the password,** and `clickhouse/authenticator.mjs` checks it, because the free edition has no token sign-in. It runs as a container on ClickHouse's network (`clickhouse/compose.example.yaml`). Close everything before giving a role: without a row rule it sees every tenant. Offer HTTP only, because it asks again for each query. The checker's answer stays empty, and row rules never rest on settings, because people can overwrite those. A role lost in Keycloak arrives with the next `./access apply` (every 5 minutes).
- **SeaweedFS:** people get no S3 keys; our service signs a short link. Its admin screen has no Keycloak sign-in: keep it on 127.0.0.1.
- **SQL in the browser** is our own page, because CloudBeaver and CH-UI have no free Keycloak sign-in that reaches ClickHouse as the person.

## Fit with DIGIT 3

We follow DIGIT 3's public documentation: one realm for each tenant, with the tenant's code as its name; the issuer proves the tenant; roles are Keycloak realm roles in `realm_access.roles`; `sub` is the person's id.

What is ours: the realms come from `./identity` instead of DIGIT's account service; `areas` and `campaigns` are lists on the Keycloak person; each service checks the token itself, without a gateway in front.

To plug into a DIGIT 3 realm, add only our clients, roles and claims to it. Give the roles a prefix (`HCM_NATIONAL`), because our `admin` and DIGIT's `ADMIN` differ only by case and mean different things.

## Limits, and what real use needs

- **An `admin` can give themselves any role or area in their own tenant.** Accepted for the demo; every change is in Keycloak's admin events. Real use needs a second person's approval.
- A changed role or area arrives within 10 minutes. A service that only receives tokens accepts one until it ends, also after signing out.
- **Secrets are kept apart by convention only:** every service runs as the same Linux user. Real use needs one account for each service, a secret store and network rules, with secrets changed once after the move.
- App sessions live in memory: a restart sends people through Keycloak again. People can't change their own password. There is no backup routine, second copy, email or second factor.
- **On the private network** traffic is plain http, and browsers send every tool's cookies to every port of one address. Each tool needs https and its own host name.
- **Before real use:** `sslRequired: external`; `ALLOW_TEST_CLIENT=no` and no `tests` client (it signs in with only a password); no made-up people; no "pick a role" mode (end it from the outside in: the pages first, then share, last the data service's `demoHeaders`); never publish `/admin`, the master realm or port 9000; limit sign-in attempts at the proxy, because Keycloak locks only single accounts.
