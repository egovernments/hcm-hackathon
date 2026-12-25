# Access

One file, [`policy.yaml`](policy.yaml), says who may do and see what. **It is the only place where rights are written.** This folder compiles it into every tool and tests that they match. Keycloak says who somebody is ([`../identity`](../identity/README.md)). All people and data are made up.

**One group of figures here is not live yet:** "What people called in" (`call_reports`) waits for a decision on the access rules. The rules our running system uses don't have it.

## Run and test

```
./access plan      what would change in each tool, in plain words. Changes nothing
./access apply     makes it so. Safe to repeat; only touches things named hcm_
./access check     did anyone change something by hand? Can every service in readers.json still read the policy? Exit code 1 if not
./access test      asks every tool the same ordinary questions as each made-up person, slowly. Stops as soon as somebody gets too much. Several minutes
./access test --tries    also tries to get round the rules: forged and old sign-ins, saving, changing. Only on a copy
./access table     the last test, person by tool
./access who HCMDEMO.district      what one person may see and do
```

`--tool superset,clickhouse` and `--tenant CODE` limit plan, apply and check; test takes `--tool` only. Unit tests: `npm test`. With `--tries` a tool is tested only at the address of a copy: `HCM_TEST_DATA`, `HCM_TEST_SHARE`, `HCM_CLICKHOUSE_COPY` or `HCM_SUPERSET_URL`. For the file service no copy can be named yet, so there `--tries` stops and says so. If your live sign-in page is reached only through a door on the same machine, set `HCM_LIVE_DOOR=127.0.0.1:PORT` with `HCM_LIVE_SIGNIN` and `HCM_LIVE_SUPERSET`. More tests are in `matrix/`: `saved-items.mjs` (other people's reports, schedules and drafts by address; it makes one report and one schedule and deletes both), `expired.mjs`, `whole-answers.mjs`, `as-partner.mjs`. For a trial copy with real sign-ins only: `warehouse.mjs` (who may ask the warehouse), `way-back.mjs` (where a sign-in leads), `desk.mjs` (what callers and the model get to hear), `desk-warehouse.mjs` (a request to the warehouse within a call), `partner-version.mjs` (partner versions, an old share service against a new one) and `turn-number.mjs` (a chat question's number changes no answer); `TRIAL_ID` is the path of an `identity` command such as `platform/identity/identity`. `yes.mjs` needs no copy: it checks what counts as a yes on the phone.

| User service | What |
|---|---|
| `hack-access` | the console, 8526. `/health` answers 200 only when the policy can be read |
| `hack-data` | campaign data with the policy on, 8535. `/healthz`; `/readyz` answers 503 while the rules can't be used |
| `hack-access-keep.timer` | not in this folder, set it up yourself: `./access keep` every 5 minutes. It carries people and roles from Keycloak into ClickHouse and Superset. Fails loudly if a Superset dataset without row rules is open to anyone but an administrator |

The data service reads ClickHouse (`lib/source.mjs`); [`../warehouse`](../warehouse/README.md) loads it. If ClickHouse is away, it says so and comes back by itself. `lib/duck-source.mjs` is only for Superset, which still reads a copy of the DuckDB file.

Secrets are in `.env` (mode 600, git-ignored). `node data-service/private.mjs make FOLDER`, then `run FOLDER PORT PACK.yaml`, starts a private data service on 127.0.0.1 with another pack or policy. One at a time: it uses the database `serving_try`.

## Change a rule

- **An answer** (who may do what): in the console. One person proposes, another approves, then it can be applied. By hand: edit `policy.yaml`, then `plan`, `apply`, `test`.
- **The file's shape, or the code:** work in a copy of this folder and copy it back when the tests pass and every service can read the new file. `version` in the policy is its format: a program with another format in memory refuses everyone and says to restart it.

## Services that read the policy

They read `policy.yaml` through `lib/policy.mjs`. If it can't be read, each one refuses everyone; none falls back to open. `readers.json` lists them, and `./access check` asks each one with a real sign-in.

| Service | Port | Reads the policy again | Reads the library again |
|---|---|---|---|
| Share | 8515 | when the file changes | only at a restart of `hack-share` |
| Superset bridge | 8521 | when the file changes | only at a restart |
| ClickHouse sign-in | behind 8524 | when the file changes | starts itself again |
| SQL page | 8525 | when the file changes | starts itself again |
| Access console | 8526 | at every request | publishing restarts it |
| Files | 8528 | when the file changes | starts itself again |
| Data service | 8535 | when the file changes | starts itself again |
| Front door | behind 8500 | when the file changes | starts itself again |

The AI chat reads it too and needs a restart for a new library. `platform/storage/export.mjs` reads it at each run. Superset (8517) and lenspack (8510) hold compiled copies, made by `./access apply`. **If you start reading the policy**, add your service to `readers.json`, with an address that answers only when the policy can be read, and to this table.

## Rules for every tool

1. Two limits always apply together: what the role may see, and which places the person covers. Each tenant is separate.
2. **Nothing fails open.** No role, an unknown role, two roles, no place, an unknown tenant, an ended campaign, a missing claim or an unreadable policy: no access, with the reason in plain words.
3. The server decides. A screen only explains the limit, and says "Hidden for your role" instead of leaving a silent gap.
4. Sharing never widens access. A link opens with the reader's own rights, and a scheduled report is asked once for each reader, with rights checked again when it is sent.
5. A partner version is built fresh from what is marked for partners. It is never the internal file with columns hidden.
6. A bad sign-in token is refused. It never falls back to a demo role.

**Why the roles are as they are:** national and state publish, because whoever answers for a number should approve it. The analyst prepares and a manager publishes, so two people see every standard. A district builds freely in its own area but shares inside the team only, so partners don't get two figures from two offices. Supervisors see quality checks for their own ward, because they can fix them. National stops at health facilities, because one distributor's row is easily read as blame. Partners get no quality checks, no distributors and nothing below a district, because small counts can point to a family. The access administrator sees no campaign figures. The access administrator sees no numbers, but may set up reports for the campaign team without seeing a figure (`setup_without_figures`).

## Open questions and today's answers

They stand under `open_questions` in the policy, which has the full list. Each of these has its stricter answer until somebody decides.

| Question | Today |
|---|---|
| May the analyst see every state? | No, only the places in their sign-in |
| May national see rows of one distributor? | No, totals only |
| Several roles or two districts for one person? | No access until the sign-in is corrected |
| What does a supervisor cover? | One ward. "Facilities" or "teams" needs an answer about DIGIT HCM |
| Who takes over when an owner leaves? | Nobody: the schedule stops and the next person up is told |
| How long is the record of who did what kept? | Forever. The separate log of who opened what is kept 30 days |
| Does access end with the campaign? | Yes, on its last day |
| May someone with one area read notes that quote the whole campaign's average? | No. They see only notes about their own area that quote nothing wider |

## Where each rule is enforced

| Tool | How | What it can't do, and what we do instead |
|---|---|---|
| Keycloak 8520 | one realm for each tenant; role, places and campaigns in the token | It doesn't know what a role may see. Each tool gets that from the policy |
| Data service 8535 | checks sign-in and policy at each request; lenspack's own rules run behind it. Measures, splits, places, ended campaigns | lenspack can't blank small counts, so partners get a small pack on ready-made totals. They still don't hide everything: see Limits |
| ClickHouse 8524, SQL page 8525 | column grants and row policies; SQL runs as the person's own user | It can't blank small counts: partners get one table with them left out |
| Superset 8517 | roles, row rules, and one set of datasets for each version | It can't hide a column by role, so hidden columns aren't in that version's SQL. SQL Lab ignores row rules, so nobody gets it. An administrator can change anything; `check` finds it |
| SeaweedFS 8522, files 8528 | the files service asks the policy, then signs a link to one file | A Parquet file can't leave out rows: people with a smaller place or a hidden column get a filtered copy. A link works for whoever holds it, up to 15 minutes |
| Share 8515 | asks the policy at each request | An email can't be taken back, so partners only ever get the partner version |
| Superset bridge 8521 | asks the policy who may publish, and whose draft it is | A dataset without row rules opens for the administrator only |
| Front door 8500 | one policy action for each tool | The test inbox (8516) and report writer (8527) have no row rules, so they are national only |

## Interfaces

**In Node.** Don't write rules of your own.

```js
import { loadPolicy, resolve, canDo, canSee, canRead, foldersOf } from "../access/lib/policy.mjs";
const P = loadPolicy();                       // throws if the policy can't be read: then refuse everyone
const who = resolve(P, claims);               // claims from a token YOU verified (signature, issuer, tenant, expiry)
if (!who.ok) refuse(who.text);
canDo(P, who, "run_sql");                     // { ok, text, path }
canSee(P, who, { measure: "refused", splits: ["ward"], place: "Zemebodor/Belepim" });
canRead(P, who, "datasets", key);             // { ok, seconds } for a signed link; foldersOf() lists the prefixes
```

**Who opened what:** `openedLog(dir)` in `lib/opened.mjs` writes a file for each day with time, tenant, person id, action and thing: no names, figures or typed text. With `must: true` (single records) it throws when it can't write, so the caller shows nothing.

**Names made by `apply`** (`<tenant>` in small letters). Role for what may be read: `hcm_<tenant>_<role>`. Role for rows: `hcm_<tenant>_at_<places>`. ClickHouse user of a person: `hcm_<tenant>_<username>`. Superset dataset: `hcm_<tenant>_<version>__<table>`. Programs use the ClickHouse user `hcm_gateway` and send both roles with each request (`?role=…&role=…`); without a role it sees nothing.

**Data service 8535.** Read-only, the same questions as lenspack on 8510.

| Header | Who |
|---|---|
| `Authorization: Bearer <Keycloak token>` | the signed-in person. Made for `app`, `share`, `bridge` or `writer` |
| `Authorization: Acting <ticket>` | scheduled work for someone who isn't there. Only from this machine |
| `Authorization: Service <ticket>` | a program of ours: `v1-places` reads place names (`/api/campaign/places`), `v1-words` names and lists (`/api/campaign`, `/explain?q=`, `/lists`), never a figure. Only from this machine |
| `X-Demo-Role`, `X-Demo-Person` | a demo person, a simulation. Only from this machine. Off with `"demoHeaders": false` in `config.json` |

- **Limits in answers:** `limitedTo: { places, text }`. `partOfPlace: true` when a row stands for a place larger than the person's own; the row has `part` and `partText`, to be shown beside its name. `reason: { code: "OUTSIDE_AREA", text }`, the same for a place that doesn't exist. Exports carry the headers `X-Limited-To` and `X-Reason`.
- **Codes:** 401 `WHO`, `SIGN_IN`, `EXPIRED`, `NOT_VALID`, `BAD_TICKET`; 403 for a missing role or place, `NO_NUMBERS`, `RIGHTS_CHANGED`, `NOBODY` (stop the schedule), `PLACES_ONLY`, `WORDS_ONLY`, `NO_DEFINITIONS`; 503 `NOT_READY`, `LIST_TOO_OLD`, `NO_LISTS` (try again later).
- **Tickets** are JWTs signed with Ed25519: header `{ alg: "EdDSA", typ: "acting+jwt", kid }`; claims `iss: "share"`, `aud: "campaign-data"`, `sub: "HCMDEMO.district"`, `tenant`, `role`, `areas`, `campaigns`, `run`, `jti`, `iat`, `exp`, at most 120 seconds apart. Service tickets: `typ: "service+jwt"`, `iss: "app"`, `sub: "service:<name>"`, `aud`, `tenant`, `iat`, `exp`. Public keys stand in `config.json`; to change one, add the new key beside the old, switch, remove the old. Private keys stay in git-ignored files, mode 600.
- **Why a stolen key can't widen a right:** the ticket must match Keycloak's own list, fetched every 5 minutes and at most 10 minutes old. Tickets are made only in the scheduler, one for each reader, never while answering a request and never for a demo person's schedule.
- **`GET /api/campaign/pack`** gives `{ yaml, leftOut }`, the formulas of what the asker may see, to whoever may do `export_superset`.
- **`POST /api/campaign_partner/query`** gives national and state exactly what a partner of that place gets; others get 404. Every number in a partner version must come from here.
- **Maps:** one average pin for each health facility (`{ kind: points, entity: facility_cycles }`), none for partners. Homes and visits: `POSITIONS_CLOSED` for everyone.

## What the rules are for, and how it is tested

- **Tenant, place, campaign:** nobody gets rows outside their own, in any tool. `./access test` asks as each person and also tries other places, other tenants, made-up tokens and other people's cookies.
- **Partners** get totals by campaign, cycle and district for their own states, from a table of their own. Counts from 1 to 9 are held back, and so are some larger figures. A left-out number is `null` and reads "Not shown to partners". **This isn't enough yet:** some held-back figures can still be worked out, so no real partner should get an account ([PRIVACY.md](../../PRIVACY.md)). Superset is closed to partners.
- **Single visits:** no role gets the exact time, the exact reason or the number of one visit, or the position of a home. A first login is shown for wards and larger only, because a community has one worker.
- **Other people's work:** a report, draft or schedule can't be opened by its address (`saved-items.mjs`), and an expired sign-in is refused everywhere (`expired.mjs`).
- **Remembered answers** are shared only between people with exactly the same rights.

## Limits and plans

- **The demo is for made-up data.** Before real data or real partner accounts, the rules need a privacy review of their own.
- Demo roles are a simulation, not security. Switch them off before real use.
- A changed role takes up to 10 minutes to arrive, the length of a token. A signed file link works for up to 15 minutes.
- The second tenant has no rows, so on the running tools it is tested only for getting nothing.
- **Several roles for one person: planned, not built.** Today the answer is `TWO_ROLES`. Plan: a person holds posts, each one role with its own place, as a Keycloak group and in a signed claim `posts`; each request picks one with `X-Post`, and rights are never added together. No choice gives `CHOOSE_ROLE`; a schedule without one uses the narrowest post, or sends only a link if none lies inside the other. Superset comes last, because it adds up the row rules of all roles and needs one account for each post.
- **Rights for the engine and its agents: approved, not built.** `platform/engine/gate/actions.yaml` borrows report actions until then, which is acceptable only while every connector is a stand-in. Plan: actions of their own (see and report, message or call, ask outside the team, message a partner, approve, change mode); one Keycloak account for each agent, marked as an agent, without a password. **Hard rule: an agent can never approve a request**, and the policy must refuse to load if a line allows it. Partners and administrators have no access.
