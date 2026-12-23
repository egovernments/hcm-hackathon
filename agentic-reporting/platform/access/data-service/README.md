# Campaign data with the access policy on (8535)

The same data and API as 8510, but it answers nobody it doesn't know, and gives each person only what [policy.yaml](../policy.yaml) allows. It is read-only.

    caller -> server.mjs on 8535 (who is it? which role and places?) -> a private lenspack per tenant on 127.0.0.1

Run: `systemctl --user status hack-data`. Health: `/healthz`. Test: `node data-service/try.mjs` (the running service, about 80 seconds) and `node data-service/try.mjs --two-tenants` (a private copy whose data also has rows for a second tenant, with test tickets).

## Say who is asking

| Header | Who | Note |
|---|---|---|
| `Authorization: Bearer <Keycloak token>` | the signed-in person | Tokens made for `app`, `share`, `bridge` or `writer` |
| `Authorization: Acting <ticket>` | someone who isn't there, for scheduled work | See below |
| `X-Demo-Role`, `X-Demo-Person` | a demo person | A simulation, not security. Only from this machine. Off with `"demoHeaders": false` in config.json, then restart |

Any `Authorization` header that doesn't hold is refused, even beside a demo role. No header: 401.

## What answers say about their limits

For someone who doesn't see their whole tenant, each answer to `/api/campaign/query` also has:

- `limitedTo: { places: ["Belepim, Zemebodor"], text: "Belepim, Zemebodor only" }`, and the same in `describes`. Show it beside totals.
- `partOfPlace: true` when it is grouped by a place larger than their own. Each row then has `part: true` and `partText: "Belepim only"`. Show that beside the row's name: the number isn't the whole place's.
- `reason: { code: "OUTSIDE_AREA", text }` on an empty answer when the question was about a place that isn't theirs. A place that doesn't exist gets exactly the same answer.

Downloads (`/export`) can't carry these inside the file. They have the headers `X-Limited-To` (URL-encoded) and `X-Reason`.

Other codes: 401 `WHO`, `SIGN_IN`, `EXPIRED`, `NOT_VALID`; 403 a role or place is missing, or `NO_NUMBERS`; 503 `NOT_READY` for about 15 seconds after the rules change.

## Tickets for scheduled work

A ticket is a signed JWT (JWS compact form), sent as `Authorization: Acting <ticket>`.

Header, exactly: `{ "alg": "EdDSA", "typ": "acting+jwt", "kid": "<name of the key>" }`. Ed25519, no other algorithm.

| Claim | Value |
|---|---|
| `iss` | `share` |
| `aud` | `campaign-data`, as text, nothing else |
| `sub` | who it acts for: `HCMDEMO.district` (tenant, dot, username) |
| `tenant` | the same tenant again |
| `role` | their one role |
| `areas`, `campaigns` | lists, exactly as in Keycloak: `["Zemebodor/Belepim"]`, `["*"]` |
| `run` | what it is for: `schedule:<id>`. Goes in the log |
| `jti` | a random id. Goes in the log |
| `iat`, `exp` | whole seconds; at most 120 apart |

A ticket can be used several times until it ends, because one report asks many questions. It works only from this machine.

**What stops misuse**

- 8535 doesn't take the ticket's word for the rights. It compares them with Keycloak's own list, fetched every 5 minutes into `state/people.json`. They must be the same, or it answers 403 `RIGHTS_CHANGED`. So a stolen key can't invent a person or widen a role. It could still act as any real person for as long as the key is trusted.
- A list older than 10 minutes: 503 `LIST_TOO_OLD`. Try later. After a role change, tickets are refused for up to 5 minutes.
- Someone removed or switched off in Keycloak: 403 `NOBODY`. Stop the schedule; don't retry.
- Both names are logged: `{"what":"acting","for":"HCMDEMO.district","by":"share","run":"schedule:42"}`.

**Rules for the share service**

1. Make tickets only in the scheduler, never while answering somebody's request, and never return one.
2. Only for schedules made by a signed-in person. A simulated person's schedule must not get a ticket: anyone can pose as one.
3. One ticket per reader. A report sent to three people is asked three times, each with that person's rights.
4. Keep the private key in a git-ignored file with mode 600. Give the **public** key (JWK) and its `kid` to the access owner, who adds it to `acting.keys` in config.json: `{ "kid": "share-1", "issuer": "share", "jwk": { "kty": "OKP", "crv": "Ed25519", "x": "…" } }`. Until then every ticket is refused.

To change the key: add the new one beside the old, switch share over, then remove the old one.

Tickets: a missing or wrong claim is 401 `BAD_TICKET`; an ended one 401 `EXPIRED`.

## Definitions

`GET /api/campaign/pack` gives `{ yaml, leftOut }`: the pack with its formulas, for people who may make a file for Superset (`export_superset`: national and state). Only the measures and splits their own role may use are in it. Anything whose formula needs a column hidden from them is left out as well, with its name; `leftOut` says how many. Everyone else gets 403 `NO_DEFINITIONS`.

## Maps

One average pin per health facility, for people whose places contain it: `{ kind: points, entity: facility_cycles }`. Partners get none. Homes, visits and "same spot" points can't be asked for by anyone: the pack served here says they have no position, and the answer is `{ ok: false, code: "POSITIONS_CLOSED", reason: { code, text } }`. Homes as counts in squares of five or more are not built.

## Our own programs, with nobody signed in

A program that isn't acting for a person has an account in `services` in config.json, and gets the one thing it names.

| Account | Program | May | Tenants |
|---|---|---|---|
| `v1-places` | the merged app (v1) | `GET /api/campaign/places`: `{ tenant, places: [{ level, name, parent }] }` | HCMDEMO |

`parent` is the path above, such as `Zemebodor/Belepim`, or null for a state. No counts, positions or campaign figures. Any other page, method or parameter is 403 `PLACES_ONLY`.

It proves itself with a signed ticket, `Authorization: Service <ticket>`: header `{ "alg": "EdDSA", "typ": "service+jwt", "kid": "v1-1" }`; claims `iss: "app"`, `aud: "campaign-data"`, `sub: "service:v1-places"`, `tenant: "HCMDEMO"`, `iat` and `exp` at most 120 seconds apart. Only from this machine. v1 keeps the private key in a git-ignored file with mode 600, never in the browser, and gives the access owner the public key (JWK, Ed25519). Until it is registered, every ticket is refused.

## As a partner sees it

`POST /api/campaign_partner/query` gives national (every state) and state officers (their own) exactly what a partner of that place gets. A left-out number is `null`, and so is every total that contains one. Others get 404. In a partner version every number must come from here: one from the ordinary address beside them can give a left-out one away. `matrix/as-partner.mjs` looks for left-out numbers that can be worked out from these answers. Finding none is no proof that there are none: see [PRIVACY.md](../../../PRIVACY.md).

## Descriptions for a program

The account `service:v1-words` reads names and lists, never a figure: `/api/campaign`, `/api/campaign/explain?q=` and `/api/campaign/lists`. Everything else is 403 `WORDS_ONLY`; 503 `NO_LISTS` means ask again shortly.

## A private copy

`node data-service/private.mjs make FOLDER`, then `run FOLDER PORT PACK.yaml`: this service with another pack or policy, on 127.0.0.1, without touching 8535.
