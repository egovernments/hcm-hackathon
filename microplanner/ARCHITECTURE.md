# Microplanner — Architecture & Engineering Handbook

> **Team Niramaya · Smart Microplanning Tool for eGov DIGIT HCM**
> This is the overview. Tables, columns and the full story are in [docs/database.md](docs/database.md). If code
> and this doc disagree, fix one of them in the same commit. Design decisions live in the [Decision Log](#3-decision-log).

---

## Contents

1. [What we are building](#1-what-we-are-building)
2. [Product flow](#2-product-flow)
3. [Decision log](#3-decision-log)
4. [System architecture](#4-system-architecture)
5. [The flow of a plan](#5-the-flow-of-a-plan)
6. [Data model](#6-data-model)
7. [Repository layout](#7-repository-layout)
8. [Tech stack — and why](#8-tech-stack--and-why)
9. [AI usage rules](#9-ai-usage-rules)
10. [HCM integration](#10-hcm-integration)
11. [How to add something](#11-how-to-add-something)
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
| 1 | Every file has a different shape | `services/upload/` and `services/mapping/`: header detection, AI-first column and value mapping (checked by code), clean rows |
| 2 | Village names don't match official boundaries | `services/boundary_matching/`: matching inside the chosen area, the user decides the rest |
| 3 | Numbers are wrong / inconsistent | `services/calculation/` recalculates everything from formulas; `services/planning/issues.py` flags mismatches; `services/integrity/` checks the whole plan before it is final |
| 4 | Nobody knows where a number came from | Every value keeps its file, sheet and cell, or its formula (`location_value`) |
| 5 | No guidance on better choices | `services/suggestions/` (e.g. transport); the user accepts, edits or rejects |
| 6 | Output isn't in a usable format | `services/export/` → our generic **Microplan Package** and the same as an Excel file; HCM's own campaign file, filled with the targets |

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
  5. Engine: read → map → clean rows → match boundaries → build plan → check and suggest
     (the user confirms the mapping, decides unmatched places, and reviews the issues)
  6. Finalise: nine checks, then the Microplan Package (JSON) and an Excel file (docs/database.md, Ch 13)
  7. Fill HCM's own campaign file with the targets; the user uploads it to HCM (Ch 13.3)
```

---

## 3. Decision log

Full discussion is in `docs/LAYER_DESIGN.md` (kept locally, not in git; ask Vansh). Summary:

| ID | Decision | Consequence in code |
|---|---|---|
| D1 | **No RAG.** The agent gets domain context through `get_context(name)` returning curated JSON. | `adapters/llm/context.py`, `app/context/*.json` |
| D2 | **AI never writes numbers.** It returns pointers (column → field, name → code). The final checks prove that every file number is what its cell says. | `services/integrity/`; structured-output schemas contain no numeric data fields |
| D3 | One predefined canonical structure. | `adapters/db/models.py`, `domain/package.py` |
| D4–D7 | Files may be combined or separate; keep both submitted and computed values and show the comparison; no linking to external IDs at ingest. | `location_value`: `file_value`, `computed_value`, `user_value`, and `chosen` |
| D8 | **Drop PII** (names, phones) as soon as a column is recognised as personal. Its cells are removed from the stored rows. | `services/mapping/personal_data.py` |
| D9 | Synthetic test data only. Real microplans never enter git. | `tests/fixtures/` |
| D10 | Uploaded files contain **only ground data**. Strategy (assumptions, formulas) comes from the profile + the user. | `profiles/*.json`, `set_assumption` command |
| D11 | Boundary matching: user picks a scope → fuzzy match top-down inside it → human resolves the rest. Names with other numbers, kinds or extra words are never matched without a person. | `services/boundary_matching/names.py` (rules), `commands.py` |
| D12 | **HCM-specific for now.** Use eGov/HCM services directly. The engine keeps its own internal format; only the export is HCM-shaped. | `adapters/hcm/`, `services/export/` |
| D13 | Product flow above; our package is the primary goal. | §2 |
| D14 | **No workflow engine.** `microplan.status` in the database says where a plan stands, and each step is one command. (Until L5: LangGraph with the state in memory. It could not survive a restart, and the database already holds every step.) | `services/microplans/commands.py`, §5 |
| D15 | **Self-explanatory folders:** `services/` (business logic), `adapters/` (outside world), `utils/` (generic helpers), `core/` (settings). | §4, §7 |
| D16 | **AI-first mapping, checked by code.** The AI maps every column and every category value (pointers only). Code cross-checks; agreement means auto-confirmed, disagreement goes to the human. If the AI is unavailable, code alone decides and the human confirms the rest. A code guess never overrules an AI answer. | `services/mapping/matching.py`, `services/mapping/ai.py` |
| D17 | **Input data is in English.** No French or other synonyms; profile `hints` are optional English examples. | profiles, fixtures |
| D18 | **Own database** for the microplanner (Postgres + PostGIS). The eGov DB is read-only and is only used through HCM APIs. | `adapters/db/`, `migrations/` |

> Default values in profiles (people per net, nets per bale…) are **examples**, not universal truths.
> They are always shown to the user and can be changed. Never hardcode them in Python.

---

## 4. System architecture

Hexagonal (ports & adapters). Every folder answers one question:

| Folder | Question it answers | May import |
|---|---|---|
| `api/` | How does a user reach the engine? | everything |
| `services/` | **What is the business logic of each step?** Commands and queries, one sub-folder per step | `domain`, `utils`, `adapters/db`, and the *interfaces* of the other adapters |
| `domain/` | What are the things we talk about? (actor, campaign profile, package) | `utils`, `core` |
| `adapters/` | How do we talk to the outside world? (database, files, Claude, HCM) | `domain`, `utils`, `core` |
| `utils/` | Small generic helpers with no business meaning (text, ids, numbers) | nothing in this project |
| `core/` | Settings (and later logging) | nothing in this project |

```
  user ──► api/          routes: check the request, call one command, shape the answer
              │
              ▼
           services/     upload · mapping · boundary_matching · planning · calculation ·
              │          suggestions · outside_data · issues · integrity · export ·
              │          microplans · history
              │
       ┌──────┴───────┐
       ▼              ▼
    domain/        adapters/   db · storage · file_readers · file_writers · geo · llm · hcm
    actor · profile · package
              utils/ and core/ are used by all of them
```

**Rules of the layers**

- `utils/` and `core/` import nothing else from this project. `domain/` imports only those two.
- `services/` never builds an adapter. It gets the database session, the file store, the `LLMProvider`, the
  `BoundarySource` and the `PopulationGrid` as arguments, so tests can pass their own.
- **A command is one transaction.** The caller opens it (one per request); the command locks the plan, changes it
  and writes the history in it. Nothing is ever half saved.
- Never hold a transaction open while waiting for Claude or HCM: load, wait, then save.
- `calculation/` is pure: numbers in, numbers out.

---

## 5. The flow of a plan

The status of the plan says which step it is in. Everything is in the database, so a user can stop and go on
days later.

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> mapping_review: upload a file
    mapping_review --> engine_running: build
    engine_running --> issue_review: built
    issue_review --> mapping_review: reopen the mapping
    issue_review --> final: finalise, all checks pass
    final --> issue_review: reopen the review, with a reason
```

| Step | The user | Code | Spec |
|---|---|---|---|
| Upload | uploads files | `services/upload/` | Ch 2, 3 |
| Mapping | confirms what columns and values mean | `services/mapping/` | Ch 4, 5 |
| Places | decides what the matching is not sure of | `services/boundary_matching/` | Ch 6 |
| Plan | changes numbers, rates, villages and sites | `services/planning/` | Ch 7 to 9 |
| Issues | accepts, edits or rejects each one | `services/issues/`, `planning/fixes.py` | Ch 11 |
| Outside data | loads last campaign's households (WorldPop needs no action) | `services/outside_data/` | Ch 10 |
| Buildings | says where the sites are, loads outlines, switches buildings on; decides about gaps and camps | `services/buildings/`, `planning/positions.py` | Ch 10.9 |
| Final | finalises, downloads the files | `services/microplans/finalise.py`, `integrity/`, `export/` | Ch 13 |

---

## 6. Data model

The 20 tables are described one by one in [docs/database.md](docs/database.md). The ideas behind them:

### Places

A `location` is a district, health area, site or settlement. `parent_id` says where it is, `served_by_id` which
site delivers to a village. A rebuild finds places again and keeps their ids, and it keeps the places a user added
and the villages a user moved.

### One number, fully explained

A `location_value` has three slots: `file_value` (with its cell), `computed_value` (with its formula) and
`user_value` (with a reason). `chosen` says which one counts, `final_value` is that one. Our formula wins over the
file; the user wins over both, until the user decides otherwise.

### Commands and history (the only way to change a plan)

Every change is a function in `services/*/commands.py` or `planning/places.py`. It locks the plan, checks that
its status allows the change, does it, recalculates only the sites it touches, and writes one `change_log` row with
who, what, before, after and why. The history can't be edited (database trigger).

### Issues

An `issue` is something a person should look at. `blocking` ones keep the plan from becoming final. Its
`suggested_fix` is a command, e.g. `{"command": "add_settlement", "name": "Tikem Sud", ...}`: Accept runs it, Edit
runs it with the user's own values. An issue whose cause is gone closes itself.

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
| `hcm_target_columns` | Which measure goes into which target column of HCM's campaign file? | `HCM_ADMIN_CONSOLE_TARGET` ← `target.households` |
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

### Microplan Package (`domain/package.py`, version 2.1)

The fixed output, the same for every campaign type: `header`, `dictionary`, `geography`, `strategy`, `results`,
`quality` and `lineage` (Ch 13.3). `results` holds the numbers by section (targets, commodities, workforce,
logistics). A number with `rollup: true` is a sum already: add up only the others. Version 2.1 added
`quality.outside_data`: the sources the plan was compared with.

**Changing its shape is a breaking change.** It needs a version bump and agreement from the whole team.

---

## 7. Repository layout

```
microplanner/
├── ARCHITECTURE.md          ← this file
├── README.md                ← quickstart, the API step by step
├── docs/database.md         ← the spec: every table, with one story from start to end
├── docker-compose.yml       ← local Postgres + PostGIS
├── migrations/              ← Alembic, one migration per layer
├── scripts/                 ← demo_L0.py … demo_L8.py: each layer, compared with the spec; demo_L6_score.py, demo_L7_score.py;
│                              cut_buildings.py: the plan's area out of Google's file
├── app/
│   ├── api/                 ← FastAPI: routes, schemas, dependencies
│   ├── services/            ← BUSINESS LOGIC
│   │   ├── templates/       ← campaign templates into the database
│   │   ├── microplans/      ← create a plan, its status, finalise and reopen
│   │   ├── upload/          ← receive files, store their rows
│   │   ├── assistant/       ← questions in plain words: a LangGraph agent, its tools, the check of its numbers
│   │   ├── mapping/         ← what columns and values mean (AI first, checked by code), clean rows
│   │   ├── boundary_matching/ ← place names → HCM codes
│   │   ├── planning/        ← build the plan; change numbers, rates and places; checks
│   │   ├── calculation/     ← formulas (safe evaluator), the three slots and the winner
│   │   ├── suggestions/     ← better vehicles
│   │   ├── outside_data/    ← last campaign's households and WorldPop next to the plan
│   │   ├── buildings/       ← whose is every roof, gaps between villages, better places for camps
│   │   ├── issues/          ← raise, close and decide issues
│   │   ├── integrity/       ← the nine checks before a plan is final
│   │   ├── export/          ← the package, the Excel file, downloads, HCM's campaign file
│   │   └── history/         ← change_log
│   ├── adapters/            ← OUTSIDE WORLD: db, storage, file_readers, file_writers, geo, llm, hcm
│   ├── domain/              ← actor, profile, package
│   ├── utils/  core/        ← text, ids, numbers · settings, errors
│   ├── profiles/            ← campaign templates (JSON)
│   └── context/             ← get_context() JSON (D1)
└── tests/                   ← test_l<n>_*.py per layer, fixtures/ (synthetic)
```

---

## 8. Tech stack — and why

| Concern | Choice | Why |
|---|---|---|
| Language | Python 3.12+ | Team experience, data libraries |
| Package manager | **uv** | Fast, lockfile (`uv.lock`), one tool for venv and deps |
| Agent | **LangGraph** | The steps of the assistant (`services/assistant/agent.py`). Its tracing to LangSmith is always off |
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
| Database | Postgres + PostGIS, SQLAlchemy 2, Alembic | Constraints keep the plan consistent; points on the map |
| Population grid | rasterio | Reads only the part of WorldPop's GeoTIFF around our villages; its wheels bring GDAL along |

---

## 9. AI usage rules

AI is used only where rules can't do the job, and it never owns a number.

1. **AI first, checked by code (D16).** The AI proposes, code cross-checks, a human settles disagreements.
   For example, `services/mapping/ai.py` asks the AI for every column; a column is only
   auto-confirmed when code independently reaches the same answer.
2. **Pointers, not numbers (D2).** Output schemas return choices from an allowed list, such as a field name, a boundary code or a row index. They have no free-form numeric data. Validate the answer against the allowed list, and drop anything outside it.
3. **AI answers alone are never final.** An AI answer that code doesn't confirm waits for the user.
4. **Structured output for files.** Use `LLMProvider.structured(system, prompt, schema)` with a Pydantic schema. Don't parse free text. Only the assistant talks in free text (`LLMProvider.converse`, `services/assistant/`): its tools read and calculate, none writes, and code checks that every number of an answer came from a tool.
5. **Context through `get_context(name)` (D1).** Curated JSON lives in `app/context/`. There is no RAG or vector database.
6. **Prompts live in files** under `adapters/llm/prompts/*.md`, loaded with `load_prompt(name)`. They are reviewed in PRs like code.
7. **No PII to the LLM.** Send headers, and distinct values of category (enum) columns only. Never send other cell values. The assistant's tools also give it names of places, their sums, rates and open questions; never households, staff or contacts.
8. **Tests never call the real API.** Use `FakeLLM` and register a handler per schema. CI must pass offline.
9. **Handle failure.** `ClaudeProvider` raises `LLMRefusalError` or `LLMError`. The mapping catches these, logs them and carries on with what code alone is sure of.
10. **Model and effort come from config** (`MP_LLM_MODEL`, `MP_LLM_EFFORT`). Never hardcode them. `ClaudeProvider` turns on server-side refusal fallbacks (`fallbacks="default"`).

To add an AI step:
1. Write a prompt `.md` file.
2. Write an output schema.
3. Write a pure function that takes `llm: LLMProvider`.
4. Write a FakeLLM handler.
5. Write a test.
6. Call the function outside a transaction (see `services/mapping/propose.py`).

---

## 10. HCM integration

Code lives in `adapters/hcm/`. Always use Protocols so tests can use the static fakes.

**Verified in the HCM code:**
- **Boundaries:** call `POST {base}/boundary-service/boundary-relationships/_search?tenantId=&hierarchyType=&codes=&includeChildren=true`, with body `{RequestInfo}`.
  - The response is `TenantBoundary[0].boundary[]`, a tree of `{code, boundaryType, children}`.
  - This is implemented in `HcmBoundarySource`.
- Boundary entities can carry `geometry`. Household and facility addresses have lat/long.
- MDMS `hcm-microplanning.HypothesisAssumptions` holds the default assumptions for each campaign type and distribution strategy. We'll use them later to seed profiles.
- project-factory offers `data/_generate`, `data/_create` and `data/_download`. We fill the file these calls make (Ch 13.3), without calling them.
- plan-service operations support only `+ − × ÷ % **`. Our formulas that use `ceil` and similar need translating when we export to it.

**Still to verify:**
- Boundary names come from localization (module `hcm-boundary-<hierarchy>`?). Until this is confirmed, `HcmBoundarySource` falls back to codes.
- Auth token flow for RequestInfo.
- MDMS search request shape.

**Environment:** the tenant is `kb`. The shared hackathon DB is read-only, and its credentials are only in `health-campaign-services/.env`. **Never copy them into this repo.**

---

## 11. How to add something

### Add a command (a new way to change a plan)

1. Write it in the `commands.py` of its service: lock the plan, check its status, change it, `record(...)` once.
2. If numbers depend on it, recalculate the sites it touches and call `check_numbers`.
3. Add a thin route and a schema that forbids unknown fields.
4. Test the change, each refusal, and what a rebuild does with it.

### Add a check that raises an issue

Add a function to `services/planning/issues.py` that returns `NewIssue`s, and its rule to the list that
`check_numbers` syncs. The `dedupe_key` must be the same for the same finding: then a rebuild does not raise it
twice, and it closes itself when the cause is gone.

### Add a suggestion

The same, with a `suggested_fix`. If its command is new, `planning/fixes.py` must be able to run it. If the user
may change values before accepting, list them in `EDITABLE`.

### Add a final check

Add a function to `services/integrity/checks.py` that returns a `Result`, its name to `CHECK_ORDER`, and a test
that breaks exactly what it guards.

### Add a campaign type

1. Copy `profiles/llin_mass_campaign.json` and edit it.
2. Add a fixture and a test from the file to the final plan.
3. Add Python only if it needs new logic.

---

## 12. Ownership

Who does what, and which layer comes next, is in [TEAM_PLAN.md](TEAM_PLAN.md).

Team: Vansh Aggarwal (lead), Krishnadev, Shanoor.

**Shared files** need a heads-up in the team chat before you edit them: `domain/*`, `adapters/db/models.py`, `pyproject.toml` and the package.

---

## 13. Coding standards

Enforced by tooling; CI and the PR checklist run the same commands.

### Tooling (must pass before you push)

```bash
uv run ruff format .        # formatting (line length 110)
uv run ruff check .         # lint: E,F,W,I,B,UP,SIM,N,RUF,PL,S
uv run mypy app tests migrations scripts   # strict typing
uv run pytest
uv run alembic check        # models and migrations agree
```

### Python style

- **Type everything.** No untyped defs. Avoid `Any` except for JSON values.
- `from __future__ import annotations` at the top of every module.
- Use **Pydantic models** for data crossing a boundary (API, LLM, file, package) and plain dataclasses inside.
- Write small pure functions. Prefer passing arguments over reading globals. Make arguments keyword-only (`*`) when a function takes more than three of them.
- **Naming:**
  - `snake_case` for functions and variables
  - `PascalCase` for classes
  - `UPPER_CASE` for constants
  - error classes end in `Error`
  - commands are verbs: `add_settlement`.
- **Docstrings:** every module gets a one-paragraph docstring saying what it is for. Public functions get one line on *what* and *why*, not *how*.
- **Comments** explain *why*. Mark unfinished work as `TODO(<layer or name>): …`.
- Make imports absolute (`from app.adapters.db.models import Issue`). Don't use star imports.
- Don't use `print` in library code; use `logging.getLogger(__name__)`. `print` is fine in `scripts/`.
- No magic numbers in logic. Thresholds go in `core/config.py`, campaign values in profiles.

### Errors

- Raise the errors of `core/errors.py`; the API turns them into 404, 409, 413 or 422. Never use a bare `except:`.
- Catch an exception only when you can handle it. Handling means turning bad data into an `Issue`.
- Fail loudly on programming errors, and gracefully on user data.

### Logging

- Use `warning` for recoverable problems, and `exception` inside an `except` block.
- **Never log PII, file contents, tokens or secrets.** Log counts and IDs instead.

### Security and privacy

- Keep secrets in `.env`, which is gitignored, or in your shell. Never put them in code, tests or docs.
- **PII is removed when a column is recognised as personal (D8).** Don't add PII fields to models. Don't send PII to the LLM.
- Never commit real microplan files, including KRIM-KRIM. Fixtures must be synthetic.
- Never use `eval` or `exec`; use the formula engine. Don't build SQL strings by hand.
- Check uploaded file types and sizes in the API.

---

## 14. Engineering principles

1. **Lineage or it didn't happen.** Every number points to a cell, a formula or a user with a reason. The final checks enforce this.
2. **Deterministic core.** The same input gives the same numbers: no randomness, no time-dependent logic in the calculation.
3. **A rebuild is safe.** It keeps ids and everything the user decided, and says what it could not keep.
4. **Commands are the only writers.** Every change has a history row with who and why.
5. **Data over code.** Campaign differences live in profiles.
6. **Ports and adapters.** Core code never knows whether it is talking to Claude, a fake, HCM or a JSON file.
7. **12-factor config.** Everything that differs between environments comes from env vars.
8. **Human in the loop where judgment matters.** Mapping, unknown places and suggestions.
9. **Small commits.** One rule or feature each, with its tests.
10. **Decide once, write it down.** A new design decision gets a D-number in §3 in the same commit.
11. **YAGNI.** Build what the current layer needs. Leave a `TODO` instead of a speculative abstraction.

---

## 15. Testing

| Kind | Where | Rule |
|---|---|---|
| Unit | `tests/test_<module>.py` | Every pure function. Fast, no I/O. |
| API and commands | `tests/test_l<n>_*.py` | Real Postgres, `FakeLLM` and `StaticBoundarySource`; each test rolls back. `tests/plans.py` drives the plan screens |
| Fixtures | `tests/fixtures/` | **Synthetic only.** Make them realistic and messy: odd headers, title rows, subtotals, fill-down, misspelled values |
| LLM | n/a | Never call the real API in tests. Use a `FakeLLM` handler per schema |

- Each bug fix comes with a test that fails without the fix.
- Assert real numbers. For example, the final story has 4,891 people, 2,446 nets and 50 bales.
- Use the fixtures in `conftest.py` (`client`, `plan_id`, `db`). Don't build your own wiring.

---

## 16. Git workflow & definition of done

- **Branches:** all work goes straight to `microplan`, see [TEAM_PLAN.md](TEAM_PLAN.md). No PRs for now.
- **Push remote:** `git@github-egov:egovernments/hcm-hackathon.git`, using the SSH alias. Use `git remote -v` to check.
- **Commits:** `<type>(<scope>): <description> [L<n>]`, one logical change with its tests. History that was pushed is never
  rewritten.

**Definition of done**

- [ ] ruff format, ruff check, mypy and pytest are all green locally
- [ ] Tests added or updated, with synthetic fixtures only
- [ ] No secrets, PII or real microplan data in the diff
- [ ] Tables and decisions documented in docs/database.md and ARCHITECTURE.md
- [ ] The demos still run: `uv run python scripts/demo_L5.py`

---

## 17. Local setup

```bash
# 1. Install uv: https://docs.astral.sh/uv/  (Windows: winget install astral-sh.uv)
cd microplanner
uv sync                                   # creates .venv from uv.lock
cp .env.example .env                      # defaults run fully offline (fake LLM)
                                          # for real Claude: ANTHROPIC_API_KEY=... and MP_LLM_PROVIDER=claude

# 2. Check that everything works
docker compose up -d db && uv run alembic upgrade head
uv run pytest
uv run python scripts/demo_L8.py            # from the messy file to HCM's campaign file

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

Done: L0 to L8, from the messy file to the final package and HCM's campaign file. What each layer holds is in
[TEAM_PLAN.md](TEAM_PLAN.md). Next:

- Resolve places by map, aliases for old names.
- Roads, rivers and travel time instead of straight lines for camps.
- HCM login: the user from the auth token, roles, live households, rates and terrain to HCM's services.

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
| Final checks | Nine checks before a plan is final, e.g. every file number is what its cell says |
| Microplan Package | Our fixed, generic JSON output (`domain/package.py`) |
| Tenant | eGov tenant (ours: `kb`) |
| Boundary | HCM administrative unit (code plus type) in a hierarchy (e.g. ADMIN) |
