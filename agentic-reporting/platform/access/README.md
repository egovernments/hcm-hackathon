# Access

One file, [`policy.yaml`](policy.yaml), says who can do and see what. This folder compiles it into every tool and proves they match. Before this, the same rules were written by hand in each tool, and nobody could say whether they agreed.

All people and data are made up.

## Use it

```
./access plan      what would change in each tool, in plain words. Changes nothing
./access apply     makes it so. Safe to repeat; only touches things named hcm_
./access check     did anyone change something by hand? Exit code 1 if so
./access test      asks every tool the same questions as each person, and tries to get round the rules
./access table     the last test, person by tool
./access who HCMDEMO.district      what one person may see and do
```

Add `--tool superset,clickhouse` to limit any of them. The whole test takes several minutes on a busy machine; one tool takes under a minute, except lenspack and Superset.

**The console**, http://127.0.0.1:8526, answers the same questions for people who don't use a terminal: what can Amina see, who can see refusals by ward, why can't I open this, what changes if. Access administrators see everybody; anyone else sees only themselves. Wider access needs two people: one proposes, another approves, and then it can be applied.

## Change a rule

- **An answer** (who may do what): in the console. By hand: edit `policy.yaml`, then `plan`, `apply`, `test`.
- A question nobody has answered yet stands under `open_questions` at its stricter answer. Number 4 is the exception, and says so.


## Who opened what

The console and the data service each keep a file per day: time, tenant, person id, open or change or export, the thing's id, refused or not. No names, no figures, nothing somebody typed. A success is noted once an hour per person and thing, a refusal every time. Mode 600, 30 days.

- Console: `state/opened/`. Data service: `state/opened-data/`. There the thing is the dataset, not each question.
- Other tools can use [`lib/opened.mjs`](lib/opened.mjs). For single records, `must: true` notes every opening and throws when it can't, so the caller shows nothing.

## What runs

| User service | What | Limit |
|---|---|---|
| `hack-access` | the console, 8526 | 512 MB |
| `hack-data` | lenspack behind the policy, 8535 | see its [README](data-service/README.md) |
| `hack-access-keep.timer` | every 5 minutes: carries people and roles from Keycloak into ClickHouse and Superset. Fails loudly if anyone but an administrator can open a Superset dataset without row rules | none running between |

Health: `http://127.0.0.1:8526/health` answers 200 only when the policy can be read. Start again with `(restart the service hack-access)`.

## Nothing fails open

No role, an unknown role, two roles, no place, an unknown tenant, an ended campaign, a missing claim or a policy that can't be read: each means no access, with the reason in plain words. The unit tests (`npm test`, under a minute) and `./access test` try them.

## Secrets

In `.env` (mode 600, git-ignored), made at random. Tokens for tests are made when needed and kept in memory.

## Limits

- A changed role takes up to 10 minutes to arrive: the length of a sign-in token. A signed file link works for up to 15 minutes.
- Superset has signed people in through Keycloak since 22 December 2026, and its test does too. A Superset without that is tested with accounts that have the same roles.
- The second tenant has no rows. Its people are tested for getting nothing, not for getting the right rows.
- One role and one place for each person.

## For the other parts: use this, don't write your own rules

```js
import { loadPolicy, resolve, canDo, canSee, canRead, foldersOf } from "../access/lib/policy.mjs";
const P = loadPolicy();                       // throws if the policy can't be read: then refuse everyone
const who = resolve(P, claims);               // claims from a token YOU verified (signature, issuer, tenant, expiry)
if (!who.ok) refuse(who.text);                // no role, no area, two roles, unknown tenant, campaign over...
canDo(P, who, "run_sql");                     // { ok, text, path }
canSee(P, who, { measure: "refused", splits: ["ward"], place: "Zemebodor/Belepim" });
canRead(P, who, "datasets", key);             // { ok, seconds } for a signed link; foldersOf() lists the prefixes
```

| Tool | Names made by `./access apply` |
|---|---|
| ClickHouse | what they may read: role `hcm_<tenant>_<role>`. Which rows: role `hcm_<tenant>_at_<places>`. A person who may write SQL: user `hcm_<tenant>_<username>` |
| Superset | the same two role names per person. Datasets `hcm_<tenant>_<version>__<table>` |
| Gateway account | ClickHouse user `hcm_gateway`: send both role names with each request (`?role=…&role=…`). With no role it sees nothing |

`<tenant>` is the realm code in small letters, such as `hcmdemo`.
