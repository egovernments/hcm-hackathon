# Work Plan: Vansh & Krishnadev

How we split the work so both of us can build at the same time.
The rules that keep our code compatible are in **[CONTRACT.md](CONTRACT.md)**. Read it first.

```
Krishnadev:  messy files ─► read ─► map columns ─► extract records ─► match boundaries ─┐
                                                                                         │ HAND-OFF
Vansh:       package ◄─ export ◄─ review ◄─ suggest ◄─ recalc ◄─ gate ◄─ checks ◄─ build plan ◄┘
```

Because of the golden hand-off files (CONTRACT §2.4), **Vansh never waits for Krishnadev, and
Krishnadev never waits for Vansh.**

---

## Phase 0: together (first half-day)

| Task | Who |
|---|---|
| Review the boilerplate and decide to keep it (A) or slim it to stubs (B/C). Commit and push `niramaya`. | Vansh |
| Read ARCHITECTURE.md and CONTRACT.md, run `uv sync`, the tests and the CLI locally | Krishnadev |
| Agree CONTRACT v1.0 plus requests C1 and C2. Both sign the change log. | Both |
| Add `tests/fixtures/contract/records.json` and `boundary_matches.json` (generated from today's pipeline), plus `tests/test_contract.py` | Vansh |
| Rename existing issue rules to the CONTRACT S2 prefixes (`pii_dropped` → `ingest_pii_dropped`, `duplicate_settlement` → `plan_duplicate_settlement`, `transport_suggestion` → `suggest_transport`, …) | Each person on their own side |
| Add a CI workflow that runs ruff, mypy and pytest on PRs into `niramaya` | Krishnadev |

**Exit:** both have the repo running, the contract is merged, and CI is green.

---

## Phase 1: core of each half

### Krishnadev: Ingest (Layer 1)
| # | Task | Done when |
|---|---|---|
| K1 | **C1:** add `record_id` to settlement matches (C2 is already done) | Contract test is updated, and so are the golden files (shared PR) |
| K2 | xlsx robustness: several sheets, merged cells, header across 2 rows, blank columns | New messy synthetic fixtures pass |
| K3 | Better subtotal detection: label **or** sum-check (a row equals the sum of the rows above it) | Fixture with an unlabelled subtotal is excluded |
| K4 | More PII patterns: phone regex in any column, columns named like person names | A `pii_dropped` count covers them |
| K5 | AI mapping is built (columns + values, D16): tune `map_columns.md` / `map_values.md` on odd synthetic headers and do one manual run with real Claude | Odd headers map; output is still pointers only |
| K6 | Multiple files per plan: merge records and detect the same village appearing in two files | Raises an issue (`ingest_duplicate_across_files`) |

### Vansh: Plan & engine (Layers 2–3)
| # | Task | Done when |
|---|---|---|
| V1 | Build the plan from the golden files only, using `record_id` joins (C1) | `build_plan` tests use only the contract fixtures |
| V2 | Assumption editing: `set_assumption` → recalculate → package; reject bad values | Unit and e2e test |
| V3 | More checks: population outliers, household size range, site with no villages, coverage gaps | Each rule has a test and a `plan_*`/`calc_*` name |
| V4 | Gate over **all** measures and totals, not only population | The gate report lists every measure |
| V5 | Postgres checkpointer behind `MP_CHECKPOINTER=postgres` (docker-compose DB) | Resume works after an API restart |

**Exit:** each half has its tests green. The e2e test runs on `niramaya` with both halves merged.

---

## Phase 2: the harder parts

### Krishnadev: Boundaries (Layer 4) & HCM
| # | Task |
|---|---|
| K7 | Boundary names from HCM localization (module `hcm-boundary-*`), replacing the fallback to codes |
| K8 | Live `HcmBoundarySource` against tenant `kb` (auth/RequestInfo), with a recorded-response test |
| K9 | Better matching: phonetic matching (e.g. "Tikem Nord" vs "Tikém-Nord"), number suffixes, abbreviations like "Qt" |
| K10 | Resolution by map or lat/long: extend the `resolve_boundaries` payload (contract change, because S7 applies) |

### Vansh: Insights, package, API (Layers 5–7)
| # | Task |
|---|---|
| V6 | Complete package per `MICROPLAN_PACKAGE_SPEC.md`: schedule, quality score, dictionary |
| V7 | More suggestions: team balancing, days per site, vehicle per site |
| V8 | `compare_sources` design (Layer 6): external population (Open Buildings / WorldPop), as issues only |
| V9 | API endpoints the UI needs: list plans, list issues, run a command, get the package |

---

## Phase 3: together

| Task | Who |
|---|---|
| HCM export option A (project-factory templates) | Vansh writes the exporter; Krishnadev provides the HCM client calls |
| End-to-end on a big realistic synthetic file (many health areas, typos, duplicates) | Krishnadev makes the fixture, Vansh fixes downstream |
| Bug bash and documentation refresh | Both |

---

## Where a collision could still happen, and the rule for it

| Hotspot | Rule |
|---|---|
| `domain/models.py` | Only add fields. Changes go through a contract PR (CONTRACT §4). |
| `pipeline/builder.py` | Only add your own nodes and edges. Do it in a separate small PR and say so in chat. |
| `profiles/*.json` | Stick to your keys (CONTRACT §1). |
| `tests/test_pipeline_e2e.py` | Add your assertions in your own `# --- Krishnadev` / `# --- Vansh` block |
| `pyproject.toml` / `uv.lock` | Add a dependency only in its own PR. After pulling, run `uv sync`. |

**Shanoor:** if Shanoor joins, the natural split is to take **K7–K10 (Boundaries & HCM)** from
Krishnadev. That adds one more owner row to CONTRACT §1 and changes nothing else.
