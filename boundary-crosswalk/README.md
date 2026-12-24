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
| Records mode: observed footprint from the read-only database, intended against observed | Done |
| A project's or campaign's own tasks as its observed footprint; "observed, not intended" by code | Done |
| Geometry mode: `/footprint`, `/compare` and `/translate` by the boundaries' own polygons and points, on seed data only | Done |
| Match the same villages across two or more trees by the overlap of their shapes, with distances, bands and a summary, `/match`, on seed data only | Done |
| Locate by latitude and longitude; "observed, not intended" by cell, on seed data only | Done |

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
2. `geometry`: the boundaries' own polygons and points turned into H3 cells. This is the
   intended footprint by position. See "Geometry mode".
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
  would be false. They are compared by geometry when it places every subject, else by
  records when the tenant has records mode; otherwise the answer is `comparable: false`
  with the reason. Trees that share some codes are
  compared, and each tree reports the share of its leaves the other also has, so "covers
  part of the area" can be told from "codes barely match".
- **Every response names its source** and its atom kind.
- **Records mode reads a summary, never rows:** a count per boundary code per rounded
  coordinate, grouped in SQL. A code's count in a cell is dropped below `RECORDS_MIN_COUNT`
  before anything else is done, so every figure returned is a sum of counts that were each
  safe to show. The same minimum applies to a code's count of records with no usable place.
  Shares are then weighted by records, not by cells.
- **What a record is.** The table read is the address table, and an address is not a
  household: it holds the addresses of delivery tasks, of individuals and of households
  together. On the sandbox tenant looked at, about 79% were delivery task addresses, 16%
  individuals and 5% households. `"recordsKind": "all"` (the default) counts every address
  filed under a code; `"households"` counts only addresses of households that have not been
  deleted, and is the one to use for shares weighted by households (`weightedBy` then says
  `households`). The two are released together: a household count is also withheld where
  the other records in the cell are fewer than the minimum, so one answer subtracted from
  the other never shows a few records.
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

With `HCM_URL` set, the seed dataset is normally out of reach: every tenant is asked of HCM.
`SEED_WITH_HCM=true` keeps it available beside the real tenants, for showing the service
where it is deployed:

- A tenant that has a folder in `SEED_DIR` is answered from the seed files, and HCM is never
  asked about it. That includes its made-up records, tasks and geometry.
- **The seed tenant needs no sign-in.** It holds nothing real, so there is nothing to
  protect. No other tenant's access rule changes: a request for any other tenant without a
  sign-in is refused exactly as before, and a test holds that.
- Every answer about a seed tenant starts with `"dataIs": "made up: seed data for
  demonstration, no real place, project, person or count"`. The same marker is there when the
  service runs on seed data alone.
- A seed tenant's id takes precedence: do not give a seed folder the id of a real tenant.

### Deploying where few settings can be passed

Some places pass a service only a handful of values at run time. For those, settings can be
put in a `deploy.env` beside the Dockerfile before the image is built. It is read after
`defaults.env` and before the environment, is copied into the image only when present, and is
git-ignored: it describes one environment and must never be committed. `deploy.env.example`
shows the shape. A setting name it does not know stops the service at start.

Records mode is off unless `RECORDS_ENABLED=true`. The seed dataset has made-up records, so
the local demo of records mode is `RECORDS_ENABLED=true .venv/bin/uvicorn app.main:app`.

### Tenants that are an imported copy

Some environments hold a tenant's data only as an imported copy in the database: HCM's
boundary service and household search refuse every sign-in for it. For such tenants, named
in `DATABASE_TENANTS`, this service reads:

- the tree from the boundary relationship table, by tenant and hierarchy type;
- records from the tenant's own schema.

```bash
HCM_URL=https://<hcm-host> \
DATABASE_URL=postgresql://<database-host>/<database> \
DATABASE_TENANTS='{"<tenant>": "<schema>"}' \
ACCESS_HOME_TENANT=<tenant HCM serves> \
RECORDS_ENABLED=true .venv/bin/uvicorn app.main:app --port 8080
```

What gates it: HCM cannot say who may see a tenant it does not serve, so every request for a
copied tenant, for a tree or for records, first makes one household search with the caller's
own sign-in against `ACCESS_HOME_TENANT`. A caller HCM refuses there is refused here with 403.
This is a stand-in for a real check, not an equal of one: it asks "may this person read
households in the home tenant", not "may they see this copy". Name a tenant in
`DATABASE_TENANTS` only if everyone who passes that check may see it. The service does not
start with copied tenants unless `HCM_URL`, `DATABASE_URL` and `ACCESS_HOME_TENANT` are all
set. Projects of a copied tenant are read from its project tables, behind the same check, so
naming a tenant in `DATABASE_TENANTS` shows its trees, its projects and its record counts to
everyone who passes that check.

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

Records are read with the service's own read-only database connection, so they have their
own check. Before any records query, on every request, the service makes one household
search (limit 1) with the caller's own sign-in. If HCM refuses it, the answer is 403. Roles
named in `RequestInfo` are not looked at, because they come from the caller. Verified on the
sandbox, with the exact call the service makes (an empty `Household` search body, limit 1):
administrator and distributor pass, health facility supervisor and a made-up token are
refused. The same caller is still served everything that needs no records.

### Settings

All settings come from the environment; `defaults.env` holds the non-secret defaults.

| Name | Meaning |
|---|---|
| `HCM_URL` | Environment address. Empty serves the seed dataset. |
| `HCM_TIMEOUT_SECONDS` | Time allowed for one boundary service call. |
| `SEED_DIR` | Folder of the seed dataset. |
| `SEED_DIR_EXTRA` | A second folder of made-up tenants, served beside those of `SEED_DIR` with the same made-up marker (`seed-villages`: the tenants `villages` and `three-maps` that `/match` is shown with). Empty serves `SEED_DIR` alone. |
| `SEED_WITH_HCM` | Keeps seed tenants available, unsigned and marked as made up, when `HCM_URL` is set. Off by default. |
| `BOUNDARY_DEFINITIONS_PATH`, `BOUNDARY_RELATIONSHIPS_PATH`, `BOUNDARY_DEFINITIONS_LIMIT` | The two boundary service calls used. |
| `MATCH_SAME_FROM`, `MATCH_REVIEW_FROM` | Confidence from which a pair is labelled `same` (0.8) and `close` (0.5). Labels only: no pair is held back for its score. |
| `MATCH_MAX_SIDES`, `MATCH_MAX_CODES` | The most sides one `/match` request may name (6), and the most boundaries a side may name in `codes` (50). |
| `MATCH_CELLS`, `MATCH_PICTURE_WIDTH` | About how many cells a pair of shapes is laid on, and the width of a returned picture. |
| `MATCH_LAYOUT_MAX_PLACES` | The most places `includeLayout` lays out for a page to draw (300). Over it the answer says so and holds no layout. |
| `MATCH_MAX_PAIRS`, `MATCH_TIMEOUT_SECONDS` | Bounds on one `/match` request, over all its sides together: the most pairs of places compared (10000), and the seconds the comparing may take (30). Over either, the request is refused whole. |
| `MATCH_CELLS_HELD` | The most cells kept in memory at once while matching (200000, about 20 MB). Lower costs time and never changes an answer. |
| `PROJECT_SEARCH_PATH`, `PROJECT_SEARCH_LIMIT` | The project search, and the most ids sent in one call. |
| `TREE_CACHE_SECONDS`, `TREE_CACHE_MAX_TREES` | How long a loaded tree is kept, and how many. |
| `MAX_SUBJECTS` | Most subjects in one `/compare`. |
| `MAX_CAMPAIGN_PROJECT_IDS` | Most project ids one campaign subject may list. |
| `MAX_CAMPAIGN_PROJECTS` | Most projects accepted from one root project and its descendants. |
| `RECORDS_ENABLED`, `HOUSEHOLD_SEARCH_PATH` | Switch for records mode (off by default), and the household search used to check the caller. |
| `DATABASE_URL` | Read-only database connection. Environment only. |
| `DATABASE_TENANTS`, `ACCESS_HOME_TENANT` | Tenants that are an imported copy, as JSON from tenant to schema, and the tenant HCM serves that callers are checked against. |
| `BOUNDARY_SCHEMA`, `BOUNDARY_TABLE`, `BOUNDARY_ENTITY_TABLE`, `RECORDS_TABLE`, `HOUSEHOLD_TABLE`, `PROJECT_TABLE`, `PROJECT_ADDRESS_TABLE`, `TASK_TABLE` | The tables read. |
| `TASK_DATE_COLUMN` | The task column that says when a task was done: `clientcreatedtime` (the default), `actualstartdate`, `createdtime` or `plannedstartdate`. |
| `RECORDS_CELL_RESOLUTION`, `RECORDS_BIN_DECIMALS` | H3 resolution of the working cell, and the decimals coordinates are rounded to in SQL. The rounding step must be at least three times smaller than a cell edge, or the service does not start. |
| `RECORDS_MIN_COUNT` | A code's count in a cell is dropped below this. |
| `RECORDS_QUERY_TIMEOUT_SECONDS`, `RECORDS_TOTAL_TIMEOUT_SECONDS` | Time limit of one query, and of all the queries of one read or one look-through together. The second is the real guard on the size of a request. |
| `RECORDS_BATCH_CODES`, `RECORDS_MAX_CODES` | Codes per summary query, and a loose cap on the codes one request may need. |
| `RECORDS_MAX_SCAN_CODES`, `RECORDS_SCAN_BATCH_CODES` | For translating by records: most target codes looked through, and codes per query. |
| `RECORDS_CACHE_SECONDS`, `RECORDS_CACHE_MAX_CODES` | How long a code's summary is kept, and for how many codes. |
| `BOUNDARY_SEARCH_PATH`, `GEOMETRY_BATCH_CODES` | The boundary entity search that returns geometry, and codes per call. |
| `GEOMETRY_CELL_RESOLUTION` | H3 resolution of cells built from geometry. The same as the records resolution by default, so the two can be compared cell for cell. |
| `GEOMETRY_SAMPLE_CODES` | In `auto`, how many leaves of each subject are looked at before the geometry of all is fetched. |
| `GEOMETRY_MIN_COVERAGE` | Share of a subject's leaves that must have usable geometry for it to be placed by geometry. |
| `GEOMETRY_MAX_LEAVES`, `GEOMETRY_MAX_CELLS`, `GEOMETRY_MAX_VERTICES` | Most boundaries one request may need geometry for, most cells one subject may produce, most positions one boundary's polygons may have. Over any of them the answer is 422. |
| `GEOMETRY_CACHE_MAX_CODES` | For how many codes geometry is kept; the time limit is `TREE_CACHE_SECONDS`. |
| `MAX_ATOMS_RETURNED` | Most atoms listed in one response when `includeAtoms` is set. |
| `SIGNIN_ENABLED`, `HCM_SIGNIN_PATH`, `HCM_CLIENT_ID`, `HCM_USER_TYPE` | The sign-in pass-through for the page: off by default; the token endpoint, client id and user type sent to HCM. |
| `SIGNIN_ATTEMPTS_PER_USER`, `SIGNIN_ATTEMPTS_PER_ADDRESS`, `SIGNIN_ATTEMPTS_TOTAL`, `SIGNIN_WINDOW_SECONDS`, `SIGNIN_PROXY_HOPS` | Limits on sign-in attempts, and how many proxies in front of the service add the caller's address. |
| `SUGGEST_MIN_LEAVES`, `SUGGEST_MAX_LEAVES` | The size of the area suggested for the page's real example. |
| `BROWSE_PAGE_MAX` | Most children of one node returned by one `/browse` call. |
| `PORT` | Port the container listens on. |

## Geometry mode

`"mode": "geometry"` places a subject by the geometry its boundaries carry: a unit's footprint
is the set of H3 cells built from it. It is the intended footprint by position, and needs no
records.

**It has run on seed data only.** No tenant of the sandbox has geometry: every boundary there
has `geometry: null`. The reading is written against the boundary service's model (a GeoJSON
Point or Polygon) and is deliberately tolerant, but no filled value from a live service has
been seen.

The rules:

- **Children win.** A node's footprint is the union of its leaf descendants' cells. A node's
  own polygon is used only when no descendant has geometry (finding "own geometry").
- **Gap and spill, never a union.** When the subject has its own polygon and its descendants
  have geometry too, the difference is reported: "gap" is cells in its polygon that no
  descendant covers, "spill" is descendants' cells outside its polygon. This is checked for
  the subject itself, not for every level between it and its leaves, and for boundary and
  single-project subjects, not campaigns.
- **A cell belongs to a polygon when its centre is inside it.** Holes are left out; a
  MultiPolygon is the union of its parts.
- **A Point** is the single cell that holds it ("point only"). With `pointRadiusMetres` in
  the request it is the cells whose centre is within that distance ("point with radius"),
  and the response repeats the radius.
- **A polygon too small to hold any cell centre** is the cell its middle falls in
  ("centroid cell").
- **Overlapping siblings both keep a cell.** "sibling overlap" counts the cells claimed by
  more than one leaf of the subject. No winner is picked.
- **Leaves without geometry** are left out, with a "no geometry" finding, and
  `geometryCoverage` says what share of the leaves had it. Below `GEOMETRY_MIN_COVERAGE`
  the subject is "not placed by geometry": no cells are returned for it.
- **Geometry that cannot be read is a finding, not an error:** a ring that is not closed or
  has fewer than four positions, coordinates out of range, a type other than Point, Polygon
  or MultiPolygon. That boundary counts as having none ("geometry not read", with the
  reason). Geometry given as a JSON string is read like an object. GeoJSON order is
  longitude, latitude.
- **Every response names** `source: geometry`, `atomKind: H3 cell`, `cellResolution` and
  `weightedBy: cells`.

Access: the boundary search that returns geometry answers any caller, including one HCM
does not let read the tree (verified on the sandbox with a made-up token). So it is never
treated as a check. Geometry is read, and a cached copy served, only for boundaries of a
tree whose own check this caller has just passed in the same request.

Seed example. `HF_ALDER` has three villages with polygons and a polygon of its own that
reaches further south and stops short of the third village:

```bash
curl -s localhost:8080/footprint -H 'content-type: application/json' -d '{
  "tenantId": "demo", "subject": {"hierarchyType": "HEALTH", "code": "HF_ALDER"}, "mode": "geometry"
}'
```

```json
{
  "source": "geometry", "atomKind": "H3 cell", "weightedBy": "cells", "cellResolution": 8,
  "units": 21, "placedByGeometry": true, "geometryCoverage": 1.0,
  "findings": [
    {"kind": "gap", "count": 13, "subject": "HEALTH:HF_ALDER",
     "message": "cells in the boundary's own polygon that no descendant covers"},
    {"kind": "spill", "count": 9, "subject": "HEALTH:HF_ALDER",
     "message": "cells of descendants outside the boundary's own polygon"}
  ]
}
```

`seed/demo/boundaries.json` is made up, in the boundary service's response shape, with
coordinates in the sea. It has a case for each rule: plain polygons for most villages, one
given as text, one ring that is not closed, a hole, a MultiPolygon, a tiny polygon, a point,
two villages that overlap, one village with `geometry: null`, the facility polygon above, and
polygons for the `WATER` tree that cut across the villages.

### Comparing and translating by geometry

`/compare` by geometry gives zones and the pairwise matrix over cells; shares are by cell
count. Two trees that share no code are compared with no records at all:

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
  "source": "geometry", "atomKind": "H3 cell", "weightedBy": "cells", "cellResolution": 8,
  "comparable": true,
  "zones": [
    {"subjects": ["facility"], "units": 16},
    {"subjects": ["scheme"], "units": 8},
    {"subjects": ["facility", "scheme"], "units": 5}
  ],
  "matrix": [
    {"a": "facility", "b": "scheme", "sharedUnits": 5, "shareOfAInB": 0.2381,
     "shareOfBInA": 0.3846, "onlyInA": 16, "onlyInB": 8}
  ]
}
```

`/translate` by geometry restates the subject's cells in the target tree's units. A cell
that several target units contain is split equally among them, so the shares add up to at
most 1; `placedShare` and `unplaced` say how much of the subject no target unit contains.
The overlap reading is returned beside it (`cellsInCommon`, `overlapShareOfSubject`,
`overlapShareOfUnit`). The same request as above with `"target": {"hierarchyType": "WATER",
"boundaryType": "WATER_SCHEME"}` gives `SCHEME_A` a share of 0.2381, and 0.7619 unplaced.

Translating needs the geometry of the target tree's leaves, so it is bounded: a target with
more than `GEOMETRY_MAX_LEAVES` leaves gets 422 unless `target.within` names a node of it to
look within.

In `auto`, geometry is tried before records, but cheaply: `GEOMETRY_SAMPLE_CODES` leaves of
each subject (20 by default) are looked at first, spread evenly over its codes in sorted
order, and the geometry of the rest is fetched only if at least one of them has any. Where no boundary has geometry this costs one small call per subject.
The sample can miss geometry that only a few leaves have; ask for `"mode": "geometry"` to
skip it.

### Matching the same villages across two or more trees

`/match` measures how far places of different trees are the same place, by their drawn
shapes. It refuses nothing for a low score: every pair it scores is returned with its
figures, and the reader decides.

**Sides.** `sides` lists 2 to `MATCH_MAX_SIDES` (6) sides. The first is the reference, and
each other side is paired against it. A side is one of:

- a tree: `{"hierarchyType": "ADMIN"}` compares its leaves, `boundaryType` another level,
  `within` only what is below one node;
- named boundaries: `{"hierarchyType": "ADMIN", "codes": ["A01", "A02"]}`, up to
  `MATCH_MAX_CODES` (50). Two sides may name the same tree when both give `codes`, so two
  places of one tree can be measured against each other.

**Which pairs are scored.** For trees, a pair is scored only when the two sizes and positions
allow an overlap worth having: boxes that meet, and the smaller at least 0.9 x
`MATCH_REVIEW_FROM` (45%) of the larger. Every scored pair that overlaps at all is returned.
For sides that both give `codes`, every pair is scored and returned, including those that do
not overlap (confidence 0).

**What a pair holds** (`pairs`, one list for all sides):

| Field | Meaning |
|---|---|
| `side`, `hierarchyType` | Which other side the partner is on (its position in `sides`, from 0). |
| `confidence` | Both shapes are laid on one H3 grid; the cells in both divided by the cells in either. 1 is the same shape, 0 no overlap. `cellsInBoth`, `cellsInEither` and `cellResolution` are the counts. |
| `shareOfFirstInSecond`, `shareOfSecondInFirst` | How much of each lies inside the other. They differ: a half of a village is wholly inside it (1.0) while holding half of it (0.5). |
| `distanceMetres` | Between the two centres, along the great circle. A centre is the middle of the drawn parts, each weighed by its size; holes are not taken out. |
| `areaSqKm` | Of each, from the plane narrowed by the latitude: close for a village, rough for a country. |
| `band` | `same` from `MATCH_SAME_FROM` (0.8), `close` from `MATCH_REVIEW_FROM` (0.5), else `weak`. A label, compared before rounding. Nothing is refused or left out for its band. |
| `bestForBoth` | True when each is the other's best and no other pair ties. |
| `basis` | `shape overlap`; `same code` when one boundary is on both sides (confidence 1, not scored); `distance only` when one of the two is drawn as a point, which has a distance and no confidence. |

**Groups.** Each place of the first side with a partner on at least one other side forms a
group with its best partner on each. The group's `confidence` is the cells in all members
divided by the cells in any, on one grid, so it is never above its weakest pair; with it come
the mean and median of the distances between the members. `villages` lists the same best
partners with their `confidence` and `band`, in the form a campaign's
`additionalDetails.integratedCampaign.villages` takes. project-factory merges on every entry
it reads and records each one under 0.8 in the merged campaign's `notes`, so look at the bands
before pasting it.

**One village on one map, two on another** is shown as two `weak` pairs and is not joined:
each half scores about its share of the whole. The seed's `A04` is split into `C04N` and
`C04S` and scores 0.48 with each. If the parts are uneven, the smaller one may fall under the
45% size rule and then appears in no pair.

**Every place is accounted for.** Each entry of `sides` in the answer counts its `places` and
splits them three ways: `inPairs`, `notMeasured` (with the `reason`: no geometry, a polygon
with more positions than `GEOMETRY_MAX_VERTICES`, geometry that cannot be read, a point no
drawn place holds) and `unmatched` (a drawn area that overlaps nothing).

**`measures`** sums the request up: places per side, pairs scored and returned, the count per
band, mean and median confidence and distance, per other side how many places of the first
have a best partner in each band and the median distance of the sure ones, places without a
partner per side, and the groups found on all sides. **`summary`** is a few plain sentences
made from `measures` by fixed wording, with no model and no outside call, so the same request
always reads the same.

```bash
SEED_DIR=seed-villages .venv/bin/uvicorn app.main:app --port 8080
curl -s localhost:8080/match -H 'content-type: application/json' -d '{
  "tenantId": "three-maps",
  "sides": [{"hierarchyType": "ADMIN"}, {"hierarchyType": "HEALTH"}, {"hierarchyType": "CENSUS"}]
}'
```

> Of 6 places on ADMIN, 4 have a partner on HEALTH at 0.8 or above and 1 more between 0.5 and
> 0.8. Partners at 0.5 or above are 0 m apart on the median. Of 6 places on ADMIN, 3 have a
> partner on CENSUS at 0.8 or above. 1 place has only a partner below 0.5. Partners at 0.5 or
> above are 0 m apart on the median. 1 place has no partner on any other map. 4 places are on
> all 3 maps; together they overlap at 0.82 on the median.

Two named places, `{"hierarchyType": "ADMIN", "codes": ["A02"]}` and
`{"hierarchyType": "HEALTH", "codes": ["H02"]}`, give: "A02 and H02 overlap at 0.89 and their
centres are 79 m apart."

**Two sides, the earlier form.** `first` and `second` still work and mean the same as two
`sides`. Their answer keeps what it had, unchanged, beside the new lists: `matches` (pairs
from 0.8, one partner each), `review` (pairs from 0.5 with the reason), `unmatched`,
`withoutShape`, and `villages` holding the matched pairs only.

```bash
curl -s localhost:8080/match -H 'content-type: application/json' -d '{
  "tenantId": "villages", "first": {"hierarchyType": "ADMIN"},
  "second": {"hierarchyType": "HEALTH"}, "includeMatrix": true
}'
```

| Pair in the seed | Confidence | Why |
|---|---|---|
| `A01`, `H01` | 1.0 | the same square |
| `A04`, `H04` | 1.0 | the same area, drawn in two halves |
| `A02`, `H02` | 0.8854 | slightly shifted |
| `A05`, `H05` | 0.859 | one leaves out a hole |
| `A03`, `H03` | 0.6833 | shifted further: `close`, and in `review` |

`includeLayout` adds `layout`: where each place with a geometry lies, as shares of one square
frame that all sides share (x to the east, y to the south, 0 to 1), with a thinned outline.
They are never coordinates, and it is a diagram: holes are left out. The page draws its two
or three maps from it.

`includeMatrix` adds a small picture to each scored pair: 0 neither, 1 only the first, 2 only
the second, 3 both. The grid is chosen per pair, about `MATCH_CELLS` cells, because the
resolution 8 cells used elsewhere are about the size of a village.

Limit: one request compares at most `MATCH_MAX_PAIRS` pairs over all its sides (pairs ruled
out by size or position are not counted) for at most `MATCH_TIMEOUT_SECONDS`. Over either it
is refused with 422 and "name a node in `within`", never answered in part. Memory stays level
however many places are compared: a pair keeps counts, and the cells for a picture or a group
are made again.

**On the page.** The section "Which villages are the same?" shows this call on `three-maps`:
tick the maps to compare with the administrative one. The answer is drawn two ways, with a
switch between them. "On one shared map" puts every map on the same made-up ground (sea,
land, a north arrow): each village's outline in its map's own line, and a house per map in
that map's colour, with the confidence over it. The map is framed on the villages that have a
partner; one with no partner that lies outside that frame is named in a row under the map. "Side by side" shows each map as a column
of houses, a row per village, with a line to each partner that carries the confidence. Below
it "What the numbers mean" explains each figure once, and each village has a card with the
confidence, its label, the two shares and the distance; "Show the working" opens the two
shapes on one grid and the arithmetic. The split village shows as two weak partners, and the
`villages` block is ready to copy. Which maps
it offers is in `seed/demo/examples.json`, not in the page.

**Handing `villages` to project-factory.** `fixtures/match-three-maps-villages.json` is the
`villages` block this call answers for `three-maps` with ADMIN, HEALTH and CENSUS. A test here
fails when the answer no longer equals the file, and project-factory's
`integratedCampaignMatchChain` test merges three campaigns with the same file, so a change on
either side that breaks the handover is caught. The file is never edited by hand; after a
change that is meant to alter it, write it again and run both suites:

```bash
.venv/bin/python -m tests.match_fixture
```

project-factory reads `hierarchyType`, `boundaryCode` and `confidence` of each entry and
drops `band` when it saves the block. Only the best partner per side is in `villages`, so of
a village split in two the other half has no entry: a campaign that covers that half is
refused there as having no similar village.

`seed-villages/` is made up like the rest, and separate so that `demo` stays as it is. It is
served beside `seed/` by default (`SEED_DIR_EXTRA`), so the commands above work without
`SEED_DIR=seed-villages` too. Its
tenant `villages` has two maps, and `three-maps` the same two with a third, `CENSUS`.

Limits of geometry mode:

- Seed data only so far.
- Precision is one cell, about a square kilometre at resolution 8. A boundary's edge is
  drawn along cell edges, and anything smaller than a cell becomes one cell.
- Shares are by area (cells), not by people. A large empty area weighs more than a small
  crowded one.
- For tenants that are an imported copy, geometry is read from the boundary table behind
  the same household check as their tree. On the sandbox that column is empty too.
- Polygons that cross the 180th meridian or a pole have not been tested.

## The page

The service serves one page at `/`, for a campaign planner or a supervisor rather than a
developer. Open `http://localhost:8080/` after starting the service. It is plain HTML, CSS and
JavaScript in `web/`, with no build step and nothing loaded from another host.

The journey it is built for:

1. **See the problem.** The page opens on two maps drawn over the same row of villages.
   Pointing at a unit of either map lights up its villages and the units of the other map
   that share them.
2. **Take the tour.** "Show me" runs four worked examples on the made-up tenant, one step at
   a time: two areas that share villages, three campaigns with dates, two maps with no names
   in common compared by shape, and a campaign's plan against where its work was recorded.
   Each step shows the question, the answer and what it means for a planner. The steps come
   from `seed/<tenant>/examples.json`; none is written into the page.
3. **Ask your own question.** Choose areas by drilling down a map or from the list of
   campaigns, then ask one of four questions: do these overlap, what is this called in
   another map, where did this campaign really work, where is this place in each map.

Every answer reads as one sentence first, then as evidence: zones with a bar each, shares in
both directions as sentences, a timeline and a delivery reading for campaigns, a diagram of
cells when the answer is in cells, and notes with why they matter. Beside it, "How was this
answered?" shows which of the three sources was used and why, what was counted, and how many
cells were hidden for being below the minimum. "Use this in your own service" shows the call
behind the answer.

Things the page holds to:

- Each chosen area has one colour and one pattern wherever it appears, so colour is never
  the only signal. Everything works from the keyboard and without the diagrams.
- Made-up data is labelled as made up on every screen.
- The page may run only its own scripts and styles and cannot be framed (a content security
  policy sent with it). It puts text on screen as text, never as markup.
- The wording of every sentence lives in `web/logic.js`, which has no access to the page and
  is tested with `npm test` (node's built-in test runner; there are no dependencies).

**Real data on the page.** Where sign-in is switched on, "Sign in to real data" opens real
tenants, and the tenant can then be switched in the header. The sign-in lives in the page's
memory only: not in the address, not in storage, never logged. Reloading signs out, and the
page says so. On real data the banner reads "Real data. Counts only".

For a tenant that is an imported copy, the page explains before the first request that its
maps share no names and have no shapes, so answers come from where records were filed and
can take up to a minute, and it offers all records or households only. While waiting it
counts the seconds. It also offers one worked example, "One facility, two levels": the
service picks a facility-sized area (`POST /suggest`, behind the same checks) and the page
restates it in the other map at a fine level, where the result is flat and the page says the
level is too fine, and then one level up, where a few units hold most of it. The words of
that example are in the seed file; the areas are picked when it runs, so no real code or
figure is committed.

Its limits: display names exist only for the made-up tenant, so real tenants show codes;
Roboto is used only where the visitor's machine already has it; and looking a place up by
latitude and longitude has no control on the page.

### Signing in

The right design for a real deployment is to let the HCM gateway accept this page's origin,
so that the browser signs in to HCM itself and no password ever passes through this service.
HCM refuses requests from another origin, so where that has not been set up the page cannot
call HCM's token endpoint directly. For that case only, the service has a pass-through,
`POST /signin`, off unless `SIGNIN_ENABLED=true`. It is a fallback, and it is held to this:

- It forwards only to the token endpoint of the HCM in `HCM_URL`. Nothing in a request can
  choose where it goes.
- It returns the token, its lifetime, and the user's name, roles and tenant. Nothing else
  from HCM's answer: no refresh token, no contact details.
- It keeps nothing, and never logs or repeats the username, the password or the token. Its
  errors are its own words, never HCM's, which can repeat the username.
- Attempts are limited per username, per caller address and overall
  (`SIGNIN_ATTEMPTS_PER_USER`, `SIGNIN_ATTEMPTS_PER_ADDRESS`, `SIGNIN_ATTEMPTS_TOTAL` in
  `SIGNIN_WINDOW_SECONDS`). The limit per username is the one that holds. The caller's
  address is read from `X-Forwarded-For` only for the number of proxies set in
  `SIGNIN_PROXY_HOPS`; anything further left in that header is what the caller chose to
  send. A side effect: five wrong guesses lock a username out of this page for the window.
- It accepts JSON only, and only from this service's own page, and its answer is never cached.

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

`mode` is `auto` (the default), `shared codes`, `geometry` or `records`. `auto` takes the
best source that can answer: shared codes when the trees share leaf codes; otherwise geometry
when it places every subject; otherwise records when the tenant has them; otherwise
`comparable: false` with the reason. To be sure of records, ask for `"mode": "records"`.

```bash
curl -s localhost:8080/compare -H 'content-type: application/json' -d '{
  "tenantId": "demo",
  "subjects": [
    {"hierarchyType": "HEALTH", "code": "HF_ALDER", "label": "facility"},
    {"hierarchyType": "WATER", "code": "SCHEME_A", "label": "scheme"}
  ],
  "mode": "records"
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

#### By a campaign's own tasks

`"recordsKind": "tasks"` places a project or campaign by its own delivery tasks instead of by
everything filed under its boundary codes. A task record is one visit a field worker
recorded against a project (a delivery to a household or person), with the address it was
done at. So this is **one campaign's own work**, and it can be limited to dates.

```bash
curl -s localhost:8080/footprint -H 'content-type: application/json' -d '{
  "tenantId": "demo",
  "subject": {"kind": "campaign", "rootProjectId": "bn-root", "hierarchyType": "HEALTH"},
  "mode": "records", "recordsKind": "tasks",
  "window": {"from": "2026-03-01", "to": "2026-03-31"}
}'
```

```json
{
  "source": "project tasks", "atomKind": "H3 cell", "weightedBy": "tasks",
  "countsAre": "rounded down to a multiple of 5",
  "intended": {"source": "shared codes", "atomKind": "leaf code", "units": 9},
  "observed": {"source": "project tasks", "atomKind": "H3 cell", "units": 5, "records": 30},
  "intendedNotObserved": {"atomKind": "leaf code", "units": 4},
  "observedNotIntended": {"atomKind": "leaf code", "units": 1, "records": 5}
}
```

- Tasks are read for **every project of the subject**, not only the childless ones. On the
  sandbox, tasks were filed on the projects one level above the lowest (health facility and
  distribution hub); the lowest projects had none.
- The task's address is joined on its id; deleted tasks are skipped; the summary has the same
  shape, the same minimum count and the same gate as the other record kinds.
- `window` filters on the day the task was done, read from `TASK_DATE_COLUMN`. The default
  is the time the worker recorded the task (`clientcreatedtime`), because on the sandbox the
  actual start date was never filled in. Set `TASK_DATE_COLUMN=actualstartdate` where it is.
- **Task counts are rounded down** to a multiple of the minimum, after the minimum is
  applied, and the response says so in `countsAre`. A caller chooses the projects and the
  dates, so without this two answers a day apart, or for two overlapping sets of projects,
  could be subtracted to give a count of a few tasks. With it, subtracting two answers
  cannot give a count below the minimum. A change between two answers can still show that
  something was filed in a cell in that period (see "Limits and gaps"). Shares computed
  from task counts are slightly coarser for it.
- **Observed, not intended, by cell.** Where the subject's boundaries also carry geometry,
  `/footprint` in records or tasks mode adds `intendedByGeometry`,
  `observedNotIntendedByCell` (the observed cells outside the intended geometry, with their
  counts) and `intendedNotObservedByCell`. The counts are the ones already released, so the
  minimum, the joint release of household counts and the rounding of task counts all apply.
  It needs the two cell resolutions to be the same; otherwise the response says it cannot be
  compared. This works for every record kind, not only tasks.
- **Observed, not intended** is answered by code: tasks whose boundary code is outside the
  boundary of the project they belong to, counted per code, with the minimum applied.
- The same kind works in `/compare` (each project or campaign by its own tasks) and in
  `/translate` (the subject by its tasks, the target tree's units by their address records).
  A boundary subject has no tasks and is refused with 422.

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

By position, give `latitude` and `longitude` instead of `code`:

```bash
curl -s localhost:8080/locate -H 'content-type: application/json' -d '{
  "tenantId": "demo", "latitude": 1.991, "longitude": 1.994,
  "hierarchyTypes": ["HEALTH", "LOGISTICS", "WATER"]
}'
```

Returns the path in each tree, here `NOR > D_EAST > HF_ALDER > V01` in `HEALTH` and
`NOR > R_NORTH > HUB_1 > V01` in `LOGISTICS`, with `matchedBy: inside its polygon`, and
`found: false` for `WATER`, whose supply areas do not reach that spot.

- Cells only narrow the search: a leaf is looked at when its cells include the position's
  cell or a neighbour. The decision is an exact point-in-polygon test, so a position near a
  cell edge is placed in the right boundary. A position on an edge counts as inside; a hole
  is outside.
- A boundary with no extent (a point, or a polygon too small to hold a cell centre) can only
  be matched by sharing the cell, and `matchedBy` says so.
- Where boundaries overlap, the first by code is returned and the others are named in
  `alsoIn`. No winner is picked.
- The position is used and forgotten: it is not logged, not kept, and not repeated in the
  answer or in any error.
- It needs the geometry of every leaf searched, so it is bounded: a tree with more than
  `GEOMETRY_MAX_LEAVES` leaves gets 422 unless `within` names a node of it to search within,
  as `"within": {"HEALTH": "D_EAST"}`.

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

With `"mode": "records"`, or in `auto` when the trees share no code and geometry cannot
answer, `/translate` works by records (`recordsKind` as for `/compare`). It first looks through the target tree's leaf codes for those with records
inside the box around the subject's cells, without reading counts, then reads the whole of
each target unit those codes belong to.

The shares are a **split** (`sharesAre` says so). Each cell of the subject is divided among
the target units that have records in it, in proportion to their own counts there:

    share of subject in unit u = sum over cells c of subject_c * u_c / (all target units in c)
                                 divided by the subject's records in all its cells

So the shares over the target units add up to at most 1. The rest is `unplaced`: the
subject's cells where no target unit has records at or above the minimum. The plain overlap
reading is returned beside it under its own names (`cellsInCommon`, `overlapShareOfSubject`,
`overlapShareOfUnit`, `recordsInCommonCells`); those count a cell in full for every unit in
it and can add up to far more than 1.

In the seed data, `HF_ALDER` has 20 records in each of three cells. One cell holds only
`SCHEME_A`; one holds `SCHEME_A` (7 records) and `SCHEME_B` (14) and is split 1 to 2; one
holds no scheme:

```json
{
  "sharesAre": "split: each cell of the subject is divided among the target units in it",
  "units": [
    {"code": "SCHEME_A", "shareOfSubjectInUnit": 0.4444, "subjectRecordsSplitToUnit": 26.7,
     "cellsInCommon": 2, "unitCells": 3, "overlapShareOfSubject": 0.6667,
     "overlapShareOfUnit": 0.7619, "recordsInCommonCells": {"subject": 40, "unit": 16}},
    {"code": "SCHEME_B", "shareOfSubjectInUnit": 0.2222, "subjectRecordsSplitToUnit": 13.3,
     "cellsInCommon": 1, "unitCells": 3, "overlapShareOfSubject": 0.3333,
     "overlapShareOfUnit": 0.4667, "recordsInCommonCells": {"subject": 20, "unit": 14}}
  ],
  "placedShare": 0.6667,
  "unplaced": {"share": 0.3333, "cells": 1, "records": 20}
}
```

**Choose the target level with the cell in mind.** Units are told apart by where their
records are, so a target level whose units are smaller than a cell cannot be separated: the
subject then spreads thinly and evenly over many of them, which says nothing about which
unit it belongs to. Translate to a level whose units are larger than a cell. Before trusting
a level, look at the split shares: a few units holding most of the subject is a usable
answer, and many units with a small share each means the level is too fine for this cell size.

`/compare` by records does not split. Its subjects are whatever the caller chose, not the
units of one level of a tree, so there is no complete set to divide a cell among. Its
pairwise shares are overlap figures, and the response says so in `sharesAre`.

### Calls for a page built on the service

These exist so that a screen can be built on the service without knowing a tenant's
codes in advance. They follow the same access rules as the calls above.

- `POST /tenants` says what the deployment serves. Without a sign-in it names only the
  made-up seed tenants and says whether sign-in is available. The home tenant and any
  imported copies are named only to a caller who passes the household check that gates
  using them. It never returns a schema name or an address.
- `POST /browse` walks a tree a step at a time. With only `tenantId` it lists the tenant's
  hierarchy types. With `hierarchyType` it returns one page of the children of `parent` (or
  of the top of the tree): code, level, whether it has children and how many leaf units it
  holds. `prefix` searches by the start of the code, `offset` and `limit` page through, and
  a page is never more than `BROWSE_PAGE_MAX` rows. It never returns a whole tree, and the
  tree behind it passes the same check as everywhere else.
- `POST /examples` returns, for a seed tenant, display names for its areas, three question
  cards and a four-step tour, from `seed/<tenant>/examples.json`. Each is a call to this
  service with the words to show beside it. Real tenants have none (404).
- `POST /suggest` picks an example for a tenant so that no real code needs writing down: a
  unit one level above the lowest of its first map, of about a facility's size, and the
  second map with a fine and a coarser level to restate it in. Always the same pick for the
  same maps. It goes through the trees' own check.
- `POST /signin` is the page's sign-in pass-through; see "Signing in" above.
- `includeOutlines`, with `includeAtoms`, on `/footprint` and `/compare`: the answer gains
  `outlines`, the six corners of every cell it lists, so a page can draw cells without an
  H3 library. Nothing more is released: a cell's outline follows from its id, and a cell
  left out for a cap or for being below the minimum count has no outline either.

### `GET /health`

Says where data comes from (`dataFrom`), which made-up seed tenants are being served
(`seedTenants`, empty when none), and how many trees are cached.

### Errors

`{"error": {"code": "...", "message": "..."}}` with 401 or 403 when HCM refuses the sign-in,
404 for an unknown tenant, hierarchy type or code, 422 for a request that cannot be answered,
502 when HCM or the records database fails, and 504 when the records query runs out of time.
HCM's and the database's own error text is never passed on or logged.

## Limits and gaps

- Geometry mode has run on seed data only; see its own limits above. Two trees with no leaf
  code in common and no usable geometry are compared by records where the tenant has them,
  and get `comparable: false` otherwise.
- "Observed, not intended" by boundary code is answered only for `recordsKind` `tasks`; for
  the other kinds it is `null`. By cell it is answered for every kind, but only where the
  subject's boundaries have geometry, which so far means the seed data.
- Subtraction across requests is limited, not closed. Household and all-record counts are
  released together, and task counts are rounded, so subtracting two answers of the same
  kind cannot give a count below the minimum. Two things remain:
  - A change between two task answers can still show that something was filed in a cell
    in that period. A cell with nine tasks through one day and ten through the next is
    shown as 5 and then 10, which tells that at least one task was filed there that day,
    though not how many. The fix is to count tasks in fixed periods and accept only windows
    aligned to them; that is not built.
  - An exact count of all address records and a rounded task count for the same place can
    be put side by side; that shows a range of the other records there, not a count.
- The task summary is not kept between requests, because it depends on the projects and
  the dates asked for.
- An observed footprint shows where records were filed, not where the boundary is. An area
  nobody has registered in yet has no cells, and two subjects overlap only where both have
  records.
- Records are whatever the address table holds for a boundary code: every campaign and every
  year together, and mostly delivery task addresses. They are not filtered by project or by
  date. Household counts are a small part of them and are dropped more often by the minimum.
- In records mode nearly everything near a place overlaps it: units from two trees share
  cells of about a square kilometre even when they serve different streets. `/translate`
  answers this by splitting each cell; the split assumes a unit's part of a cell is in
  proportion to its records there, which is an estimate. In `/compare` read a high share as
  "these two work in the same cells", not as "these are the same area".
- A coordinate is rounded before it is mapped to a cell, so a record near a cell edge can be
  counted in the neighbouring cell. The rounding step is kept at least three times smaller
  than a cell edge.
- Boundary codes differ greatly in size: on the sandbox one tree's leaf codes held about a
  hundred times more records each than the other's. So the number of codes says little about
  the cost of a request. `RECORDS_MAX_CODES` is a loose cap, and the time limit
  (`RECORDS_TOTAL_TIMEOUT_SECONDS`) is what stops a request that is too large, with a 504.
  What was read before the limit stays in memory, so asking again gets further.
- Translating by records looks through every leaf code of the target tree, one box query
  per `RECORDS_SCAN_BATCH_CODES` codes. Nothing is kept from that look-through between
  requests.
- For a copied tenant the caller is checked against the home tenant, not the copy (see
  above), and one request makes that check several times: once per tree and once for records.
- The live project search lists every descendant flat under the root (verified on the
  sandbox); nested answers are read too. At most `MAX_CAMPAIGN_PROJECTS` are accepted.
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
