# L9: Master data, area facts and cost

Status: **phases A, B and D built** (Ch 9.10 and 9.11 of `database.md`, screens in `microplanner-web`); C (roads) follows. Branch `microplan-feature/master-data-costs`. Commits tagged `[L9]`.

## 1. The goal in one paragraph

Today every plan number comes from one set of example rates in the campaign template (70 households per team
per day, everywhere). After L9:

* every village carries two **facts** about where it is: its **area type** (urban, rural dense, rural sparse…)
  and its **access** (paved road, dirt road, seasonal, no road), each with its source;
* the plan starts from the organisation's **master data**: standard figures per area type (how many workers
  for how many households), per vehicle (capacity, cost per km, which roads it can use) and unit costs (a net,
  a day of a distributor);
* the formulas use the facts to pick the right standard figure, so a rural sparse village needs more team days
  than an urban one;
* every number gets a **cost** next to it, and every change, decision and suggestion says what it costs or saves;
* the user can **try out** other standard figures for their own plan on one page, compare a few sets of them,
  and apply the one they want. Trying is calculation only: nothing is stored until they apply.

**Facts are not played with.** Area type, access, positions and population are facts about the place: they come
from open data, the file or the user, and are corrected with a reason in the normal flow. Only the master data
(standard figures and costs) can be tried out.

## 2. What exists that L9 builds on

| Already there | Where | How L9 uses it |
|---|---|---|
| Template columns `residence_type` (urban, rural, rural_dense, rural_sparse, refugee_camp, nomadic_camp), `terrain`, `road_condition`, `distance_to_site_km` | `app/profiles/llin_mass_campaign.json` | They already map from files. No formula uses them yet. L9 makes them count |
| `lookup('table', key, 'column')` in formulas; every used table cell becomes a plan rate `table.row.column` | `calculation/formulas.py`, `planning/rates.py` | `lookup('area_norm', residence_type, 'households_per_team_day')` works with no change to the engine |
| Rates per plan and per health area, logged, with "back to default" | `plan_assumption`, `set_assumption`, `RateBook` | Master data values land here; the user's own figures are plan rates as today |
| Three slots and a winner per number (file / computed / user) | `location_value`, `PlanValue` | Area type and access: file = the file, computed = open data, user = the user |
| The whole plan calculated in memory, no database | `Numbers.calculate` in `planning/store.py` | "Try it out" runs this with other rates and writes nothing |
| Preview of a decision (savepoint + rollback), totals before/after | `planning/story.py` | Gets cost totals for free once cost is a measure |
| Buildings per village, village outlines, WorldPop per village | L6, L7 | Density per km² gives the area type |
| HCM facilities with `usage` and `storageCapacity`, read from HCM's tables | `adapters/hcm/tables.py`, `last_places.py` | The depot a site's stock comes from is an HCM warehouse |
| `RateSource.HCM_MDMS` | `models.py` | Later the master data can come from HCM's MDMS (`hcm-microplanning.VehicleDetails`, `HypothesisAssumptions`) instead of our file |

So L9 is mostly new data and new formulas on existing machinery. The formula engine, the slots and the rates
need no redesign.

## 3. The two new kinds of data

### 3.1 Facts of a place (not tried out)

| Field | Level | Values | Sources, in order of who wins |
|---|---|---|---|
| `residence_type` (area type) | village | urban, rural_dense, rural_sparse, refugee_camp, nomadic_camp (`rural` stays readable from files; it counts as rural_dense) | **computed**: density from buildings (or WorldPop) per km² of the outline, or of a circle around the village · **file**: its column · **user** |
| `road_condition` (access) | village, site | paved, dirt_road, seasonal_only, no_road_footpath | **computed** (phase C): OpenStreetMap roads near the place · **file** · **user** |
| `terrain` | village | plain, hilly, mountainous, forest, riverine_swamp, desert | **file** · **user** (computed from elevation later, not in L9) |
| `depot_id` | site | an HCM facility used as a warehouse | **file** (a depot column) · **computed**: nearest warehouse of the plan's area · **user** |
| `depot_distance_km` | site | km, one way | **file** · **computed**: straight line × road factor of the site's access · **user** |

Rules, the same as for every number today:

* computed wins over the file, unless the user decided; when they disagree an issue says so
  (*"Kalgoa 1: the file says urban, the buildings say rural sparse (38 per km²)"*);
* nothing known → the template column's default (rural_dense for the area type, dirt_road for access, 10 km for
  the depot), flagged as assumed, and one grouped issue asks the user (*"Area type unknown for 12 villages:
  assumed rural dense"*). That is the "else ask the user";
* every computed value keeps how it was found, in the formula text: `density 312 buildings/km² (Google Open Buildings 2023)`.

Density classes are master data too (`area_class` table, §3.2), so a country can set its own limits.

### 3.2 Master data (tried out per plan)

One file per country and version, like the templates: `app/master_data/<code>.json`, synced into a new table
`master_data` at start-up, never changed in place (a change = a new version). A plan is pinned to the version it
started with, like its template.

```jsonc
{
  "code": "td_2026", "version": 1, "label": "Chad, standard figures 2026", "currency": "XAF",
  "note": "EXAMPLE figures until the programme confirms them",
  "tables": {
    "area_class": {           // how density becomes an area type; buildings per km²
      "category": "facts", "columns": ["min_buildings_per_km2"],
      "rows": { "urban": [1500], "rural_dense": [150], "rural_sparse": [0] }
    },
    "area_norm": {            // workforce by area type
      "category": "workforce",
      "columns": ["households_per_team_day", "walk_km"],
      "rows": { "urban": [90, 1], "rural_dense": [70, 3], "rural_sparse": [40, 5],
                "refugee_camp": [110, 1], "nomadic_camp": [30, 5] }
    },
    "vehicle": {              // replaces the template's table; HCM: hcm-microplanning.VehicleDetails
      "category": "logistics",
      "columns": ["bales_per_trip", "cost_per_km", "cost_per_day"],
      "rows": { "motorbike": [2, 150, 10000], "tricycle": [22, 300, 20000], "pickup": [22, 450, 45000],
                "truck_6t": [110, 900, 90000], "cart": [8, 50, 5000], "canoe": [15, 400, 25000] },
      "roads": {              // which access each vehicle can use; read by the suggestions, not by formulas
        "motorbike": ["paved", "dirt_road", "seasonal_only"], "truck_6t": ["paved", "dirt_road"], "...": []
      }
    },
    "road": {                 // a km on this road costs more and is longer than the straight line
      "category": "logistics", "columns": ["distance_factor", "cost_factor"],
      "rows": { "paved": [1.2, 1.0], "dirt_road": [1.4, 1.3], "seasonal_only": [1.6, 1.6], "no_road_footpath": [2.0, 2.0] }
    }
  },
  "rates": [
    { "key": "agents_per_team", "value": 2, "category": "workforce" },
    { "key": "agent_day_cost", "value": 5000, "unit": "XAF", "category": "cost" },
    { "key": "teams_per_supervisor", "value": 5, "category": "workforce" },
    { "key": "supervisor_day_cost", "value": 8000, "unit": "XAF", "category": "cost" },
    { "key": "net_cost", "value": 1250, "unit": "XAF", "category": "cost" }
  ]
}
```

How it reaches a plan:

1. Set up: the user picks the master data (the active version for the plan's country is preselected).
2. The plan's rates are made as today, from the template **and** the master data; a key in both takes the
   master data's value (the template's numbers are examples, the master data is the country's). Every rate keeps
   `source = master_data` and its `default_value`.
3. The user changes a figure → a plan rate (or a health area's rate), logged with a reason, as today. The
   organisation's master data never changes from inside a plan.

"2 workers per 100 households" is shown that way on screen; underneath it is `households_per_team_day` and
`agents_per_team`, so one figure is never stored twice.

## 4. Formulas after L9

Village (new or changed):

```
households   = round(population / people_per_household)                                   (as today)
nets         = round(population / people_per_net)                                          (as today)
team_days    = households / lookup('area_norm', residence_type, 'households_per_team_day')
```

Site:

```
team_days         = sum_team_days
teams             = max(1, ceil(team_days / distribution_days))
agents            = teams * agents_per_team
days              = ceil(team_days / teams)
bales             = ceil(nets / nets_per_bale)                                             (as today)
trips             = ceil(bales / lookup('vehicle', transport_mode, 'bales_per_trip'))       (as today)
transport_cost    = trips * 2 * depot_distance_km * lookup('vehicle', transport_mode, 'cost_per_km')
                    * lookup('road', road_condition, 'cost_factor')
staff_cost        = agents * days * agent_day_cost
                    + ceil(teams / teams_per_supervisor) * days * supervisor_day_cost
commodity_cost    = nets * net_cost
total_cost        = transport_cost + staff_cost + commodity_cost
```

New measures (template v5): `team_days`, `transport_cost`, `staff_cost`, `commodity_cost`, `total_cost`, in a
section `cost` with the master data's currency as unit. They add up per health area and district like every
measure, show in the plan, the package, the workbook and the story.

The engine needs no change: text fields like `residence_type` are already passed to `lookup`. Two small
additions: a fact field can be a lookup key only if it has a value (else the master data default, flagged), and
the formula order puts facts before the numbers that read them.

**Worked example (example figures), Site Beta 1:** 2,110 people, 422 households, 22 bales, villages rural
dense, dirt road, depot 18 km straight → 25 km by road.

| | motorbike (today) | tricycle | truck 6t |
|---|---|---|---|
| trips | 11 | 1 | 1 |
| transport cost | 11 × 2 × 25 × 150 × 1.3 = **107,250** | 1 × 2 × 25 × 300 × 1.3 = **19,500** | 1 × 2 × 25 × 900 × 1.3 = **58,500** |
| allowed on dirt road | yes | yes | yes |

Staff: 1 team, 2 agents × 7 days × 5,000 = 70,000, + 1 supervisor × 7 × 8,000 = 56,000 → **126,000**.
Nets: 1,055 × 1,250 = **1,318,750**.

## 5. Cost on every change

* **Decisions and suggestions**: the preview already returns totals before/after; with cost as measures each card
  says *"trips −10, cost −87,750 XAF"* without extra code. The web's `Impact` shows the cost line first.
* **Changes by hand** (vehicle of a site, move a village, add a site, change a number): today they apply at
  once. L9 gives them the same preview as decisions (savepoint, read the totals, roll back), so the user sees
  the cost before confirming.
* **Transport suggestion** (`suggestions/vehicles.py`): today the vehicle with the fewest trips. After L9: only
  vehicles whose `roads` include the site's access; ranked by transport cost; proposed when it saves at least
  `min_cost_saved` (template) or the old trip limit. The card shows the options table:

  | Vehicle | Trips | Cost | |
  |---|---|---|---|
  | tricycle | 1 | 19,500 | ✅ cheapest |
  | truck 6t | 1 | 58,500 | |
  | motorbike (now) | 11 | 107,250 | |
  | canoe | – | – | not on a dirt road |

* **Camps** (L7): each extra camp suggestion adds its cost (a team, its days, transport to it) next to the people
  it brings in reach.
* **Final plan**: cost by kind (transport / staff / nets) and by health area; first plan next to final plan in
  money too.

## 6. "Try it out" (the sandbox)

A page of one plan, reachable from First plan, Decisions, Suggestions and Final check.

**Left: the master data of this plan**, grouped (workforce by area type, vehicles, unit costs, other rates), each
with its default and its current value. Change any figure for the whole plan or one health area.

**Right: the result**, recalculated on every change: totals now vs tried (people stay, teams / agents / days /
trips / cost change), the health areas and sites that change most, cost by kind.

**Scenarios** are runtime only: the page keeps up to three sets of changes in the browser ("Rainy season",
"Higher allowance") and asks the server for each; they are gone when the page closes. **Apply** one: every
changed figure becomes a plan rate through `set_assumption`, with one reason, logged and recalculated, like any
change today. That is the only moment anything is stored. **Reset** drops the changes.

How it works:

* `POST /microplans/{id}/try` with a list of `{key, location_id?, value}` → loads `Numbers` once, builds a
  `RateBook` from the plan's rates plus the changes, runs `Numbers.calculate` in memory, returns totals, per-area
  and per-site differences. **No database write, no lock, no log.** A plan of 300 villages is a few ms of
  arithmetic.
* Facts and user values stay as they are: a number the user set by hand still wins.
* Allowed while the plan is built and not final (as rate changes today).
* Scenarios are kept (table `scenario`, Ch 9.12 of `database.md`): only their figures, never their results, so they can't go stale. Going ahead with one is an ordinary apply.

## 7. Where it sits in the flow

| # | Step | New in L9 |
|---|---|---|
| — | **Master data** (from Home) | Read the active master data per country, its versions and what changed. Changing it = a new file version (admin, later from MDMS) |
| 0 | Set up | Pick the master data (preselected by country) |
| 2 | Columns | Columns can map to area type, access, terrain, depot, depot distance (hints in the template) |
| 4 | First plan | Each village shows area type and access with their source; cost totals per site, area, district |
| 5 | Decisions | Area type and access disagreements; unknown area type / depot; every card shows its cost |
| 6 | Suggestions | Vehicles limited by access and ranked by cost; camps with their cost |
| ★ | **Try it out** | The sandbox (§6) |
| 7 | Final check | New checks: every site's vehicle can use its access; every site has a cost; no assumed area type left unconfirmed (warning) |
| 8 | Final plan | Cost by kind and area, first vs final in money; the changed figures (from the history) in the package |

## 8. Data model changes

| Change | Migration |
|---|---|
| New table `master_data` (`id, code, version, label, country, currency, definition jsonb, sha256, is_active, created_at`), synced from files like `campaign_template` | 0014 |
| `microplan.master_data_id` (FK, pinned version) | 0014 |
| `RateSource.MASTER_DATA` (a new value of the existing enum) | 0014 |
| Template v5: new columns hints (`depot`, `depot_distance_km`), formulas and measures of §4, `suggestion_rules.transport.min_cost_saved`. Old plans keep v4 and no cost, as templates are versioned | file only |
| Phase C: `reference_dataset` source `roads` + table `road` (line geometry, class) per plan, like `building` | 0015 |

## 9. Phases and order

| Phase | Builds | Done when |
|---|---|---|
| **A. Master data + cost** | `master_data` table and sync, plan pinning, rates from master data, template v5 formulas and cost measures, depot distance from file/user, cost in plan, preview, package, workbook | `demo_L9.py`: the test district's cost equals a table worked out by hand; changing `net_cost` changes only commodity and total cost |
| **B. Area type** ✅ built | Density per village from buildings / WorldPop, `area_class`, computed slot with its source, defaults + grouped issue, disagreement issue; formulas read it | Score: on an invented district with known types, ≥ 90 % of villages get the right type; a village with no data is flagged, never silently typed. `demo_L9_area_score.py`: 25 of 27 right (93%), the 3 without data flagged |
| **D. Try it out + options** (built, Ch 9.11; cost on camp suggestions still open) | `POST /try` (runtime only), compare in the page, apply as plan rates, vehicle options per site ranked by cost and limited by access, cost on camp suggestions | Applying a scenario gives exactly the numbers `try` showed; `try` writes nothing (test counts rows) |
| **C. Access (roads)** | A script cuts a country's OpenStreetMap roads (Geofabrik extract) to a file, like `cut_buildings.py`; road class + distance to the nearest road → access; road factor for depot distance; nearest HCM warehouse as depot | Score: planted roads and villages give the right access; a truck is never proposed for a village without a road |
| Web | Master data page, cost on totals / site cards / Impact, area type and access on village cards, the Try it out page, cost in Final plan | Vitest for the new helpers and the Try it out page |

Recommended order: **A → B → D → C**, web alongside each. A and B use only data we already load; C needs new
country files.

## 10. Open points (defaults used unless the team says otherwise)

1. **Figures**: all master data values are examples and labelled so on screen until the programme gives real ones.
2. **Currency**: one per master data (XAF for the Chad example). No conversion.
3. **Depot**: an HCM facility (warehouse). Without one, the depot distance comes from the file or the user; a site
   with no distance has no transport cost and an issue says so.
4. **Distance**: straight line × road factor. Real routing over the road network is out of L9.
5. **Area type per village**, summarised per health area on screen.
6. **Master data editing** in our app: read-only page; a new version is a new file (review in Git). Loading it
   from HCM's MDMS is the HCM-login layer's job (`RateSource.HCM_MDMS` exists for it).
7. **Seasonal access** can't be seen in open data: file or user only.

## 11. Risks

* **Example figures look real.** Mitigation: the master data carries `note`, every cost on screen says
  "example figures" until a confirmed version is active.
* **Density from buildings is wrong where buildings are missing** (new settlements, forest). Mitigation: WorldPop
  as a second opinion; disagreement → issue; the file and the user can always override.
* **Formula order**: a site's `transport_cost` needs `depot_distance_km` and `road_condition` before it runs. Fact
  fields are not formula outputs, so they are set before `calculate`; a test guards this.
* **Old plans**: pinned to template v4 and no master data, they show no cost and keep working; "Upgrade to the
  new template" is out of L9.
