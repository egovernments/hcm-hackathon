# Microplanner — Architecture & Engineering Handbook

> **Team Niramaya · Smart Microplanning Tool for eGov DIGIT HCM**
> This is the master document. Read it fully before your first PR. If code and this doc disagree,
> fix one of them in the same PR. Design decisions live in the [Decision Log](#3-decision-log).

---

## Contents

1. [What we are building](#1-what-we-are-building)
2. [Product flow](#2-product-flow)
3. [Decision log](#3-decision-log)
4. [System architecture](#4-system-architecture)
5. [The pipeline (LangGraph)](#5-the-pipeline-langgraph)
6. [Data model](#6-data-model)
7. [Repository layout](#7-repository-layout)
8. [Tech stack — and why](#8-tech-stack--and-why)
9. [AI usage rules](#9-ai-usage-rules)
10. [HCM integration](#10-hcm-integration)
11. [How to work on a node](#11-how-to-work-on-a-node)
12. [Ownership](#12-ownership)
13. [Coding standards](#13-coding-standards)
14. [Engineering principles](#14-engineering-principles)
15. [Testing](#15-testing)
16. [Git workflow & definition of done](#16-git-workflow--definition-of-done)
17. [Local setup](#17-local-setup)
18. [Status & roadmap](#18-status--roadmap)
19. [Glossary](#19-glossary)

---

## 1. What we are building

A **microplan** says, for every settlement in a district: how many people live there, which delivery
point serves them, how much of the commodity (nets, vaccine doses, SMC blister packs…) they need, how
many teams and days that takes and how it gets there. Today it is assembled by hand from messy Excel
files sent by health areas, with different headers, languages, merged cells, subtotal rows, misspelled
village names, and numbers that do not add up.

**Our tool takes those messy files and produces a clean, explained, reviewable microplan.**

The PM's six pain points we solve:

| # | Pain point | Where we solve it |
|---|---|---|
| 1 | Every file has a different shape | `services/ingestion/`: header detection, AI-first column and value mapping (checked by code), extraction |
| 2 | Village names don't match official boundaries | `services/boundary_matching/` + `resolve_boundaries` human checkpoint |
| 3 | Numbers are wrong / inconsistent | `services/calculation/` recalculates everything from formulas; `services/validation/` flags mismatches |
| 4 | Nobody knows where a number came from | **Lineage** on every value (file, sheet, cell, or formula) |
| 5 | No guidance on better choices | `services/suggestions/` (e.g. transport) + `review` human checkpoint |
| 6 | Output isn't in a usable format | `services/export/` → our generic **Microplan Package**; HCM export later |

**Not in scope:** ML training, demos-first work, generic multi-platform support (see D12).

---

## 2. Product flow

From decision D13. The **Microplan Package** is the primary output; HCM export is secondary.

```
Tenant already has boundaries in HCM boundary-service
  1. User names the microplan
  2. Picks campaign type            → loads a Campaign Profile (assumptions, formulas, columns)
  3. Picks a boundary (e.g. one district) → the scope; we assume complete boundary data inside it
  4. Uploads messy files (only ground data — never strategy; D10)
  5. Engine: read → map → extract → match boundaries → build plan → check → recalc → suggest
     (with human checkpoints: confirm mapping, resolve unmatched places, review suggestions)
  6. Output: Microplan Package (JSON; spec in docs/MICROPLAN_PACKAGE_SPEC.md)
  7. (Later) HCM export: project-factory templates / plan-service
```

---

## 3. Decision log

Full discussion is in `docs/LAYER_DESIGN.md` (kept locally, not in git; ask Vansh). Summary:

| ID | Decision | Consequence in code |
|---|---|---|
| D1 | **No RAG.** The agent gets domain context through `get_context(name)` returning curated JSON. | `adapters/llm/context.py`, `app/context/*.json` |
| D2 | **AI never writes numbers.** It returns pointers (column → field, name → code). A reconciliation **gate** proves every number traces back to an uploaded cell. | `checks/gate.py`, structured-output schemas contain no numeric data fields |
| D3 | One predefined canonical structure. | `domain/models.py`, `domain/package.py` |
| D4–D7 | Files may be combined or separate; keep both submitted and computed values and show the comparison; no linking to external IDs at ingest. | `FieldValue.submitted/computed`, `mismatch` flag |
| D8 | **Drop PII** (names, phones) as soon as a column is recognised as personal. Its cells are removed from the stored rows. | `services/mapping/personal_data.py`; in the in-memory pipeline `services/ingestion/record_extraction.py` |
| D9 | Synthetic test data only. Real microplans never enter git. | `tests/fixtures/` |
| D10 | Uploaded files contain **only ground data**. Strategy (assumptions, formulas) comes from the profile + the user. | `profiles/*.json`, `set_assumption` command |
| D11 | Boundary matching: user picks a scope → fuzzy match top-down inside it → human resolves the rest. Names with other numbers, kinds or extra words are never matched without a person. | `services/boundary_matching/names.py` (rules), `commands.py` |
| D12 | **HCM-specific for now.** Use eGov/HCM services directly. The engine keeps its own internal format; only the export is HCM-shaped. | `integrations/hcm/`, `export/` |
| D13 | Product flow above; our package is the primary goal. | §2 |
| D14 | **LangGraph** orchestrates; nodes call plain functions (no lock-in). | `pipeline/` |
| D15 | **Self-explanatory folders:** `services/` (business logic), `adapters/` (outside world), `utils/` (generic helpers), `core/` (settings), `pipeline/` (flow). | §4, §7 |
| D16 | **AI-first mapping, checked by code.** The AI maps every column and every category value (pointers only). Code cross-checks; agreement means auto-confirmed, disagreement goes to the human. If the AI is unavailable, code alone decides and the human confirms the rest. A code guess never overrules an AI answer. | `services/mapping/matching.py`, `services/mapping/ai.py` |
| D17 | **Input data is in English.** No French or other synonyms; profile `hints` are optional English examples. | profiles, fixtures |
| D18 | **Own database** for the microplanner (Postgres + PostGIS). The eGov DB is read-only and is only used through HCM APIs. | planned: `adapters/db/` |

> Default values in profiles (people per net, nets per bale…) are **examples**, not universal truths.
> They are always shown to the user and can be changed. Never hardcode them in Python.

---

## 4. System architecture

Hexagonal (ports & adapters). Every folder answers one question:

| Folder | Question it answers | May import |
|---|---|---|
| `api/`, `cli.py` | How does a user reach the engine? (HTTP, terminal) | everything |
| `pipeline/` | In which order do the steps run, and where do we pause for a human? (LangGraph) | `services`, `domain`, `adapters` (via `Deps`) |
| `services/` | **What is the business logic of each step?** Pure functions, one sub-folder per stage | `domain`, `utils`, adapter *interfaces* |
| `domain/` | What are the things we talk about? (models, commands, profile, package) | `utils`, `core` |
| `adapters/` | How do we talk to the outside world? (files, Claude, HCM, later the DB) | `domain`, `utils`, `core` |
| `utils/` | Small generic helpers with no business meaning (text, ids, numbers) | nothing in this project |
| `core/` | Settings (and later logging) | nothing in this project |

```
  user ──► api/ · cli.py
              │
              ▼
           pipeline/   LangGraph: builder (the flow), state, deps, nodes/ (thin glue)
              │  each node calls ↓
              ▼
           services/   ingestion · boundary_matching · planning · calculation ·
              │        validation · suggestions · export          (pure business logic)
              │  uses ↓                           receives ↓ (as arguments, through interfaces)
              ▼                                   │
           domain/     models · commands ·        adapters/  file_readers · llm · hcm · (db)
                       profile · package
                    utils/ (text, ids, numbers) · core/ (config) are used by all of the above
```

**Rules of the layers**

- `utils/` and `core/` import nothing else from this project. `domain/` imports only those two.
- `services/` never builds an adapter and never does I/O itself. It receives what it needs as
  arguments: `services/ingestion/column_mapping.py` gets an `LLMProvider`, `pipeline/nodes/boundaries.py`
  passes it boundary nodes, and so on. **No network, no LangGraph, no global state.**
- `pipeline/nodes/*` are thin glue: read state → call a service → return a state update.
- Adapters implement small interfaces (`FileReader`, `LLMProvider`, `BoundarySource`). Swap
  implementations in `pipeline/deps.py`, never inside services.

---

## 5. The pipeline (LangGraph)

```mermaid
flowchart TD
    receive --> read_files --> map_columns --> confirm_mapping
    confirm_mapping -->|fatal issue| END1([END])
    confirm_mapping --> extract_records --> match_boundaries --> resolve_boundaries
    resolve_boundaries --> build_plan --> run_checks --> gate
    gate -->|fatal issue| END2([END])
    gate --> recalculate --> compare_sources --> suggest --> review
    review -->|needs_recalc| recalculate
    review --> export_package --> END3([END])

    classDef human fill:#ffe9b3,stroke:#c90;
    class confirm_mapping,resolve_boundaries,review human;
```

Yellow nodes are **human checkpoints**. They call `interrupt(payload)`; the graph pauses, saves state
in the checkpointer, and the API returns the payload to the UI. The UI answers with
`Command(resume=answer)` (HTTP: `POST /plans/{id}/resume`).

| Checkpoint | Interrupt payload | Resume answer |
|---|---|---|
| `confirm_mapping` | `{"type":"confirm_mapping","mappings":[SheetMapping…]}` | `{"accept": true}` or `{"mappings":[edited SheetMapping…]}` |
| `resolve_boundaries` | `{"type":"resolve_boundaries","items":[{record_key,name,candidates:[{code,name,score}]}…]}` | `{"resolutions":[{record_key,status:"matched"\|"new_settlement"\|"unmatched",boundary_code?}]}` |
| `review` | `{"type":"review_suggestions","issues":[Issue…]}` | `{"decisions":[{issue_id,decision:"accepted"\|"rejected",value?,note?}]}` |

> **Why checkpoints are separate nodes:** on resume LangGraph **re-runs the whole node** that called
> `interrupt()`. Keep the expensive work (LLM calls, matching) in the node *before* the checkpoint, so
> it never runs twice. Code before `interrupt()` in a checkpoint node must be cheap and idempotent.

### State contract (`pipeline/state.py`)

State is a `TypedDict` of **JSON-serialisable values only** (dicts/lists/str/num). Store Pydantic
models with `model_dump(mode="json")`, rebuild with `Model.model_validate(d)`. Never put objects,
enums, or file handles in state.

| Group | Keys | Written by |
|---|---|---|
| setup | `plan_id, plan_name, tenant_id, campaign_type, scope_boundary_code, scope_name, files` | API / CLI |
| ingest | `sheets, mappings, records, excluded_rows, dropped_pii_cells, boundary_matches` | ingest + boundary nodes |
| plan | `entities, service_links, field_values, lineage, assumptions` | `build_plan`, `recalculate`, `review` |
| results | `gate, calc_errors, needs_recalc, package` | `gate`, `recalculate`, `export_package` |
| shared | `issues` (reducer `merge_issues`: upsert by `issue_id`, dedupe by `dedupe_key`), `events` (append) | any node |

A node returns **only the keys it changed**. For `issues` and `events`, return just the new items:
the reducers merge them.

---

## 6. Data model

All in `domain/`. The DBML version of the full model (for the database later) is
`docs/layer2_canonical_model.dbml`.

### Entities and links

`Entity(entity_id, kind, level, name, parent_id, boundary_code, lat, lon)`. `kind` ∈
`area | delivery_point | settlement` says *what* it is; `level` (`district`, `health_area`, `site`,
`settlement`) says *where* it sits in the tree. A settlement is served by a delivery point via
`service_links`. IDs are stable (`stable_id(...)`): re-running on the same file gives the same IDs.

### FieldValue: one number, fully explained

```
FieldValue
  entity_id, field          e.g. ("S_kalgoa_1", "population")
  submitted                 what the file said (may be None)
  computed                  what our formula says (may be None)
  override                  what a human set, with a reason (wins over everything)
  chosen                    "submitted" | "computed" | "override"
  lineage_id                → Lineage(file_id, sheet, cell)  or  formula:<rule_id>
  flags                     ["mismatch", "profile_default", …]
  .effective                the value everyone downstream uses
```

Recalculation never touches an `override`. If `submitted` ≠ `computed`, we keep both, choose
`computed`, and flag `mismatch`. The UI shows the comparison (D5).

### Commands → Events (the only way to change plan data)

Every user or agent change goes through `domain/commands.py`:

| Command | What it does |
|---|---|
| `set_override(field_values, entity_id, field, value, *, reason, actor, actor_id, dry_run)` | Human override (reason required) |
| `choose_value(field_values, entity_id, field, choice, *, actor, actor_id, dry_run)` | Pick submitted vs computed vs override |
| `set_assumption(assumptions, key, value, *, actor, actor_id, dry_run)` | Change a strategy assumption |
| `decide_issue(issue, decision, *, note, actor_id)` | Accept / edit / reject an issue or suggestion |

Each command **deep-copies** the input and returns `(new_data, Event)`. With `dry_run=True` it
validates without changing anything (used for previews). It raises `CommandError` on invalid input.
Events are appended to `state["events"]`: that is our audit log and undo history.

> Never mutate `field_values` or `assumptions` directly in a node. Call a command.

### Issues

`Issue(issue_id, rule, severity: info|warning|error|fatal, message, entity_id?, status, dedupe_key,
suggested_fix?)`. `fatal` stops the graph (see routes in `pipeline/builder.py`). `suggested_fix` is a
command description, e.g. `{"command":"set_override","entity_id":…,"field":"transport_mode","value":"tricycle"}`.
Accepting a suggestion in `review` executes exactly that command.

### Campaign Profile (`profiles/<campaign>.json`, loaded by `domain/profile.py`)

Data, not code. It contains:
| Key | Question it answers | Example |
|---|---|---|
| `columns` | Which fields can a row have? (the AI's target list) | `population`: `{type: number, description: "Number of people…"}`; `transport_mode`: `{type: enum, values: [motorbike, tricycle, …], default: motorbike}`; `personal_data`: `{type: drop}` |
| `required_columns` | Without which fields can't we plan? | health_area, settlement, population |
| `assumptions` | Which strategy numbers? (**examples**, the user confirms) | people_per_net = 2 |
| `lookups` | Which reference tables? | vehicle → bales_per_trip: motorbike 2, tricycle 22 |
| `formulas` | What is the maths, per level? | `trips = ceil(bales / lookup('vehicle', transport_mode, 'bales_per_trip'))` |
| `measures` | Which fields are exported, under which generic code? | site `bales` → `commodity.llin.bales` (section commodities) |
| `totals_headline`, `dictionary` | Labels for the package and UI | |
| `suggestion_rules` | Settings for suggestions | transport: min_trips_saved 5, candidates [tricycle, pickup] |

`hints` on a column are optional English header examples: they help the AI and let code cross-check it.

A new campaign type means a new JSON file plus a test. Python changes only if it needs a new
*kind* of logic.

### Formula language (`services/calculation/formulas.py`)

A whitelist AST evaluator, so there is **never `eval`**. It allows numbers, `'text'`, variables,
`+ - * / % **`, parentheses, `ceil floor round min max abs`, and `lookup('table', key, 'column')`
(provided by the calculation service). The result must be a number.
`round` is Excel-style half-up, so 2.5 becomes 3. Example:
`bales = ceil(nets / nets_per_bale)`.

### Microplan Package (`domain/package.py`, `PACKAGE_VERSION = "1.0"`)

This is the fixed output, generic across campaign types: `header`, `dictionary`, `geography`,
`strategy`, `results`, `schedule`, `quality` and `lineage`.

`results` holds five sections of `Fact(measure, entity, value, unit, origin, lineage, formula)`:
**targets, workforce, commodities, logistics, cost**.

The full spec, tested against LLIN, polio, SMC and IRS, is in `docs/MICROPLAN_PACKAGE_SPEC.md`.

**Changing the package shape is a breaking change.** It needs a version bump and agreement from the whole team.

---

## 7. Repository layout

```
microplanner/
├── ARCHITECTURE.md          ← this file
├── README.md                ← quickstart
├── pyproject.toml           ← deps, ruff, mypy, pytest config
├── .env.example             ← copy to .env
├── docker-compose.yml       ← local Postgres+PostGIS (later: persistence)
├── app/                           ← the Python package (imports: `from app.services… import …`)
│   ├── cli.py                     ← `microplanner run …`
│   ├── api/main.py                ← FastAPI (thin)
│   ├── pipeline/                  ← LangGraph: state, deps, builder (the flow), nodes/
│   ├── services/                  ← BUSINESS LOGIC (pure)
│   │   ├── mapping/               ← what columns and values mean (AI-first + code check), clean rows, confirm
│   │   ├── ingestion/             ← the in-memory pipeline's entry to the same mapping rules
│   │   ├── boundary_matching/     ← place names → HCM codes: rules, top-down matching, the user's decisions
│   │   ├── planning/              ← build the plan in the database, change numbers and rates, checks; build_plan.py is the in-memory one
│   │   ├── calculation/           ← formulas (safe evaluator), numbers (three slots and a winner); recalculate.py is the in-memory one
│   │   ├── validation/            ← rules (registry), gate (D2 proof)
│   │   ├── suggestions/           ← transport …
│   │   └── export/                ← package_builder (later: HCM exporters)
│   ├── adapters/                  ← OUTSIDE WORLD
│   │   ├── file_readers/          ← base (RawSheet, FileReader), csv_reader, xlsx_reader, registry
│   │   ├── llm/                   ← LLMProvider, ClaudeProvider, FakeLLM, prompts/, get_context
│   │   └── hcm/                   ← boundary client: tree, names, levels (later MDMS, project-factory)
│   ├── domain/                    ← models, commands, profile, package
│   ├── utils/                     ← text (norm, slug), ids (new_id, stable_id), numbers (to_number)
│   ├── core/                      ← config (Settings, env vars MP_* + ANTHROPIC_API_KEY)
│   ├── profiles/                  ← campaign profiles (JSON)
│   └── context/                   ← get_context() JSON (D1)
└── tests/
    ├── conftest.py          ← fixtures: fake_llm, deps, graph, initial_state
    ├── fixtures/            ← synthetic messy CSV + boundary tree
    ├── test_pipeline_e2e.py ← whole graph incl. interrupts
    └── test_units.py
```

---

## 8. Tech stack — and why

| Concern | Choice | Why |
|---|---|---|
| Language | Python 3.12+ | Team experience, data libraries |
| Package manager | **uv** | Fast, lockfile (`uv.lock`), one tool for venv and deps |
| Orchestration | **LangGraph** | Human-in-the-loop `interrupt()`, checkpointer (resume after days), loops (review → recalc), parallel ownership of nodes |
| LLM | **Claude** (`claude-opus-5-5`) via `anthropic` SDK | Structured outputs (`messages.parse` with a Pydantic schema), refusal fallbacks |
| Validation | **Pydantic v2** | Models double as API schemas and LLM output schemas |
| Config | pydantic-settings | 12-factor, typed, `MP_` env prefix |
| API | **FastAPI** | Typed, async, auto OpenAPI for the UI team |
| Excel | openpyxl | Reads cell refs (needed for lineage) |
| Fuzzy matching | **rapidfuzz** | Fast, MIT, good scorers (`token_set_ratio`, `WRatio`) |
| HTTP | httpx | Sync and async, testable |
| Lint/format | **ruff** | One fast tool, strict rule set |
| Types | **mypy --strict** | Catches state and shape bugs early |
| Tests | pytest | Standard |
| Later: DB | Postgres + PostGIS, SQLAlchemy, Alembic, `langgraph-checkpoint-postgres` | `uv sync --extra db` |
| Later: geo | duckdb, geopandas, rasterstats | Google Open Buildings and population rasters (Layer 6); `--extra geo` |

---

## 9. AI usage rules

AI is used only where rules can't do the job, and it never owns a number.

1. **AI first, checked by code (D16).** The AI proposes, code cross-checks, a human settles disagreements.
   For example, `services/mapping/ai.py` asks the AI for every column; a column is only
   auto-confirmed when code independently reaches the same answer.
2. **Pointers, not numbers (D2).** Output schemas return choices from an allowed list, such as a field name, a boundary code or a row index. They have no free-form numeric data. Validate the answer against the allowed list, and drop anything outside it.
3. **AI answers alone are never final.** An AI answer that code doesn't confirm goes to a human checkpoint.
4. **Structured output only.** Use `LLMProvider.structured(system, prompt, schema)` with a Pydantic schema. Don't parse free text.
5. **Context through `get_context(name)` (D1).** Curated JSON lives in `app/context/`. There is no RAG or vector database.
6. **Prompts live in files** under `adapters/llm/prompts/*.md`, loaded with `load_prompt(name)`. They are reviewed in PRs like code.
7. **No PII to the LLM.** Send headers, and distinct values of category (enum) columns only. Never send other cell values.
8. **Tests never call the real API.** Use `FakeLLM` and register a handler per schema. CI must pass offline.
9. **Handle failure.** `ClaudeProvider` raises `LLMRefusalError` or `LLMError`. A node must catch these, log them, raise an `Issue` and carry on with the rule-based result. A pipeline run must never crash because of the LLM.
10. **Model and effort come from config** (`MP_LLM_MODEL`, `MP_LLM_EFFORT`). Never hardcode them. `ClaudeProvider` turns on server-side refusal fallbacks (`fallbacks="default"`).

To add an AI step:
1. Write a prompt `.md` file.
2. Write an output schema.
3. Write a pure function that takes `llm: LLMProvider`.
4. Write a FakeLLM handler.
5. Write a test.
6. Call the function from a node.

---

## 10. HCM integration

Code lives in `adapters/hcm/`. Always use Protocols so tests can use the static fakes.

**Verified in the HCM code:**
- **Boundaries:** call `POST {base}/boundary-service/boundary-relationships/_search?tenantId=&hierarchyType=&codes=&includeChildren=true`, with body `{RequestInfo}`.
  - The response is `TenantBoundary[0].boundary[]`, a tree of `{code, boundaryType, children}`.
  - This is implemented in `HcmBoundarySource`.
- Boundary entities can carry `geometry`. Household and facility addresses have lat/long.
- MDMS `hcm-microplanning.HypothesisAssumptions` holds the default assumptions for each campaign type and distribution strategy. We'll use them later to seed profiles.
- project-factory offers `data/_generate`, `data/_create` and `data/_download`. These are export option A; see `docs/HCM_EXPORT_OPTIONS.md`.
- plan-service operations support only `+ − × ÷ % **`. Our formulas that use `ceil` and similar need translating when we export to it.

**Still to verify:**
- Boundary names come from localization (module `hcm-boundary-<hierarchy>`?). Until this is confirmed, `HcmBoundarySource` falls back to codes.
- Auth token flow for RequestInfo.
- MDMS search request shape.

**Environment:** the tenant is `kb`. The shared hackathon DB is read-only, and its credentials are only in `health-campaign-services/.env`. **Never copy them into this repo.**

---

## 11. How to work on a node

### The node contract (`pipeline/nodes/_base.py`)

```python
@node("my_node")
def my_node(state: PlanState, *, deps: Deps) -> dict[str, Any]:
    profile = deps.profile(state["campaign_type"])  # dependencies come from deps
    result = my_service_function(state["records"], profile)  # pure function in services/
    return {"my_key": result, "issues": [...], "events": [...]}  # only the keys you changed
```

A node must:
- Be **idempotent**: running it twice on the same state gives the same output. Use `stable_id`, not random IDs, for anything that persists.
- Not mutate `state`. Return a new update.
- Do no I/O except through `deps`.
- Not raise on bad data. Turn it into an `Issue`. Raise only on programming errors.
- Keep logic in `services/`. A node body should be about 10–30 lines.

### Add a new node

1. Write the logic as a pure function in the right `services/<stage>/` module, with unit tests.
2. Add the node in `pipeline/nodes/<layer>.py` with `@node("name")`.
3. If it needs new state keys, add them to `pipeline/state.py` and document them here in §5.
4. Wire it in `pipeline/builder.py`: `add_node` and edges.
5. Extend `tests/test_pipeline_e2e.py` if it changes the flow.

### Add a check rule

```python
@rule("population_too_high")
def population_too_high(plan: PlanData) -> list[Issue]: ...
```

Add it in `services/validation/rules.py`. It is picked up automatically by `run_checks`. Give every issue a `dedupe_key`.

### Add a suggestion

Write a function in `services/suggestions/` that returns `Issue`s with a `suggested_fix` command. Call it from the `suggest` node. The `review` node already applies accepted fixes and triggers a recalculation.

### Add a campaign type

1. Copy `profiles/llin_mass_campaign.json` and edit it.
2. Add a fixture and an e2e test case.
3. Add Python only if it needs new logic.

---

## 12. Ownership

One owner per layer. The owner reviews every PR touching that layer. Look for `TODO(<layer>)` markers in the code.

| Layer | Nodes / modules | Owner | Next tasks |
|---|---|---|---|
| L1 Ingest | `receive, read_files, map_columns, confirm_mapping, extract_records` · `services/ingestion/`, `adapters/file_readers/` | _TBD_ | multi-sheet xlsx, merged cells, LLM mapping prompt tuning, multi-file merge |
| L4 Boundaries | `match_boundaries, resolve_boundaries` · `services/boundary_matching/`, `adapters/hcm/` | _TBD_ | run against a real HCM, map / lat-long resolution, aliases |
| L2/L3 Plan & engine | `build_plan, run_checks, gate, recalculate` · `services/planning/ calculation/ validation/` | _TBD_ | more rules, gate on all measures, scenarios |
| L5–L7 Insights & export | `compare_sources, suggest, review, export_package` · `services/suggestions/ export/` | _TBD_ | external comparison (Layer 6), more suggestions, HCM export (option A) |
| Platform | `api/ cli.py core/ pipeline/builder.py adapters/db/` · CI · DB | _TBD_ | Postgres checkpointer, persistence, auth, UI endpoints |

Team: Vansh Aggarwal (lead), Krishnadev, Shanoor. Fill this table in during the first sync.

**Shared files** need a heads-up in the team chat before you edit them: `domain/*`, `pipeline/state.py`, `pipeline/builder.py`, `pyproject.toml` and the package spec.

---

## 13. Coding standards

Enforced by tooling; CI and the PR checklist run the same commands.

### Tooling (must pass before you push)

```bash
uv run ruff format .        # formatting (line length 110)
uv run ruff check .         # lint: E,F,W,I,B,UP,SIM,N,RUF,PL,S
uv run mypy app             # strict typing
MP_ENV=test uv run pytest -q
```

### Python style

- **Type everything.** No untyped defs. Avoid `Any` except at JSON boundaries such as state dicts or LLM payloads.
- `from __future__ import annotations` at the top of every module.
- Use **Pydantic models** for data crossing a boundary (API, LLM, file, package), plain dataclasses for internal helpers, and `TypedDict` only for graph state.
- Write small pure functions. Prefer passing arguments over reading globals. Make arguments keyword-only (`*`) when a function takes more than three of them.
- **Naming:**
  - `snake_case` for functions and variables
  - `PascalCase` for classes
  - `UPPER_CASE` for constants
  - error classes end in `Error`
  - node names are verbs: `match_boundaries`.
- **Docstrings:** every module gets a one-paragraph docstring saying what it is for. Public functions get one line on *what* and *why*, not *how*.
- **Comments** explain *why*. Mark unfinished work as `TODO(<layer or name>): …`.
- Make imports absolute (`from app.domain.models import Issue`). Don't use star imports.
- Don't use `print` in library code; use `logging.getLogger(__name__)`. `print` is fine in `cli.py`.
- No magic numbers in logic. Thresholds go in `core/config.py`, campaign values in profiles.

### Errors

- Raise specific errors such as `CommandError`, `FormulaError` or `LLMError`. Never use a bare `except:`.
- Catch an exception only when you can handle it. Handling means turning bad data into an `Issue`.
- Fail loudly on programming errors, and gracefully on user data.

### Logging

- Use `logger.info` for node start and finish (the `@node` decorator already does this), `warning` for recoverable problems, and `exception` inside an `except` block.
- **Never log PII, file contents, tokens or secrets.** Log counts and IDs instead.

### Security and privacy

- Keep secrets in `.env`, which is gitignored, or in your shell. Never put them in code, tests or docs.
- **PII is dropped at extraction (D8).** Don't add PII fields to models. Don't send PII to the LLM.
- Never commit real microplan files, including KRIM-KRIM. Fixtures must be synthetic.
- Never use `eval` or `exec`; use the formula engine. Don't build SQL strings by hand.
- Check uploaded file types and sizes in the API.

---

## 14. Engineering principles

1. **Lineage or it didn't happen.** Every number points to a cell or a formula. The gate enforces this.
2. **Deterministic core.** The same input gives the same output: stable IDs, no randomness, no time-dependent logic in core code.
3. **Idempotent nodes.** Safe to re-run after a resume or a crash.
4. **Commands are the only writers.** Every change is an event: auditable and undoable.
5. **Data over code.** Campaign differences live in profiles.
6. **Ports and adapters.** Core code never knows whether it is talking to Claude, a fake, HCM or a JSON file.
7. **12-factor config.** Everything that differs between environments comes from env vars.
8. **Human in the loop where judgment matters.** Mapping, unknown places and suggestions.
9. **Small PRs.** One node, rule or feature per PR. Under 400 changed lines is the goal.
10. **Decide once, write it down.** A new design decision gets a D-number in §3 in the same PR.
11. **YAGNI.** Build what the current layer needs. Leave a `TODO` instead of a speculative abstraction.

---

## 15. Testing

| Kind | Where | Rule |
|---|---|---|
| Unit | `tests/test_<module>.py` | Every pure function. Fast, no I/O. |
| Pipeline e2e | `tests/test_pipeline_e2e.py` | The whole graph with FakeLLM and StaticBoundarySource, answering every interrupt |
| Fixtures | `tests/fixtures/` | **Synthetic only.** Make them realistic and messy: odd headers, title rows, subtotals, fill-down, misspelled values |
| LLM | n/a | Never call the real API in tests. Use a `FakeLLM` handler per schema |

- Each bug fix comes with a test that fails without the fix.
- Assert real numbers. For example, the e2e test checks that Alpha has 466 households, 24 bales and 2 trips by tricycle.
- Use the fixtures in `conftest.py` (`deps`, `graph`, `initial_state`). Don't build your own wiring.

---

## 16. Git workflow & definition of done

- **Branches:**
  - `niramaya` is our integration branch.
  - Work on `niramaya/<layer>-<short-desc>`, for example `niramaya/l4-localization-names`.
  - Open PRs into `niramaya`.
  - `niramaya` gets merged to `main` only when the team agrees.
- **Push remote:** `git@github-egov:egovernments/hcm-hackathon.git`, using the SSH alias. Use `git remote -v` to check.
- **Commits:** imperative mood, at most 72 characters, saying what and why. Examples: "Match villages phonetically when fuzzy score is low", "Fix fill-down across subtotal rows". One logical change per commit.
- **Rebase** your branch on `niramaya` before opening a PR. Don't force-push to `niramaya`.

**PR checklist (definition of done)**

- [ ] ruff format, ruff check, mypy and pytest are all green locally
- [ ] Tests added or updated, with synthetic fixtures only
- [ ] No secrets, PII or real microplan data in the diff
- [ ] New state keys, nodes or decisions documented in ARCHITECTURE.md
- [ ] Layer owner requested as reviewer; shared-file changes announced
- [ ] The CLI run still works: `uv run microplanner run tests/fixtures/messy_microplan.csv --boundaries tests/fixtures/boundaries.json --scope TST_DIST`

---

## 17. Local setup

```bash
# 1. Install uv: https://docs.astral.sh/uv/  (Windows: winget install astral-sh.uv)
cd microplanner
uv sync                                   # creates .venv from uv.lock
cp .env.example .env                      # defaults run fully offline (fake LLM)
                                          # for real Claude: ANTHROPIC_API_KEY=... and MP_LLM_PROVIDER=claude

# 2. Check that everything works
MP_ENV=test uv run pytest -q              # PowerShell: $env:MP_ENV="test"; uv run pytest -q
uv run microplanner run tests/fixtures/messy_microplan.csv \
    --boundaries tests/fixtures/boundaries.json --scope TST_DIST --out var/package.json

# 3. API
uv run uvicorn app.api.main:app --reload    # http://localhost:8000/docs

# 4. Real Claude (optional)
ant auth login        # or set ANTHROPIC_API_KEY in your shell
# then set MP_LLM_PROVIDER=claude in .env
```

> Claude Code users: if Claude Code warns that its own `/login` is expiring, run `/login` first.
> Otherwise it may switch to the `ant auth login` credentials and bill your Console organisation.

---

## 18. Status & roadmap

**Walking skeleton (done):**
- The whole graph runs end to end on synthetic data.
- Real foundations: domain model, commands and events, profile, formula engine, recalculation, column mapping, extraction, boundary matching, gate, transport suggestion, package builder, Claude and Fake LLM adapters, HCM boundary client, API and CLI.

**Next (per layer, see §12):**
1. Ingest: robust xlsx (multiple sheets, merged cells), merging several files, LLM mapping prompt.
2. Boundaries: localization names, live HCM call, resolution by map or lat/long.
3. Plan and engine: more check rules, gate over all measures, assumption editing, scenarios.
4. Insights: `compare_sources` against external data (Open Buildings, WorldPop; Layer 6), more suggestions.
5. Export: HCM project-factory templates (option A), then plan-service.
6. Platform: Postgres checkpointer and persistence, auth, UI endpoints, CI workflow.
7. Own database (D18): `adapters/db/` with SQLAlchemy + Alembic. Plan tables from `docs/layer2_canonical_model.dbml`, plus the LangGraph checkpoint tables.
8. Chat copilot (to be designed as its own layer): `chat_session` / `chat_message` tables, `POST /plans/{id}/chat`, Claude with read-only tools plus `propose_command` (dry-run first, then the user confirms).

**Open design questions:** Layer 2 questions 1–5 and 8–10 in `docs/LAYER_DESIGN.md`.

---

## 19. Glossary

| Term | Meaning |
|---|---|
| Microplan | Settlement-level plan: population, targets, commodities, teams, days, logistics |
| Health area (aire de santé) | Administrative area under a district, served by a health centre |
| Delivery point / site | Where distribution happens; serves several settlements |
| Settlement | A village or quarter (*village/quartier*) |
| LLIN | Long-lasting insecticidal net; packed in **bales** (often 50) |
| SMC / IRS | Seasonal malaria chemoprevention / indoor residual spraying |
| Campaign profile | JSON with columns, assumptions, formulas and measures for one campaign type |
| Assumption | A strategy value such as people per net. Always user-editable |
| Lineage | Where a value came from: file, sheet and cell, or a formula |
| Gate | Reconciliation check: every number traces back to the uploaded data |
| Checkpoint | A graph `interrupt()` waiting for a human answer |
| Microplan Package | Our fixed, generic JSON output (`domain/package.py`) |
| Tenant | eGov tenant (ours: `kb`) |
| Boundary | HCM administrative unit (code plus type) in a hierarchy (e.g. ADMIN) |
