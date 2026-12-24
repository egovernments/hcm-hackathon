# The Microplanner Database: one chapter at a time

> The design of our own database (D18), told as a story: each chapter adds only the tables its step
> needs. This is the spec the code is reviewed against: table and column names here are the names in
> the code. If the code must differ, change this document in the same pull request.
>
> Schema diagram: [database.dbml](database.dbml) (paste into https://dbdiagram.io).
>
> | Layer | Builds the tables of | Status |
> |---|---|---|
> | L0 Foundation | Ch 1 `campaign_template`, `microplan` · Ch 11 `issue` · Ch 12 `change_log` | built |
> | L1 Upload | Ch 2 `uploaded_file`, `file_sheet` · Ch 3 `sheet_row` (raw) | built |
> | L2 Mapping | Ch 3 `sheet_row` (clean) · Ch 4 `column_mapping` · Ch 5 `value_mapping` | built |
> | L3 Boundaries | Ch 6 `boundary_match` (and `microplan.level_map`) | built |
> | L4 Plan | Ch 7 `location` · Ch 8 `location_value` · Ch 9 `plan_assumption` | built |
> | L5 Review + output | Ch 13 `integrity_check`, `microplan_output` (and editing an issue's fix, adding and moving places) | built |
> | L6 Outside data | Ch 10 `reference_dataset`, `reference_point`, `reference_value` | built |
> | L7 Buildings | Ch 10.9 `boundary_shape`, `building` (and positions of sites, Ch 7.4) | built |
> | L8 HCM export | no table: Ch 13.3 fills HCM's own campaign file | built |
> | L9 Collect data | Ch 14 `form_definition`, `collection`, `collection_area`, `collection_answer` | built |
>
> The same example runs through every chapter: the village **Kalgoa 1** in **HA Alpha**.

---

## Chapter 0: Before any table exists

**Tables so far: 0**

Before the user clicks anything, some things already exist. Most of them stay **outside** our database.
This chapter lists them, so later chapters can point back to them.

### 0.1 What already exists, and where it lives

| Thing | Where it lives | In our DB? |
|---|---|---|
| **HCM boundary tree** (District > Health Area > Village, with codes) | HCM's own tables, in the schema `hcm` of the same database (`scripts/hcm_tables.sql`; a test copy of the tree is in `tests/fixtures/boundaries.json`) | No. HCM owns it. We read it and never copy the whole tree. We only store the codes we matched to (Chapter 6). |
| **Campaign template** (fields, formulas, default rates for an LLIN campaign) | Written as `app/profiles/llin_mass_campaign.json` in the repo | **Yes, as a copy.** When the service starts, each template file is loaded into the `campaign_template` table (Chapter 1). Plans then point to a template row. |
| **Uploaded file bytes** (the actual .xlsx / .csv) | File storage on disk (later object storage) | Databases are bad at big binary files. The DB keeps the file's details and a fingerprint (Chapter 2). |
| **Last campaign in HCM** (households, facilities, outlines) | HCM's own tables, as above | Only what a plan needs: the households and outlines of its area, taken with every build (10.2). |
| **Staff of HCM** (who works in which health area) | HCM's own tables, as above: `eg_hrms_jurisdiction`, `eg_hrms_employee`, `eg_user`, `eg_userrole_v1` | Only the person who is asked, for each health area: id and name (14.4) |
| **Raw outside data** (WorldPop raster, files with buildings) | Files on the server. Households or outlines that HCM does not have: uploaded, read, not kept | These are millions of rows. We read only the part around our villages and keep households of our area only (Chapter 10). |

### 0.2 Our example: what the user brings

**HCM boundary tree** (what HCM already knows):

```
TST_DIST  Test District
├── TST_HA_A  HA Alpha
│   ├── TST_A_V1  Kalgoa 1
│   ├── TST_A_V2  Kalgoa 2
│   └── TST_A_V3  Dembé
└── TST_HA_B  HA Beta
    ├── TST_B_V1  Mouroum
    ├── TST_B_V2  Tikem-Nord
    └── TST_B_V3  Tikem Sud
```

**The messy file** the user will upload (`messy_microplan.csv`), exactly as it arrives:

| row | Health Area | Site Name | Village | Population | Residence Type | Distance (km) | Transport | Contact Person |
|---|---|---|---|---|---|---|---|---|
| 1 | *Microplan district TEST (synthetic data)* | | | | | | | |
| 2 | | | | | | | | |
| 3 | **Health Area** | **Site Name** | **Village** | **Population** | **Residence Type** | **Distance (km)** | **Transport** | **Contact Person** |
| 4 | HA Alpha | Site Alpha 1 | Kalgoa 1 | 900 | Urban | 0 | Motorbike | Test Person |
| 5 | | | Kalgoa 2 | 831 | | 2 | | |
| 6 | | | Dembe | 600 | | 5 | | |
| 7 | | Total Site Alpha 1 | | 2331 | | | | |
| 8 | HA Beta | Site Beta 1 | Mouroum | 1200 | Rural | 4 | Motor bike | |
| 9 | | | Tikem Nord | 450 | | 7 | | |
| 10 | | | New Settlement | 300 | | 3 | | |

Here's what's messy about it. Each mess will be handled by a later chapter:

| Mess | Example | Chapter |
|---|---|---|
| Title and blank rows above the header | rows 1–2 | 3 |
| Merged-looking cells (blank means "same as above") | rows 5–6 have no Health Area | 3 |
| A total row mixed in with the data | row 7 | 3 |
| A "Contact Person" column | "Test Person" | 4 (marked as personal data, and its cells are removed) |
| Headers in the user's own words | "Village" means our `settlement` | 4 |
| The same thing spelled two ways | "Motorbike" / "Motor bike" | 5 |
| Names that differ slightly from HCM | "Dembe" vs "Dembé", "Tikem Nord" vs "Tikem-Nord" | 6 |
| A place HCM doesn't know | "New Settlement" | 6 + 11 |
| A number that may be wrong | Kalgoa 1 = 900, but outside data says ~1,040 | 10 + 11 |

### 0.3 Ground rules for every table

These hold for all 26 tables, so later chapters won't repeat them.

| Rule | What it means | Why |
|---|---|---|
| **Own database** | Postgres + PostGIS, separate from HCM's database (D18) | We can change our tables without touching HCM |
| **`id`** | Every table has a text id: a short prefix for the table plus random hex, e.g. `mp_3f9a1c2b7d4e`, `iss_…` (the story shortens them to `mp_7f3a`) | Safe to create anywhere, and you can tell the table from the id |
| **`microplan_id` everywhere** | Every table has it, except `campaign_template` (shared by all plans) and `microplan` itself | "Give me everything for this plan" and "delete this plan" are one query each |
| **`created_at`** | Every table has a timestamp | Ordering and auditing |
| **No personal data** | We need counts per place, not data about people. Real sheets do have columns with names and phone numbers: once such a column is recognised, its cells are removed (3.1). Users are stored as HCM ids, never names (D8). One agreed exception: the name of the person who answers for a health area (14.4) | Privacy |
| **AI never writes a number** | AI only says which column or code something is; code computes every number (D2) | Every number can be traced to a file cell or a formula |
| **Names** | Singular, snake_case, plain English (`location`, not `entities`) | Anyone can read the schema |

### 0.4 The journey ahead

```
Ch 1  campaign_template, microplan   the strategy + the plan itself         2
Ch 2  uploaded_file, file_sheet      the files and the tabs inside them     4
Ch 3  sheet_row                      every row, kept or skipped             5
Ch 4  column_mapping                 "Village" means settlement             6
Ch 5  value_mapping                  "Motor bike" means motorbike           7
Ch 6  boundary_match                 "Kalgoa 1" means TST_A_V1              8
Ch 7  location                       the plan tree                          9
Ch 8  location_value                 every number + where it came from     10
Ch 9  plan_assumption                rates and ratios used                 11
Ch 10 reference_dataset / _point / _value   outside data                   14
Ch 11 issue                          everything needing a decision         15
Ch 12 change_log                     who changed what                      16
Ch 13 integrity_check / microplan_output    final check + package          20
Ch 14 form_definition, collection / _area / _answer   ask the field        24
```

The product flow (D13) maps onto chapters like this:

| User does | Chapters |
|---|---|
| Names the plan, picks campaign type and boundary | 1 |
| Uploads the file, or collects the data from the field | 2–5, or 14 |
| (engine runs) | 6–10 |
| Reviews issues | 11–12 |
| Downloads the package | 13 |

---

## Chapter 1: Choose a template, start a microplan

**New tables: `campaign_template`, `microplan` · Tables so far: 2**

### 1.1 What happens

**When the service starts** (no user involved): each template file in `app/profiles/` is loaded into `campaign_template`. A row is added only if that code and version isn't there yet.

**On the first screen** the user:
1. types a name: *"LLIN 2026 – Test District"*
2. picks a campaign type from a dropdown. The dropdown is filled from `campaign_template` (active rows only): *LLIN mass distribution*
3. picks the area the plan covers: *Test District* (`TST_DIST`)

This adds one row to `microplan`. Nothing has been uploaded yet.

---

### 1.2 Table 1: `campaign_template`

#### Why we need it

| Need | How this table meets it |
|---|---|
| The dropdown needs a list of campaign types | `SELECT … WHERE is_active` |
| A plan must keep the **exact** strategy it was built with, even after the template changes | Each version is its own row and is never edited. The plan points to one row |
| Chapters 4, 8 and 9 need to know which fields, formulas and default rates apply | `definition` holds the whole template |
| "Which plans still use the old LLIN v1?" | A simple join, instead of searching JSON files |

The JSON file in the repo stays the place where a template is **written** (reviewed in pull requests). The table is where it's **used**.

#### Columns

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `tpl_llin_v2` | Row id |
| `code` | text | `llin_mass_campaign` | The template's name in code (= `profile_id` in the JSON) |
| `version` | int | `2` | Goes up with every change. **`code` + `version` is unique** |
| `label` | text | LLIN (bed net) mass distribution | Shown in the dropdown |
| `definition` | jsonb | `{"columns": {…}, "formulas": {…}, …}` | The whole template file |
| `definition_sha256` | text | `e71b…9d` | Fingerprint of the file. If a file changes without a new version number, startup refuses to load it |
| `is_active` | bool | true | Shown in the dropdown for new plans. Old versions stay for old plans |
| `created_at` | timestamp | 2026-12-01 09:00 | When it was loaded |

#### What's inside `definition` (summary)

| Key | Holds | Used in |
|---|---|---|
| `levels` | district → health_area → settlement | Ch 7 |
| `columns` | The fields to look for in files (population, village, transport…) with hints | Ch 4, 5 |
| `assumptions` | Default rates: people per net, nets per bale… | Ch 9 |
| `formulas` | households, nets, bales, teams, days, trips | Ch 8 |
| `lookups` | Tables like vehicle → bales per trip | Ch 8 |
| `measures` / `suggestion_rules` | Output fields and transport suggestions | Ch 11, 13 |
| `hcm_target_columns` | Which measure goes into which target column of HCM's campaign file (version 5 and later) | Ch 13.3 |

It's kept as one `jsonb` column rather than split into tables, because nothing in the database queries inside it. The engine reads it as a whole.

#### Sample rows

| id | code | version | label | is_active |
|---|---|---|---|---|
| `tpl_llin_v1` | llin_mass_campaign | 1 | LLIN (bed net) mass distribution | false |
| **`tpl_llin_v2`** | llin_mass_campaign | 2 | LLIN (bed net) mass distribution | **true** |

Version 1 is no longer offered, but it stays because the old plan `mp_2b10` uses it.

---

### 1.3 Table 2: `microplan`

#### Why we need it

Every later table hangs off this one. All the rows, numbers and issues of later chapters need a plan to belong to. Without it, two plans for the same district would get mixed up.

| Question | Column | Used in |
|---|---|---|
| Which strategy? | `campaign_template_id` | Ch 4, 8, 9 |
| Which area? | `boundary_code` | Ch 6 (fuzzy matching only inside this part of the HCM tree, D11), Ch 10 (which outside data to load) |
| How far along? | `status` | The UI knows which screen to show |

#### Columns

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `mp_7f3a` | The plan's id |
| `campaign_template_id` | → `campaign_template.id` | `tpl_llin_v2` | The exact template version |
| `tenant_id` | text | `kb` | HCM tenant, so we call the right HCM services |
| `name` | text | LLIN 2026 – Test District | What the user typed |
| `boundary_code` | text | `TST_DIST` | The HCM boundary the plan covers |
| `boundary_type` | text | `District` | Its level in HCM |
| `boundary_name` | text | Test District | A copy for display only. HCM stays the owner; the code is what counts |
| `status` | enum | `draft` | See below |
| `data_source` | enum | `files` | `files`: the user uploads them (Ch 2–6). `collect`: the field answers a form (Ch 14). Chosen once, with the plan |
| `level_map` | jsonb | `{"district":"District","health_area":"HealthArea","settlement":"Village"}` | Our level → the tenant's HCM boundary type (Ch 6) |
| `reference_sources` | text[] | `{hcm_golden_set, worldpop}` | Which outside sources to use (Ch 10). The first build adds `google_open_buildings` if the server has a file of buildings |
| `created_by` | text | `u_91c2` | HCM user id. **An id, never a name** (D8) |
| `created_at` / `updated_at` | timestamp | 2026-12-22 10:02 | |

#### Status lifecycle

```
draft ──► mapping_review ──► engine_running ──► issue_review ──► final
 (created)  (user confirms      (Ch 6–10,          (Ch 11–12,       (Ch 13,
            columns, Ch 4–5)    no user action)    user decides)    package ready)
```

The status can go backwards: a new upload during `issue_review` sends the plan back to `mapping_review`, and a final plan can be opened again for review, with a reason (Ch 13.3).

#### Sample rows

| id | campaign_template_id | tenant_id | name | boundary_code | boundary_type | boundary_name | status | created_by |
|---|---|---|---|---|---|---|---|---|
| **`mp_7f3a`** | tpl_llin_v2 | kb | LLIN 2026 – Test District | TST_DIST | District | Test District | **draft** | u_91c2 |
| `mp_2b10` | tpl_llin_v1 | kb | LLIN 2025 – HA Beta pilot | TST_HA_B | HealthArea | HA Beta | final | u_91c2 |

**`mp_7f3a` is our example from now on.** `mp_2b10` shows two things:
- a plan can cover any level of the tree, here a single health area
- an old plan keeps pointing to the old template

---

### 1.4 What you can now answer

```sql
-- Dropdown on the first screen
SELECT id, label FROM campaign_template WHERE is_active;

-- My plans, with their template
SELECT m.name, m.status, t.code, t.version
FROM microplan m JOIN campaign_template t ON t.id = m.campaign_template_id
WHERE m.tenant_id = 'kb' AND m.created_by = 'u_91c2' ORDER BY m.created_at DESC;
```

### 1.5 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The rates **this plan** uses (the user may change 2.5 people per net to 2.0) | Ch 9 `plan_assumption`. The template only gives the starting value |
| Files | Ch 2 |
| The HCM boundary tree below `TST_DIST` | Stays in HCM (Ch 0) |
| The user's name or email | Nowhere (D8) |

### 1.6 The database so far

```
┌───────────────────┐ 1      n ┌──────────────┐
│ campaign_template │──────────│  microplan   │
└───────────────────┘          └──────────────┘
```

---

## Chapter 2: Upload files and see their sheets

**New tables: `uploaded_file`, `file_sheet` · Tables so far: 4**

### 2.1 What happens

The user drags `messy_microplan.csv` onto the upload screen. The API:
1. saves the bytes to file storage (Ch 0: bytes are not in the DB)
2. computes a fingerprint (sha256) of the bytes
3. adds **one row** to `uploaded_file`
4. opens the file, lists its tabs, and adds **one row per tab** to `file_sheet`

The rows inside a tab aren't read yet. That's Chapter 3.

---

### 2.2 Table 3: `uploaded_file`

#### Why we need it

| Need | How this table meets it |
|---|---|
| A plan can have **several files**: one per health area, or a corrected copy later | One row per file, each pointing to its `microplan_id` |
| Every number must trace back to its file (D2) | Later chapters point back here, through `file_sheet` |
| "Did the user upload the same file twice?" | Same `sha256` within one plan means the same bytes, so we warn |
| "Which exact file was this plan built from?" | `sha256` proves it, even if a file with the same name changes later |
| A file we can't open (wrong type, broken xlsx) | `status = failed` plus `error_message` |

#### Columns

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `F1` | |
| `microplan_id` | → `microplan.id` | `mp_7f3a` | |
| `original_name` | text | messy_microplan.csv | The name on the user's computer |
| `file_type` | enum `csv` / `xlsx` / `form` | csv | Which reader opens it (`app/adapters/file_readers/`). `csv` also covers `.tsv` and `.txt`: text with commas, semicolons or tabs, including Excel's "Unicode Text". `form` is an accepted answer of the field, made by a build (14.8). Empty for any other type |
| `size_bytes` | int | 392 | |
| `sha256` | text | `58d4…d1` | Fingerprint of the exact bytes |
| `storage_path` | text | uploads/mp_7f3a/F1.csv | Where the bytes are kept. Empty when `failed`: those bytes are not kept |
| `status` | enum | `opened` | `received` → `opened`, or `failed` |
| `error_message` | text | | Only when `failed` |
| `replaces_file_id` | → `uploaded_file.id` | | Set when this is a corrected version of an earlier file |
| `uploaded_by` | text | `u_91c2` | HCM user id (D8) |
| `created_at` | timestamp | 2026-12-22 10:05 | |

#### Sample rows

| id | microplan_id | original_name | file_type | sha256 | status | error_message | replaces_file_id |
|---|---|---|---|---|---|---|---|
| **`F1`** | mp_7f3a | messy_microplan.csv | csv | 58d4…d1 | opened | | |
| `F2` | mp_7f3a | photo_of_register.jpg | — | 44d0…12 | failed | Only .csv, .tsv, .txt and .xlsx are supported | |
| `F7` | mp_2b10 | ha_beta_2025.xlsx | xlsx | b3f9…0c | opened | | |
| `F8` | mp_2b10 | ha_beta_2025_fixed.xlsx | xlsx | 51aa…e4 | opened | | F7 |

What each row shows:
- **`F1`**: our example. Everything from Chapter 3 on comes from it.
- **`F2`**: a failed upload is still recorded, so the user sees the reason. It has no sheets, and its bytes are
  not kept: a photo of a register could show names (D8).
- **`F7` / `F8`**: `F8` corrects `F7`. `F7` is kept for history but no longer used. A file has at most one
  corrected version (the next correction replaces `F8`), and a failed upload never retires the old file.

---

### 2.3 Table 4: `file_sheet`

#### Why we need it

One file can have several tabs, and **each tab has its own header row and its own column meanings**. In an xlsx, "Villages" has the data and "Notes" is just text.

| Need | How this table meets it |
|---|---|
| "How many sheets does this file have?" | One row per tab |
| "Which sheet did we use, and which did we ignore (and why)?" | `status` + `ignore_reason` |
| "Where does the header start on this sheet?" | `header_row_number`, filled in Ch 4 |
| "What did each sheet's headers map to?" | `column_mapping` rows point to their sheet (Ch 4) |
| "How many rows did we keep or skip on this sheet?" | `rows_kept` / `rows_skipped`, filled in Ch 3 |

The relationship chain becomes **file → sheet → rows / column mappings**: each row and each mapping knows exactly which tab it came from.

#### Columns

| Column | Type | Example | Meaning | Filled in |
|---|---|---|---|---|
| `id` | text | `S1` | | Ch 2 |
| `microplan_id` | → `microplan.id` | `mp_7f3a` | | Ch 2 |
| `uploaded_file_id` | → `uploaded_file.id` | `F1` | Which file | Ch 2 |
| `sheet_name` | text | messy_microplan | The tab name. A csv has one tab, named after the file | Ch 2 |
| `sheet_index` | int | 0 | Its position in the file (0 = first) | Ch 2 |
| `total_rows` | int | 11 | Rows in the tab, including title and blank rows | Ch 2 |
| `total_columns` | int | 8 | | Ch 2 |
| `status` | enum | `pending` | `pending` → `used` or `ignored` | Ch 2 → 4 |
| `ignore_reason` | text | | "No header found", "No column for settlement", "Column B holds numbers, not village names", "No village rows below the header", or the user's own words | Ch 4 |
| `header_row_number` | int | *(empty for now)* → `3` | Which row holds the headers | Ch 4 |
| `rows_kept` / `rows_skipped` | int | *(empty for now)* → `6` / `5` | | Ch 3 |
| `created_at` | timestamp | 2026-12-22 10:05 | | Ch 2 |

#### Sample rows (right after upload)

| id | microplan_id | uploaded_file_id | sheet_name | sheet_index | total_rows | total_columns | status | ignore_reason | header_row_number |
|---|---|---|---|---|---|---|---|---|---|
| **`S1`** | mp_7f3a | F1 | messy_microplan | 0 | 11 | 8 | pending | | |
| `S7` | mp_2b10 | F8 | Villages | 0 | 42 | 9 | used | | 2 |
| `S8` | mp_2b10 | F8 | Notes | 1 | 6 | 1 | ignored | No header found | |

- **`S1`**: our example's only sheet. It waits until Chapter 4 finds its header (row 3).
- **`S7` / `S8`**: the old plan's xlsx. One tab was used and one ignored, and the reason is recorded.

---

### 2.4 What you can now answer

```sql
-- How many sheets per file, and how many were used?
SELECT f.original_name, count(s.id) AS sheets,
       count(*) FILTER (WHERE s.status = 'used') AS used
FROM uploaded_file f LEFT JOIN file_sheet s ON s.uploaded_file_id = f.id
WHERE f.microplan_id = 'mp_2b10' GROUP BY f.original_name;

-- Same file uploaded twice?
SELECT sha256, count(*) FROM uploaded_file WHERE microplan_id = 'mp_7f3a'
GROUP BY sha256 HAVING count(*) > 1;
```

After Chapter 4 this gives the "what did each sheet map to" view:
```sql
SELECT s.sheet_name, c.header_text, c.field FROM file_sheet s
JOIN column_mapping c ON c.file_sheet_id = s.id WHERE s.uploaded_file_id = 'F1';
```

### 2.5 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The bytes | File storage (Ch 0) |
| The rows inside a sheet | Ch 3 `sheet_row` |
| What each column means | Ch 4 `column_mapping` |

### 2.6 The database so far

```
┌───────────────────┐ 1   n ┌──────────────┐ 1   n ┌────────────────┐ 1   n ┌────────────┐
│ campaign_template │───────│  microplan   │───────│ uploaded_file  │───────│ file_sheet │
└───────────────────┘       └──────────────┘       └────────────────┘       └────────────┘
                                                      ▲    │ replaces_file_id
                                                      └────┘ (optional, to itself)
```

---

## Chapter 3: Read the rows

**New table: `sheet_row` · Tables so far: 5**

### 3.1 What happens, in two moments

| Moment | What we know | What we write to `sheet_row` |
|---|---|---|
| **A. Right after upload** (this chapter) | Only the raw grid of cells | One row per sheet row, **every** row, exactly as typed. `status = pending` |
| **B. After the columns and values are confirmed** (Ch 4–5) | Which row is the header; which column is village, population… | For each row: `kept` or `skipped`, the reason, and the cleaned values |

Why two moments: we can't tell a data row from a title row until we know where the header is and what each column means (Chapter 4). But storing the raw rows **now** pays off at once:
- the mapping screen (Ch 4) shows a preview from the DB, without re-reading the file
- the AI gets sample values from the DB (Ch 5)
- if the user changes a mapping, moment B is simply run again on the stored rows

**The one exception: personal data.** Raw cells are never changed, except in a column marked `personal_data` (Ch 4). The cells below the header are then removed from `raw_cells`; the header stays, so the user sees what was removed. Between the upload and the mapping these cells are still in the table. The original file stays on disk, so if the mark was wrong and the user picks another field, the cells are read back from it.

### 3.2 Why we need this table

| Need | How this table meets it |
|---|---|
| Every number must point to the exact cell it came from (D2) | `row_number` + a column letter = the cell, e.g. `D4` |
| **Nothing is silently lost.** The user must see every row we didn't use, and why | Skipped rows stay in the table, with `skip_reason` |
| Blank cells that mean "same as above" | `filled_down` records which value was copied from which cell |
| The clean village record that the plan is built from (Ch 7–8) | `clean_values` on each `kept` row |

v3 had two tables, `ingest_record` (kept) and `excluded_row` (skipped). One table with a `status` is simpler: counting, listing and re-running all work on one place.

### 3.3 Columns

| Column | Type | Example (row 5) | Meaning | Filled in |
|---|---|---|---|---|
| `id` | text | `S1:5` | Sheet id + row number | A |
| `microplan_id` | → `microplan.id` | mp_7f3a | | A |
| `file_sheet_id` | → `file_sheet.id` | S1 | Which sheet | A |
| `row_number` | int | 5 | As in Excel: the first row is 1 | A |
| `raw_cells` | jsonb | `{"C":"Kalgoa 2","D":"831","F":"2"}` | Non-empty cells by column letter, exactly as typed. A csv holds only text; numbers in an xlsx stay numbers (`831`) and dates become ISO text | A |
| `status` | enum | `kept` | `pending` → `kept` / `skipped` | B |
| `skip_reason` | enum | | `above_header`, `header` (also when the header is repeated further down), `empty`, `subtotal`, `no_settlement_or_population` | B |
| `clean_values` | jsonb | see below | Standard field → clean value. Only on `kept` rows | B |
| `filled_down` | jsonb | `{"health_area":"A4","site":"B4",…}` | Which values were copied from a cell above | B |
| `created_at` | timestamp | | | A |

`clean_values` for row 5 (Kalgoa 2):

```json
{"health_area": "HA Alpha", "site": "Site Alpha 1", "settlement": "Kalgoa 2",
 "population": 831, "residence_type": "urban", "distance_to_site_km": 2, "transport_mode": "motorbike"}
```

`"831"` (text) became `831` (number), and `"Urban"` became the code `urban` (Ch 5). The four values the row left blank came from row 4.

#### What `clean_values` and `filled_down` are

**`raw_cells`** is the row *as the user typed it*, keyed by column letter. **`clean_values`** is the same row *as the engine understands it*, keyed by standard field name. Turning one into the other takes four steps:

| Step | Example (row 5) | Uses |
|---|---|---|
| 1. Column letter → field | `C` → `settlement`, `D` → `population` | Ch 4 `column_mapping` |
| 2. Text → number | `"831"` → `831`, `"1 200"` and `"1,200"` → `1200` | template says `population` is a number |
| 3. Text → allowed code | `"Urban"` → `urban`, `"Motor bike"` → `motorbike` | Ch 5 `value_mapping` |
| 4. Blank → value from above | Health Area blank → `HA Alpha` (from `A4`) | the fill-down rule below |

Why keep both: `raw_cells` is the **proof** (what the user really typed, never changed). `clean_values` is the **input** to the plan (Ch 7–8). If a mapping changes, `clean_values` is rebuilt from `raw_cells`.

**Fill-down.** In real microplans, a group value is written once, on the first row of its block, and the rows below are left blank. A blank means "same as above":

```
row 4  HA Alpha | Site Alpha 1 | Kalgoa 1 | 900 | Urban | Motorbike
row 5           |              | Kalgoa 2 | 831 |       |
row 6           |              | Dembe    | 600 |       |
```

So the engine copies the last value seen above. It does this only for the four group fields: `health_area`, `site`, `residence_type`, `transport_mode`. It never does it for `settlement` or `population`: a blank population is missing, not "same as above".

**Where copying stops.** A new health area starts a new block, so a blank site below it is really missing, and is not copied from the previous health area. In the same way, a new site stops the copying of residence type and transport. If a row types a new site but leaves the health area blank, the health area is still copied.

**Values on the total row.** Some files write a site's transport or facility type only on its "Total" row. It belongs to the site, so the site's village rows without a value get it, and `filled_down` names the cell of the total row. The total row itself is still skipped.

**Which rows are skipped.**

| `skip_reason` | When |
|---|---|
| `subtotal` | The village, site or health area contains the **whole word** "total", "totals" or "subtotal". The village "Totalpur" is kept |
| `no_settlement_or_population` | There is no village name, or no population we can read |

**Numbers we can't read** ("about 900") are never guessed. If it's the population, the row is skipped; any other number is left out of `clean_values` and the row is kept. Both raise one `unreadable_number` issue per sheet and field, which names the cells (Ch 11). One known limit: a single "1.250" is read as 1.25, because it may be a distance.

**`filled_down`** records every value that was copied, and the cell it was copied from: `{"health_area": "A4", "site": "B4", "residence_type": "E4", "transport_mode": "G4"}`. This keeps the proof honest. When Chapter 8 says "Kalgoa 2 is in HA Alpha", it can show **"copied from A4"** instead of claiming the value was typed in row 5. If the user disagrees ("row 6 should be HA Beta"), they can see exactly which copy to correct.

### 3.4 Sample rows: all 11 rows of sheet `S1`

**After moment A** (right after upload), every row looks like this:

| id | row_number | raw_cells | status |
|---|---|---|---|
| S1:1 | 1 | `{"A":"Microplan district TEST (synthetic data)"}` | pending |
| S1:2 | 2 | `{}` | pending |
| … | … | … | pending |

**After moment B** (once Ch 4–5 are confirmed):

| id | row | raw_cells (short) | status | skip_reason | clean_values (short) | filled_down |
|---|---|---|---|---|---|---|
| S1:1 | 1 | A: *Microplan district TEST…* | skipped | above_header | | |
| S1:2 | 2 | *(empty)* | skipped | above_header | | |
| S1:3 | 3 | A: Health Area, B: Site Name, … | skipped | header | | |
| **S1:4** | 4 | A: HA Alpha, B: Site Alpha 1, C: **Kalgoa 1**, D: 900, E: Urban, F: 0, G: Motorbike, H: Test Person | **kept** | | HA Alpha · Site Alpha 1 · **Kalgoa 1 · 900** · urban · 0 km · motorbike | |
| S1:5 | 5 | C: Kalgoa 2, D: 831, F: 2 | kept | | HA Alpha · Site Alpha 1 · Kalgoa 2 · 831 · urban · 2 km · motorbike | health_area A4, site B4, residence_type E4, transport_mode G4 |
| S1:6 | 6 | C: Dembe, D: 600, F: 5 | kept | | HA Alpha · Site Alpha 1 · Dembe · 600 · urban · 5 km · motorbike | same as row 5 |
| S1:7 | 7 | B: Total Site Alpha 1, D: 2331 | skipped | **subtotal** | | |
| S1:8 | 8 | A: HA Beta, B: Site Beta 1, C: Mouroum, D: 1200, E: Rural, F: 4, G: Motor bike | kept | | HA Beta · Site Beta 1 · Mouroum · 1200 · rural · 4 km · motorbike | |
| S1:9 | 9 | C: Tikem Nord, D: 450, F: 7 | kept | | HA Beta · Site Beta 1 · Tikem Nord · 450 · rural · 7 km · motorbike | health_area A8, site B8, residence_type E8, transport_mode G8 |
| S1:10 | 10 | C: New Settlement, D: 300, F: 3 | kept | | HA Beta · Site Beta 1 · New Settlement · 300 · rural · 3 km · motorbike | same as row 9 |
| S1:11 | 11 | *(empty)* | skipped | empty | | |

**Result: 6 kept, 5 skipped.** These two numbers are copied to `file_sheet.rows_kept` / `rows_skipped` (Ch 2).

Points worth noticing:
- **Row 4 is Kalgoa 1**: its population `900` is cell `D4`. Chapter 8 will point back to exactly this.
- **Row 7 isn't lost**: the user can see it was a subtotal. Chapter 13 can even check 900 + 831 + 600 = 2331.
- **Row 8 "Motor bike"** became the same `motorbike` code as row 4 "Motorbike" (Ch 5).
- **Column H "Contact Person"** is personal data (Ch 4). The table shows row 4 as uploaded; once the column is marked, `"H"` is removed from `raw_cells`, and it never reaches `clean_values`.
- **Row 10 "New Settlement"** is kept here. It's a real row in the file. Whether HCM knows this place is Chapter 6's question.

### 3.5 What you can now answer

```sql
-- What did we skip, and why?
SELECT row_number, skip_reason, raw_cells FROM sheet_row
WHERE file_sheet_id = 'S1' AND status = 'skipped' ORDER BY row_number;

-- Which values did we copy down instead of reading directly?
SELECT row_number, filled_down FROM sheet_row
WHERE file_sheet_id = 'S1' AND filled_down IS NOT NULL;
```

### 3.6 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| How we knew row 3 is the header, and that column C means "village" | Ch 4 `column_mapping` (+ `file_sheet.header_row_number`) |
| How we knew "Motor bike" = `motorbike` | Ch 5 `value_mapping` |
| Which HCM boundary "Kalgoa 1" is | Ch 6 `boundary_match` |
| Nets, bales, trips | Ch 8. A file row only holds what the user typed; everything computed lives on the plan |

### 3.7 The database so far

```
┌───────────────────┐   ┌───────────┐   ┌───────────────┐   ┌────────────┐ 1   n ┌───────────┐
│ campaign_template │──<│ microplan │──<│ uploaded_file │──<│ file_sheet │───────│ sheet_row │
└───────────────────┘   └───────────┘   └───────────────┘   └────────────┘       └───────────┘
```

---

## Chapter 4: Understand the columns

**New table: `column_mapping` · Tables so far: 6**

### 4.1 What happens

The rows of `S1` are stored (Ch 3, moment A). Now the engine works out **what the sheet means**:

1. **Find the header row.** It checks the first 30 rows and picks the one with the most cells that contain a template field name or hint, scoring 90 or more. At least 2 such cells are needed. Row 3 has all 8, so `file_sheet.header_row_number = 3`. If it's wrong, the user names the row and the sheet is mapped again.
2. **Map every header to a standard field**, AI first with a code cross-check (D16):
   - **AI** gets the headers and the template's field descriptions, and answers with a *field name* for each column letter, never a number (D2). It sees the headers only, never the cells. A field the template doesn't have is thrown away.
   - **Code** fuzzy-matches each header against the field names and `hints` in the template. It is strict: the **whole** header must match, so "Transport cost" is not a transport column (78.6).
   - Code is a **quiet check**: the user never sees it as a step. The AI's answer is what's shown; code only decides whether that answer is ticked automatically, and keeps things working when the AI is unavailable.
   - The two answers are combined (see 4.4).
3. **Check the cells.** A `settlement` column that mostly holds numbers is a count ("Villages: 12"), and a category column with more than 50 different values is not a category. Such a column becomes `unmapped`.
4. **Propose which sheets to use.** A sheet without villages and population (a summary, a budget, notes) becomes `ignored`, with the reason. The user can switch any sheet on or off.
5. **The user sees the mapping screen.** Confirmed columns are ticked; the rest need a click. Each sheet needs one *Confirm* from the user, even when everything is ticked. A sheet can be confirmed once its columns **and** values (Ch 5) are ticked; moment B of Ch 3 then runs.

### 4.2 Why we need this table

| Need | How this table meets it |
|---|---|
| Moment B of Ch 3 needs to know "column C = settlement" to build `clean_values` | One row per header, with its `field` |
| **AI-first, but checked** (D16): we must see what the AI said, what code said, and who decided | `ai_field`, `rule_field`, `method`, `is_confirmed` |
| The user overrides a mapping | `method = user`, plus who and when |
| "What did each sheet's headers map to?" (your question from Ch 2) | Join `file_sheet` → `column_mapping` |
| Learning later: the same header layout next time needs no AI (TODO in code) | Past confirmed rows are the memory |

### 4.3 Columns

| Column | Type | Example (column C) | Meaning |
|---|---|---|---|
| `id` | text | `S1:C` | Sheet + column letter |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `file_sheet_id` | → `file_sheet.id` | S1 | |
| `column_letter` | text | C | Matches the keys in `sheet_row.raw_cells` |
| `header_text` | text | Village | As typed in the header row |
| `field` | text | `settlement` | **The decision**: a template field, `extra_info`, `personal_data`, `not_needed`, or `unmapped`. A template field belongs to one column per sheet |
| `extra_label` | text | *(empty)* | Only with `extra_info`: the name it is kept under, e.g. "Storage" |
| `ai_field` | text | settlement | What the AI said (empty if the AI was not available) |
| `ai_confidence` | numeric 0–1 | 0.97 | The AI's own confidence |
| `ai_reason` | text | "Village is a settlement name" | Short reason, shown on the screen |
| `rule_field` | text | settlement | What code alone said |
| `rule_score` | numeric 0–100 | 100 | How well the header matched a hint |
| `method` | enum | `ai_and_rule` | `rule` / `ai` / `ai_and_rule` / `user` |
| `is_confirmed` | bool | true | Nothing moves on while a needed column is unconfirmed |
| `confirmed_by` | text | *(empty: auto)* | HCM user id when a person confirmed it |
| `confirmed_at` | timestamp | | |
| `created_at` | timestamp | | |

The possible values of `field`:

| Value | Meaning | Example |
|---|---|---|
| a template field | This column feeds that field | Village → `settlement` |
| `extra_info` | The plan has no use for it, but the user wants to keep it, under a name they choose (4.8b) | Net store |
| `personal_data` | Names or phone numbers of people. The cells are removed (3.1) | Contact Person |
| `not_needed` | Recognised, but deliberately not used. Chosen by the user | Cost |
| `unmapped` | Nothing fits; the column is ignored | "Remarks" |

### 4.4 How the AI and code answers are combined

| AI says | Code says (score ≥ 90?) | Result | `method` | Confirmed automatically? |
|---|---|---|---|---|
| X | X, confident | X | `ai_and_rule` | **Yes**: two independent sources agree |
| X | Y, or not confident | X | `ai` | **No**, the user checks. The screen shows both X and Y |
| "nothing fits" | Y, confident | nothing (`unmapped`) | `ai` | **No**, the user checks. The screen shows Y |
| "nothing fits" | not confident | nothing (`unmapped`) | `ai` | **Yes** |
| *(answered, but not for this column, or not validly)* | Y, confident | Y | `rule` | **No**, the user checks |
| *(AI not available)* | Y, confident | Y | `rule` | Yes |
| *(AI not available)* | not confident | nothing | `rule` | **No**, the user picks |
| *(anything)* | *(anything)* | the user's pick | `user` | Yes, by that user |

A code guess never overrules an answer of the AI. Two rules come on top of the table:

- **Personal data needs one source only.** If either the AI or code recognises it, the column is `personal_data` and its cells are removed. If they disagree, it isn't ticked.
- **Two columns want the same field.** The more trusted method wins (`ai_and_rule`, then `ai`, then `rule`), then the better score. The other column becomes `unmapped`. If both are equally trusted, the winner isn't ticked either: the user chooses.

If the AI can't be reached, it isn't asked again in the same request. Everything goes on with code alone.

### 4.5 Sample rows: sheet `S1`

The headers in our file are easy, so AI and code agree on all 8. The AI confidences below are illustrative; code scores are real (100 = exact hint match).

| id | header_text | ai_field | ai_conf. | rule_field | rule_score | **field** | method | confirmed |
|---|---|---|---|---|---|---|---|---|
| S1:A | Health Area | health_area | 0.98 | health_area | 100 | **health_area** | ai_and_rule | ✔ |
| S1:B | Site Name | site | 0.97 | site | 100 | **site** | ai_and_rule | ✔ |
| **S1:C** | **Village** | settlement | 0.97 | settlement | 100 | **settlement** | ai_and_rule | ✔ |
| **S1:D** | **Population** | population | 0.99 | population | 100 | **population** | ai_and_rule | ✔ |
| S1:E | Residence Type | residence_type | 0.95 | residence_type | 100 | **residence_type** | ai_and_rule | ✔ |
| S1:F | Distance (km) | distance_to_site_km | 0.93 | distance_to_site_km | 100 | **distance_to_site_km** | ai_and_rule | ✔ |
| S1:G | Transport | transport_mode | 0.94 | transport_mode | 100 | **transport_mode** | ai_and_rule | ✔ |
| S1:H | Contact Person | personal_data | 0.96 | personal_data | 100 | **personal_data** | ai_and_rule | ✔ |

So **Kalgoa 1's `900` in `D4`** means: column D → `population`, row 4 → kept. Chapter 8 will store it as that proof.

### 4.6 Sample rows: a harder sheet (old plan, `S7` "Villages")

This is where the table earns its place:

| id | header_text | ai_field | ai_conf. | rule_field | rule_score | **field** | method | confirmed | confirmed_by |
|---|---|---|---|---|---|---|---|---|---|
| S7:A | Health facility | health_area | 0.92 | health_area | 100 | **health_area** | ai_and_rule | ✔ | |
| S7:C | Locality | settlement | 0.95 | settlement | 100 | **settlement** | ai_and_rule | ✔ | |
| S7:D | Pop. 2025 (est.) | population | 0.90 | bales | 52.2 | **population** | **ai** | ✘ → ✔ | u_91c2 |
| S7:F | Km to post | distance_to_site_km | 0.71 | distance_to_site_km | 55.2 | **distance_to_site_km** | **ai** | ✘ → ✔ | u_91c2 |
| S7:H | Remarks | unmapped | | residence_type | 37.5 | **unmapped** | ai | ✔ | |

- **D**: the AI was right, but code couldn't confirm it: its best guess, `bales`, is far below 90. The user ticked it (`confirmed_by` is set).
- **F**: AI and code name the same field, but code isn't confident, so this one needs a click too.
- Ticking keeps the method, so the table still shows who proposed it. Only a **different** choice makes the method `user`.
- **H**: the AI says nothing fits, and code has no confident guess. Nothing from it reaches `clean_values`.

### 4.7 Required fields

The template says every sheet must have `health_area`, `settlement` and `population`. If no column maps to one of them, the sheet can't be confirmed. The screen shows *"No column for population"*.

A sheet with villages and population but no `health_area` waits for the user (`pending`). A sheet without a village or population column is proposed as `ignored`.

This is **not stored**: it's always worked out from `column_mapping` and the template, so it can never be out of date.

### 4.8 When the user changes a mapping

1. The row is updated: `field` = the new choice, `method = user`, `confirmed_by`, `confirmed_at`. If another column had that field, it becomes `unmapped`.
2. If the sheet was already confirmed, it goes back to `pending`: its clean rows are cleared and its issues closed. The user confirms it again.
3. The change is written to `change_log` (Ch 12).

A new name for an `extra_info` column changes no number, so step 2 is left out.

### 4.8b Extra information: columns the plan does not use

A file often says more than a plan needs, e.g. where a village stores its nets. The user can keep such a column with `field = extra_info` and a name (`extra_label`, at most 60 characters; without a name its header is used). Several columns of a sheet can be kept.

- It is **shown** with the village on the plan screen, in the package and on the Excel tab "Villages". It is **used nowhere**: no number, issue or check reads it.
- It is not stored a second time. It is read from `sheet_row.raw_cells` when somebody looks at the plan.
- **No data about people** (D8): a column that looks like names or phone numbers can't be kept, and a cell that holds a phone number or an e-mail address is left out.
4. On confirm, Ch 3 moment B runs again on the stored rows. No need to re-read the file.

Mapping a whole sheet again (e.g. with another header row) replaces all earlier choices for its columns. When a file is replaced by a newer one (Ch 2), its sheets leave the plan and their issues are closed.

All of this is possible only while the plan is in `mapping_review`.

### 4.9 What you can now answer

```sql
-- What each header of a file mapped to (your Ch 2 question)
SELECT s.sheet_name, c.column_letter, c.header_text, c.field, c.method
FROM file_sheet s JOIN column_mapping c ON c.file_sheet_id = s.id
WHERE s.uploaded_file_id = 'F1' ORDER BY s.sheet_index, c.column_letter;

-- Where AI and code disagreed
SELECT header_text, ai_field, rule_field, field FROM column_mapping
WHERE microplan_id = 'mp_2b10' AND ai_field IS DISTINCT FROM rule_field;

-- Is the sheet ready? (no unconfirmed needed column)
SELECT count(*) = 0 AS ready FROM column_mapping
WHERE file_sheet_id = 'S1' AND NOT is_confirmed AND field <> 'unmapped';
```

### 4.10 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The header row number | `file_sheet.header_row_number` (one per sheet, not per column) |
| What "Motor bike" or "Urban" means | Ch 5 `value_mapping` |
| The cell values themselves | Ch 3 `sheet_row.raw_cells` |

### 4.11 The database so far

```
┌───────────────────┐   ┌───────────┐   ┌───────────────┐   ┌────────────┐──<┌───────────┐
│ campaign_template │──<│ microplan │──<│ uploaded_file │──<│ file_sheet │   │ sheet_row │
└───────────────────┘   └───────────┘   └───────────────┘   └────────────┘   └───────────┘
                                                                  │
                                                                  └──<┌────────────────┐
                                                                      │ column_mapping │
                                                                      └────────────────┘
```

`sheet_row.raw_cells` keys (`"C"`) and `column_mapping.column_letter` (`C`) line up, which is how a cell finds its meaning.

---

## Chapter 5: Understand the values

**New table: `value_mapping` · Tables so far: 7**

### 5.1 What happens

Chapter 4 told us column G is `transport_mode`. But the template only allows these **codes** for it:

```
motorbike · tricycle · pickup · truck_6t · cart · canoe
```

and the file says `Motorbike` in row 4 and `Motor bike` in row 8. Chapter 8's formulas look up *"bales per trip for a motorbike"*, so every value must become exactly one allowed code first.

This applies only to **category fields** (`type: enum` in the template). They are listed in 5.1b. Numbers and names don't need it.

The steps:
1. For each category column, collect the **distinct** values from the kept rows' `raw_cells` (Ch 3): `{Motorbike, Motor bike}`.
   Before comparing, each value is **lowercased, trimmed, and has repeated spaces collapsed**, so `Motorbike`, `MOTORBIKE` and ` motorbike ` become one row (`raw_value = motorbike`). `Motor bike` stays separate, because the space is a real difference the AI and code must judge. What the user really typed stays in `sheet_row.raw_cells`.
2. **AI** gets the allowed codes and the distinct values, and answers with a code for each, or `unknown`. A code that isn't allowed is thrown away.
3. **Code quietly checks** with a fuzzy match against the allowed codes (the same table as in 4.4, with one difference: "no code fits" is never ticked automatically).
4. The **mapping screen** shows the values under their column. Uncertain ones need a click.
5. When the user confirms the sheet, Ch 3 moment B builds `clean_values`.

### 5.1b Which fields are category fields (HCM)

The template holds these 5 category fields since version 3. Each has its own allowed list, and a file value is only ever matched against its own field's list.

| Field | HCM MDMS master (`hcm-microplanning`) | Allowed codes | Status |
|---|---|---|---|
| `transport_mode` | `VehicleDetails` | motorbike, tricycle, pickup, truck_6t, cart, canoe | In the template |
| `residence_type` | *(none in HCM)* | urban, rural, rural_dense, rural_sparse, refugee_camp, nomadic_camp | In the template |
| `terrain` | `villageTerrain` | plain, hilly, mountainous, forest, riverine_swamp, desert | In the template. Suggested codes |
| `road_condition` | `villageRoadCondition` | paved, dirt_road, seasonal_only, no_road_footpath | In the template. Suggested codes |
| `facility_type` | `facilityType` | central_warehouse, district_warehouse, satellite_warehouse, health_facility, health_post, distribution_point | In the template. Suggested codes |

- **"Suggested"** means the codes are ours until we read the tenant's real MDMS values. The HCM UI loads these lists from MDMS, and they aren't in our repo.
- **HCM stores `terrain` and `roadCondition` per village** in `census.additionalDetails.accessibilityDetails`, so the HCM export knows where they go.
- **Strategy choices are never file values** (D10), so they're **not** in this table: distribution strategy (`FIXED_POST` / `HOUSE_TO_HOUSE` / `MIXED`), registration with distribution together or separately, and campaign type. They come from the template and the user.

Version 3 also reads three **number** fields that many files already contain: `households`, `nets` and `bales`, as submitted. They are kept in `clean_values`. Comparing them with our own results is Chapter 8's job.

### 5.2 Why we need this table

| Need | How this table meets it |
|---|---|
| Formulas and lookups need exact codes (Ch 8) | `raw_value` → `code` |
| The user decides **once per value, not once per row**. 300 villages saying "Motor bike" is one decision | One row per distinct value |
| AI-first, quietly checked (D16) | Same columns as `column_mapping` |
| A value with no allowed code ("Bicycle") must be visible, not silently dropped | `code` is empty, and an issue is raised (Ch 11) |

### 5.3 One decision per plan, not per sheet

A value means the same thing in every sheet of a plan: "Motor bike" is `motorbike` in sheet 1 and in sheet 5. So the table is keyed by **plan + field + raw value**, and the user never answers the same question twice.

`row_count` says how many kept rows use the value, so the screen can show *"Motor bike: 4 villages"*.

Only sheets that aren't ignored count.

### 5.4 Columns

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `vm_07` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `field` | text | `transport_mode` | Which category field |
| `raw_value` | text | motor bike | Lowercased, trimmed, spaces collapsed |
| `code` | text | `motorbike` | **The decision**: one allowed code, or empty if none fits |
| `ai_code` | text | motorbike | What the AI said |
| `ai_confidence` | numeric 0–1 | 0.96 | |
| `rule_code` | text | motorbike | What code alone said |
| `rule_score` | numeric 0–100 | 94.7 | |
| `method` | enum | `ai_and_rule` | `rule` / `ai` / `ai_and_rule` / `user` |
| `is_confirmed` | bool | true | |
| `confirmed_by` / `confirmed_at` | text / timestamp | | When a person decided |
| `row_count` | int | 3 | Kept rows using this value, filled-down ones included. 0 once no sheet uses it any more |
| `created_at` | timestamp | | |

**Unique:** (`microplan_id`, `field`, `raw_value`).

### 5.5 Sample rows: our plan `mp_7f3a`

Code scores are real; AI confidences are illustrative.

| id | field | raw_value | ai_code | ai_conf. | rule_code | rule_score | **code** | method | confirmed | row_count |
|---|---|---|---|---|---|---|---|---|---|---|
| vm_01 | residence_type | urban | urban | 0.99 | urban | 100 | **urban** | ai_and_rule | ✔ | 3 |
| vm_02 | residence_type | rural | rural | 0.99 | rural | 100 | **rural** | ai_and_rule | ✔ | 3 |
| vm_03 | transport_mode | motorbike | motorbike | 0.99 | motorbike | 100 | **motorbike** | ai_and_rule | ✔ | 3 |
| **vm_04** | transport_mode | **motor bike** | motorbike | 0.96 | motorbike | **94.7** | **motorbike** | ai_and_rule | ✔ | 3 |

The `row_count` includes filled-down rows: "Motorbike" is typed once, in row 4, but rows 5 and 6 inherit it.

**vm_03 and vm_04** are the reason this table exists: two spellings become one code, so Site Alpha 1 and Site Beta 1 are treated the same in the transport maths of Chapter 8.

### 5.6 Sample rows: harder values (old plan `mp_2b10`)

| id | field | raw_value | ai_code | ai_conf. | rule_code | rule_score | **code** | method | confirmed | confirmed_by |
|---|---|---|---|---|---|---|---|---|---|---|
| vm_21 | transport_mode | boat | canoe | 0.88 | cart | 50 | **canoe** | **ai** | ✘ → ✔ | u_91c2 |
| vm_22 | transport_mode | bicycle | unknown | 0.90 | tricycle | 80 | *(empty)* | **ai** | ✘ → ✔ | u_91c2 |
| vm_23 | residence_type | camp | refugee_camp | 0.62 | refugee_camp | 50 | **nomadic_camp** | **user** | ✔ | u_91c2 |

- **Boat**: the AI is right, but code can't confirm it, so the user ticks it.
- **Bicycle**: none of the allowed codes fit. The user confirms "no code". The villages keep the raw text, and Ch 11 raises a warning: *"“bicycle” stands in 4 row(s). The plan does not know this word, so it goes on without it. If you know what it means, choose that under “Words in your files” in the Columns step."*
- **Camp**: two codes are plausible. The user knows it's a nomadic camp and corrects the AI, so the method is `user`.

### 5.7 When the user changes a value

1. The row is updated (`code`, `method = user`, who, when) and the change is logged (Ch 12).
2. Ch 3 moment B rebuilds `clean_values` at once for the confirmed sheets that use the value. They stay confirmed.
3. Ch 8's numbers that depend on it (trips) are recalculated.

### 5.8 What you can now answer

```sql
-- The values screen for a plan
SELECT field, raw_value, code, method, is_confirmed, row_count
FROM value_mapping WHERE microplan_id = 'mp_7f3a' ORDER BY field, row_count DESC;

-- Values with no code (each raises an issue)
SELECT field, raw_value, row_count FROM value_mapping
WHERE microplan_id = 'mp_2b10' AND code IS NULL AND is_confirmed;
```

### 5.9 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The list of allowed codes | The template (`campaign_template.definition → columns → values`) |
| Village names like "Dembe" | Not a category. Matched to HCM boundaries in Ch 6 |
| How much a motorbike carries | The template's lookups, used in Ch 8, and per plan in Ch 9 |

### 5.10 The database so far

```
┌───────────────────┐   ┌───────────┐   ┌───────────────┐   ┌────────────┐──<┌───────────┐
│ campaign_template │──<│ microplan │──<│ uploaded_file │──<│ file_sheet │   │ sheet_row │
└───────────────────┘   └───────────┘   └───────────────┘   └────────────┘   └───────────┘
                              │                                   │
                              │                                   └──<┌────────────────┐
                              │                                       │ column_mapping │
                              │                                       └────────────────┘
                              └──<┌───────────────┐
                                  │ value_mapping │   (per plan, not per sheet)
                                  └───────────────┘
```

**End of the "upload" part.** Once every sheet is confirmed or ignored and at least one is in use, the mapping is *ready*. This is always worked out, never stored. The plan stays in `mapping_review` until the engine of Chapter 6 starts, and then moves to `engine_running`. From Chapter 6 on, the engine works without the user, until the issues in Chapter 11.

---

## Chapter 6: Match places to HCM boundaries

**New table: `boundary_match` · Tables so far: 8**

### 6.1 What happens

The file says *"Kalgoa 1"*. HCM knows it as boundary **`TST_A_V1`**. Everything that goes back to HCM (the export, the census) needs the **code**, not the name. This chapter links each place name in the file to an HCM boundary code.

The user finds the plan's area by typing a part of its name or code (`GET /boundaries/search`); small spelling mistakes are fine. The answer says whether the area has villages below it.

The engine reads the boundary tree **below the plan's area only**, which is `microplan.boundary_code = TST_DIST` (D11), and matches **top-down**:

1. **Health areas first.** "HA Alpha" is matched against the health areas under `TST_DIST`.
2. **Then villages, only under their matched health area.** "Kalgoa 1" is matched only against the villages under `TST_HA_A`. If HA Beta also had a "Kalgoa 1", it could never be picked by mistake.
3. Each name gets a **score** (0–100) for its top 3 candidates, and an outcome:

| Best score | Outcome | Who decides |
|---|---|---|
| ≥ 92, and the names don't differ (see below) | `matched` | Automatic |
| ≥ 70 | `suggested`: the top 3 are shown | The user picks one |
| < 70 | `unmatched` | The user searches the tree, or marks it as a **new settlement** |

Before comparing, names are **normalised**: lowercased, accents removed, punctuation turned into spaces. So *"Dembe"* = *"Dembé"* and *"Tikem Nord"* = *"Tikem-Nord"* both score 100. Words that say what **kind** of place it is are left out too: PHC, CHC, FHC, HA (also written out) and Ward for health areas, only Ward for villages. So *"Bilikere PHC"* = *"Bilikere"*.

**A high score alone is not enough.** These are never matched without a person, and the candidate says why in `differs`:

| `differs` | Example | Score |
|---|---|---|
| `number` | Kalgoa 1 / Kalgoa 11: other numbers | 94.1 |
| `kind` | Bilikere PHC / Bilikere CHC: two kinds of health centre | 100 |
| `words` | New Mouroumba / Mouroumba: a word without a partner on the other side | 95 |

The same goes for two HCM places that fit equally well: the user chooses.

**When the health area isn't known in HCM,** its villages are compared with every village of the plan's area, but only as suggestions: a village with the same name could be another one. As soon as the user links the health area, its villages are matched again. If the user says the health area is not in HCM, its villages that look like nothing in HCM become `new_settlement` too, and the others stay suggestions.

Matching starts when every sheet is confirmed or ignored, and can run again at any time during `mapping_review`: what a **user** decided stays, unless HCM no longer has that boundary. The plan stays in `mapping_review` until Chapter 7 builds the tree.

**Why code and not AI here:** matching names is about spelling, not meaning. A fuzzy score is exact, cheap and explainable, so the AI isn't needed. It can be added later as a tie-breaker between two close candidates (pointers only, D2), but the user still decides.

**Sites are not matched here.** "Site Alpha 1" isn't an HCM *boundary*; in HCM a distribution site is a *facility*. Sites become plan locations in Chapter 7.

### 6.1b Where `level` comes from

**`level` is never guessed from the name. It comes from the column the name is in.**

```
header "PHC Name"  ──Ch 4──►  field health_area  ──template──►  level health_area  ──level_map──►  HCM boundaryType "PHC"
   (what the file says)       (what it means)                   (our fixed word)                    (what HCM calls it)
```

1. **Ch 4** maps the header to a template field: "PHC Name" → `health_area`.
2. **The template** says which level each name field is: `health_area` → level `health_area`, `settlement` → level `settlement`, `site` → *not a boundary*.
3. **`microplan.level_map`** links each level to the tenant's HCM boundary type, so we know which part of the HCM tree to search.

So every name in the "PHC Name" column is matched as a health area, and every name in "Village Name" as a settlement.

#### `level_map` (one new column on `microplan`)

HCM tenants name their levels differently. The plan stores the link once:

| Plan | `level_map` |
|---|---|
| mp_7f3a (test) | `{"district": "District", "health_area": "HealthArea", "settlement": "Village"}` |
| mp_ka (Karnataka) | `{"district": "District", "block": "Taluk", "health_area": "PHC", "settlement": "Village"}` |

It's filled at the first matching from the tenant's HCM hierarchy definition (its ordered list of boundary types). A type is recognised by the words the template knows for a level ("PHC" is a health area); otherwise villages are the lowest type and health areas the one above. The screen shows it, and the user can send another one. Both types must be inside the plan's area, health areas above villages.

#### Real example: one Karnataka row with 5 name columns

| District | Taluk | PHC Name | Booth | Village Name | 0-5 Yrs |
|---|---|---|---|---|---|
| Mysore | Hunsur | Bilikere PHC | Govt School Bilikere | Hanagodu | 405 |

| Column | Ch 4 field | level | Search HCM among | `boundary_match` row? |
|---|---|---|---|---|
| District | district | `district` | `District` under Karnataka | ✔ Mysore → Mysuru `KA_MYS` (alias) |
| Taluk | block | `block` | `Taluk` under Mysuru | ✔ Hunsur → `KA_MYS_HUN` |
| PHC Name | health_area | `health_area` | `PHC` under Hunsur | ✔ Bilikere PHC → `KA_PHC_BLK` |
| Booth | site | *(not a boundary)* | — | ✘ Becomes a site in Ch 7 |
| Village Name | settlement | `settlement` | `Village` under Bilikere PHC | ✔ Hanagodu → `KA_V_0102` |
| 0-5 Yrs | target_children | *(a number)* | — | ✘ A value in Ch 8 |

**Built so far:** `health_area` and `settlement`. `district` and `block` columns are kept in `clean_values` but not matched yet; the plan's area already limits the search.

Each match searches **only under the match above it**. That's the top-down rule, and `parent_match_id` records it.

**"Health centre" can mean two things,** and the column decides which:
- *"PHC Name"* with village rows under it is the PHC's **catchment area**, a boundary, so level `health_area`.
- *"Booth"* or *"Delivery point: PHC Bilikere"* is the **building** where things are handed out, a facility, so a `site` (Ch 7).

**The district** often isn't in the file at all. Then it comes from the plan's area (Ch 1, `boundary_code`) and needs no match.

### 6.2 Why we need this table

| Need | How this table meets it |
|---|---|
| The export needs HCM codes | `boundary_code` per name |
| Top-down: a village's search depends on its health area's match | `parent_match_id` links a village to its health area's match |
| The user must see **why** something matched, or what else it could have been | `score` + `candidates` (top 3 with scores) |
| One decision per place, even if the name appears in many rows or files | One row per (level, health area, name) in the plan, with `row_count` |
| Places HCM doesn't know must stay in the plan, not vanish | `status = new_settlement` |
| Later: the user's choices become **aliases**, checked before fuzzy matching | Past `user_matched` rows are that memory |

### 6.3 Columns

| Column | Type | Example (Dembe) | Meaning |
|---|---|---|---|
| `id` | text | `bm_04` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `level` | text | settlement | Which level of the tree. Comes from the column (6.1b): `district`, `block`, `health_area`, `settlement` |
| `name_in_file` | text | Dembe | As in `sheet_row.clean_values` |
| `parent_match_id` | → `boundary_match.id` | bm_01 | The health area's match. Empty for health areas |
| `status` | enum | `matched` | `matched` / `suggested` / `unmatched` / `user_matched` / `new_settlement` |
| `boundary_code` | text | `TST_A_V3` | The HCM code. Empty unless matched |
| `boundary_name` | text | Dembé | HCM's spelling, for display |
| `score` | numeric 0–100 | 100 | Best candidate's score, also after the user picked another one. Empty if there is no candidate |
| `candidates` | jsonb | `[{"code":"TST_A_V3","name":"Dembé","score":100,"under":"HA Alpha"}, …]` | Top 3 with a score of at least 70, shown to the user. `under`: the place above it in HCM. `differs`: why it is not matched automatically (6.1) |
| `decided_by` / `decided_at` | text / timestamp | | Set when a person decided. Empty = the engine |
| `row_count` | int | 1 | Kept rows with this place. 0 = no longer in the files; the row stays, so the decision isn't lost |
| `created_at` | timestamp | | |

**Unique:** (`microplan_id`, `level`, `parent_match_id`, `name_in_file`). The same village name under two different health areas is two places.

### 6.4 Sample rows: our plan `mp_7f3a` (real scores)

| id | level | name_in_file | parent | status | boundary_code | boundary_name | score | 2nd candidate |
|---|---|---|---|---|---|---|---|---|
| bm_01 | health_area | HA Alpha | | matched | TST_HA_A | HA Alpha | 100 | — |
| **bm_02** | settlement | **Kalgoa 1** | bm_01 | **matched** | **TST_A_V1** | Kalgoa 1 | 100 | Kalgoa 2 (87.5) |
| bm_03 | settlement | Kalgoa 2 | bm_01 | matched | TST_A_V2 | Kalgoa 2 | 100 | Kalgoa 1 (87.5) |
| bm_04 | settlement | Dembe | bm_01 | matched | TST_A_V3 | Dembé | 100 | — |
| bm_05 | health_area | HA Beta | | matched | TST_HA_B | HA Beta | 100 | — |
| bm_06 | settlement | Mouroum | bm_05 | matched | TST_B_V1 | Mouroum | 100 | — |
| bm_07 | settlement | Tikem Nord | bm_05 | matched | TST_B_V2 | Tikem-Nord | 100 | Tikem Sud (73.7) |
| **bm_08** | settlement | **New Settlement** | bm_05 | **unmatched** | | | | — |

Points worth noticing:
- **bm_02**: Kalgoa 1's second-best candidate is Kalgoa 2 at 87.5. That's high, which is why only ≥ 92 is automatic.
- **bm_04 / bm_07**: different spellings, but a perfect score after normalising.
- **bm_08**: nothing comes close. The nearest name, Tikem-Nord, scores 39.6. Names below 70 are not shown: next to "it is a new village" a wild guess looks like advice. The user is asked (6.5).
- **HCM's `TST_B_V3` "Tikem Sud"** matched nothing in the file. That could mean a village is missing from the file. Chapter 13's coverage check and Chapter 10's outside data look at this.

### 6.5 What the user does with `New Settlement`

The screen shows *"New Settlement (HA Beta) – no HCM boundary found"*, with three choices:

| Choice | Row becomes | Effect later |
|---|---|---|
| Search the tree, or pick a candidate if there is one | `user_matched`, with that `boundary_code` | Treated like any matched village |
| **Mark as not in HCM** (also possible for a health area) | `new_settlement`, no code | Still planned (nets, bales). Kept under HA Beta. Flagged in the export as *"not in HCM yet"* (Ch 11, 13) |
| Leave it | stays `unmatched` | An open issue blocks `final` (Ch 11) |

For our example, the user picks **new settlement**:

| id | name_in_file | status | boundary_code | decided_by |
|---|---|---|---|---|
| bm_08 | New Settlement | **new_settlement** | | u_91c2 |

### 6.6 Sample rows: a `suggested` case (old plan `mp_2b10`, illustrative scores)

| id | level | name_in_file | status | score | candidates | → after the user | decided_by |
|---|---|---|---|---|---|---|---|
| bm_31 | settlement | Tikem | suggested | 85.7 | Tikem-Nord (85.7), Tikem Sud (80.0) | **user_matched → TST_B_V3** (Tikem Sud) | u_91c2 |

The best score pointed to Tikem-Nord, but the user knew better. Their choice wins, and later it can become an alias for next time.

### 6.7 What you can now answer

```sql
-- Places that still need the user
SELECT level, name_in_file, score, candidates FROM boundary_match
WHERE microplan_id = 'mp_7f3a' AND status IN ('suggested', 'unmatched') AND row_count > 0;

-- HCM villages under the plan's area that no file row matched (possible missing villages)
-- (the tree comes from HCM; compare its leaf codes with:)
SELECT boundary_code FROM boundary_match
WHERE microplan_id = 'mp_7f3a' AND level = 'settlement' AND boundary_code IS NOT NULL AND row_count > 0;
```

### 6.8 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The HCM tree itself | Stays in HCM (Ch 0). We fetch the part under `TST_DIST` when matching |
| Sites ("Site Alpha 1") | Ch 7 `location` |
| Village GPS points | Ch 7 `location.point` (from HCM, golden set or the file) |
| Possible duplicates (two file villages → the same code) | Both are kept; Ch 11 `issue` `same_boundary` warns |
| Remembering the user's choices for the next plan (aliases) | Later |

### 6.9 The database so far

```
┌───────────────────┐   ┌───────────┐   ┌───────────────┐   ┌────────────┐──<┌───────────┐
│ campaign_template │──<│ microplan │──<│ uploaded_file │──<│ file_sheet │   │ sheet_row │
└───────────────────┘   └───────────┘   └───────────────┘   └────────────┘   └───────────┘
                          │    │                                  │
                          │    │                                  └──<┌────────────────┐
                          │    │                                      │ column_mapping │
                          │    └──<┌───────────────┐                  └────────────────┘
                          │        │ value_mapping │
                          │        └───────────────┘
                          └──<┌────────────────┐──┐ parent_match_id
                              │ boundary_match │◄─┘ (village → its health area)
                              └────────────────┘
```

A kept `sheet_row` finds its match through its `clean_values`: (`health_area`, `settlement`) → the `boundary_match` rows with those names. In Chapter 7, each matched place becomes a `location` that holds the `boundary_code` directly.


---

## Chapter 7: Build the plan tree

**New table: `location` · Tables so far: 9**

### 7.1 What happens

Until now everything has been about **the file**: its rows, columns, values and names. From this chapter on, everything is about **the plan**. The engine reads the kept rows (Ch 3) and their matches (Ch 6), and builds one tree of places:

```
Test District                      level: district      (the plan's area, Ch 1)
├── HA Alpha                       level: health_area
│   ├── Site Alpha 1               level: site
│   ├── Kalgoa 1   ··· served by Site Alpha 1           level: settlement
│   ├── Kalgoa 2   ··· served by Site Alpha 1
│   └── Dembe      ··· served by Site Alpha 1
└── HA Beta
    ├── Site Beta 1
    ├── Mouroum        ··· served by Site Beta 1
    ├── Tikem Nord     ··· served by Site Beta 1
    └── New Settlement ··· served by Site Beta 1   (not in HCM, Ch 6)
```

Each box is **one row** in `location`, so our example has 1 + 2 + 2 + 6 = **11 rows**.

The user starts the build with one click, once every sheet is confirmed and every place decided (Ch 6). It runs in one transaction: `mapping_review` → `engine_running` → `issue_review`. If anything fails, nothing is saved and the plan is still in `mapping_review`.

### 7.2 Why we need this table

| Need | How this table meets it |
|---|---|
| Every number in Ch 8 belongs to **a place**: Kalgoa 1's population, Site Alpha 1's bales, HA Alpha's total | One row per place. Numbers point here |
| Totals roll up: villages → health area → district | `parent_id` |
| Logistics: nets go from a **site** to its **villages** | `served_by_id` |
| The export needs HCM codes | `boundary_code`, copied from `boundary_match` |
| Places HCM doesn't know are still planned | A settlement with no `boundary_code` is still a row |
| Map and outside data (Ch 10) need a position | `point` |
| The file is only one source: users can move a village to another site, and Ch 10 can find missed settlements | Rows can be added or changed without touching `sheet_row` |

### 7.3 Two links: `parent_id` and `served_by_id`

Villages are linked to **two** places, for two different reasons:

| Link | Question it answers | Kalgoa 1 → | Follows |
|---|---|---|---|
| `parent_id` | **Where is it?** Which area is it in? | HA Alpha | The HCM boundary tree |
| `served_by_id` | **Who delivers to it?** Which site do its people go to? | Site Alpha 1 | The logistics plan |

Why not just put the village under its site? Because a site isn't an HCM boundary (Ch 6): it's a *facility*. Keeping them separate means:
- the area tree stays the same shape as HCM's, so the export and totals are easy
- moving a village to another site (a suggestion in Ch 11: *"Dembe is closer to Site Beta 1"*) changes only `served_by_id`; the village stays in HA Alpha

The old `site_catchment` table is now this one column.

### 7.4 Columns

| Column | Type | Example (Kalgoa 1) | Meaning |
|---|---|---|---|
| `id` | text | `loc_kal1` | Stays the same when the plan is built again (7.6) |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `level` | enum | `settlement` | `district` / `health_area` / `site` / `settlement` (more levels can be added in the template, e.g. `block`) |
| `name` | text | Kalgoa 1 | As written in the file |
| `parent_id` | → `location.id` | loc_ha_a | The area it sits in. Empty only for the plan's own area |
| `served_by_id` | → `location.id` | loc_site_a1 | Settlements only: the site that serves it |
| `located_in_id` | → `location.id` | *(empty)* | Sites only: the village the site sits in ("Site Alpha 1 is in Kalgoa 1"). The site follows its point (Ch 10.9) |
| `boundary_code` | text | TST_A_V1 | HCM code. Empty for sites and for places HCM doesn't know |
| `boundary_match_id` | → `boundary_match.id` | bm_02 | How the code was found (Ch 6) |
| `sheet_row_id` | → `sheet_row.id` | S1:4 | The file row this place came from. Empty if it wasn't in a file |
| `point` | geometry (PostGIS) | *(empty)* | Latitude/longitude, if known |
| `point_source` | enum | | `file` / `hcm` / `golden_set` / `village` (a site using its village's point) / `facility` (HCM facility registry) / `user` (pinned on the map) |
| `added_by` | text | *(empty)* | The user who added the place (HCM id). Empty: it comes from a file |
| `is_temporary` | bool | false | Sites only: a camp for this campaign, not a health centre. Only such a site gets the suggestion to stand somewhere else (Ch 10.9) |
| `moved_by` | text | *(empty)* | Settlements only: the user who chose `served_by_id`. Empty: the file says who serves it |
| `created_at` | timestamp | | |

### 7.5 Sample rows: all 11 locations of `mp_7f3a`

| id | level | name | parent_id | served_by_id | boundary_code | boundary_match_id | sheet_row_id |
|---|---|---|---|---|---|---|---|
| loc_dist | district | Test District | | | TST_DIST | | |
| loc_ha_a | health_area | HA Alpha | loc_dist | | TST_HA_A | bm_01 | |
| loc_site_a1 | site | Site Alpha 1 | loc_ha_a | | | | |
| **loc_kal1** | settlement | **Kalgoa 1** | loc_ha_a | loc_site_a1 | **TST_A_V1** | bm_02 | **S1:4** |
| loc_kal2 | settlement | Kalgoa 2 | loc_ha_a | loc_site_a1 | TST_A_V2 | bm_03 | S1:5 |
| loc_dembe | settlement | Dembe | loc_ha_a | loc_site_a1 | TST_A_V3 | bm_04 | S1:6 |
| loc_ha_b | health_area | HA Beta | loc_dist | | TST_HA_B | bm_05 | |
| loc_site_b1 | site | Site Beta 1 | loc_ha_b | | | | |
| loc_mour | settlement | Mouroum | loc_ha_b | loc_site_b1 | TST_B_V1 | bm_06 | S1:8 |
| loc_tikem | settlement | Tikem Nord | loc_ha_b | loc_site_b1 | TST_B_V2 | bm_07 | S1:9 |
| **loc_new** | settlement | **New Settlement** | loc_ha_b | loc_site_b1 | *(empty)* | bm_08 | S1:10 |

Points worth noticing:
- **Kalgoa 1** links all the earlier chapters: row `S1:4` (Ch 3), match `bm_02` (Ch 6), code `TST_A_V1`.
- **New Settlement** is planned like any village. It just has no `boundary_code`, and its match `bm_08` says `new_settlement`.
- **Sites** come from the file's Site column. One site row is made per distinct site name inside a health area. They have no HCM code (they're facilities).
- **The district** comes from the plan itself (Ch 1), not from the file.
- **Where a site is** (`located_in_id`) is empty for now. The file doesn't say. Chapter 10.9 asks the user once per site, only if buildings are switched on.
- **`point` is empty** for all of them: our test file has no coordinates. Chapter 10 can fill it from the golden set (household GPS), and `point_source` will then say `golden_set`.

### 7.6 Rules the engine follows

| Rule | Why |
|---|---|
| One `settlement` row per **kept** file row | Every village in the file is planned |
| The same village twice in a sheet is **kept twice and flagged** (Ch 11). Twice in two sheets is reported by Ch 3 | Never silently merged; the user decides |
| One `site` row per (health area, site name) | "Site Alpha 1" written on 3 rows is one site |
| A row with no site gets a default site named after its health area | Every village needs someone to deliver to it |
| Two spellings of a health area that match the **same HCM boundary** are one health area | "Alpha" and "HA Alpha" would otherwise split its totals |
| A plan made for one health area has that health area at the top, and no district | The top of the tree is the area the user chose in Ch 1 |
| Coordinates outside the map, half of a pair, or 0, 0 are left out and flagged | A wrong point is worse than none |
| Built again when the mapping, the files or the matches changed | Same as `clean_values` (Ch 3): the file is the source; the tree follows it |

**Building again.** The user presses *Reopen* (or uploads a corrected file), changes the mapping, and builds again. A place is recognised by its health area and name, so it keeps its `id`, and with it the user's own numbers (Ch 8), rates (Ch 9) and decided issues (Ch 11). A health area is also recognised by its HCM code. Places that are no longer in the files are removed. If the user had set a number or a rate there, one warning (`user_numbers_lost`) lists each of them: nothing the user typed disappears silently.

**What a user added or moved stays.** A rebuild follows the files, except for places with `added_by` and villages with `moved_by`:

| After the rebuild | What happens |
|---|---|
| The files still don't have the added village | It stays, with its numbers |
| The corrected file has it now (same HCM code, or same health area and name) | It becomes a village of the file, with the same `id`. The user's population still counts |
| The file now names the site the user had chosen | `moved_by` is emptied: nothing to keep |
| A user set its position, or said in which village a site stands | It stays, and wins over the coordinates in the file |
| Its health area or site is gone | It can't be kept. One warning (`user_changes_lost`) lists each of them |

**Rules for adding.** A village needs a name, a health area, a site and a population. A name that the health area already has is refused, because a rebuild couldn't tell the two apart. An HCM code is optional; it must lie in that health area and not be used yet. A site gets its numbers with its first village. Only added places can be removed: the files decide about the others.

### 7.7 What you can now answer

```sql
-- Villages served by each site
SELECT s.name AS site, v.name AS village
FROM location v JOIN location s ON s.id = v.served_by_id
WHERE v.microplan_id = 'mp_7f3a' AND v.level = 'settlement' ORDER BY s.name;

-- Villages HCM doesn't know
SELECT name FROM location
WHERE microplan_id = 'mp_7f3a' AND level = 'settlement' AND boundary_code IS NULL;

-- Trace Kalgoa 1 back to the file
SELECT l.name, r.row_number, f.original_name
FROM location l
JOIN sheet_row r ON r.id = l.sheet_row_id
JOIN file_sheet s ON s.id = r.file_sheet_id
JOIN uploaded_file f ON f.id = s.uploaded_file_id
WHERE l.id = 'loc_kal1';
```

### 7.8 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| Population, households, nets, bales, trips | Ch 8 `location_value`. Each number has its own row with its own source |
| People per net, nets per bale | Ch 9 `plan_assumption` |
| The full HCM tree (e.g. Tikem Sud, which the file doesn't have) | Stays in HCM. Only places that are in the plan are here |

### 7.9 The database so far

```
 FILE SIDE (Ch 2–6)                                     PLAN SIDE (Ch 7+)
 uploaded_file ─< file_sheet ─< sheet_row ◄──────────── location ──┐ parent_id    (where is it?)
                     └─< column_mapping                   │  ▲ ▲   │ served_by_id (who delivers?)
 value_mapping                                            │  └─┴───┘
 boundary_match ◄─────────────────────────────────────────┘ boundary_match_id
                     all hang off: microplan ─> campaign_template
```

`location` is the **bridge**: it points back to the file side (`sheet_row_id`, `boundary_match_id`), and from Chapter 8 on everything on the plan side points to it.


---

## Chapter 8: Store every number, with its proof

**New table: `location_value` · Tables so far: 10**

### 8.1 What happens

The tree exists (Ch 7). Now every place gets its numbers:

1. **Copy the facts from the file.** Kalgoa 1's population `900` comes from `clean_values` of row `S1:4`, cell `D4`.
2. **Calculate everything else with the template's formulas** (Ch 1, `definition → formulas`), using the rates from Ch 9:

| For | Number | Formula | Kalgoa 1 / Site Alpha 1 |
|---|---|---|---|
| each village | households | population ÷ people_per_household (5) | 900 ÷ 5 = **180** |
| each village | nets | population ÷ people_per_net (2) | 900 ÷ 2 = **450** |
| each site | population, households, nets | sum of its villages | 2331 · 466 · 1166 |
| each site | bales | ⌈nets ÷ nets_per_bale (50)⌉ | ⌈1166 ÷ 50⌉ = **24** |
| each site | teams | max(1, ⌈households ÷ (70 per team-day × 8 days)⌉) | **1** |
| each site | agents | teams × 2 | **2** |
| each site | days | ⌈households ÷ (70 × teams)⌉ | **7** |
| each site | trips | ⌈bales ÷ bales per trip for its vehicle⌉ | ⌈24 ÷ 2 (motorbike)⌉ = **12** |

**Code computes every number. The AI never does (D2).** The AI only pointed at columns (Ch 4) and codes (Ch 5).

### 8.2 Why we need this table

| Need | How this table meets it |
|---|---|
| Every number must be **traceable**: where did 900 come from? where did 24 come from? | A file number points to its cell. A computed number stores its formula |
| The user may **disagree** with a number (*"Kalgoa 1 really has 1,040 people"*) without losing the original | Three slots: **file**, **computed**, **user**, plus which one wins |
| When an input changes, the numbers that depend on it are recalculated | Computed values are rewritten; file and user values are never touched |
| The output and the totals check (Ch 13) need one final number per place and field | `final_value` |

### 8.3 The idea: three slots and a winner

Each row holds up to **three versions** of one number, and says which one counts:

| Slot | Filled by | Kalgoa 1 population |
|---|---|---|
| `file_value` | The uploaded file (Ch 3) | **900** |
| `computed_value` | A formula, or a template default | *(none: population isn't calculated for villages)* |
| `user_value` | The user, on screen or by accepting an issue's fix (Ch 11) | *(none yet)* |
| **`chosen`** | Which slot wins: `file` / `computed` / `user` | `file` |
| **`final_value`** | The winning slot's value | **900** |

**Who wins:**

1. What the user decided, until they decide again.
2. Our formula. Files often hold households, nets and bales of their own; they stay visible in `file_value`, but the plan uses one rule for every village. If the file was made with another rate, one issue (`file_rate_differs`, Ch 11) offers to use that rate. For a single place the user can choose the file's number.
3. The file's value, for facts like population.
4. The template's default, when the file has nothing (`transport_mode`: motorbike).

A text the template has no code for ("Jet") is kept in `file_value`, flagged `no_code`, and can't win.

Nothing is overwritten. If the user later types 1,040, `file_value` still says 900 and `chosen` becomes `user`. Anyone can see that the file said 900 and the user changed it.

### 8.4 Columns

| Column | Type | Example (Kalgoa 1, population) | Meaning |
|---|---|---|---|
| `id` | text | `loc_kal1:population` | The place and the field, so it never changes |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `location_id` | → `location.id` | loc_kal1 | Which place |
| `field` | text | `population` | A template field: population, households, nets, bales, trips… |
| `unit` | text | people | From the template |
| `file_value` | jsonb | `900` | jsonb so it can hold `900` or `"motorbike"` |
| `computed_value` | jsonb | | |
| `user_value` | jsonb | | |
| `chosen` | enum | `file` | `file` / `computed` / `user` |
| `final_value` | jsonb | `900` | The winner. The database works it out itself (a generated column) and refuses a row whose winner is empty |
| `source_row_id` | → `sheet_row.id` | S1:4 | File values only: which row |
| `source_column` | text | D | File values only: which column. Row + column = cell **D4** |
| `filled_down_from` | text | | Set if the value was copied from a cell above, e.g. `G4` (Ch 3) |
| `formula` | text | | Computed values only: the formula used |
| `flags` | text[] | | `template_default` (the file had no usable value) · `no_code` (the file's text is not one of the codes) · `stale_user_value` (what the user replaced has changed since) |
| `user_reason` | text | | Why the user changed it. Always asked for |
| `updated_by` / `updated_at` | text / timestamp | | Set when a **user** decided which slot wins. Empty: the rule of 8.3 decides |
| `created_at` | timestamp | | |

**Unique:** (`location_id`, `field`): one row per place per number.

### 8.5 Sample rows: Kalgoa 1 (a village)

| field | file_value | computed_value | user_value | chosen | **final_value** | source | formula |
|---|---|---|---|---|---|---|---|
| population | 900 | | | file | **900** | S1:4 · **D** | |
| residence_type | "urban" | | | file | **urban** | S1:4 · E | |
| distance_to_site_km | 0 | | | file | **0** | S1:4 · F | |
| households | | 180 | | computed | **180** | | round(population / people_per_household) |
| nets | | 450 | | computed | **450** | | round(population / people_per_net) |

### 8.6 Sample rows: Site Alpha 1 (a site)

| field | file_value | computed_value | user_value | chosen | **final_value** | source / formula | flags |
|---|---|---|---|---|---|---|---|
| transport_mode | "motorbike" | | | file | **motorbike** | S1:4 · G | |
| population | | 2331 | | computed | **2331** | sum of its villages | |
| households | | 466 | | computed | **466** | sum of its villages | |
| nets | | 1166 | | computed | **1166** | sum of its villages | |
| bales | | 24 | | computed | **24** | ceil(nets / nets_per_bale) | |
| teams | | 1 | | computed | **1** | max(1, ceil(households / (hh_per_team_day × distribution_days))) | |
| agents | | 2 | | computed | **2** | teams × agents_per_team | |
| days | | 7 | | computed | **7** | ceil(households / (hh_per_team_day × teams)) | |
| trips | | 12 | | computed | **12** | ceil(bales / lookup(vehicle, transport_mode, bales_per_trip)) | |

`transport_mode` is a **site** value: it came from the Transport column of the site's first row (G4). If a site had no transport in the file, the template default `motorbike` would be used, with `chosen = computed` and the flag `template_default`.

The same happens for **Site Beta 1**: population 1950, households 390, nets 975, bales 20, teams 1, agents 2, days 6, trips 10.

Our example has about **48 rows**: 5 numbers × 6 villages plus 9 numbers × 2 sites.

### 8.6b Which levels get rows? A Bengaluru example

**A level gets rows only for the numbers the file gives it or the template has a formula for.** Other levels get no rows; their totals are summed when needed.

```
Bengaluru Urban             district      → no rows (no formula at this level)
└── Bangalore               health_area   → no rows (no formula at this level)
    ├── Koramangala School  site          → 9 rows (logistics formulas)
    ├── Block 3   ··· served by Koramangala School   settlement → 5 rows
    └── Block 4   ··· served by Koramangala School   settlement → 5 rows
```

*(Numbers are made up. In a real HCM tree, Bengaluru would be the district and the health area something like "Koramangala UPHC".)*

**Block 3 (settlement):**

| field | file_value | computed_value | final_value | source / formula |
|---|---|---|---|---|
| population | 2000 | | **2000** | cell D4 |
| residence_type | "urban" | | **urban** | cell E4 |
| distance_to_site_km | 1 | | **1** | cell F4 |
| households | | 400 | **400** | 2000 ÷ 5 |
| nets | | 1000 | **1000** | 2000 ÷ 2 |

Block 4 is the same shape: 1500 people, 300 households, 750 nets.

**Koramangala School (site):**

| field | file_value | computed_value | final_value | formula |
|---|---|---|---|---|
| transport_mode | "tricycle" | | **tricycle** | the file said "Auto" (Ch 5) |
| population | | 3500 | **3500** | sum of its villages |
| households | | 700 | **700** | sum |
| nets | | 1750 | **1750** | sum |
| bales | | 35 | **35** | ⌈1750 ÷ 50⌉ |
| teams | | 2 | **2** | ⌈700 ÷ (70 × 8)⌉ |
| agents | | 4 | **4** | 2 × 2 |
| days | | 5 | **5** | ⌈700 ÷ (70 × 2)⌉ |
| trips | | 2 | **2** | ⌈35 ÷ 22 per tricycle⌉ |

**Bangalore (health area)** has no stored rows. The screen sums its sites: 3500 people · 700 households · 1750 nets · 35 bales · 4 agents.

**If the config has a warehouse level with its own formulas**, that level gets rows too:

| field (warehouse) | formula | value |
|---|---|---|
| bales_needed | sum of its sites' bales | 35 |
| buffer_bales | bales_needed × 10% | 4 |
| bales_to_stock | bales_needed + buffer_bales | **39** |

Adding a formula at a level is a template change. The table stays the same.

### 8.7 When numbers change

**Example 1: the user changes an input.** On screen, the user sets Kalgoa 1's population to 1,040, because the golden set (Ch 10) says so:

| field | file_value | computed_value | user_value | chosen | final_value | user_reason |
|---|---|---|---|---|---|---|
| population | 900 | | **1040** | **user** | **1040** | "Golden set 2025 count" |

Then the engine recalculates everything that depends on it:

| location | field | computed_value before → after |
|---|---|---|
| Kalgoa 1 | households | 180 → **208** |
| Kalgoa 1 | nets | 450 → **520** |
| Site Alpha 1 | population / households / nets | 2331 → 2471 · 466 → 494 · 1166 → 1236 |
| Site Alpha 1 | bales | 24 → **25** |
| Site Alpha 1 | days | 7 → **8** (494 ÷ 70 = 7.06, rounded up) |
| Site Alpha 1 | trips | 12 → **13** |

**Example 2: the user overrides a computed number.** The user sets Site Alpha 1's trips to 2, because they'll use a tricycle (a suggestion in Ch 11):
- `user_value = 2`, `chosen = user`. `computed_value` stays 13, so the screen can show *"engine says 13, you chose 2"*.
- If an input changes later, `computed_value` is still recalculated, but the user's 2 stays the winner, flagged `stale_user_value` so the user can check it.

Each change is also written to `change_log` (Ch 12): who, when, old and new value.

Numbers can only be changed during `issue_review`. Only the village's own site and its villages are calculated again. If a formula can't be calculated (a rate or a value is missing), its slot stays empty and a **blocking** issue names it; an old result is never kept.

### 8.8 What you can now answer

```sql
-- Every final number of a place
SELECT field, final_value, chosen FROM location_value WHERE location_id = 'loc_kal1';

-- Where did this number come from? (the cell)
SELECT f.original_name, s.sheet_name, v.source_column || r.row_number AS cell, r.raw_cells
FROM location_value v
JOIN sheet_row r ON r.id = v.source_row_id
JOIN file_sheet s ON s.id = r.file_sheet_id
JOIN uploaded_file f ON f.id = s.uploaded_file_id
WHERE v.location_id = 'loc_kal1' AND v.field = 'population';
-- → messy_microplan.csv · messy_microplan · D4 · {"D": "900", …}

-- Everything the user changed
SELECT l.name, v.field, v.file_value, v.computed_value, v.user_value, v.user_reason
FROM location_value v JOIN location l ON l.id = v.location_id
WHERE v.microplan_id = 'mp_7f3a' AND v.chosen = 'user';
```

### 8.9 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The rates (5 people per household, 50 nets per bale) | Ch 9 `plan_assumption`. Here we only name them inside `formula` |
| Totals for health areas and the district | Worked out from the site rows when needed (Ch 13), not stored, so they can never disagree |
| Numbers from outside sources (golden set, buildings) | Ch 10 `reference_value`. They only enter this table if the user accepts one (as `user_value`) |
| *Why* a number looks wrong | Ch 11 `issue` |

### 8.10 The database so far

```
 FILE SIDE                                       PLAN SIDE
 uploaded_file ─< file_sheet ─< sheet_row ◄───┬── location ──< location_value
                     └─< column_mapping       │      ▲              │
 value_mapping                                │      │              │ source_row_id + source_column
 boundary_match ◄─────────────────────────────┘      │              └──► the exact cell (e.g. D4)
                     all hang off: microplan ─> campaign_template
```


---

## Chapter 9: Strategy assumptions

**New table: `plan_assumption` · Tables so far: 11**

### 9.1 What happens

Chapter 8's formulas use rates: *"population ÷ **people_per_household**"*, *"nets ÷ **nets_per_bale**"*. Those rates are **strategy**, not facts: they're never in the file (D10). They come from:

1. **The template**, which gives a default for each rate (Ch 1, `definition → assumptions` and `lookups`).
2. **The user**, who confirms or changes them for **this** plan on the setup screen. The template's own note says: *"example; confirm at setup"*.

When the plan is created (Ch 1), every template rate is **copied** into `plan_assumption`, one row per rate. From then on the plan uses its own copy, and changing it never changes the template or other plans.

### 9.2 Why we need this table

| Need | How this table meets it |
|---|---|
| Two plans of the same template can use different rates (urban Bengaluru vs rural Wayanad) | One copy of each rate per plan |
| *"Why does Site Alpha 1 need 24 bales?"* needs the rate that was used | The formula names the rate; this table holds its value |
| The user must see what is a **default** and what they **chose** | `value` vs `default_value`, plus `source` |
| Changing a rate recalculates the plan | Every `computed_value` in Ch 8 that uses the rate is rewritten |
| Some rates come from data, not people: for example measured in the golden set (Ch 10). Not used yet: people per building starts with a fixed value (Ch 10.9) | `source = golden_set_calibration` |
| The HCM export needs the plan's assumptions | HCM's plan-service has the same shape: `key`, `value`, `source`, `category` |

### 9.3 Columns

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `pa_01` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `key` | text | `people_per_household` | The rate's name, used inside formulas |
| `category` | text | `targets` | For grouping on screen: targets, commodities, workforce, logistics. From the template (version 4 and later) |
| `value` | numeric | 5 | **The value this plan uses** |
| `unit` | text | people | |
| `default_value` | numeric | 5 | The template's value, kept so "reset to default" works |
| `source` | enum | `template` | `template` / `user` / `golden_set_calibration` / `hcm_mdms` |
| `location_id` | → `location.id` | *(empty)* | Empty = the whole plan. Set = only that place and below (9.6) |
| `note` | text | "example; confirm at setup" | |
| `is_confirmed` | bool | false | Has the user seen and accepted it? |
| `changed_by` / `changed_at` | text / timestamp | | |
| `created_at` | timestamp | | |

**Unique:** (`microplan_id`, `key`, `location_id`).

### 9.4 Sample rows: our plan `mp_7f3a` right after creation

**Plain rates** (from `assumptions`):

| key | category | value | unit | default_value | source | used by |
|---|---|---|---|---|---|---|
| people_per_household | targets | 5 | people | 5 | template | households |
| people_per_net | commodities | 2 | people | 2 | template | nets |
| nets_per_bale | commodities | 50 | nets | 50 | template | bales |
| hh_per_team_day | workforce | 70 | households | 70 | template | teams, days |
| distribution_days | workforce | 8 | days | 8 | template | teams |
| agents_per_team | workforce | 2 | agents | 2 | template | agents |

**Table rates** (from `lookups`: one row per cell the formulas read). The key is `table.row.column`:

| key | category | value | unit | default_value | source | used by |
|---|---|---|---|---|---|---|
| vehicle.motorbike.bales_per_trip | logistics | 2 | bales | 2 | template | trips |
| vehicle.tricycle.bales_per_trip | logistics | 22 | bales | 22 | template | trips |
| vehicle.pickup.bales_per_trip | logistics | 22 | bales | 22 | template | trips |
| vehicle.truck_6t.bales_per_trip | logistics | 110 | bales | 110 | template | trips |
| vehicle.cart.bales_per_trip | logistics | 8 | bales | 8 | template | trips |
| vehicle.canoe.bales_per_trip | logistics | 15 | bales | 15 | template | trips |

That's 12 rows. The formula `lookup('vehicle', transport_mode, 'bales_per_trip')` reads `vehicle.motorbike.bales_per_trip` = 2 for Site Alpha 1.

### 9.5 When the user changes a rate

On the setup screen the user says: *"Our supplier packs 40 nets per bale, not 50."*

| key | value | default_value | source | changed_by |
|---|---|---|---|---|
| nets_per_bale | **40** | 50 | **user** | u_91c2 |

Then:
1. Every `computed_value` in `location_value` whose formula uses `nets_per_bale` is recalculated:

| location | field | before → after |
|---|---|---|
| Site Alpha 1 | bales | ⌈1166 ÷ 50⌉ = 24 → ⌈1166 ÷ 40⌉ = **30** |
| Site Alpha 1 | trips | ⌈24 ÷ 2⌉ = 12 → ⌈30 ÷ 2⌉ = **15** |
| Site Beta 1 | bales | 20 → **25** |
| Site Beta 1 | trips | 10 → **13** |

2. The change is written to `change_log` (Ch 12).
3. Values the user overrode by hand keep winning, flagged `stale_user_value` (Ch 8).

"Reset to default" just copies `default_value` back into `value` and sets `source = template`.

Rates can be changed as soon as the plan exists, also before it is built; only a plan in `issue_review` is recalculated at once. Sending the same value again **confirms** the rate: `is_confirmed = true`, no recalculation.

### 9.6 A rate for one place only (optional)

Sometimes one area differs: rural HA Beta has bigger families than the plan's average.

| key | value | location_id | source |
|---|---|---|---|
| people_per_household | 5 | *(empty: whole plan)* | template |
| people_per_household | **6** | loc_ha_b | user |

Mouroum (in HA Beta) uses 6, and Kalgoa 1 (in HA Alpha) uses 5. Only a **health area** can have its own rate. Its villages and its sites use it, and a later change of the plan's rate doesn't touch it. Taking it back removes the row. Most plans never need this.

### 9.7 What you can now answer

```sql
-- The setup screen: what the plan uses vs the template defaults
SELECT category, key, value, default_value, source, is_confirmed
FROM plan_assumption WHERE microplan_id = 'mp_7f3a' ORDER BY category, key;

-- Which rates did the user change?
SELECT key, default_value, value, changed_by FROM plan_assumption
WHERE microplan_id = 'mp_7f3a' AND value <> default_value;
```

### 9.8 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The formulas | The template (`definition → formulas`). This table holds only the numbers they use |
| Facts like population | Ch 8 `location_value` (from the file) |
| The allowed vehicle codes | The template (`columns → transport_mode → values`, Ch 5). This table holds their capacities |

### 9.9 The database so far

```
 FILE SIDE                                       PLAN SIDE
 uploaded_file ─< file_sheet ─< sheet_row ◄───┬── location ──< location_value
                     └─< column_mapping       │                     │ formulas use ▼
 value_mapping                                │               plan_assumption
 boundary_match ◄─────────────────────────────┘
                     all hang off: microplan ─> campaign_template (defaults copied into plan_assumption)
```

**The plan is now complete:** places (Ch 7), numbers (Ch 8) and rates (Ch 9). Chapters 10–13 **check** it: against outside data, through the user's decisions, and with a final totals check.

### 9.10 Master data: the standard figures a plan starts from (L9)

The template is the **recipe** of a campaign type (1 net per 2 people, the formulas). What things **cost** and how
much **work** they take where the campaign runs is the same for every campaign of a country: a truck per km, a
distributor per day, how many households a team covers in a town or where houses are far apart. That is the
**master data**: one file per country and version in `app/master_data/`, loaded at start-up like the templates
(a changed file needs a new version; per code only the newest is offered; a plan keeps the version it started
with). Design and later phases: [L9_master_data_and_cost.md](L9_master_data_and_cost.md).

#### Table: `master_data`

| Column | Type | Meaning |
|---|---|---|
| `id` | text PK | `md_…` |
| `code`, `version` | text, int | unique together; `standard_figures` v1 |
| `label`, `currency` | text | `currency` is what the unit `money` means |
| `definition` | jsonb | the whole file: `tables` (read with `lookup`) and `rates` |
| `definition_sha256` | text | a changed file without a new version stops start-up |
| `is_active` | bool | offered for new plans |

`microplan.master_data_id` (nullable FK): the version the plan started from. Plans made before L9 have none.
`plan_assumption.source` gets the value `master_data`.

#### How a plan uses it

At creation the plan's rates are copied from the template **and** the master data; a figure or table in both
takes the master data's value. The user changes the plan's copy as before (9.5, 9.6); "back to the default"
goes back to the master data's figure. **The master data itself is never changed from a plan.**

| key | value | default_value | source |
|---|---|---|---|
| `people_per_household` | 5 | 5 | template |
| `area_norm.urban.households_per_team_day` | 90 | 90 | master_data |
| `area_norm.rural_sparse.households_per_team_day` | 40 | 40 | master_data |
| `vehicle.truck_6t.cost_per_km` | 1,000 | 1,000 | master_data |
| `net_cost` | 1,250 | 1,250 | master_data |

A template whose formulas need figures that neither it nor the master data has can't start a plan
(`missing_figures`): v7 without master data lacks `agent_day_cost`, `net_cost`, … and the tables `area_norm`,
`road`, `vehicle`.

#### What changed in the numbers (template v7)

* Work depends on the **area type** (`residence_type`, from the file, else `rural_dense`):
  `team_days = households / area_norm[residence_type].households_per_team_day` per village; a site adds them
  up; `teams = max(1, ceil(team_days / distribution_days))`, `days = ceil(team_days / teams)`.
  In our example the file says Site Alpha 1's villages are **urban** (90 a day): 2.00 + 1.84 + 1.33 = 5.17
  team-days, so **6 days, not 7**. Site Beta 1 is rural (70 a day): 5.58 team-days, 6 days as before.
* Every site gets **costs**, with two new facts of the site (from the file, else a default the plan says it
  assumed): `access` (dirt_road) and `depot_distance_km` (10).

| | Site Alpha 1 | Site Beta 1 |
|---|---|---|
| `transport_cost` = trips × 2 × km × cost per km × road factor | 12 × 2 × 10 × 150 × 1.3 = **46,800** | 10 × 2 × 10 × 150 × 1.3 = **39,000** |
| `staff_cost` = agents × days × 5,000 + supervisors × days × 8,000 | 2 × 6 × 5,000 + 6 × 8,000 = **108,000** | **108,000** |
| `commodity_cost` = nets × net cost | 1,166 × 1,250 = **1,457,500** | 975 × 1,250 = **1,218,750** |
| `total_cost` | **1,612,300** | **1,365,750** |

They are measures (section `cost`), so they add up per health area and district, appear in every preview of a
decision ("transport cost −31,200"), in the package and in the workbook.

#### How a village's area type is found (phase B)

`residence_type` is a fact of the village with the usual three slots (8.3). The **computed** slot is the
density, worked out in `planning/area_types.py`:

1. **Buildings** (10.9), if the plan has them: the buildings in the village's outline (all its parts), else in
   a circle of `MP_VILLAGE_RADIUS_KM` (2 km) around its position, per km² of that area. Buildings of a
   neighbour count too: it is about how built-up the place is, not whose roofs they are.
2. Else **WorldPop**, if the plan uses it: its people in the same area per km², divided by the rate
   `people_per_building` (4).
3. The master data's table `area_class` turns the density into a type: the class with the highest
   `min_buildings_per_km2` that is reached (example: urban from 1,500, rural dense from 150, rural sparse
   from 0). It is read from the master data the plan is pinned to; formulas don't use it.

| Village | What is known | `file_value` | `computed_value` | `formula` | Final |
|---|---|---|---|---|---|
| Kalgoa 1 | 64 roofs in its outline of 0.04 km² | rural | urban | `density 1,610 buildings/km² (Google Open Buildings 2023, in its outline)` | urban |
| Mouroum | 5 roofs within 2 km | — | rural_sparse | `density 0.4 buildings/km² (Google Open Buildings 2023, within 2 km)` | rural_sparse |
| Tikem Nord | no position, no outline | — | rural_dense | — (flag `template_default`) | rural_dense |

Rules:

* The density wins over the file, the user over both (`choose_value` or an own value), as for every number.
  Without a density the computed slot holds what the build puts there: the template's default if the file has
  no usable type, flagged `template_default`, else nothing (the file's type counts). So the default is only
  used when nothing else is known, and the flag stays honest.
* **No buildings in the area = no density** (a wrong position or a hole in the file is likelier than an empty
  village); WorldPop or the default is used then.
* **Camps** can't be told from buildings: a file that says `refugee_camp` or `nomadic_camp` keeps it.
  `rural` in a file means `rural_dense`, also when comparing.
* It is worked out again on every build (after the buildings are read), when buildings are switched on or off,
  outlines or a golden set are loaded or removed, and after every change to places (a village put on the map
  or added). WorldPop's grid is only at hand on a build and when outside data is loaded; in between a type it
  gave stays. Teams, days and costs follow at once; the history has one `recalculate` row that says so.

Two issues (rules `area_type_assumed`, `area_type_differs`), one for all villages each:

* *"2 village(s) have no area type that the plan knows, so rural dense is assumed: Mouroum, Tikem Nord …"*:
  info when no village has a type (that is how this campaign plans), else a warning. Villages a user added or
  decided about are left out, as for sites.
* *"1 village(s) have another area type in the file than their density shows: Kalgoa 1: the file says rural,
  the buildings say urban (1,610 buildings/km²). …"*. Its fix is `choose_values`: **Accept** chooses the
  computed slot for these villages, **Reject** the file's (`on_reject`); both are the user's choice from then
  on, kept by later builds. Undo takes the choices back (`restore_value`).

**Limit:** the circle of 2 km dilutes: a village of 300 roofs is 24 per km² there, so rural sparse with the
example limits. Villages with an outline, or limits a country sets for its own circles, give truer types.

### 9.11 Try it out, apply, and previews of changes by hand (L9)

**Try it out is calculation only: no table, no row, no lock, no history.** `POST /microplans/{id}/try` takes up
to 300 changes `{key, location_id, value}` (a rate of the plan; `location_id` empty = the whole plan, else a
health area; `value` null = back to the default, for a health area back to the plan's value), loads the
plan's numbers once, runs the formulas in memory with the plan's rates plus the changes,
and returns totals before/after, the health areas that change, and up to 50 sites that change (biggest change of
`total_cost` first), with the master data's `currency`. Numbers a user set by hand still win; a health area's own
rate stays when the plan's rate is tried, as in 9.6. A scenario ("Rainy season") lives in the browser only, so it
can't go stale. Only while the plan is reviewed (`issue_review`), otherwise 409.

**Apply = rate changes.** `POST /microplans/{id}/rates/apply` with the same changes and a `reason` writes each
one to `plan_assumption` like 9.5, one `set_assumption` row per change in `change_log` with that reason, then
**one** `recalculate` row. The numbers after are exactly those `/try` showed for the same changes.

| seq | command | field | before → after | reason |
|---|---|---|---|---|
| 31 | set_assumption | vehicle.motorbike.cost_per_km | 150 → 200 | Rainy season |
| 32 | set_assumption | net_cost (HA Beta) | 1,250 → 1,300 | Rainy season |
| 33 | recalculate | | every number that changed, once | |

**Previews of changes by hand.** Like the preview of a decision (Ch 11): the change is really made in a
savepoint, the totals are read, and everything is rolled back, so a preview can't differ from the change and is
refused the same way. `POST …/plan/locations/{id}/values/{field}/preview` (a number or a vehicle) and
`POST …/plan/locations/{id}/preview` (a village to another site) return `{totals: [{field, label, unit,
before, after}]}`, cost included. Their `reason` may be left out.

**Vehicles of a site.** `GET …/plan/locations/{site_id}/vehicles`: every vehicle the plan has rates for, with
the trips and `transport_cost` the site's own formulas give with it (its bales, access, depot distance, the
rates of its health area). `allowed = false` with a reason ("not on a dirt road") when the master data's
`vehicle.roads` don't list the site's access. Allowed ones first, then the cheapest. For Site Alpha 1
(24 bales, dirt road, 10 km): cart 3 trips 3,900 · tricycle 2 trips 15,600 · pickup 23,400 · truck 26,000 ·
motorbike (now) 12 trips 46,800 · canoe: not on a dirt road.

**The transport suggestion** (`transport_suggestion`) proposes, among the template's candidates, only vehicles
allowed on the site's access, the cheapest one, when it saves `min_trips_saved` trips or `min_cost_saved` (the
template's, else 10,000) and costs no more: *"Site Alpha 1: 24 bales by motorbike = 12 trips; tricycle needs 2,
transport cost 15,600 instead of 46,800."* Its evidence lists the options. A template without costs (v6) keeps
the fewest trips and its old message.


### 9.12 Scenarios: figures kept to compare and pick later (L9)

**A scenario is a name and the figures it changes, nothing more.** What they give is worked out again with
`POST /try` whenever it is opened or compared, so a scenario never goes stale when the plan changes.

#### Table: `scenario`

| Column | Type | Meaning |
|---|---|---|
| `id` | text PK | `sc_…` |
| `microplan_id` | FK, cascade | its plan; it stays when a final plan is opened again (version 2) |
| `name` | text | unique per plan; the same name again replaces its figures |
| `changes` | jsonb | `[{"key": "net_cost", "location_id": null, "value": 1000}]`, as `/try` takes them |
| `created_by`, `created_at`, `updated_at` | | who kept it, and when |
| `applied_by`, `applied_at` | nullable, both or neither | the last time its figures became the plan's; new figures clear it |

#### Commands

| Route | What it does | History |
|---|---|---|
| `GET /microplans/{id}/scenarios` | the plan's scenarios, oldest first | — |
| `POST /microplans/{id}/scenarios` `{name, changes}` | keep figures (checked like any rate change); at most 10 a plan; while the plan is reviewed | `save_scenario` |
| `DELETE /microplans/{id}/scenarios/{sid}` | drop one; also of a final plan, it changes nothing in the plan | `delete_scenario` |
| `POST /microplans/{id}/scenarios/{sid}/apply` `{reason}` | its figures become the plan's, as 9.11's apply: each rate logged with the reason, one recalculation | `set_assumption` rows, `recalculate`, `apply_scenario` |

Example: "Cheap nets" keeps `net_cost` 1,000. Opened, `/try` gives nets 2,141,000 instead of 2,676,250. Going
ahead with it, the plan's `net_cost` is 1,000 (source `user`, note = the reason) and the totals are exactly what
`/try` showed.

---

## Chapter 10: Compare with outside data

**New tables: `reference_dataset`, `reference_point`, `reference_value`, `boundary_shape`, `building` · Tables so far: 16**

> **Status: built** (the buildings with L7). For the hackathon the golden set is **synthetic**, with planted gaps (D9).

### 10.1 Four sources, four jobs

| Source | What it is | Its job | Level | On? |
|---|---|---|---|---|
| **HCM golden set** | Last campaign's registered households: people, GPS point, HCM boundary code | **Check village numbers.** The only source that may suggest a corrected population, because it counted real people | Village | ✅ With every build, from HCM's tables |
| **WorldPop** | Estimated people per ~100 m grid square (a model built from the census) | **Check totals**: is a health area's sum plausible? Too rough for one small village | Health area, district | ✅ When its file is on the server (`MP_WORLDPOP_FILE`) |
| **Google Open Buildings** (L7) | Every rooftop seen in satellite images. No people, no names | **Smart suggestions**: inhabited places the plan misses, sites that reach few people, where to add a booth | Every roof | ✅ When its file is on the server (`MP_BUILDINGS_FILE`). The user can switch it off for a plan |
| **Outlines of boundaries** (L7) | Polygons with HCM codes, from HCM's table `boundary` or a file of the user | Say where a village ends, so a building has the right owner (10.9) | Any boundary | ✅ With every build, if HCM has them |

The switch: `microplan.reference_sources` (Ch 1). The default is `{hcm_golden_set, worldpop}`. The first build adds `google_open_buildings` if the server has a file of buildings. `DELETE /buildings` takes it out and `POST /buildings` adds it again. Once a user has decided, the build no longer changes it.

### 10.2 What happens

1. **The build takes the golden set from HCM**: the households of the plan's area, with village, position, number of people and date. HCM keeps those of every campaign, so only the newest and those of the 365 days before it count. Positions are rounded to about 100 m. Nothing is loaded again when nothing has changed.
   - **HCM does not have them?** The user loads a CSV file with four columns: boundary code, latitude, longitude, people. The file itself is not kept (D8). What a user loaded is never replaced by HCM's data; taking it out brings HCM's back with the next build. Outlines work the same way.
   - **Coordinates of the file that can't be right** are not used: more than 50 km from where HCM knows the village, or, if HCM knows nothing, 300 km from the other villages. If latitude and longitude only changed places, accepting turns them around (`coordinates_swapped`, `coordinates_far_away`).
2. **Place our villages.** Our file has no coordinates, so a village's point is the middle (the median) of its golden-set households. This fills an empty `location.point`, with `point_source = golden_set` (Ch 7). A point from the file or a user is never replaced.
3. **Golden set → each HCM village.** Add up the people registered in the village's boundary code or below it. Also for villages the plan does not have. A village with fewer than `MP_MIN_HOUSEHOLDS` (5) registered households gets no number and no position from them, because it would say too much about each family; `change_log` only counts such villages. The price: if the plan misses such a hamlet, nothing says so.
4. **WorldPop → each health area and the plan.** With outlines, a square belongs to the village it touches, else to the health area it touches; the people behind the border don't count. Without an outline of the health area, add up the grid squares within 2 km of a village: a square belongs to its nearest village, and through it to one health area. Villages of the golden set that the plan misses take part too: otherwise their people would vanish from both sides.
5. **Compare.** **Gap % = (source − ours) ÷ ours**, where "ours" is `location_value.final_value` (Ch 8). Our side is compared again after every change to the plan; the source's own numbers are worked out by the build, and when the golden set is loaded or taken out.
   - Golden-set gap above 15% → a **warning**. Only a **higher** number comes with a fix: the last campaign may have missed people, but it invented none.
   - WorldPop gap above 15% → an **information** issue, with no fix: *"look again at this area"*.
6. **Only if buildings are switched on:** every roof gets its owner, and the suggestions of 10.9 become issues.

The numbers are not adjusted for growth: the message names the year of the data, and the user knows the district. The limits are settings: `MP_SOURCE_GAP_PERCENT` (15), `MP_WORLDPOP_RADIUS_KM` (2), `MP_MIN_SHARE_ON_MAP` (0.7, see 10.10), `MP_MIN_HOUSEHOLDS` (5).

### 10.3 Why we need these tables

| Table | One row = | Why |
|---|---|---|
| `reference_dataset` | One source loaded for this plan | What we compared against: which data, which year, which file |
| `reference_point` | One golden-set household | The raw evidence a village's number is counted from |
| `reference_value` | One source's number for one HCM place | The comparison: (place, source, field) → value and gap |

WorldPop's squares are **not** copied into the database: the sums, the number of squares and the fingerprint of the file are enough to repeat the count.

The summary of a comparison (their number, our number, the gap) is stored on the `issue` it raises (Ch 11). No gap means no issue: `reference_value` alone shows the agreement.

---

### 10.4 Table 12: `reference_dataset`

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `ds_gold` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `source` | enum | `hcm_golden_set` | `hcm_golden_set` / `worldpop` / `boundary_shapes` / `google_open_buildings` |
| `label` | text | LLIN 2025 registrations (synthetic) | What the user calls it |
| `data_year` | int | 2025 | Shown in every message |
| `record_count` | int | 924 | Households, or grid squares with people |
| `skipped` | jsonb | `{"not_in_the_area_of_the_plan": 12}` | Rows of the file that were not used, by reason |
| `sha256` | text | `9c1f…a2` | Fingerprint of the file it came from |
| `licence` | text | CC BY 4.0 | WorldPop must be named where its numbers are used, so the package lists it (Ch 13) |
| `loaded_by` | text | u_91c2 | HCM user id, or `engine` for WorldPop |
| `loaded_at` | timestamp | | |

**Unique:** (`microplan_id`, `source`). Loading a source again replaces it; the change log keeps the label and fingerprint of the old one.

| id | source | label | data_year | record_count | loaded_by |
|---|---|---|---|---|---|
| ds_gold | hcm_golden_set | LLIN 2025 registrations (synthetic) | 2025 | 924 households | u_91c2 |
| ds_wpop | worldpop | WorldPop | 2025 | 186 grid squares | engine |

---

### 10.5 Table 13: `reference_point`

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | bigint | 17 | |
| `reference_dataset_id` | → `reference_dataset.id` | ds_gold | |
| `boundary_code` | text | TST_A_V1 | Where HCM registered it |
| `people` | int | 5 | People registered, 1 to 1 000 |
| `point` | geometry | POINT(15.2 10.1) | Rounded to 3 decimals (about 100 m). Empty: HCM had no position; its people still count |

| id | dataset | boundary_code | people | point |
|---|---|---|---|---|
| 17 | ds_gold | TST_A_V1 | 5 | 15.2, 10.1 |
| 18 | ds_gold | TST_A_V1 | 4 | 15.203, 10.098 |

There are no personal fields: a golden-set household is a point, a code and a head-count. No names, and no id that leads back to HCM (D8).

---

### 10.6 Table 14: `reference_value`

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `rv_01` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `reference_dataset_id` | → `reference_dataset.id` | ds_gold | |
| `boundary_code` / `boundary_name` | text | TST_A_V1 / Kalgoa 1 | The place in HCM: a village (golden set), a health area or the plan's area (WorldPop) |
| `parent_code` | text | TST_HA_A | A village: its health area |
| `location_id` | → `location.id` | loc_kal1 | The same place in the plan. **Empty: the plan does not have it** |
| `field` | text | population | Same field names as Ch 8 |
| `value` | numeric | 1040 | The source's number |
| `method` | text | sum of registered households | How it was worked out |
| `detail` | jsonb | `{"households": 208, "health_area": "HA Alpha"}` | The inputs, so it can be checked |
| `gap_percent` | numeric | +15.6 | (value − our final value) ÷ our final value. Empty: can't be compared |
| `point` | geometry | | A village: the middle of its households |
| `created_at` | timestamp | | |

**Unique:** (`reference_dataset_id`, `boundary_code`, `field`). The key is the HCM code, not the location: a village the plan misses has a number too.

---

### 10.7 Worked example A: villages vs the golden set (synthetic)

| id | location | file (ours) | golden set | detail | gap | result |
|---|---|---|---|---|---|---|
| rv_01 | **Kalgoa 1** | 900 | **1 040** | 208 households | **+15.6%** | **Issue with a fix**: set population to 1 040 |
| rv_02 | Kalgoa 2 | 831 | 845 | 169 households | +1.7% | OK |
| rv_03 | Dembe | 600 | 590 | 118 households | −1.7% | OK |
| rv_04 | Mouroum | 1 200 | 1 230 | 246 households | +2.5% | OK |
| rv_05 | Tikem Nord | 450 | 440 | 88 households | −2.2% | OK |
| rv_06 | *(none)*: **Tikem Sud** | | **470** | 95 households | | **Blocking issue with a fix**: add the village |
| — | New Settlement | 300 | *(not in HCM)* | | | Nothing to compare |

The issue reads: *"Kalgoa 1: 900 people in the plan, 1,040 registered in 2025 (+15.6%). Accept to use 1,040."* If the user accepts, Kalgoa 1's population gets `user_value = 1040` (Ch 8) and everything that depends on it is recalculated.

If the golden set is **lower** by more than 15%, there is a warning without a fix: *"The last campaign may have missed people, so check the village before you lower the number."*

**A village HCM knows but the file doesn't:** `TST_B_V3` Tikem Sud matched no file row (Ch 6), but the golden set registered 470 people there: *"Tikem Sud (HA Beta): 470 people registered in 2025, but the plan does not have it. Accept to add it, served by Site Beta 1."* The site is the one that serves the nearest village of the same health area. The message goes on with the villages of that area HCM doesn't know (*"First make sure that it is not one of these: New Settlement"*), because the same village under another name would be planned twice.

**The file has the village, but without a population:** the message says so (*"Kalgoa 2 (HA Alpha): row 3 of the file has no population for it"*), and accepting adds it with the registered number.

**A village without past data** has no row here, and that is not "no difference": `GET /comparison/without-past-data` lists them.

**A whole health area is missing:** the plan has nothing from it, probably because its file was not uploaded. One warning for the area, not one blocking issue per village.

### 10.8 Worked example B: areas vs WorldPop (synthetic)

| id | location | file (sum of its villages) | WorldPop | gap | result |
|---|---|---|---|---|---|
| rv_11 | HA Alpha | 2 331 | 2 610 | +12.0% | OK (under 15%) |
| rv_12 | **HA Beta** | 1 950 | **2 380** | **+22.1%** | **Information issue**: *"HA Beta: the villages add up to 1,950 people, WorldPop estimates about 2,380 (+22.1%). Not in the plan: Tikem Sud (470 people in 2025)."* |
| rv_13 | Test District | 4 281 | 4 990 | +16.6% | Information issue for the district |

HA Beta's gap fits with what 10.7 found: Tikem Sud (470) is missing. 1 950 + 470 = 2 420, close to WorldPop. **Two sources point at the same problem**, and the issue shows both. When the user adds Tikem Sud, both information issues close by themselves.

### 10.9 Buildings: every roof has one owner (L7)

Only if the server has the file, and unless the user switched it off for this plan (`DELETE /buildings`). Google's file for the area is cut out once with `scripts/cut_buildings.py` and named in `MP_BUILDINGS_FILE`, like WorldPop's. The buildings are read again by every build, and when positions or outlines are loaded.

#### First: where are the sites?

A site has no coordinates in the file. The user says it once per site (`PATCH /plan/locations/{id}/position`); one issue lists the sites that are still missing:

| Answer | Stored on the site's `location` row |
|---|---|
| In village Kalgoa 1 | `located_in_id = loc_kal1`, `point` = Kalgoa 1's point, `point_source = village`. The site follows the village when that moves |
| Pin on map | `point` = the pin, `point_source = user` |

If only the outline of that village is known, the site counts as standing in the middle of the buildings there. The same call puts a pin on a village, and marks a site as a camp for this campaign (`is_temporary`). Positions set by a user stay when the plan is built again.

#### Then: where does a village end?

With an outline, there. HCM usually has none, so the user can load a GeoJSON file with polygons that carry the HCM code (property `boundary_code`, `hcmCode` or `code`). Outlines of neighbours (codes outside the plan) are welcome: they tell us which buildings are not ours. A village without an outline is a circle of `MP_VILLAGE_RADIUS_KM` (2) around its position, which is less exact: near the border of the plan, a neighbour's building can then look like a gap.

#### Table 15: `boundary_shape`

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `bs_01` | |
| `reference_dataset_id` | → `reference_dataset.id` | ds_shapes | Source `boundary_shapes`; loading again replaces all of them |
| `boundary_code` / `boundary_name` | text | TST_A_V1 / Kalgoa 1 | HCM's code and name. Outside the plan the name is the code |
| `boundary_type` | text | Village | Empty: outside the plan |
| `path` | jsonb | `{"District": "TST_DIST", "HealthArea": "TST_HA_A", "Village": "TST_A_V1"}` | Down to this boundary. A part of a village counts for the village. Empty: outside the plan |
| `shape` | geometry | | MultiPolygon, WGS 84 |

**Unique:** (`reference_dataset_id`, `boundary_code`). Shapes that contain the whole plan (a country) are skipped.

#### Table 16: `building`

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | bigint | 512 | |
| `reference_dataset_id` | → `reference_dataset.id` | ds_goog | Source `google_open_buildings` |
| `point` | geometry | POINT(15.2 10.1) | The middle of the roof |
| `area_m2` / `confidence` | numeric | 41.5 / 0.86 | Below 10 m² or 0.7 a roof is not used, only counted in `skipped`. No confidence (Microsoft gives none): it is used |
| `shape_code` | text | TST_A_V1 | The outline it is in, if any |
| `status` | enum | `covered` | See below. Worked out again after every change to the plan |
| `location_id` | → `location.id` | loc_kal1 | Its village, if the plan has it |

No people, no names, no addresses.

#### One owner, one colour

**All** villages and outlines are looked at together, never one village alone. A building gets the first owner that fits:

1. The outline it is in. In two outlines: one of the plan before a neighbour's, then the smaller one. The overlap itself is reported once, as `boundary_overlap`.
2. Else the nearest village without an outline, if that is not further than 2 km. Villages the last campaign knew and the plan does not have take part too.
3. Else nobody.

| `status` | Meaning | Suggested colour | Our story |
|---|---|---|---|
| `covered` | In a village of the plan, its site within reach (3 km, rate `site_reach_km`) | green | 766 |
| `too_far` | In a village of the plan, its site too far away | orange | 269 |
| `site_unknown` | In a village of the plan; nobody said where its site is | blue | 0 (1 035 before the sites were placed) |
| `not_in_plan` | In a village HCM has and the plan does not | purple | 117 (Tikem Sud) |
| `outside_plan` | In a neighbour's outline | grey | 60 |
| `gap` | Nobody's | red | 48 |
| `owner_unknown` | Nobody's, but fewer than 70% of the people live in villages with a known place, so nothing is called a gap | dark grey | 0 |
| | | **together** | **1 260** = `record_count` |

So opening one village never turns the next one red: `GET /buildings/points?around=<village>` cuts out a part of the same map. Looked at are the district's outline or, without it, everything between the villages and their circles. Far outside nobody can say whose land it is: a hamlet at the edge of the district is only seen when the district's outline is loaded.

#### Gaps

Buildings of nobody, each at most 200 m from the next one, are one group (`ST_ClusterDBSCAN`). From 10 buildings on, a group is one issue; single huts are only counted. Our story: 42 buildings 3.2 km south-west of Mouroum are one question, 6 single huts are none.

The number of people is **an estimate to rank with, never a number of the plan**: buildings × the rate `people_per_building` (4). It fails in towns, where one roof covers many families, and in compounds, where one family has several huts. The message also says how many people per building the villages of this plan have, so the user can correct the rate. **Accepting needs a number the user has entered.** A group the user rejected stays rejected when it is built again, also if it looks a little different then (its middle moved less than 500 m).

#### Better places for sites and camps

A village is served by one site, and its people live in its buildings, evenly. A set of sites is worth the people it reaches. In this order, because the first two cost nothing:

| # | Suggestion | When |
|---|---|---|
| 1 | `closer_site`: another site of the same health area reaches more of the village | at least a tenth of its people more |
| 2 | `move_site`: a camp would reach more people of its villages somewhere else | only sites marked `is_temporary`, and at least 200 people more |
| 3 | `add_booth`: an extra camp for what is still out of reach. Accepting adds it **and moves its villages to it**; teams, bales and trips are calculated again | every camp must bring 200 people more; at most 5 at once |

Camps are only suggested in villages or groups of buildings of the **same health area**, never in an empty field, never within 500 m of a place the user has refused, and never for the villages of a refused camp: another spot for the same villages would be the same question again. `GET /camps` shows the best 0, 1, 2 … extra camps with the people in reach, so the user can stop where another camp is no longer worth it:

| Extra camps | People in reach | Share | Where |
|---|---|---|---|
| 0 | 2 888 | 72.5% | |
| 1 | 3 488 | 87.6% | Dembe |
| 2 | 3 820 | 95.9% | Dembe, Tikem Nord |
| 3 | 3 981 | 100% | Dembe, Tikem Nord, Kalgoa 2 |

How: always take the next best place, then exchange one or two of them as long as that helps; how many camps each health area gets is worked out exactly. On 900 invented health areas this was the best possible choice 899 times.

**Where a site was before.** No file says where a site stands, but HCM knows many of them as a facility with an address. After a build, each site without a position whose name clearly is one of the facilities of its health area gets the suggestion `last_site_place`: accept to use that place again, edit to choose another. If HCM has no coordinates but the village, the site is suggested to stand in that village, marked as approximate. `GET /plan/earlier-places` lists all facilities to choose from.

**What it does not know:** roads, rivers, hills and travel time (distances are straight lines), and how many people one site can serve in a day. The user always decides.

**Speed**, measured with 100 000 buildings: reading them takes about 10 seconds, once; a change to the plan about 1.5 seconds. More than 300 000 (`MP_MAX_BUILDINGS`) are refused.

### 10.10 When this can run

| What we have | What we can do |
|---|---|
| The golden set, also without positions | Village gaps and missing villages (10.7) |
| Village positions (from the golden set, the file or a user) for villages with **at least 70% of the area's people** | WorldPop vs area totals (10.8). Below 70%, the villages we can't place would look like a gap: the numbers are listed, but not compared |
| Buildings on + ≥ 70% of the people in villages with a position or an outline | Missed settlements |
| Buildings on + the position of a site | Who is in reach of it, and better places for its health area. Villages whose site has no position are left out |

It is the share of the **people**, not of the villages: one hamlet HCM doesn't know changes little.

The source can be loaded at any time until the plan is final. During the review the plan is compared at once, otherwise by the next build. Taking the golden set out again closes the issues it raised; what the user accepted from it stays.

### 10.11 What you can now answer

```sql
-- All sources side by side
SELECT v.boundary_name, d.source, d.data_year, v.value, v.gap_percent
FROM reference_value v
JOIN reference_dataset d ON d.id = v.reference_dataset_id
WHERE v.microplan_id = 'mp_7f3a' AND v.field = 'population'
ORDER BY v.boundary_name, d.source;

-- Villages the last campaign reached and the plan does not have
SELECT v.boundary_name, v.value FROM reference_value v
JOIN reference_dataset d ON d.id = v.reference_dataset_id
WHERE v.microplan_id = 'mp_7f3a' AND d.source = 'hcm_golden_set' AND v.location_id IS NULL;
```

### 10.12 The districts overview: which areas need someone first

No new table. `GET /microplans/{id}/dashboard` adds up what Chapters 8, 10 and 11 already hold, one row per
health area and one for the whole plan, so a supervisor sees at a glance where the plan and the outside world
disagree. It reads only.

| Column | From | Per health area |
|---|---|---|
| People in the plan | Ch 8, the sums of the plan screen | the area's villages |
| Registered last campaign | `reference_value` of the golden set | every HCM village with households, by its `parent_code`, also those the plan does not have |
| Villages missing | the same rows with `location_id` empty | how many, and their people |
| WorldPop | `reference_value` of WorldPop | the stored value and `gap_percent` of the area (10.8), so it agrees with the issue. A plan made for one health area shows it in both rows |
| Buildings | `building` with `status` covered, too far or site unknown | by the health area of the building's village |
| People in the buildings | buildings × `people_per_building` (Ch 9, the area's own rate if it has one) | |
| In reach | covered / (covered + too far) | |
| Open issues | Ch 11, by severity | an issue about a village or site counts for its health area |

A source that was not loaded stays empty, never 0. Buildings of nobody, of villages the plan does not have, or
outside the plan count only for the whole plan: they belong to no health area of the plan.

**What needs someone first.** The limits are the ones the issues use, so the overview and the issues never
disagree:

- *act*: an open blocking issue, or villages of the last campaign that the plan does not have;
- *check*: a source that differs by more than `MP_SOURCE_GAP_PERCENT` (15%), less than `MP_MIN_SITE_COVERAGE` (80%)
  of the buildings in reach of their site, or open warnings;
- *fine*: none of these. Each row says why, in words.

**The order.** The largest gap in % comes first, to whichever source differs most (`largest_gap`). Too few people
counts as much as too many. Without any source: those that need someone first, then by name.

**Worked example (synthetic):** the story with the golden set (10.7), WorldPop (10.8), the outlines and the
buildings (10.9), after the user said where the two sites stand (Site Alpha 1 in Kalgoa 1, Site Beta 1 in
Mouroum).

| Area | People | Registered | Missing | WorldPop | Buildings → people | In reach | Needs |
|---|---:|---:|---|---:|---:|---:|---|
| HA Beta | 1 950 | 2 140 (+9.7%) | Tikem Sud, 470 | 2 380 (+22.1%) | 417 → 1 668 (−14.5%) | 81% | *act*: 1 to decide, 1 village missing, WorldPop +22.1%, 1 warning |
| HA Alpha | 2 331 | 2 475 (+6.2%) | | 2 610 (+12.0%) | 618 → 2 472 (+6.0%) | 70% | *check*: 70% in reach, 1 warning |
| **Test District** | **4 281** | **4 615 (+7.8%)** | **1, 470** | **4 990 (+16.6%)** | **1 035 → 4 140 (−3.3%)** | **74%** | ***act*** |

HA Beta comes first: its largest gap is 22.1%, that of HA Alpha 12.0%. Accepting Tikem Sud (10.7) takes it to *check*: the village is no longer missing, and
WorldPop's gap falls to −1.7% (10.8).

### 10.13 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The decision: accept 1 040 or keep 900 | Ch 11 `issue`, then Ch 8 `user_value` |
| The suggestions themselves | Ch 11 `issue` (type `suggestion`, with a map point) |
| People per building, reach of a site | Ch 9 `plan_assumption` |
| WorldPop's grid, Google's file of all buildings | Files on the server (0.1); their fingerprint is in `reference_dataset.sha256` |
| The household file | Nowhere: only its fingerprint is kept |
| Which sources are switched on | `microplan.reference_sources` (Ch 1) |
| Site positions | `location.point` and `located_in_id` (Ch 7) |

### 10.14 The database so far

```
 FILE SIDE                                  PLAN SIDE                         OUTSIDE DATA (Ch 10)
 uploaded_file ─< file_sheet ─< sheet_row ◄─┬─ location ──< location_value     reference_dataset
                     └─< column_mapping     │    ▲  ▲                              │
 value_mapping                              │    │  └──────────── reference_value ◄┤
 boundary_match ◄───────────────────────────┘    └─────────────── reference_point ◄┘
                                                 plan_assumption (+ people_per_building)
                     all hang off: microplan ─> campaign_template
```


---

## Chapter 11: Review issues

**New table: `issue` · Tables so far: 17**

### 11.1 What happens

The engine is done (Ch 6–10). Now the plan's status moves to `issue_review`, and the user gets **one list** of everything that needs a human:

```
Issues for "LLIN 2026 – Test District"                        3 open · 1 blocking
──────────────────────────────────────────────────────────────────────────────────
⛔ Tikem Sud was covered last campaign (470 people) but is missing  [Add] [Reject]
⚠ Kalgoa 1: file 900, last campaign 1 040 (+15.6%)                  [Accept] [Edit] [Reject]
💡 Site Alpha 1: 12 motorbike trips; a tricycle needs 2             [Accept] [Reject]
ℹ HA Beta: villages add up to 1 950, WorldPop ≈ 2 380 (+22.1%)      [OK]
```

Every check in every chapter writes into this **one table**, so the user has one place to look and the engine has one place to record decisions.

### 11.2 Where issues come from

| Raised by | `rule` | Example | Type |
|---|---|---|---|
| Ch 2 upload | `formula_without_value` | 12 cells in 2 sheets hold a formula but no saved result, so they read as blank. One issue per file | problem |
| Ch 3 clean rows | `no_rows_kept` | A confirmed sheet has no usable village row (blocking) | problem |
| Ch 3 clean rows | `unreadable_number` | Cell C3 says "about 900" | problem |
| Ch 3 clean rows | `repeated_settlements` | The same villages are in two sheets in use | problem |
| Ch 5 values | `value_no_code` | "bicycle" has no transport code (old plan) | problem |
| Ch 6 matching | `boundary_unmatched` | 1 place is not linked to an HCM boundary yet: New Settlement. One issue per plan (blocking) | problem |
| Ch 6 matching | `same_boundary` | Kalgoa 1 and Kalgoa 2 of the file both have `TST_A_V2` | problem |
| Ch 7 tree | `duplicate_settlement` | The same village twice in a sheet. One issue lists all of them | problem |
| Ch 7 tree | `site_values_differ` | The rows of one site name two vehicles; the first one is used | problem |
| Ch 7 tree | `point_unusable` | Coordinates that can't be right; the village is planned without a position | problem |
| Ch 7 tree | `user_numbers_lost` | After building again: numbers the user set for places that are gone | problem |
| Ch 7 tree | `user_changes_lost` | After building again: added or moved places that could not be kept | problem |
| Ch 7 tree | `site_without_villages` | A site serves no village (any more), so it has no numbers | problem |
| Ch 7 tree | `distance_to_old_site` | A village was moved; its distance in the file is the one to its old site | problem |
| Ch 7 build | `subtotal_differs` | A total in the file doesn't fit its villages. One issue per sheet | problem |
| Ch 8 numbers | `population_not_positive` | Villages with 0 people. One issue lists all of them | problem |
| Ch 3 rows | `village_without_population` | A row with a village and no number of people is left out. One issue per sheet | problem |
| Ch 8 numbers | `default_value_used` | Sites whose file says no vehicle the plan knows ("Other"): the template's default is assumed. Only information when no file has any | problem |
| Ch 8 numbers | `calculation_failed` | A formula lacks a value or a rate (blocking) | problem |
| Ch 9 rates | `file_rate_differs` | The households in the file fit 5.3 people per household, the plan uses 5. One question per rate, not one per village; asked when the totals differ by more than 2% | problem |
| Ch 10 golden set | `source_gap_golden` | Kalgoa 1 +15.6%. With a fix only if the last campaign counted more | source_gap |
| Ch 10 golden set | `missing_from_file` | Tikem Sud (blocking) | problem |
| Ch 10 golden set | `area_missing_from_file` | People were registered in a health area the plan has nothing from. One issue per area | problem |
| Ch 10 positions | `coordinates_swapped` | Latitude and longitude in the wrong order. Accept to turn them around | problem |
| Ch 10 positions | `coordinates_far_away` | Coordinates far from the village HCM knows; they are not used | problem |
| Ch 10 WorldPop | `area_gap_worldpop` | HA Beta +22.1% | source_gap |
| Ch 10 outlines | `boundary_overlap` | Two outlines cover the same land, by more than 1% of the smaller one | problem |
| Ch 10 outlines | `shape_outside_plan` | Outlines whose code is not in the area of the plan; they count as neighbours | info |
| Ch 10 buildings | `buildings_not_read` | No village has a position yet, or the file has no building here | info |
| Ch 10 buildings | `missed_settlement` | 42 buildings 3.2 km SW of Mouroum are in no village. One issue per group | suggestion |
| Ch 10 buildings | `village_not_in_plan` | Villages known only from an outline, with 10 buildings or more. One issue per health area | problem |
| Ch 10 buildings | `too_few_villages_on_map` | Less than 70% of the people have a known place, so no gaps are reported | info |
| Ch 10 sites | `site_without_position` | Nobody said where 2 sites are. One issue per plan | info |
| Ch 10 sites | `low_site_coverage` | Less than 80% of the people live in reach of their site | info |
| Ch 10 sites | `last_site_place` | HCM knows where this site was in an earlier campaign. One issue per site | suggestion |
| Ch 10 sites | `closer_site` / `move_site` / `add_booth` | An extra camp in Dembe brings 600 more people within 3 km | suggestion |
| Template suggestion rules | `transport_suggestion` | motorbike → tricycle | suggestion |
| Ch 13 final check | `totals_mismatch` | A final check failed: the numbers don't add up (blocking). Closes with the next run that passes | problem |

### 11.3 Why we need this table

| Need | How this table meets it |
|---|---|
| One list for the user | Every check writes here |
| Each issue explains itself | `message` + `evidence` (all the numbers behind it) |
| One click fixes it | `suggested_fix` is a ready-to-run **command** (see 11.5) |
| Some issues must be dealt with before the plan is final | `severity = blocking` |
| A decision is remembered: a rejected issue doesn't come back on every recalculation | `status` + `dedupe_key` |
| Where Ch 10's comparison results live | `evidence` holds the baseline, all sources and the gap |
| Map suggestions | `map_point` |

### 11.4 Columns

| Column | Type | Example (Kalgoa 1 gap) | Meaning |
|---|---|---|---|
| `id` | text | `iss_02` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `type` | enum | `source_gap` | `problem` / `source_gap` / `suggestion` / `info` |
| `severity` | enum | `warning` | `blocking` (must be decided before `final`) / `warning` / `info` |
| `rule` | text | `source_gap_golden` | Which check raised it (11.2) |
| `message` | text | Kalgoa 1: file 900, last campaign 1 040 (+15.6%) | What the user reads |
| `location_id` | → `location.id` | loc_kal1 | The place it's about (if any) |
| `field` | text | population | The number it's about (if any) |
| `evidence` | jsonb | see below | All the facts behind the message |
| `suggested_fix` | jsonb | `{"command": "set_override", "location_id": "loc_kal1", "field": "population", "value": 1040}` | What **Accept** runs. Empty if there's nothing to run |
| `map_point` | geometry | | For suggestions with a place: the cluster, the new booth |
| `status` | enum | `accepted` | `open` / `accepted` / `edited` / `rejected` |
| `decision_note` | text | "Golden set is more recent" | The user's reason |
| `decided_by` / `decided_at` | text / timestamp | u_91c2 | |
| `asked_team_by` / `asked_team_at` | text / timestamp | u_91c2 | Who asked the field team to check it, and when (11.10). Both or none; empty again when the team is done |
| `dedupe_key` | text | `source_gap_golden:loc_kal1:population:1040` | Same key = same finding. **Unique per plan**. With the source's number: newer data that says something else is a new finding |
| `created_at` | timestamp | | |

`evidence` for the Kalgoa 1 gap:

```json
{"ours": 900, "baseline": {"source": "hcm_golden_set", "year": 2025, "value": 1040, "households": 208, "health_area": "HA Alpha"},
 "gap_percent": 15.6, "threshold_percent": 15, "reference_value_id": "rv_01"}
```

### 11.5 The three buttons

| Button | What happens | `status` |
|---|---|---|
| **Accept** | `suggested_fix` is run as-is | `accepted` |
| **Edit** | The fix is run with the user's own values (e.g. 1 000 instead of 1 040). What it is about can't be changed, only: `value`; for a village its name, site, population and point; for a site its name and point. A new pin replaces "in village …" | `edited` |
| **Reject** | Nothing changes. The reason is kept | `rejected` |

A fix is always one of a few **commands**, the same ones the screen uses:

| Command | Does | Changes |
|---|---|---|
| `set_override` | Set a user value | `location_value.user_value` (Ch 8) |
| `set_assumption` | Change a rate | `plan_assumption.value` (Ch 9) |
| `add_settlement` | Add a village: name, point, site, population | A new `location` + its `location_value` rows (Ch 7–8) |
| `move_settlement` | Serve a village from another site | `location.served_by_id` (Ch 7) |
| `add_site` | Add a camp or booth in a village or at a point, and move villages to it (`serves`) | A new `site` location, `served_by_id` of its villages |
| `set_position` | Put a site or village somewhere else | `location.point`, `located_in_id`, `is_temporary` |
| `set_positions` | The same for many places at once: the turned-around coordinates of `coordinates_swapped` | `location.point` |

Accepting and running the fix is one transaction: if the fix can't run, the issue stays open. On a final plan nothing can be decided; open the review again first (Ch 13.3).

What a `suggested_fix` holds:

```json
{"command": "add_settlement", "name": "Tikem Sud", "health_area_id": "loc_ha_b", "served_by_id": "loc_site_b1",
 "population": 470, "boundary_code": "TST_B_V3", "latitude": null, "longitude": null}
{"command": "move_settlement", "location_id": "loc_dembe", "served_by_id": "loc_site_b1"}
{"command": "add_site", "name": "Camp Dembe", "health_area_id": "loc_ha_a", "located_in_id": "loc_dembe",
 "is_temporary": true, "serves": ["loc_dembe"]}
{"command": "set_position", "location_id": "loc_site_a1", "located_in_id": "loc_kal2"}
```

**Look first.** `POST /issues/{id}/preview` takes the same body as the decision and answers with what it would do: the totals before and after, the numbers that change, the questions it would close, and what the plan would ask next. The engine really decides, reads the result and takes the whole transaction back, so the preview can't differ from the decision.

**The user does not know.** With `ask_team: true` the answer counts for now, and the field team checks it (11.10).

**Take it back.** `POST /issues/{id}/undo` opens the issue again and puts back what its fix changed (12.6).

**Many at once.** `POST /issues/decide-all` accepts or rejects every open issue of one rule, for example all `last_site_place`, in one transaction. Each issue keeps its own decision.

After any command: recalculate (Ch 8), log it (Ch 12), and run the checks again. Because of `dedupe_key`, a decided issue isn't raised again. (A rejected camp is not suggested again for the same villages, wherever it would stand. After a rejected "another site is closer", the next closest site may be suggested.) A **new** finding with a new key still appears.

When a problem is gone (the user picks another code, or ignores the sheet), the engine closes the open issue itself, with `decided_by = engine`. If the problem comes back, the engine opens that same issue again. It never reopens what a **user** decided; only the user can, with Undo.

`boundary_unmatched`, `calculation_failed` and `totals_mismatch` have no buttons: a click would hide the problem, not solve it. They close when the places are decided (Ch 6), the missing value is set, or the final check passes.

### 11.6 Sample rows: our plan `mp_7f3a`

| id | type | severity | rule | location | message (short) | suggested_fix | status |
|---|---|---|---|---|---|---|---|
| iss_01 | problem | blocking | boundary_unmatched | | New Settlement isn't linked to HCM | *(user chose `new_settlement` in Ch 6)* | **accepted** |
| **iss_02** | source_gap | warning | source_gap_golden | loc_kal1 | Kalgoa 1: 900 vs 1 040 (+15.6%) | set_override population = 1040 | **accepted** |
| iss_03 | problem | **blocking** | missing_from_file | loc_ha_b | Tikem Sud: 470 people last campaign, not in file | add_settlement Tikem Sud (TST_B_V3, 470, Site Beta 1) | open |
| iss_04 | source_gap | info | area_gap_worldpop | loc_ha_b | HA Beta: 1 950 vs WorldPop ≈ 2 380 (+22.1%) | *(none)* | open |
| **iss_05** | suggestion | info | transport_suggestion | loc_site_a1 | 24 bales by motorbike = 12 trips; tricycle needs 2 | set_override transport_mode = tricycle | **accepted** |
| iss_06 | suggestion | info | transport_suggestion | loc_site_b1 | 20 bales by motorbike = 10 trips; tricycle needs 1 | set_override transport_mode = tricycle | open |
| iss_07 | suggestion | warning | missed_settlement | loc_ha_b | 42 buildings (≈ 168 people) 3.2 km SW of Mouroum | add_settlement at map_point, population to be entered | **rejected**: "a market, nobody lives there" |
| iss_08 | suggestion | info | add_booth | loc_ha_a | Extra camp in Dembe: 600 more people within 3 km | add_site in Dembe, serves Dembe | open |

(iss_07 and iss_08 only exist when buildings are switched on.)

### 11.7 What the decisions did

| Decision | Change (Ch 8) | Knock-on |
|---|---|---|
| iss_02 accepted | Kalgoa 1 population: `user_value = 1040` | Site Alpha 1: 2 471 people, 25 bales, 8 days |
| iss_05 accepted | Site Alpha 1 transport: `user_value = tricycle` | trips ⌈25 ÷ 22⌉ = **2** (from 13) |
| iss_07 rejected | nothing | Never raised again (`dedupe_key`) |

If the user accepts iss_03, Tikem Sud becomes a new village under HA Beta, served by Site Beta 1. The checks run again at once, and iss_04 closes by itself: 1 950 + 470 = 2 420 is close to 2 380.

### 11.8 When can the plan be `final`?

When **no open issue has `severity = blocking`**. Warnings and information can stay open. The export lists them, so whoever reads the plan sees what was left unchecked.

```sql
SELECT count(*) = 0 AS can_finalise FROM issue
WHERE microplan_id = 'mp_7f3a' AND status = 'open' AND severity = 'blocking';
```

### 11.9 What you can now answer

```sql
-- The issue list, most important first
SELECT severity, type, message, status FROM issue
WHERE microplan_id = 'mp_7f3a'
ORDER BY status = 'open' DESC, severity, created_at, message;

-- What did the user reject, and why? (teaches us which checks are too noisy)
SELECT rule, message, decision_note FROM issue
WHERE microplan_id = 'mp_7f3a' AND status = 'rejected';
```

### 11.10 Decisions, suggestions and the field team

The user meets an issue at one of two steps. The line between them: **can the planner answer it at the desk, without calling or visiting anyone?**

| | Decision | Suggestion |
|---|---|---|
| **What it is** | A question about the files, or about data we have | Something that rests on an estimate, or on what a place is really like |
| **Rules** | All others | `missed_settlement`, `village_not_in_plan`, `add_booth`, `move_site`, `closer_site`, `low_site_coverage`, `transport_suggestion`, `area_gap_worldpop`, `distance_to_old_site` |
| **Who** | The planner | The supervisor and the field team |
| **Can it stop the plan?** | Yes, when it is `blocking` | Never |

The step is not a column: it follows from the rule (`app/services/issues/guide.py`), next to the question for the team. The API returns both with each issue, as `step` and `find_out`.

**Ask the team.** `POST /issues/ask-team` with a list of issues marks them (`asked_team_by`, `asked_team_at`). Nothing in the plan changes. A decision can be marked too: the user answers "for now", and the mark stays on the answered issue.

**What the user sees** is read from the status and the mark:

| | `status` | `asked_team_at` |
|---|---|---|
| New | `open` | empty |
| With the team | any | set |
| Confirmed | `accepted` / `edited` | empty |
| Not needed | `rejected` | empty |

**The team is done.** The user enters what the team found, as an answer to the issue: that also takes the mark away. If the answer for now was right, `DELETE /issues/{id}/ask-team` takes only the mark away. Undo takes it away too, and so does the engine when the problem is gone.

**The list to take along.** `GET /field-checks` is an Excel file of everything still to check: open suggestions and everything with the team. It has the place, its point, what we found and what to find out, and empty columns for the answers. The user enters the answers on the screen; the file is not read back in.

**On a final plan** nothing can be marked. The package keeps the open ones (`step`, `asked_team_at`), so the reader sees what is still to check on the ground. When the team comes back, the user opens the review again and the next final plan is version 2 (13.3).

```sql
-- Still to check on the ground
SELECT message, asked_team_at FROM issue
WHERE microplan_id = 'mp_7f3a'
  AND (asked_team_at IS NOT NULL
       OR status = 'open' AND rule IN ('missed_settlement', 'village_not_in_plan', 'add_booth', 'move_site', 'closer_site',
                                       'low_site_coverage', 'transport_suggestion', 'area_gap_worldpop', 'distance_to_old_site'));
```

### 11.11 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The changed numbers | Ch 8 `location_value` (the command writes there) |
| Who changed what, step by step | Ch 12 `change_log` |
| The raw comparison numbers | Ch 10 `reference_value` (the issue points to them in `evidence`) |

### 11.12 The database so far

```
 FILE SIDE                                  PLAN SIDE                         OUTSIDE DATA
 uploaded_file ─< file_sheet ─< sheet_row ◄─┬─ location ──< location_value     reference_dataset
                     └─< column_mapping     │    ▲  ▲                              │
 value_mapping                              │    │  └──────────── reference_value ◄┤
 boundary_match ◄───────────────────────────┘    └─────────────── reference_point ◄┘
                                                 │ plan_assumption
                                                 └──< issue  (raised by every chapter; Accept runs a command)
                     all hang off: microplan ─> campaign_template
```


---

## Chapter 12: Change history

**New table: `change_log` · Tables so far: 18**

### 12.1 What happens

Every time **anything** changes the plan, one row is **added** to `change_log`. That includes the user clicking Accept, the AI mapping a column, and the engine recalculating. Rows are **never edited or deleted**: the log only grows.

Every command writes its row in the same transaction as its change (`app/services/history/change_log.py`), so neither can exist without the other.

### 12.2 Why we need this table

| Need | How this table meets it |
|---|---|
| *"Why does Site Alpha 1 now need 25 bales? Yesterday it was 24."* | Find the change to Kalgoa 1's population: who, when, 900 → 1 040, and which issue |
| Trust: the AI's choices are visible, not hidden | AI decisions are logged with `actor_type = agent` |
| Undo | Undo **adds** new rows that set the old values back. History is never rewritten |
| A reviewer, or HCM, wants the story of the plan | Read the log in order |
| Rebuild or debug a plan | Replaying the commands in order gives the same plan |

The other tables hold the plan **as it is now**. `change_log` holds **how it got there**.

### 12.3 Columns

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `ev_014` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `seq` | int | 14 | Order within the plan: 1, 2, 3… |
| `at` | timestamp | 2026-12-22 11:40 | When |
| `actor_type` | enum | `user` | `user` / `agent` (the AI) / `system` (the engine) / `field` (somebody with a link, Ch 14) |
| `actor_id` | text | u_91c2 | HCM user id, `claude`, `engine`, or for the field the id of the `collection_area` (D8: ids, never names) |
| `command` | text | `set_override` | What was done (12.4) |
| `target_table` | text | location_value | Which table changed |
| `target_id` | text | loc_kal1:population | Which row |
| `field` | text | population | Which number, if it's about one |
| `before` | jsonb | `900` | Value before |
| `after` | jsonb | `1040` | Value after |
| `issue_id` | → `issue.id` | iss_02 | Set if the change came from an issue's Accept/Edit/Reject |
| `reason` | text | "Golden set is more recent" | Why, in the user's words |
| `payload` | jsonb | `{"chosen": "user"}` | What the other columns don't say |

### 12.4 The commands

| Command | Who usually | Writes to |
|---|---|---|
| `create_microplan` | user | `microplan` (Ch 1) |
| `receive_files` | user | `uploaded_file`, `file_sheet`, `sheet_row` (Ch 2–3). One row per file |
| `change_status` | whoever caused it | `microplan.status` (Ch 1) |
| `map_column` / `map_value` | agent, then user | `column_mapping`, `value_mapping` (Ch 4–5) |
| `confirm_mapping` | user | the same, `is_confirmed = true`; `sheet_row` and `file_sheet` (moment B) |
| `ignore_sheet` | user | `file_sheet.status` (Ch 4) |
| `resolve_boundary` | system or user | `boundary_match` (Ch 6) |
| `create_plan_from_ingest` | system | `location`, `location_value` (Ch 7–8) |
| `set_assumption` | user | `plan_assumption` (Ch 9) |
| `load_reference_data` / `remove_reference_data` | user | `reference_dataset`, `reference_point`, `boundary_shape` (Ch 10) |
| `compare_sources` | system | `reference_value`, `issue` (Ch 10) |
| `set_override` / `choose_value` | user | `location_value` (Ch 8) |
| `add_settlement` / `move_settlement` / `add_site` / `set_position` / `remove_place` | user | `location` (Ch 7) |
| `set_reference_sources` | user | `microplan.reference_sources`: buildings on or off (Ch 10.9) |
| `read_buildings` | system | `building` (Ch 10.9) |
| `decide_issue` | user, or system when the problem is gone | `issue` (Ch 11) |
| `undo_decision` | user | `issue` (Ch 11): it is open again |
| `ask_team` / `team_is_done` | user | `issue.asked_team_by`, `asked_team_at` (Ch 11.10) |
| `restore_value` / `restore_rate` / `restore_position` | user | `location_value`, `plan_assumption`, `location`: what an undone decision had changed (12.6) |
| `recalculate` | system | `location_value.computed_value` (Ch 8) |
| `finalise` | user | `integrity_check` (Ch 13), also when the run is blocked |
| `export` | user | `microplan_output` (Ch 13) |
| `fill_hcm_file` | user | nothing: the filled file is handed out, not kept (Ch 13.3) |
| `set_form` / `finish_form` / `change_form` | user | `form_definition` (Ch 14.3). The page saves by itself, so `set_form` is only the first save |
| `set_collection` | user | `collection`: deadline and message (Ch 14.4) |
| `assign_person` / `assign_people` / `fill_people` / `new_link` | user | `collection_area` (Ch 14.4). `fill_people`: the app filled in who is known. The history never has the name |
| `submit_answer` / `not_my_area` | field | `collection_answer`, `collection_area` (Ch 14.6). Saving a draft is not in the history |
| `accept_answer` / `send_back_answer` | user | `collection_answer` (Ch 14.7) |
| `use_answers` | user | `uploaded_file`, `file_sheet`, `sheet_row`, `column_mapping`, `boundary_match` (Ch 14.8) |

### 12.5 Sample rows: the story of `mp_7f3a`

| seq | actor | command | target | field | before → after | issue | reason |
|---|---|---|---|---|---|---|---|
| 1 | user u_91c2 | create_microplan | microplan mp_7f3a | status | → draft | | |
| 2 | user u_91c2 | receive_files | uploaded_file F1 | | → messy_microplan.csv | | |
| 3 | agent claude | map_column, then map_value | file_sheet S1, value_mapping | | → 8 columns, → 4 values | | |
| 4 | user u_91c2 | confirm_mapping | file_sheet S1 | | 8 columns, 4 values | | |
| 5 | system engine | resolve_boundary | boundary_match | | → 8 places | | |
| 6 | user u_91c2 | resolve_boundary | boundary_match bm_08 | status | unmatched → new_settlement | iss_01 | "New village, not in HCM yet" |
| 7 | system engine | create_plan_from_ingest | location ×11, location_value ×48 | | | | |
| 8 | system engine | compare_sources | issue ×4 | | | | |
| 9 | user u_91c2 | decide_issue | issue iss_02 | status | open → accepted | iss_02 | "Golden set is more recent" |
| **10** | user u_91c2 | **set_override** | location_value (Kalgoa 1) | **population** | **900 → 1040** | iss_02 | |
| 11 | system engine | recalculate | location_value ×8 | | e.g. bales 24 → 25 | | after seq 10 |
| 12 | user u_91c2 | decide_issue | issue iss_05 | status | open → accepted | iss_05 | |
| 13 | user u_91c2 | set_override | location_value (Site Alpha 1) | transport_mode | motorbike → tricycle | iss_05 | |
| 14 | system engine | recalculate | location_value (Site Alpha 1) | trips | 13 → 2 | | after seq 13 |
| 15 | user u_91c2 | decide_issue | issue iss_07 | status | open → rejected | iss_07 | "A market, nobody lives there" |

Loading the golden set is logged as well (`load_reference_data`, before seq 8), but left out here. Every status move is logged too, as its own `change_status` row (e.g. `draft → mapping_review` right after
seq 2). Those rows are left out of the table above to keep the story short.

A proposal is one `map_column` row per sheet and one `map_value` row, with the details in `payload`. (They are two rows in the real table; the story counts them as one.) What a user changes is one row per column or value, with before and after. Without the AI, the actor is `engine`.

Matching is one `resolve_boundary` row per run, by the engine; `payload` holds the counts per status, the `level_map`, which places got another code, and who asked for it (`requested_by`). A place the user decides is one row of its own.

A `recalculate` row summarises what it changed rather than adding one row per number. The detail is in `payload`: `{"after_seq": 10, "changed_count": 8, "changed": [{"location": "loc_site_a1", "field": "bales", "before": 24, "after": 25}, …]}`. `changed` lists 100 numbers at most, `changed_count` counts all of them. If nothing else changed, there is no such row.

### 12.6 Undo

The user regrets the decision about `iss_02` (seq 9 and 10). **Undo adds rows; it never deletes them:**

| seq | actor | command | field | before → after | issue | reason |
|---|---|---|---|---|---|---|
| 16 | user u_91c2 | undo_decision | status | accepted → open | iss_02 | |
| 17 | user u_91c2 | restore_value | population (Kalgoa 1) | 1040 → 900 | iss_02 | "The decision was taken back" |
| 18 | system engine | recalculate | | bales 25 → 24 … | | after seq 17 |

Both the decision and its undo stay visible, and the question can be answered again.

- **What is put back:** everything the last decision about the issue changed. A number and a rate get their old value, a village its old site, a place its old point. A village or site that the decision added is removed again.
- **When it can't:** if somebody changed the same thing after the decision, the undo is refused and nothing changes. The same for a decision from before there was an Undo, whose rows don't say what was there; the user then changes the plan by hand.
- **Only decisions about issues.** A change by hand has no Undo button: it is changed by hand again.

**The story.** `GET /microplans/{id}/story` reads the log as the user knows it: one entry per decision and per change by hand, newest first, with what was done and which numbers changed. A decision that was taken back is not in it.

**The time.** `GET /microplans/{id}/timing` reads from the same log how long the plan took: from the first file (`receive_files`) or the start of the collection (`set_collection`) to the first time it was `final`, breaks included.

**The first plan.** The payload of the first `create_plan_from_ingest` holds the totals as the files gave them. `GET /plan` returns them as `first`, so the screens can show the first plan next to the plan of now.

### 12.7 What you can now answer

```sql
-- The whole story of a plan
SELECT seq, at, actor_type, actor_id, command, field, before, after, reason
FROM change_log WHERE microplan_id = 'mp_7f3a' ORDER BY seq;

-- Why did Kalgoa 1's population change?
SELECT c.at, c.actor_id, c.before, c.after, c.reason, i.message
FROM change_log c LEFT JOIN issue i ON i.id = c.issue_id
WHERE c.microplan_id = 'mp_7f3a' AND c.field = 'population'
  AND c.payload->>'location_id' = 'loc_kal1';

-- Everything the AI decided, and whether a person changed it afterwards
SELECT seq, command, target_id, after FROM change_log
WHERE microplan_id = 'mp_7f3a' AND actor_type = 'agent';
```

### 12.8 Not here (on purpose)

| Not here | Where it goes |
|---|---|
| The current values | The other tables. The log is the history, not the source of truth |
| Copies of the whole plan at each step | Not needed: `before`/`after` per change is enough, and replaying the log rebuilds any step |
| Chat with an AI assistant | Later, if we add a copilot |

### 12.9 The database so far

```
 FILE SIDE                                  PLAN SIDE                         OUTSIDE DATA
 uploaded_file ─< file_sheet ─< sheet_row ◄─┬─ location ──< location_value     reference_dataset
                     └─< column_mapping     │    ▲  ▲                              │
 value_mapping                              │    │  └──────────── reference_value ◄┤
 boundary_match ◄───────────────────────────┘    └─────────────── reference_point ◄┘
                                                 │ plan_assumption
                                                 └──< issue ◄─── change_log  (every change, in order; append-only)
                     all hang off: microplan ─> campaign_template
```


---

## Chapter 13: Final check and output

**New tables: `integrity_check`, `microplan_output` · Tables so far: 20**

### 13.1 What happens

The user clicks **Finalise**. Before anything leaves the system:

1. **The integrity checks run.** Pure code, no AI: they prove nothing was invented, lost or miscounted (D2).
2. **If a hard check fails, or a blocking issue is open,** the plan stays in `issue_review` and the user sees why.
3. **If everything passes,** the status becomes `final` and the **output package** is built: one versioned file with the whole plan, its numbers, its proof and its quality, and the same as an Excel file. HCM's campaign file can be filled from it (13.3, secondary: D12/D13).

---

### 13.2 Table 19: `integrity_check`

#### Why we need it

| Need | How this table meets it |
|---|---|
| Prove the plan is honest **before** it's used | One row per check per run, with what was expected and what was found |
| The output must say which checks it passed | `microplan_output` points to the run |
| See if a plan got better or worse between runs | Runs are kept, numbered |

#### The checks

| # | Check | Hard? | What it proves |
|---|---|---|---|
| 1 | `cell_round_trip` | ✅ | Every file number in the plan equals its raw cell, read and cleaned again: `"900"` in D4 → 900. **No number was invented** |
| 2 | `row_accounting` | ✅ | For each sheet: kept + skipped = total rows, and every kept row is a village of the plan. **No row was lost** |
| 3 | `population_total` | ✅ | The sum of the kept rows' population = the sum of the plan's `file_value`s |
| 4 | `difference_explained` | ✅ | Every village whose population isn't the file's has a logged change by a user, and its number is the one of the last change. Village by village, not as one sum: after a corrected file, old changes don't add up to the difference any more. **Every change has an owner** |
| 5 | `subtotal_match` | ⚠ | Subtotal rows the file had (row 7 "Total Site Alpha 1") equal the sum of their villages: the rows above, the site or health area they name, or the whole sheet. Already reported after the build (`subtotal_differs`), when the file can still be corrected |
| 6 | `rollup_match` | ✅ | Each site's totals = the sum of its villages |
| 7 | `ai_wrote_no_numbers` | ✅ | No `change_log` row by `agent` touches a number. The AI only mapped labels |
| 8 | `no_blocking_issues` | ✅ | No open issue has `severity = blocking` (Ch 11) |
| 9 | `coverage` | ℹ | Share of villages matched to HCM, and placed on the map. Reported, not judged |

A **hard** (✅) check that fails blocks `final` and raises a blocking issue `totals_mismatch` (Ch 11). A ⚠ check raises a warning. ℹ is information only.

(Checks 1 and 3 exist in the code today: `app/services/validation/gate.py`. The rest are listed there as TODO, or are new.)

#### Columns

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `ic_07` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `run` | int | 2 | Which run (1, 2, …) |
| `check_name` | text | population_total | 13.2 list |
| `is_hard` | bool | true | Does a failure block `final`? |
| `passed` | bool | true | |
| `expected` | jsonb | `4281` | What it should be: a number, or empty for `coverage` |
| `actual` | jsonb | `4281` | What was found: a number, or `{"kept": 6, "skipped": 5}` |
| `failures` | jsonb | `[]` | What exactly failed, e.g. `[{"location_id": "loc_x", "place": "Dembe", "cell": "D9", "in_plan": 600, "in_cell": 60}]`. 100 at most |
| `change_log_seq` | int | 19 | The last change included, so we know which state was checked |
| `ran_at` | timestamp | | |

#### Run 1: blocked

The user clicks Finalise while iss_03 (Tikem Sud missing) is still open:

| check_name | passed | expected | actual |
|---|---|---|---|
| cell_round_trip | ✅ | 20 cells | 20 |
| row_accounting | ✅ | 11 rows | 6 kept, 5 skipped |
| population_total | ✅ | 4 281 | 4 281 |
| difference_explained | ✅ | +140 | +140 (seq 10: Kalgoa 1 900 → 1 040) |
| subtotal_match | ✅ | 1 total | 1 (row 7: 900 + 831 + 600 = 2 331) |
| rollup_match | ✅ | 6 sums | 6 (people, households and nets of 2 sites) |
| ai_wrote_no_numbers | ✅ | 0 | 0 |
| **no_blocking_issues** | ❌ | 0 | **1 (iss_03)** |
| coverage | ℹ | | 5 of 6 villages matched (83%) |

Result: **blocked**. The user accepts iss_03, which adds Tikem Sud, 470 people, served by Site Beta 1, and clicks Finalise again.

#### Run 2: passed

| check_name | passed | expected | actual |
|---|---|---|---|
| population_total | ✅ | 4 281 | 4 281 (Tikem Sud has no file value, so it's not in this sum) |
| difference_explained | ✅ | +610 | +140 (seq 10) + 470 (Tikem Sud added) |
| no_blocking_issues | ✅ | 0 | 0 |
| coverage | ℹ | | 6 of 7 villages matched to HCM (86%): only New Settlement isn't |
| *(the others)* | ✅ | | |

Result: **passed** → `microplan.status = final`.

---

### 13.3 Table 20: `microplan_output`

#### Why we need it

| Need | How this table meets it |
|---|---|
| The finished plan as a file someone can download and use | One row per generated file |
| Plans change after export. *"Which version did the district receive?"* | `version` + `change_log_seq`: the exact state it was built from |
| Prove the file wasn't altered later | `sha256` |
| Different readers need different shapes | `format`: our full package, or a spreadsheet |

#### What's inside the package (`format = package_json`)

The structure is the same for every campaign (`app/domain/package.py`, version 2.4; new: an issue has `step` and `asked_team_at` (11.10)). Campaign words appear only as codes, which `dictionary` explains.

| Section | Holds | From |
|---|---|---|
| `header` | Plan id and name, version, tenant, template + version, area, who made it final, the last change in it, the headline totals | Ch 1, 13 |
| `dictionary` | Every measure, field, unit and code used | template |
| `geography` | Areas, sites (with the villages each serves), settlements with HCM codes, points, who added or moved them, the extra information of a village (4.8b), and what isn't a measure (terrain, vehicle) | Ch 7, 8 |
| `strategy` | Rates and formulas | Ch 9 + template |
| `results` | Every number per place by section (targets, commodities, workforce, logistics), with `origin` (file / computed / user), the reason, and the file's own value if another one won | Ch 8 |
| `quality` | Score, coverage, the integrity run, all issues and their decisions, and the outside sources with year and licence (`outside_data`, new in 2.1) | Ch 10, 11, 13 |
| `lineage` | For every file number: file (with its SHA-256), sheet, cell, text as written | Ch 3, 8 |

- **`rollup: true`** marks a number that is a sum already: a site's population, and the totals of the health areas and the plan. Whoever adds numbers up takes only the others.
- **`score`** is the share of villages and sites that no open warning names. A warning about the whole plan (e.g. `file_rate_differs`) doesn't lower it; the Excel summary also shows the number of open warnings.
- **No data about people:** only cells of columns that feed the plan are copied, and users are ids (D8).

The **Excel file** is made from the package, so the two can't differ. Tabs: Summary, Sites, Villages (with the extra information, and a note where a user changed something), Rates, Issues, Checks, Outside data.

#### Columns

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `out_01` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `version` | int | 1 | One higher each time the plan is made final |
| `format` | enum | `package_json` | `package_json` / `xlsx`. The database also allows `hcm_export`, which isn't used: that file is never stored (below) |
| `integrity_run` | int | 2 | The passing run (13.2) |
| `change_log_seq` | int | 19 | The last change that is in the file |
| `quality_score` | numeric | 0.94 | From the package's `quality` section |
| `file_path` | text | outputs/mp_7f3a/v1/out_01.json | A key of the file storage. Never returned by the API |
| `sha256` | text | `5d2a…f0` | Compared on every download: a file that was changed is not handed out |
| `created_by` | text | u_91c2 | |
| `created_at` | timestamp | | |

There is no status: the files are written in the same transaction as `final`. A final plan always has its files, and if one can't be stored, the plan isn't final.

#### Sample rows

| id | version | format | integrity_run | change_log_seq |
|---|---|---|---|---|
| out_01 | 1 | package_json | 2 | 19 |
| out_02 | 1 | xlsx | 2 | 19 |

#### Changing a final plan

A final plan can't be changed. If the district counts again, the user opens the review once more and says why: `final` → `issue_review`. The next Finalise runs all checks again and makes **version 2**. Version 1 stays as it was and can still be downloaded, so it is always clear what the district received.

#### The final numbers in `out_01` (results, short)

| Site | Villages | People | Households | Nets | Bales | Teams | Days | Transport | Trips |
|---|---|---|---|---|---|---|---|---|---|
| Site Alpha 1 | Kalgoa 1, Kalgoa 2, Dembe | 2 471 | 494 | 1 236 | 25 | 1 | 8 | tricycle | 2 |
| Site Beta 1 | Mouroum, Tikem Nord, New Settlement, **Tikem Sud** | 2 420 | 484 | 1 210 | 25 | 1 | 7 | motorbike | 13 |
| **Test District** | 7 | **4 891** | **978** | **2 446** | **50** | 2 | | | |

From the file's 4 281 people to 4 891: +140 from the golden-set check on Kalgoa 1, and +470 for Tikem Sud, the village the file missed. **Both changes are explained, owned and logged.** Site Beta 1 still has 13 motorbike trips because iss_06 (switch to tricycle) is still open. It's a suggestion, so it doesn't block.

#### The export to HCM

Our engine keeps its own format (D12). HCM takes the targets of a campaign from an Excel file that it makes itself: the user downloads it from the admin console, fills it in and uploads it again. **We fill that file.** Nothing is sent to HCM, so no HCM login is needed.

**The file** has one sheet per subject. The targets are in "Boundary List": one row per village, row 1 with a hidden key per column, row 2 with the label, the villages from row 3. We find the sheet by its keys, because the labels are translated.

| Column of a bed net campaign (hidden key) | Gets |
|---|---|
| `HCM_ADMIN_CONSOLE_BOUNDARY_CODE` | read only: finds the village |
| `HCM_ADMIN_CONSOLE_TARGET` | households |
| `HCM_ADMIN_CONSOLE_TARGET_BEDNET_COLUMN_2` | people |
| `HCM_ADMIN_CONSOLE_TARGET_BEDNET_COLUMN_3` | nets |

The template suggests this (`hcm_target_columns`). The target columns are set up per HCM tenant, so the user sees the suggestion first and can change it.

1. **Preview.** The user uploads the file and sees which number goes into which column, the totals, and everything that is left out. Nothing is changed.
2. **Fill.** The same file comes back with the numbers in it. The user uploads it to HCM.

**Rules**

- **Only a final plan.** The numbers are read from its stored package, so HCM gets exactly what the district got.
- **A village is found by its HCM code,** never by its name. If several places of the plan are one village in HCM, their numbers are added, and the preview says so.
- **Only target cells of villages in the plan change.** Everything else stays byte for byte: hidden ids, dropdowns, colours, locked cells. HCM refuses a file in which other cells changed.
- **What was in such a cell is replaced,** and the preview counts how often. A village the plan doesn't have keeps what it had. It never gets a 0.
- **HCM takes numbers from 1 to 100 000 000.** Another number, or none, leaves the cell empty and is listed.
- **The totals explain themselves:** plan = written + villages left out + numbers refused.
- **The file is not kept,** neither the upload nor the result: it also has the campaign's users with their phone numbers and passwords. `change_log` gets the SHA-256 of both, the version, the columns and the counts.

The story: six of the seven villages are in HCM.

| Column | In the plan | Written | Left out: New Settlement (not in HCM) |
|---|---|---|---|
| Households | 978 | 918 | 60 |
| People | 4 891 | 4 591 | 300 |
| Nets | 2 446 | 2 296 | 150 |

**Not exported:** rates (plan-service), terrain and road condition (census-service), and sites with the villages they serve (our sites have no HCM facility code). Each needs an HCM login.

### 13.4 What you can now answer

```sql
-- Why can't I finalise?
SELECT check_name, expected, actual, failures FROM integrity_check
WHERE microplan_id = 'mp_7f3a' AND run = (SELECT max(run) FROM integrity_check WHERE microplan_id = 'mp_7f3a')
  AND NOT passed;

-- What exactly did the district receive?
SELECT version, format, change_log_seq, sha256, created_at FROM microplan_output
WHERE microplan_id = 'mp_7f3a' ORDER BY version DESC;
```

### 13.5 The complete database: 24 tables

```
 SETUP           campaign_template ──< microplan
                                          │
 THE FIELD       form_definition · collection ─< collection_area ─< collection_answer
 (Ch 14, instead of an upload)            │ (an accepted answer becomes a file)
 FILE SIDE       uploaded_file ─< file_sheet ─< sheet_row
 (what the user     │               └─< column_mapping
  gave us)          value_mapping · boundary_match
                                          │ (location points back to sheet_row and boundary_match)
 PLAN SIDE       location ──< location_value
 (what we           plan_assumption
  built)
 OUTSIDE DATA    reference_dataset ─< reference_point · reference_value · boundary_shape · building
 REVIEW          issue · change_log
 OUTPUT          integrity_check · microplan_output
```

| # | Table | Chapter | One row = |
|---|---|---|---|
| 1 | campaign_template | 1 | one template version |
| 2 | microplan | 1 | one plan |
| 3 | uploaded_file | 2 | one file |
| 4 | file_sheet | 2 | one tab in a file |
| 5 | sheet_row | 3 | one row of a tab |
| 6 | column_mapping | 4 | one header → one field |
| 7 | value_mapping | 5 | one raw value → one code |
| 8 | boundary_match | 6 | one place name → one HCM boundary |
| 9 | location | 7 | one place in the plan |
| 10 | location_value | 8 | one number for one place |
| 11 | plan_assumption | 9 | one rate |
| 12 | reference_dataset | 10 | one outside source |
| 13 | reference_point | 10 | one registered household |
| 14 | reference_value | 10 | one outside number for one place |
| 15 | boundary_shape | 10 | the outline of one HCM boundary |
| 16 | building | 10 | one roof |
| 17 | issue | 11 | one thing needing a decision |
| 18 | change_log | 12 | one change |
| 19 | integrity_check | 13 | one check in one run |
| 20 | microplan_output | 13 | one exported file |
| 21 | form_definition | 14 | one version of a form |
| 22 | collection | 14 | the round of questions of one plan |
| 23 | collection_area | 14 | one health area and its person |
| 24 | collection_answer | 14 | one try of one health area |

**Kalgoa 1's journey, in one line:**
- `sheet_row` S1:4 (cell D4 = "900")
- → `column_mapping` (D = population)
- → `boundary_match` (TST_A_V1)
- → `location` loc_kal1
- → `location_value` (file 900)
- → `reference_value` (golden set 1 040, +15.6%)
- → `issue` iss_02 (accepted)
- → `change_log` seq 10 (900 → 1 040)
- → `integrity_check` (+140 explained)
- → `microplan_output` v1 (1 040, origin user, with its proof)

---

## Chapter 14: Collect data from the field

**New tables: `form_definition`, `collection`, `collection_area`, `collection_answer` · Tables so far: 24**

Chapters 2 to 6 start with files somebody sent. Often there are none, or everybody made their own. So a plan can
also **ask**: one form, one person for each health area, one link for each person. What they answer becomes the
same rows, columns and places as an uploaded file, and from Chapter 7 on nothing is different.

### 14.1 What happens

1. With the plan the user chooses `data_source = collect` (1.3). The plan gets a `collection` with one
   `collection_area` for each health area of its boundary, from HCM's tree.
2. The planner makes the **form** from one of the forms of the campaign template, and finishes it.
3. Each health area has one **person**. The app fills in who is known (14.4); the planner chooses the rest, and a
   **deadline**. Now each has a link. The app sends nothing: the planner copies the message.
4. The **person in the field** opens the link, fills in sites and villages, and sends it.
5. The planner **accepts** the answer or **sends it back** with a comment. The next try is a new row.
6. At any time after the first accepted answer the planner **builds the plan**. More answers can join later.

One plan has files or answers, not both: every upload and mapping route refuses a plan that collects.

### 14.2 The four tables

| Table | One row = |
|---|---|
| `form_definition` | one version of the form of a plan |
| `collection` | the round of questions of one plan: its code, deadline and message |
| `collection_area` | one health area, its person and its link |
| `collection_answer` | one try of one health area |

### 14.3 Table 21: `form_definition`

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `fd_01` | |
| `microplan_id` | → `microplan.id` | mp_7f3a | |
| `version` | int | 1 | One more each time a finished form is opened again |
| `based_on` | text | `standard` | Code of a form of the campaign template (`forms` in its definition) |
| `layout` | jsonb | `{"sites": […], "villages": […], "new_villages": […]}` | The questions in order: key, label, kind, required, unit, limits, choices |
| `answer_schema` | jsonb | JSON Schema, draft 2020-12 | What an answer must look like. Always made from the layout by the server, never sent by a browser |
| `is_active` | bool | true | The version that counts; one for each plan |
| `created_by` / `finished_by` | text | u_91c2 | HCM user ids |
| `finished_at` | timestamp | | Set: it can't change any more, and links work |
| `created_at` | timestamp | | |

**What can be asked** comes from the campaign template: its columns for a village or a site, except what the plan
calculates itself (nets, bales, teams …). So a form can never ask for something the plan does not understand, and a
new campaign type brings its own forms. The planner can add up to 20 **questions of their own** for each village;
the plan keeps those as extra information (4.8b).

The Standard and Full forms also ask the road to each site (`access`) and its distance from the depot
(`depot_distance_km`): the cost of the transport is made of them (9.10). Both may stay empty; then the plan uses the
default value and the question comes back as a decision.

A finished form can be opened again (a new version) until somebody has started to fill it in.

### 14.4 Tables 22 and 23: `collection` and `collection_area`

`collection`, one for each plan:

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id`, `microplan_id` | | `co_01`, mp_7f3a | |
| `code` | text | `TES-7F3A2` | Short, to talk about it |
| `deadline` | date | 2026-12-31 | One day for everybody. Once chosen it can move, but not go away |
| `message` | text | Count everybody who sleeps in the village. | Shown above the form |
| `created_at` | timestamp | | |

`collection_area`, one for each health area:

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `ca_a` | Also in the link |
| `microplan_id`, `collection_id` | | mp_7f3a, co_01 | |
| `boundary_code` / `boundary_name` | text | `TST_HA_A` / HA Alpha | HCM's code, and its name for display |
| `person_name` | text | Test Person | **The one name of a person in this database** (an agreed exception to D8): the planner must know whom to ask. Never in the history, never in the plan, never sent to the AI. No phone number, no e-mail |
| `person_source` | enum | `hcm` | How we know: `hcm` (HCM's staff), `last_plan` (an earlier plan), `planner` (typed, or from a list). Empty: nobody |
| `person_hcm_id` | text | | The HCM user, only for `hcm`. Two people can have the same name |
| `link_number` | int | 1 | One more: every older link is dead |
| `link_is_on` | bool | true | |
| `opened_at` | timestamp | | First time the link that counts now was opened |
| `not_mine_at` / `not_mine_note` | timestamp / text | | "This is not my area", and whom to ask instead |

**Who is known.** The planner chose the area, so they should not have to type who works there. When the plan is
made, and again when the planner asks for it, the app looks for each health area:

1. HCM's staff whose jurisdiction is **exactly this health area**. Only active people, and only their id, name and
   roles are read. A name that HCM keeps encrypted can't be used.
2. HCM knows nobody: the person of the newest other plan of this tenant that asked there. Not somebody who said "not
   my area", and not somebody who came from HCM and is not there any more.

One person: they are filled in. Several: the planner chooses, with the roles next to the names. Nobody: the planner
types a name or uploads a list (Excel) of the health areas that need one. What the planner chose is never replaced.
Without HCM's staff tables, or without the right to read them, step 1 finds nobody and the rest works the same.

**How far a health area is** is not stored; it follows from the rows, so it can't be wrong:

| State | When |
|---|---|
| `nobody` | No person, or they said "this is not my area" |
| `link_off` | The planner switched the link off |
| `no_link_yet` | There is a person, but the form is not finished or there is no deadline |
| `link_ready` | The link was not opened yet |
| `opened` / `started` | The link was opened / something is saved |
| `submitted` | Sent, and nobody decided yet |
| `sent_back` | The planner wants it corrected |
| `accepted` | It can go into the plan |

*Late* is an extra mark: the deadline has passed and nothing was sent. A late answer is as welcome as any other.

### 14.5 The link

A link is the only key of the person in the field: no user, no password.

- It carries `<collection_area.id>.<link_number>.<signature>`. The signature is an HMAC-SHA256 with `MP_LINK_SECRET`,
  so only this server can make one, and **no key is stored in the database**.
- It ends when the planner switches it off, makes a new one or chooses another person, and when the person says "not
  my area". Every wrong or ended link gets the same answer (404), which never says why.
- It is in the part of the address after `#` and travels in the header `X-Fill-Token`, so it does not end up in the
  logs of a server.
- It opens **one health area**: its villages, the deadline and the message. Nothing else of the plan.
- With `MP_ACCESS_PASSWORD` set, the routes under `/fill` are the only ones that work without the password.

Whoever has the link can fill in the form, so the planner sees every answer before it counts.

### 14.6 Table 24: `collection_answer`

| Column | Type | Example | Meaning |
|---|---|---|---|
| `id` | text | `an_01` | |
| `microplan_id`, `collection_area_id`, `form_definition_id` | | mp_7f3a, ca_a, fd_01 | |
| `round` | int | 1 | One more each time it was sent back. The older rows stay as they were |
| `answers` | jsonb | see below | |
| `save_number` | int | 7 | One more with every save. A page that changed an older copy is refused (409), so two phones never overwrite each other |
| `saved_at` / `submitted_at` | timestamp | | Not submitted: a draft, which the planner does not see |
| `decision` | enum | `accepted` | `accepted` / `sent_back`, empty: not decided |
| `comment` | text | | Why it was sent back; then it can't be empty |
| `decided_by` / `decided_at` | text / timestamp | u_91c2 | |
| `uploaded_file_id` | → `uploaded_file.id` | F9 | The file it became in the plan (14.8). Empty: not in the plan yet |

```json
{
  "sites": [{"name": "Site Alpha 1", "transport_mode": "motorbike", "access": "dirt_road", "depot_distance_km": 40}],
  "villages": {"TST_A_V1": {"population": 900, "site": "Site Alpha 1", "distance_to_site_km": 2}},
  "new_villages": [{"name": "Kalgoa 3", "population": 210, "site": "Site Alpha 1", "lat": 10.1, "lon": 15.2}],
  "empty": ["TST_A_V3"]
}
```

Villages are keyed by HCM's code: the names came from HCM, so nobody has to match them later. A **draft** may be half
done and have typing errors ("9oo" is kept, so the person sees it). To **send** it, the answer must follow the
`answer_schema`, and more: every village is answered or empty, no name is there twice, every site is used, and no
text has a phone number or an e-mail address. The page says all this while they type; the server checks it again.

A number more than `MP_FILL_WARNING_PERCENT` (50) away from HCM's last campaign gets a note, and only **after** it was
typed: a number shown before would become the answer.

**A village HCM does not know** belongs to the health area of the link, and must say **where it is**, also when the form
does not ask that of the other villages: HCM can't say it, and without a position nobody can add the village to HCM
later. So `layout` has its own list, `new_villages`. The person uses the position of the phone, a pin on the map or
two numbers. HCM's own tables are only read: the village stays in our plan.

A position outside HCM's outline of the health area gets a note, on the page and for the planner. It is not refused:
outlines are often rough, and then the village is right and the line is wrong. A position that is far from everything
else of the plan is still not used: the build asks about it, as for a file (`coordinates_far_away`).

A site at 0 km from the depot gets a note too, since its transport then costs nothing: often it only means that nobody
knew the distance, and then the field is better left empty.

### 14.7 The planner decides

The planner sees every round of a health area next to the last campaign, with what stands out first. They accept, or
send it back with a comment: the person finds their answers as they were, and the comment above them, with the same
link. An accepted answer can also be opened again for a correction; if it is in the plan already, it leaves with the
next build, until the corrected answer is accepted.

While the answers come in, the planner sees for each health area how many villages are done, out of how many HCM has,
and the people **of an answer that was sent** next to those of HCM's last campaign. Of a draft only the villages are
counted: half of the numbers would look like few people. Nothing of this is stored.

### 14.8 From answers to the plan

A build turns each accepted answer into what Chapters 2 to 6 would have made of a file:

| Row | What is in it |
|---|---|
| `uploaded_file` | `file_type = form`, "Answer of HA Alpha, round 1"; the bytes are the answer as JSON |
| `file_sheet` + `sheet_row` | One sheet "Answer", one row for each village |
| `column_mapping` | Every question is its field, confirmed. Questions of the planner are extra information |
| `boundary_match` | By code: `matched` for HCM's villages, a new place for added ones |

Nothing is guessed, so there is nothing to confirm. **The same data by file and by form gives the same plan**; a test
compares every number (`tests/test_l9_plan.py`). Every number can still be followed to its cell.

- A health area without an accepted answer is not in the plan and becomes one question (`area_missing_from_file`).
- "Nobody lives there" for a village with people in the last campaign becomes a question (`missing_from_file`), once.
- Building again keeps what the planner changed, like a corrected file does. A corrected answer replaces the file of
  the one before (`replaces_file_id`).

### 14.9 What you can now answer

```sql
-- How far is everybody?
SELECT a.boundary_name, a.person_name, r.round, r.submitted_at, r.decision
FROM collection_area a
LEFT JOIN LATERAL (SELECT * FROM collection_answer WHERE collection_area_id = a.id
                   ORDER BY round DESC LIMIT 1) r ON true
WHERE a.microplan_id = 'mp_7f3a' ORDER BY a.boundary_name;
```

### 14.10 Not here (on purpose)

| Not here | Why |
|---|---|
| Sending the links (e-mail, SMS, WhatsApp), automatic reminders | Needs a service of its own; the planner copies the message |
| Files and answers in one plan | Which number wins would need rules of its own |
| Users and logins for the field | The link is enough for one form; HCM owns users. We read who works where, and never write it |
| Filling in without a connection | A page that is open keeps trying to save; nothing more |

---

## Chapter 15: Ask about the plan

A planner asks in plain words ("Which areas have the biggest gap?") or says what to change ("Add 10% buffer stock in
HA Beta"). `POST /microplans/{id}/ask` answers. **It has no table and stores nothing**, not even the question.

### 15.1 How a question is answered

A LangGraph agent (`services/assistant/agent.py`): `think → look_up → think → … → check → answer`, with at most 6 rounds
and 75 seconds. After that the code answers alone (15.3).

| Step | Who | What |
|---|---|---|
| `think` | Claude | Reads the question and asks for tools, or answers |
| `look_up` | our code | Runs the tools in one short transaction |
| `check` | our code | Every number of the answer must be in a tool result or in what the user wrote, however it is written ("2,141", "2.141", "2 141"). If not, Claude gets one more try; after that the answer is "I am not sure enough", or only the proposals |

### 15.2 The tools

| Tool | Gives |
|---|---|
| `plan_numbers` | The totals, and those of each health area |
| `population_gaps` | The gaps of each health area to the other sources, the largest first (Ch 10) |
| `open_questions` | The open issues, the most important first (Ch 11) |
| `find_place` | A village, site or health area by its name, also when it is spelled a bit differently ("Site 1" is never "Site 2"), with what the other sources say about it and its open questions. Also villages that only the other sources know |
| `standard_figures` | The rates of the plan (Ch 9) |
| `try_changes` | What other values of one or more rates would give together (the same code as `POST /try`). A buffer is one of them: 10% more nets is `people_per_net / 1.10`, rounded down to 4 decimals |
| `calculate` | A sum, difference, product, share or average, only of numbers that a tool or the user gave |

No tool writes. Each call of `try_changes` leaves a **proposal** in the answer: the changes, and the totals before and
after. Two to four proposals are alternatives ("compare 5%, 10% and 15%"). One that changes nothing is not offered.

* **Whole plan and health areas.** A percent for the whole plan also changes the health areas with a rate of their own;
  they would be left out otherwise. A new value for the whole plan leaves them, and the answer says which ones.
* **Making it.** The user presses a button, which calls `POST /rates/apply` with the question as the reason. So it is in
  the history (Ch 12) as a change by the user, like any other.
* **Taking it back.** Each change has an `undo` value: the health area's own rate before it, or empty for none. The
  screen applies it the same way, the last change first.
* **Numbers that are not right any more.** Before both, the screen checks that the rates are still the ones the proposal
  starts from. A proposal that was worked out before another change can't be made until that change is taken back.
* **What Claude hears of it.** `before` has the earlier turns, each with its changes in words and what became of them
  (`open`, `made`, `undone`), so "yes, do it" and "undo that" get the right answer.

### 15.3 Without the AI

If Claude is not available, or the server has no key, the common questions are recognised by their words and answered by
the same tools (`services/assistant/basic.py`). The answer then has `by_ai: false`.

### 15.4 Not here (on purpose)

| Not here | Why |
|---|---|
| Changing people, villages or decisions | Each needs its own reason and proof; the page Review has them |
| Keeping the conversation | It can hold anything the user types |

---

## Appendix A: A small India example (Pulse Polio, Karnataka)

The same chapters, replayed for a real Indian setting. **The place names are real; the numbers and the file are made up.** The matching scores are real (our matcher run on these names).

> **Needs a new template.** A polio campaign targets **children aged 0–5** with **OPV vials** at **booths** and then **house to house**. Today we only have `llin_mass_campaign`, so this example assumes a new `polio_opv_campaign` template.

### A.0 HCM boundary tree (simplified)

```
KA  Karnataka
└── KA_MYS  Mysuru (district)
    └── KA_MYS_HUN  Hunsur (taluk)
        └── KA_PHC_BLK  Bilikere (PHC)
            ├── KA_V_0101  Bilikere
            └── KA_V_0102  Hanagodu
```

### A.1 `campaign_template` + `microplan`

| table | row |
|---|---|
| campaign_template | `tpl_polio_v1` · polio_opv_campaign · v1 · "Pulse Polio (OPV)" |
| microplan | `mp_ka` · tpl_polio_v1 · "Pulse Polio Mar 2027 – Karnataka" · boundary `KA` · draft |

One plan per state: Kerala would be its own plan `mp_kl` (it calls health areas *FHC*, not *PHC*).

### A.2 `uploaded_file` + `file_sheet`

| table | rows |
|---|---|
| uploaded_file | `F1` · mysuru_pulse_polio_2027.xlsx |
| file_sheet | `S1` "Hunsur" (used) · `S2` "Summary" (**ignored**: only totals) |

### A.3 `sheet_row`: sheet "Hunsur" as typed

| row | A | B | C | D | E | F | G |
|---|---|---|---|---|---|---|---|
| 1 | *Pulse Polio Microplan – Hunsur Taluk* | | | | | | |
| 2 | **PHC Name** | **Village Name** | **Total Population** | **0-5 Yrs** | **Booth Location** | **Mode of Transport** | **Road Type** |
| 3 | Bilikere PHC | Bilikere | 4,850 | 610 | Govt School Bilikere | Two Wheeler | Pucca |
| 4 | | Hanagodu | 3,200 | 405 | Anganwadi Hanagodu | Auto | Kutcha |
| 5 | | Hosa Colony | 900 | 130 | | By walk | Kutcha |
| 6 | | PHC Total | 8,950 | 1,145 | | | |

Result: rows 3–5 **kept**, rows 1, 2, 6 **skipped** (`above_header`, `header`, `subtotal`). `"4,850"` becomes `4850`. Rows 4–5 get `health_area` filled down from `A3`.

### A.4 `column_mapping`

| header | AI | code (score) | field | method |
|---|---|---|---|---|
| PHC Name | health_area | health_area (100) | health_area | ai_and_rule ✔ |
| Village Name | settlement | settlement (100) | settlement | ai_and_rule ✔ |
| Total Population | population | population (100) | population | ai_and_rule ✔ |
| **0-5 Yrs** | target_children | *(weak: 33.3)* | target_children | **ai**, the user ticks it |
| **Booth Location** | site | *(weak: 58.3)* | site | **ai**, the user ticks it |

### A.5 `value_mapping`

| field | raw_value | code | method | Why |
|---|---|---|---|---|
| transport_mode | **two wheeler** | motorbike | **ai**, the user ticks it | Indian English. Code alone scores 31.6 |
| transport_mode | **auto** | tricycle | **ai**, the user ticks it | An auto-rickshaw is a tricycle; fuzzy matching can't know that |
| transport_mode | **by walk** | *(none)* | **ai**, the user ticks it | No code yet. The polio template should add `on_foot` |
| road_condition | **pucca** / **kutcha** | paved / dirt_road | **ai**, the user ticks them | Words fuzzy matching will never connect |

### A.6 `boundary_match` (real scores)

| level | name_in_file | HCM name | score | status |
|---|---|---|---|---|
| health_area | Bilikere PHC | Bilikere | 100 | matched: "PHC" is not compared |
| settlement | Bilikere | Bilikere | 100 | matched |
| settlement | Hanagodu | Hanagodu | 100 | matched |
| settlement | **Hosa Colony** | *(nothing close)* | < 70 | **unmatched** → a new place (see Ch 6) |
| *(district, if a file names it)* | Mysore | Mysuru | **66.7** | unmatched: the old name (renamed 2014). The user's pick becomes an alias |

Lessons from Indian names:
- **Old and new names** (Mysore → Mysuru, Manantoddy → Mananthavady, 72.7) need **alias memory**.
- **Suffixes** (PHC, FHC, CHC, Ward) are left out when comparing, but a PHC is never matched to a CHC without a person.
- **The AI is needed** for meanings: pucca, kutcha, auto, FHC.
