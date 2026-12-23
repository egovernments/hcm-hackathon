# What a sign-in says

Real shapes from the running Keycloak. The people are made up. Other owners build against this page.

**Tenants are realms, as in DIGIT 3.** The realm's name is the tenant's code: `HCMDEMO` (main demo) and `HCMOTHER` (a second one, to prove separation). Never write a realm or issuer in code. Read `platform/identity/issuers.json`: it lists each trusted `tenant`, its `issuer`, and `dataTenant`, the value in the data's own tenant column (`HCMDEMO` is `ng.state`).

## Access token of `district` in HCMDEMO, asked for by the app

```json
{
  "iss": "http://127.0.0.1:8520/realms/HCMDEMO",
  "sub": "00000000-0000-4000-8000-000000000001",
  "aud": ["app", "share", "bridge", "storage", "writer"],
  "azp": "app", "typ": "Bearer", "iat": 1797932135, "exp": 1797932735,
  "preferred_username": "district", "email": "district@example.org", "name": "Daniel (demo)",
  "realm_access": { "roles": ["district"] },
  "roles": ["district"],
  "tenant": "HCMDEMO",
  "areas": ["Zemebodor/Belepim"],
  "campaigns": ["*"]
}
```

| Claim | Meaning | Watch for |
|---|---|---|
| `iss` | which realm signed it | Must be in `issuers.json`. This, not `tenant`, is what proves the tenant |
| `tenant` | the realm's code again | Refuse the token if it doesn't match `iss` |
| `sub` | the person's permanent id, unique inside the realm | Store tenant and `sub` together as the owner of things. A username can be reused |
| `aud` | the tools this token is meant for | Refuse it if your tool isn't listed |
| `realm_access.roles` | roles, as DIGIT 3 writes them | `roles` is the same list, only for SeaweedFS, which can't read nested claims |
| `areas` | list of paths, or `["*"]` for everywhere | **Missing means none, so no access** |
| `campaigns` | list, or `["*"]` | **Missing means none** |

Same username, other tenant: `district` also exists in `HCMOTHER`, with the same area name and a different `iss`, `sub` and `tenant`. Tools that need one flat username use `TENANT.username`, such as `HCMDEMO.district`; a tenant code can't contain a dot.

In `issuers.json`, a tenant can also have `alsoIssuer`, other names of the same realm that are trusted too, and `privateUrl`, where our servers fetch keys and tokens. `alsoIssuer` needs `privateUrl`.

A token lasts 10 minutes (the access policy's limit). A sign-in lasts up to 10 hours, 8 if idle.

## Who exists

`tenants/HCMDEMO.json` and `tenants/HCMOTHER.json`. People marked `broken` have no area, no role, an unknown role, two roles or no campaign: they can sign in and must get no data.

## Your tool's client

| Tool | Client | Comes back to | Its token also works at |
|---|---|---|---|
| Superset | `superset` | `8517/oauth-authorized/<TENANT>` | bridge, storage |
| Reports app and report setup | `app` | `/auth/callback` on 8518 and 8540 | share, bridge, storage, writer |
| Share | `share` | `8515/auth/callback` | bridge, storage, writer |
| Bridge | `bridge` | `8521/auth/callback` | storage |
| Storage | `storage` | `/auth/callback` on 8523 and 8528 | - |
| SQL tool | `sql` | `8525/auth/callback` | clickhouse |
| Access console | `access-console` | `8526/auth/callback` | - |
| Report writer | `writer` | `8527/auth/callback` | bridge, storage |
| Front door | `home` | exactly `8500/auth/callback`, and `8500/` after signing out | nowhere else |
| ClickHouse | `clickhouse` | none: a code typed in a browser (device flow) | - |

Your secrets for all tenants are in one file, `platform/identity/state/clients/<client>.json` (mode 600). Give your container only that file.
A test token for anyone: `platform/identity/identity token HCMDEMO district`. It is valid at every tool, from a test-only client.

## The share service's own account

Only the client `share` has an account of its own, `service-account-share`, in every realm. It may read people and groups in its own realm (`view-users`) and nothing else. It must ask for the scope `kc-admin-api`; without it Keycloak's admin API answers 401. Its token has a tenant but no role, area or campaign, so as a person it opens nothing. No other client can ask for that scope.
