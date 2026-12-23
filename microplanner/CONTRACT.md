# Team Contract — v1.0

> **One rule above all:** Krishnadev and Vansh meet at one place only: the **hand-off**
> described in §2. As long as both sides keep to it, each person can change everything on their own
> side without asking. Changing the hand-off (or any shared file, §4) needs both approvals.
>
> Contract version: **1.0** · Change log at the bottom.
>
> This describes the in-memory pipeline, which runs until L5 replaces it. In the database the hand-off is
> `sheet_row`, `value_mapping` and `boundary_match` ([docs/database.md](docs/database.md), Ch 3, 5 and 6).

---

## 1. Who owns what

```
 messy files ──► [ KRISHNADEV: Ingest + Boundaries ] ──► HAND-OFF ──► [ VANSH: Plan → Package ] ──► package
                  read · map · extract · match           (§2)          build · check · calc ·
                                                                       suggest · review · export
```

| Owner | Folders / files (owner merges freely, other person optional reviewer) |
|---|---|
| **Krishnadev** | `services/ingestion/` · `services/boundary_matching/` · `adapters/file_readers/` · `adapters/hcm/` · `pipeline/nodes/ingest.py` · `pipeline/nodes/boundaries.py` · `adapters/llm/prompts/map_*.md` · `tests/test_ingest*.py` · `tests/test_matching*.py` · `tests/fixtures/ingest/` |
| **Vansh** | `services/planning/` · `services/calculation/` · `services/validation/` · `services/suggestions/` · `services/export/` · `pipeline/nodes/plan.py` · `pipeline/nodes/insights.py` · `api/` · `cli.py` · `adapters/db/` (new) · `tests/test_plan*.py`, `test_engine*.py`, `test_checks*.py`, `test_export*.py` |
| **Shared** (both approve, §4) | `domain/*` · `utils/*` · `pipeline/state.py` · `pipeline/builder.py` · `pipeline/deps.py` · `core/config.py` · `adapters/llm/base.py` · `profiles/*.json` · `pyproject.toml` + `uv.lock` · `tests/conftest.py` · `tests/fixtures/contract/` · `tests/test_contract.py` · `tests/test_pipeline_e2e.py` · `CONTRACT.md` · `ARCHITECTURE.md` |

**Profile JSON is split by key**, so you won't edit the same lines:

| Keys | Owner |
|---|---|
| `columns` (descriptions, hints, types, allowed `values`), `required_columns` | Krishnadev |
| `assumptions`, `lookups`, `formulas`, `measures`, `totals_headline`, `dictionary`, `suggestion_rules` | Vansh |

> One cross-key link: the allowed `values` of `columns.transport_mode` must equal the row keys of
> `lookups.vehicle`. Changing either is a shared change.

---

## 2. The hand-off (what Krishnadev produces, what Vansh consumes)

After the `resolve_boundaries` node finishes, the graph state **must** contain these keys:

| State key | Type | Consumed by |
|---|---|---|
| `records` | `list[Record]` | `build_plan` |
| `boundary_matches` | `list[BoundaryMatch]` | `build_plan`, `boundary_unmatched` rule |
| `scope_name` | `str` | `build_plan`, package header |
| `excluded_rows` | `list[{"file_id","sheet","row","reason"}]` | package `quality` |
| `dropped_pii_cells` | `int` | package `quality` |
| `mappings`, `sheets` | as today | UI only (Vansh does not read them) |

### 2.1 `Record`: one village row

```json
{
  "record_id": "F1:Sheet1:7",
  "values":  { "health_area": "HA Alpha", "site": "Site Alpha 1", "settlement": "Kalgoa 1",
               "population": 900, "residence_type": "rural", "transport_mode": "motorbike" },
  "lineage": { "population": { "lineage_id": "L…", "file_id": "F1", "sheet": "Sheet1",
                               "cell": "D7", "raw": "900", "transforms": ["to_number"] }, "…": {} }
}
```

**Guarantees Krishnadev gives:**

| # | Guarantee |
|---|---|
| R1 | `record_id` = `"{file_id}:{sheet}:{1-based row}"`. It is unique and stable when the same file is re-run. |
| R2 | Keys in `values` are **canonical field names from the profile `columns`** only. There are no unknown keys. |
| R3 | Every record has a non-empty `settlement` and a numeric `population`. `health_area` is present whenever the file has it, after fill-down. |
| R4 | Types: fields of type `number` hold an `int` or `float`, never a string. `enum` fields hold an **allowed code** from the column's `values` (via the confirmed value map), e.g. `"motorbike"`. If a value was not recognised, the raw trimmed text is kept and its lineage carries `unrecognised_value`. |
| R5 | **Every key in `values` has an entry in `lineage`**, pointing to a real cell. Fill-down adds `fill_down:<cell>` to `transforms`. |
| R6 | There are **no PII fields** (`pii: true` columns never appear) and no subtotal, title or empty rows. Those rows go to `excluded_rows` instead. |
| R7 | Records keep their file order. Values are never invented. If a cell is empty, the key is absent. |

### 2.2 `BoundaryMatch`

This is `domain/models.py::BoundaryMatch`, serialised with `model_dump(mode="json")`:

| Field | Meaning |
|---|---|
| `record_key` | `health_area` level: the health-area name. `settlement` level: `"{health_area}/{settlement}"` |
| `record_id` | **(C1, to add)** the `record_id` for a settlement match, so two villages with the same name never collide |
| `level` | `"health_area"` or `"settlement"` |
| `name_in_file`, `boundary_code`, `boundary_name`, `score`, `candidates[{code,name,score}]` | as today |
| `status` | **After `resolve_boundaries`, only** `matched`, `new_settlement` or `unmatched`. `suggested` never crosses the hand-off. |

**Guarantees:**
- **B1:** exactly one match per distinct health area, and one per record at settlement level.
- **B2:** `boundary_code` is set **if and only if** `status == "matched"`, and it is a code inside the user's scope.
- **B3:** every human change is recorded as an `Event` with the `resolve_boundary` command.

### 2.3 Vansh's side of the deal

| # | Promise |
|---|---|
| V1 | Never reads `sheets` or `mappings`. Never re-parses files. |
| V2 | Never edits `records` or `boundary_matches`. Corrections happen through commands on `field_values`. |
| V3 | Builds entities only from `records` and matches. Any new need, such as "I need the GPS column", becomes a **contract change request** (§4), not a quick hack. |

### 2.4 The contract is executable

- `tests/fixtures/contract/records.json` and `boundary_matches.json` are the **golden hand-off**, made from `tests/fixtures/messy_microplan.csv`.
- **Vansh** builds and tests against these files. He doesn't need Krishnadev's code to work.
- **Krishnadev's** `tests/test_contract.py` checks that his pipeline output still matches the golden files. It compares schema and values, ignoring `lineage_id`.
- If a change on either side breaks `test_contract.py`, that change is a contract change (§4).

---

## 3. Rules both sides follow (so nodes never contradict each other)

| # | Rule |
|---|---|
| S1 | **State:** JSON values only (`model_dump(mode="json")`). A node returns only the keys it writes. A key is written by **one owner's nodes**, as listed in `pipeline/state.py`. |
| S2 | **Issues:** `rule` names are prefixed by area: `ingest_*`, `boundary_*` (Krishnadev); `plan_*`, `calc_*`, `suggest_*`, `gate_*` (Vansh). Every issue has a `dedupe_key`. Severity meanings are fixed: `fatal` stops the graph, `error` must be fixed before export, `warning` asks for review, `info` is for display. |
| S3 | **Events:** `command` names are verbs in snake_case and unique (`receive_files`, `confirm_mapping`, `resolve_boundary`, `create_plan_from_ingest`, `set_override`, …). Add yours to the table in ARCHITECTURE.md §6. |
| S4 | **IDs:** use `stable_id(...)` for anything that must survive a re-run. `new_id()` is only for events and lineage. |
| S5 | **No numbers from AI (D2):** an AI output schema holds pointers only. This applies to both sides. |
| S6 | **No secrets, PII or real microplan data** in code, tests or logs. |
| S7 | **Interrupt payloads** (`confirm_mapping`, `resolve_boundaries`, `review_suggestions`) belong to the node owner, but the UI depends on them. A change to their shape is a contract change. |
| S8 | **Settings:** add new ones to `core/config.py` with a default and to `.env.example` in the same PR. |

---

## 4. Changing the contract or a shared file

1. Open a **small PR that touches only the shared files**. Title it `contract: …`. Bump the version at the top and add a line to the change log.
2. **Both of you approve it.** Merge it **before** the feature PRs that need it.
3. Both of you rebase on `niramaya` the same day.
4. **Additive changes** (a new optional field, a new state key) are a minor bump, e.g. 1.0 → 1.1.
   **Breaking changes** (renaming or removing a field, changing a meaning) are a major bump and need a 10-minute call.

Open contract change requests are tracked at the bottom of this file. Anything not yet agreed there
**does not exist**. Don't code against it.

---

## 5. Git & sync

- **Branches:** `niramaya` is the integration branch. Work on `niramaya/kd-<desc>` or `niramaya/va-<desc>`. Open small PRs, under 400 lines if you can, and merge **at least once a day**. Never force-push to `niramaya`.
- **Merging:** the owner merges their own-area PRs once CI is green. Shared-file PRs need both approvals.
- **Done means:** `ruff format`, `ruff check`, `mypy app` and `pytest` are all green, and `test_contract.py` and `test_pipeline_e2e.py` pass.
- **Daily 10-minute sync:**
  1. What I merged.
  2. What I'm doing next.
  3. Any contract change request.
- **If the e2e test breaks on `niramaya`,** whoever merged last fixes it or reverts it. Do that first.

---

## Change log & open requests

| Version | Change | Agreed by |
|---|---|---|
| 1.0 | Initial contract | _pending: Vansh, Krishnadev_ |

| Request | Proposed by | Status |
|---|---|---|
| **C1:** add `record_id` to settlement-level `BoundaryMatch`; `build_plan` joins on it instead of the name path | Vansh | proposed |
| **C2:** `excluded_rows` items include `file_id` and `sheet`, not only `row` | Vansh | **done** (in the v1.0 draft) |
