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
| Projects and campaigns as subjects, date overlap, date window | Done |
| Records mode: observed footprint from the read-only database, intended against observed | Done; "observed, not intended" waits for geometry |
| Geometry mode (polygons and points to H3 cells), locate by latitude and longitude | Not built yet |

## Approach

Everything is reduced to a **footprint**: a set of atoms. A boundary node, a project and a
campaign are all **subjects** that resolve to a footprint, so one engine compares any mix of
them, for any number of subjects.

**The common unit is the leaf boundary code where trees share codes, and the H3 cell
otherwise.** The boundary service lets the same boundary code sit in several hierarchy types;
that is the platform's own way of having two trees over the same places, and this service
uses it directly. Where two trees share no code, the cells where their records are located
are the common ground.

Footprint sources, best first; every response names the one it used in `source`:

1. `shared codes`: the node's leaf descendants in its tree.
2. Geometry: polygons turned into H3 cells. Not built yet.
3. `records`: the cells where records filed under the subject's boundary codes are located.
   This is an observed footprint, not a drawn one.

Rules the service follows:

- **Children win.** A node's footprint is the union of its leaf descendants. A node with no
  children counts as a leaf whatever its level, and is reported as a "ragged leaf" finding.
- **Share is directional.** Share of A in B is `|A∩B| / |A|`. Both directions and the shared
  units are returned. Units are counted equally (`weightedBy: units`).
- **Zones, not only pairs.** Each atom gets a signature: the set of subjects covering it.
  Atoms with the same signature form a zone. The pairwise matrix is derived from the zones.
- **Children win for projects too.** A project holds one boundary. A campaign is a set of
  projects, and only its projects with no child project place units. A root project usually
  sits on the whole country, so using it would make every campaign cover everything. What
  the root's boundary holds and no childless project covers is a "gap" finding.
- **Hierarchy type is never guessed.** It is required for a boundary. A project does not
  record the type it was created with, so for a project or campaign the caller names it, or
  the service uses the single type whose tree holds every project boundary at the level the
  project names, and says so (`hierarchyTypeFrom`). With no such type or several, the answer
  is 422 asking for it.
- **Dates are not part of a footprint.** Each zone and each pair carries the number of days
  on which all its dated subjects are active together (both end days counted, UTC). A
  boundary has no dates and is left out of that count. A project with no end date is open:
  the count is then `null` unless another subject or the window closes it.
- **Trees with no leaf code in common are never compared by code**, because "0% overlap"
  would be false. They are compared by records when the tenant has records mode; otherwise
  the answer is `comparable: false` with the reason. Trees that share some codes are
  compared, and each tree reports the share of its leaves the other also has, so "covers
  part of the area" can be told from "codes barely match".
- **Every response names its source** and its atom kind.
- **Records mode reads a summary, never rows:** a count per boundary code per rounded
  coordinate, grouped in SQL. A code's count in a cell is dropped below `RECORDS_MIN_COUNT`
  before anything else is done, so every figure returned is a sum of counts that were each
  safe to show. The same minimum applies to a code's count of records with no usable place. Shares are then weighted by records, not by cells.
- **Intended against observed.** `/footprint` with `"mode": "records"` returns the intended
  footprint (leaf codes) and the observed one (cells) side by side, and the leaf codes that
  were intended and not observed.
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

`seed/demo/` is **made up**. No place, code, project or name in it is real. It is written in
HCM's own response shapes (hierarchy definition search, relationship search, project search),
so the same code path reads it and a live environment. Tenant `demo` has three hierarchy types:

| Hierarchy type | Levels | Leaves |
|---|---|---|
| `HEALTH` | COUNTRY > DISTRICT > HEALTH_FACILITY > VILLAGE | V01 to V12 |
| `LOGISTICS` | COUNTRY > DEPOT_REGION > DISTRIBUTION_HUB > VILLAGE | the same twelve, grouped differently |
| `SCHOOLS` | COUNTRY > SCHOOL_ZONE > CATCHMENT > VILLAGE | five of the twelve, one village of its own, and one catchment with no villages |

A fourth hierarchy type, `WATER` (COUNTRY > WATER_SCHEME > SUPPLY_AREA), shares no code with
the other three. `seed/demo/records.json` is a made-up records summary in the shape the
summary query returns: villages `V01` to `V10` and `V90` have records, `V11` has none, `V12`
has too few to show, and the `WATER` supply areas have records in the same cells as some
villages. The coordinates are in the sea.

Projects in `seed/demo/projects.json`:

| Project ids | What | Dates |
|---|---|---|
| `bn-root` and five below it | Bednet campaign in `HEALTH`; three facilities have a project, `HF_DOVE` has none | 1 to 31 March 2026 |
| `smc-root` and three below it | Malaria prevention campaign in `LOGISTICS`; two of three hubs have a project | 20 March to 10 April 2026 |
| `sch-river` | One project on a school catchment | 1 to 5 May 2026 |
| `open-dove` | One project with no end date | from 25 March 2026 |

### Against a live environment

```bash
HCM_URL=https://<hcm-host> .venv/bin/uvicorn app.main:app --port 8080
```

Each request must then carry the caller's own HCM sign-in as `RequestInfo` (with `authToken`).
The service forwards it to the boundary service and the project service and keeps no login
of its own. It only reads.

For records mode against a live environment, also give a read-only database connection and
say which schema holds each tenant's records. Both stay in the environment:

```bash
DATABASE_URL=postgresql://<database-host>/<database> \
RECORDS_SCHEMAS='{"<tenant>": "<schema>"}' \
HCM_URL=https://<hcm-host> .venv/bin/uvicorn app.main:app --port 8080
```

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
a caller who may not list them is told to name the hierarchy types instead. The same goes
for working out a project's hierarchy type: a caller who may not list the types names one.

Projects are read from the project service with the caller's sign-in on every request and
are never cached, so the project service decides who may see a project.

Records are read with the service's own read-only database connection, not the caller's
sign-in. They are read only for the boundary codes of subjects the caller has just been
allowed to resolve, so a caller HCM refuses a tree gets no records for it. A caller who may
read a tree may see record counts per cell for it, at or above the minimum.

### Settings

All settings come from the environment; `defaults.env` holds the non-secret defaults.

| Name | Meaning |
|---|---|
| `HCM_URL` | Environment address. Empty serves the seed dataset. |
| `HCM_TIMEOUT_SECONDS` | Time allowed for one boundary service call. |
| `SEED_DIR` | Folder of the seed dataset. |
| `BOUNDARY_DEFINITIONS_PATH`, `BOUNDARY_RELATIONSHIPS_PATH`, `BOUNDARY_DEFINITIONS_LIMIT` | The two boundary service calls used. |
| `PROJECT_SEARCH_PATH`, `PROJECT_SEARCH_LIMIT` | The project search, and the most ids sent in one call. |
| `TREE_CACHE_SECONDS`, `TREE_CACHE_MAX_TREES` | How long a loaded tree is kept, and how many. |
| `MAX_SUBJECTS` | Most subjects in one `/compare`. |
| `MAX_CAMPAIGN_PROJECT_IDS` | Most project ids one campaign subject may list. |
| `DATABASE_URL` | Read-only database connection for records mode. Environment only. |
| `RECORDS_SCHEMAS`, `RECORDS_TABLE` | Tenant to database schema, as JSON, and the table read. |
| `RECORDS_CELL_RESOLUTION`, `RECORDS_BIN_DECIMALS` | H3 resolution of the working cell, and the decimals coordinates are rounded to in SQL. The rounding step must be at least three times smaller than a cell edge, or the service does not start. |
| `RECORDS_MIN_COUNT` | A code's count in a cell is dropped below this. |
| `RECORDS_QUERY_TIMEOUT_SECONDS`, `RECORDS_BATCH_CODES`, `RECORDS_MAX_CODES` | Time limit of one summary query, codes per query, and most codes one request may need. |
| `RECORDS_CACHE_SECONDS`, `RECORDS_CACHE_MAX_CODES` | How long a code's summary is kept, and for how many codes. |
| `MAX_ATOMS_RETURNED` | Most atoms listed in one response when `includeAtoms` is set. |
| `PORT` | Port the container listens on. |

## Calls

Every `POST` body takes `tenantId` and, against a live environment, `RequestInfo`.
A subject is one of:

| Kind | Fields |
|---|---|
| `boundary` (the default) | `hierarchyType`, `code` |
| `project` | `projectId`, optional `hierarchyType` |
| `campaign` | `rootProjectId` (taken with its descendants) or `projectIds`, optional `hierarchyType` |

Each takes an optional `label`; labels must differ within one request.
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

Any number of subjects from two up to `MAX_SUBJECTS`, of any mix of kinds and hierarchy types.

Two campaigns created in different trees, with a date window:

```bash
curl -s localhost:8080/compare -H 'content-type: application/json' -d '{
  "tenantId": "demo",
  "subjects": [
    {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH", "label": "bednets"},
    {"kind": "campaign", "rootProjectId": "smc-root", "hierarchyType": "LOGISTICS", "label": "malaria"}
  ],
  "window": {"from": "2026-03-01", "to": "2026-04-30"}
}'
```

The parts of the answer that are new for dated subjects:

```json
{
  "zones": [
    {"subjects": ["bednets", "malaria"], "units": 7, "datedSubjects": 2, "overlapDays": 12,
     "overlapFrom": "2026-03-20", "overlapTo": "2026-03-31"},
    {"subjects": ["bednets"], "units": 2, "datedSubjects": 1, "overlapDays": 31,
     "overlapFrom": "2026-03-01", "overlapTo": "2026-03-31"}
  ],
  "matrix": [
    {"a": "bednets", "b": "malaria", "sharedUnits": 7, "shareOfAInB": 0.7778,
     "shareOfBInA": 1.0, "onlyInA": 2, "onlyInB": 0, "datedSubjects": 2, "overlapDays": 12,
     "overlapFrom": "2026-03-20", "overlapTo": "2026-03-31"}
  ],
  "findings": [
    {"kind": "gap", "count": 3, "subject": "bednets",
     "message": "units inside the root project's boundary that no project without children covers"},
    {"kind": "gap", "count": 5, "subject": "malaria",
     "message": "units inside the root project's boundary that no project without children covers"}
  ],
  "window": {"from": "2026-03-01", "to": "2026-04-30"},
  "outsideWindow": []
}
```

With a `window`, a dated subject that is not active on any of its days is left out and named
in `outsideWindow`, and overlap days are counted inside the window only. Boundaries stay in.
Each subject in the answer also carries `activeFrom`, `activeTo`, `projects`,
`projectsPlacingUnits` and `hierarchyTypeFrom`.

#### By records

`mode` is `auto` (the default), `shared codes` or `records`. `auto` uses shared codes when
the trees share leaf codes, and records when they share none and the tenant has records.

```bash
curl -s localhost:8080/compare -H 'content-type: application/json' -d '{
  "tenantId": "demo",
  "subjects": [
    {"hierarchyType": "HEALTH", "code": "HF_ALDER", "label": "facility"},
    {"hierarchyType": "WATER", "code": "SCHEME_A", "label": "scheme"}
  ]
}'
```

```json
{
  "source": "records", "atomKind": "H3 cell", "weightedBy": "records",
  "cellResolution": 8, "minimumCount": 5, "comparable": true,
  "zones": [
    {"subjects": ["facility", "scheme"], "units": 2, "records": {"facility": 40, "scheme": 16}},
    {"subjects": ["facility"], "units": 1, "records": {"facility": 20}},
    {"subjects": ["scheme"], "units": 1, "records": {"scheme": 5}}
  ],
  "matrix": [
    {"a": "facility", "b": "scheme", "sharedUnits": 2, "shareOfAInB": 0.6667,
     "shareOfBInA": 0.7619, "onlyInA": 1, "onlyInB": 1,
     "sharedRecordsOfA": 40, "sharedRecordsOfB": 16}
  ]
}
```

Here `units` are cells, and the shares are of records: two thirds of the facility's records
are in cells where the scheme also has records. Each subject also carries `intendedUnits`
(its leaf codes), `intendedUnitsObserved` and `records`.

### `POST /footprint`

```bash
curl -s localhost:8080/footprint -H 'content-type: application/json' -d '{
  "tenantId": "demo", "subject": {"hierarchyType": "HEALTH", "code": "D_EAST"}, "includeAtoms": true
}'
```

Returns the subject, `units` (6 here), `source`, `findings`, and the atoms (`V01` to `V06`).

With `"mode": "records"` it returns intended and observed together. For `HF_DOVE` in the seed
data:

```json
{
  "source": "records", "atomKind": "H3 cell", "units": 1,
  "intended": {"source": "shared codes", "atomKind": "leaf code", "units": 3},
  "observed": {"source": "records", "atomKind": "H3 cell", "units": 1, "records": 20},
  "intendedNotObserved": {"atomKind": "leaf code", "units": 2},
  "observedNotIntended": null,
  "findings": [
    {"kind": "intended, not observed", "count": 2, "subject": "HEALTH:HF_DOVE",
     "message": "boundary codes with no cell at the minimum count"},
    {"kind": "cells below minimum", "count": 2, "subject": "HEALTH:HF_DOVE",
     "message": "cells left out because a code had too few records there"}
  ]
}
```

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
502 when HCM or the records database fails, and 504 when the records query runs out of time.
HCM's and the database's own error text is never passed on or logged.

## Limits and gaps

- Geometry mode is not built. Two trees with no leaf code in common are compared by records
  where the tenant has them, and get `comparable: false` otherwise.
- "Observed, not intended" is always `null`. Records are read only for the subject's own
  boundary codes, so nothing observed can fall outside what was intended until boundaries
  have geometry to compare the cells against.
- An observed footprint shows where records were filed, not where the boundary is. An area
  nobody has registered in yet has no cells, and two subjects overlap only where both have
  records.
- Records are whatever the table holds for a boundary code: every campaign and every year
  together. They are not filtered by project or by date.
- A coordinate is rounded before it is mapped to a cell, so a record near a cell edge can be
  counted in the neighbouring cell. The rounding step is kept at least three times smaller
  than a cell edge.
- Records mode reads at most `RECORDS_MAX_CODES` boundary codes in one request. On the
  sandbox, five leaf codes holding about 83,000 records took about 7 seconds the first time
  and under a second once the database had them in memory. Larger areas have not been timed.
- `/translate` works by shared codes only.
- The project search has been tested against a stand-in and the seed data, not yet against a
  live environment. Whether it returns descendants flat or nested, both are read.
- A campaign's dates are the earliest start and latest end of its childless projects. When
  they differ the answer carries a "dates differ" finding, but one period is still used.
- A project placed above the lowest level counts every leaf under its boundary, whether or
  not work is planned in each.
- Working out a project's hierarchy type loads every tree of the tenant the caller can read,
  up to `TREE_CACHE_MAX_TREES`; beyond that the type must be named.
- Sharing a code is taken to mean sharing a place. Two trees that reuse a code for different
  places would be compared wrongly; the service cannot detect that without geometry.
- A code that appears twice in one tree keeps its first place; the count is returned as a
  "repeated code" finding.
- In shared-code mode every leaf weighs the same. Record counts are used as weights only in
  records mode.
- Level order comes from the tree, so a level that has no boundaries yet is not known to the
  service, and a "ragged leaf" is judged against the lowest level that has boundaries.
- The whole tree of a hierarchy type is loaded in one call and held in memory. That was
  enough for a tree of about ten thousand nodes; much larger trees are untested.
- The cache is per process. Two copies of the service each load their own trees, and a
  change in the boundary service shows up only after `TREE_CACHE_SECONDS`.
- No rate limiting and no sign-in of its own: put it behind the same gateway as HCM.
