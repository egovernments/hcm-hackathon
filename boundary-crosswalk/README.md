# Boundary crosswalk

A small service that answers "do these areas line up?" when the areas come from different
boundary hierarchies. It sits on top of the DIGIT boundary service and stores nothing of its own.

Typical questions:

- A health facility's catchment and a distribution hub's area are drawn in two different
  trees. Which villages do they share, and what share of each is that?
- Three programmes work in the same district. Where do all three overlap, where only two?
- Restate "this health facility" in distribution hubs.

## Status

| Part | State |
|---|---|
| Boundary subjects, shared-code mode, `/footprint`, `/compare`, `/locate`, `/translate` | Done |
| Projects and campaigns as subjects, date overlap | Not built yet |
| Observed footprint from records, intended against observed | Not built yet |
| Geometry mode (polygons and points to H3 cells), locate by latitude and longitude | Not built yet |

## Approach

Everything is reduced to a **footprint**: a set of atoms. A boundary node is a **subject**
that resolves to a footprint, and one engine compares any number of subjects.

**The common unit is the leaf boundary code where trees share codes, and the H3 cell
otherwise.** Only the first is built so far. The boundary service lets the same boundary code
sit in several hierarchy types; that is the platform's own way of having two trees over the
same places, and this service uses it directly.

Rules the service follows:

- **Children win.** A node's footprint is the union of its leaf descendants. A node with no
  children counts as a leaf whatever its level, and is reported as a "ragged leaf" finding.
- **Share is directional.** Share of A in B is `|A∩B| / |A|`. Both directions and the shared
  units are returned. Units are counted equally (`weightedBy: units`).
- **Zones, not only pairs.** Each atom gets a signature: the set of subjects covering it.
  Atoms with the same signature form a zone. The pairwise matrix is derived from the zones.
- **Hierarchy type is always named** by the caller. The service never picks one.
- **Trees with no leaf code in common are not compared.** The answer is `comparable: false`
  with the reason, because "0% overlap" would be false. Trees that share some codes are
  compared, and each tree reports the share of its leaves the other also has, so "covers
  part of the area" can be told from "codes barely match".
- **Every response names its source** (`source: shared codes`) and its atom kind.
- **Computed on demand.** A loaded tree is kept per (tenant, hierarchy type) for a limited
  time, up to a cap on the number of trees. A lookup by code is a dictionary read.
- **Sign-in is checked on every request.** See "Sign-in and access" below.

## Run it

Needs Python 3.10 or later.

```bash
cd boundary-crosswalk
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --port 8080       # serves the seed dataset
.venv/bin/pytest                                 # tests, no server needed
.venv/bin/ruff check . && .venv/bin/ruff format --check .
.venv/bin/bandit -q -c pyproject.toml -r app
```

With Docker:

```bash
docker build -t boundary-crosswalk .
docker run --rm -e PORT=8080 -p 8080:8080 boundary-crosswalk
```

### Seed dataset

`seed/demo/` is **made up**. No place, code or name in it is real. It is written in the
boundary service's own response shape (hierarchy definition search and relationship search),
so the same code path reads it and a live environment. Tenant `demo` has three hierarchy types:

| Hierarchy type | Levels | Leaves |
|---|---|---|
| `HEALTH` | COUNTRY > DISTRICT > HEALTH_FACILITY > VILLAGE | V01 to V12 |
| `LOGISTICS` | COUNTRY > DEPOT_REGION > DISTRIBUTION_HUB > VILLAGE | the same twelve, grouped differently |
| `SCHOOLS` | COUNTRY > SCHOOL_ZONE > CATCHMENT > VILLAGE | five of the twelve, one village of its own, and one catchment with no villages |

### Against a live environment

```bash
HCM_URL=https://<hcm-host> .venv/bin/uvicorn app.main:app --port 8080
```

Each request must then carry the caller's own HCM sign-in as `RequestInfo` (with `authToken`).
The service forwards it to the boundary service and keeps no login of its own. It only reads.

### Sign-in and access

The service has no users or roles of its own. HCM decides, through the boundary service's
relationship search, which is the call that returns a tree:

- A tree that is not in the cache is loaded with the caller's sign-in. If HCM refuses, so
  does this service, and nothing is cached.
- A tree that an earlier request loaded is served only after a small relationship search
  (top level only) with this caller's sign-in succeeds and returns a node.
- This happens for every tree on every request. A request over two trees costs two small
  HCM calls when both are cached.

The hierarchy definition search is not used as a check, because HCM grants it separately.
Verified on the sandbox:

| Caller | Definition search | Relationship search | This service |
|---|---|---|---|
| Made-up token, or none | 401 | 401 | refused |
| System administrator | allowed | allowed | served |
| Distributor | 401 | allowed | served |
| Health facility supervisor | 401 | 401 | refused |

So that a caller without the definition search is still served, the order of levels is read
from the tree itself: each node carries its boundary type. Definitions are asked for only by
`/locate` with `"hierarchyTypes": "all"`, with the caller's own sign-in, and are never kept;
a caller who may not list them is told to name the hierarchy types instead.

### Settings

All settings come from the environment; `defaults.env` holds the non-secret defaults.

| Name | Meaning |
|---|---|
| `HCM_URL` | Environment address. Empty serves the seed dataset. |
| `HCM_TIMEOUT_SECONDS` | Time allowed for one boundary service call. |
| `SEED_DIR` | Folder of the seed dataset. |
| `BOUNDARY_DEFINITIONS_PATH`, `BOUNDARY_RELATIONSHIPS_PATH`, `BOUNDARY_DEFINITIONS_LIMIT` | The two boundary service calls used. |
| `TREE_CACHE_SECONDS`, `TREE_CACHE_MAX_TREES` | How long a loaded tree is kept, and how many. |
| `MAX_SUBJECTS` | Most subjects in one `/compare`. |
| `MAX_ATOMS_RETURNED` | Most atoms listed in one response when `includeAtoms` is set. |
| `PORT` | Port the container listens on. |

## Calls

Every `POST` body takes `tenantId` and, against a live environment, `RequestInfo`.
A subject is `{"hierarchyType": "...", "code": "...", "label": "optional name"}`.
Atoms are listed only when `includeAtoms` is `true`.

### `POST /compare`

```bash
curl -s localhost:8080/compare -H 'content-type: application/json' -d '{
  "tenantId": "demo",
  "subjects": [
    {"hierarchyType": "HEALTH", "code": "HF_BIRCH", "label": "facility"},
    {"hierarchyType": "LOGISTICS", "code": "HUB_1", "label": "hub"}
  ]
}'
```

```json
{
  "tenantId": "demo",
  "source": "shared codes",
  "atomKind": "leaf code",
  "weightedBy": "units",
  "comparable": true,
  "subjects": [
    {"label": "facility", "kind": "boundary", "hierarchyType": "HEALTH", "code": "HF_BIRCH",
     "boundaryType": "HEALTH_FACILITY", "units": 3, "source": "shared codes"},
    {"label": "hub", "kind": "boundary", "hierarchyType": "LOGISTICS", "code": "HUB_1",
     "boundaryType": "DISTRIBUTION_HUB", "units": 4, "source": "shared codes"}
  ],
  "trees": [
    {"hierarchyType": "HEALTH", "leaves": 12,
     "commonWith": [{"hierarchyType": "LOGISTICS", "sharedLeaves": 12, "shareOfLeaves": 1.0}]},
    {"hierarchyType": "LOGISTICS", "leaves": 12,
     "commonWith": [{"hierarchyType": "HEALTH", "sharedLeaves": 12, "shareOfLeaves": 1.0}]}
  ],
  "zones": [
    {"subjects": ["hub"], "units": 3},
    {"subjects": ["facility"], "units": 2},
    {"subjects": ["facility", "hub"], "units": 1}
  ],
  "matrix": [
    {"a": "facility", "b": "hub", "sharedUnits": 1, "shareOfAInB": 0.3333,
     "shareOfBInA": 0.25, "onlyInA": 2, "onlyInB": 3}
  ],
  "findings": []
}
```

Any number of subjects from two up to `MAX_SUBJECTS`, from any mix of hierarchy types.

### `POST /footprint`

```bash
curl -s localhost:8080/footprint -H 'content-type: application/json' -d '{
  "tenantId": "demo", "subject": {"hierarchyType": "HEALTH", "code": "D_EAST"}, "includeAtoms": true
}'
```

Returns the subject, `units` (6 here), `source`, `findings`, and the atoms (`V01` to `V06`).

### `POST /locate`

```bash
curl -s localhost:8080/locate -H 'content-type: application/json' -d '{
  "tenantId": "demo", "code": "V09", "hierarchyTypes": ["HEALTH", "LOGISTICS"]
}'
```

Returns, for each tree, whether the code is there and its path from the root, for example
`NOR > D_WEST > HF_CEDAR > V09` in `HEALTH` and `NOR > R_SOUTH > HUB_3 > V09` in `LOGISTICS`.
`"hierarchyTypes": "all"` is accepted while the tenant has no more hierarchy types than
`TREE_CACHE_MAX_TREES`.

### `POST /translate`

```bash
curl -s localhost:8080/translate -H 'content-type: application/json' -d '{
  "tenantId": "demo",
  "subject": {"hierarchyType": "HEALTH", "code": "HF_BIRCH"},
  "target": {"hierarchyType": "LOGISTICS", "boundaryType": "DISTRIBUTION_HUB"}
}'
```

Returns the target units the subject touches, each with `sharedUnits`, `unitSize`,
`shareOfSubjectInUnit` and `shareOfUnitInSubject`. Here the facility's three villages fall in
three different hubs. Units that could not be placed are counted, not dropped:
`notInTargetTree` and `aboveTargetLevel`.

### `GET /health`

Says whether data comes from the seed files or from HCM, and how many trees are cached.

### Errors

`{"error": {"code": "...", "message": "..."}}` with 401 or 403 when HCM refuses the sign-in,
404 for an unknown tenant, hierarchy type or code, 422 for a request that cannot be answered,
and 502 when HCM fails. HCM's own error text is never passed on or logged.

## Limits and gaps

- Only boundary subjects and shared-code mode exist. Two trees with no leaf code in common
  get `comparable: false`; the H3 modes that would answer them are not built.
- Sharing a code is taken to mean sharing a place. Two trees that reuse a code for different
  places would be compared wrongly; the service cannot detect that without geometry.
- A code that appears twice in one tree keeps its first place; the count is returned as a
  "repeated code" finding.
- Every leaf weighs the same. Weighting by households needs counts, which arrive with the
  records mode.
- Level order comes from the tree, so a level that has no boundaries yet is not known to the
  service, and a "ragged leaf" is judged against the lowest level that has boundaries.
- The whole tree of a hierarchy type is loaded in one call and held in memory. That was
  enough for a tree of about ten thousand nodes; much larger trees are untested.
- The cache is per process. Two copies of the service each load their own trees, and a
  change in the boundary service shows up only after `TREE_CACHE_SECONDS`.
- No rate limiting and no sign-in of its own: put it behind the same gateway as HCM.
