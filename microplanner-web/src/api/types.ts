// Response and request bodies of the microplanner API. Mirrors microplanner/app/api/schemas.py: keep in step.

export type MicroplanStatus = "draft" | "mapping_review" | "engine_running" | "issue_review" | "final";

/** Uploaded files, or answers from the field. One of the two for the whole plan. */
export type DataSource = "files" | "collect";

export interface Template {
  id: string;
  code: string;
  version: number;
  label: string;
}

export interface Microplan {
  id: string;
  campaign_template_id: string;
  /** The standard figures the plan started from (Ch 9.10). Empty: a plan made before master data. */
  master_data_id: string | null;
  tenant_id: string;
  name: string;
  boundary_code: string;
  boundary_type: string;
  boundary_name: string;
  status: MicroplanStatus;
  data_source: DataSource;
  level_map: Record<string, string> | null;
  reference_sources: string[];
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ChangeLogEntry {
  seq: number;
  at: string;
  actor_type: string;
  actor_id: string;
  command: string;
  target_table: string;
  target_id: string | null;
  field: string | null;
  before: unknown;
  after: unknown;
  issue_id: string | null;
  reason: string | null;
  payload: Record<string, unknown>;
}

export interface Issue {
  id: string;
  type: "problem" | "source_gap" | "suggestion" | "info";
  severity: "blocking" | "warning" | "info";
  rule: string;
  message: string;
  location_id: string | null;
  field: string | null;
  evidence: Record<string, unknown>;
  suggested_fix: Record<string, unknown> | null;
  status: "open" | "accepted" | "edited" | "rejected" | string;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
  /** Answered at the desk, or after a look on the ground. */
  step: "decision" | "suggestion";
  /** The question for the field team. */
  find_out: string;
  /** Set while the field team is asked about it, next to whatever was decided. */
  asked_team_by: string | null;
  asked_team_at: string | null;
  dedupe_key: string;
  created_at: string;
}

export interface Sheet {
  id: string;
  sheet_name: string;
  sheet_index: number;
  total_rows: number;
  total_columns: number;
  status: "pending" | "used" | "ignored";
  ignore_reason: string | null;
  header_row_number: number | null;
  rows_kept: number | null;
  rows_skipped: number | null;
}

export interface UploadedFile {
  id: string;
  original_name: string;
  file_type: string | null;
  size_bytes: number;
  sha256: string;
  status: "received" | "opened" | "failed";
  error_message: string | null;
  replaces_file_id: string | null;
  uploaded_by: string;
  created_at: string;
  duplicate_of_file_id: string | null;
  replaced_by_file_id: string | null;
  sheets: Sheet[];
}

export interface SheetRow {
  id: string;
  row_number: number;
  raw_cells: Record<string, unknown>;
  status: "pending" | "kept" | "skipped";
  skip_reason: string | null;
  clean_values: Record<string, unknown> | null;
  filled_down: Record<string, string> | null;
}

export interface Rows {
  file_sheet_id: string;
  total_rows: number;
  rows: SheetRow[];
  next_after: number | null;
}

export type MappingMethod = "rule" | "ai" | "ai_and_rule" | "user";

export interface ColumnMapping {
  column_letter: string;
  header_text: string | null;
  field: string;
  extra_label: string | null; // only with "extra_info": the name it is kept under
  ai_field: string | null;
  ai_confidence: number | null;
  ai_reason: string | null;
  rule_field: string | null;
  rule_score: number | null;
  method: MappingMethod;
  is_confirmed: boolean;
  confirmed_by: string | null;
  confirmed_at: string | null;
}

export interface ValueMapping {
  id: string;
  field: string;
  raw_value: string;
  code: string | null;
  ai_code: string | null;
  ai_confidence: number | null;
  rule_code: string | null;
  rule_score: number | null;
  method: MappingMethod;
  is_confirmed: boolean;
  confirmed_by: string | null;
  confirmed_at: string | null;
  row_count: number;
}

export interface SheetMapping extends Sheet {
  uploaded_file_id: string;
  columns: ColumnMapping[];
  missing_required: string[];
  competing_columns: Record<string, string[]>;
  open_points: string[];
}

export interface TemplateField {
  field: string;
  description: string;
  type: string;
  codes: string[];
}

export interface Mapping {
  ready: boolean;
  sheets: SheetMapping[];
  values: ValueMapping[];
  fields: TemplateField[];
}

export type PlaceStatus = "matched" | "suggested" | "unmatched" | "user_matched" | "new_settlement";

export interface Candidate {
  code: string;
  name: string;
  score: number;
  under: string | null;
  differs: "number" | "kind" | "words" | null;
}

export interface Place {
  id: string;
  level: "health_area" | "settlement";
  name_in_file: string;
  parent_match_id: string | null;
  parent_name: string | null;
  status: PlaceStatus;
  boundary_code: string | null;
  boundary_name: string | null;
  score: number | null;
  candidates: Candidate[];
  decided_by: string | null;
  decided_at: string | null;
  row_count: number;
}

export interface Places {
  ready: boolean;
  needs_matching: boolean;
  level_map: Record<string, string> | null;
  counts: Partial<Record<PlaceStatus, number>>;
  total: number;
  places: Place[];
}

export interface BoundaryFound {
  code: string;
  name: string;
  boundary_type: string;
  under: string | null;
}

export interface Total {
  field: string;
  label: string;
  unit: string | null;
  value: number;
}

export interface AreaTotals {
  location_id: string;
  name: string;
  boundary_code: string | null;
  values: Record<string, number>;
}

export interface PlanSummary {
  status: MicroplanStatus;
  is_current: boolean;
  places: Record<string, number>;
  totals: Total[];
  areas: AreaTotals[];
  /** The plan as the files gave it, before anybody changed it. Empty: built by an older server. */
  first: { places: Record<string, number>; totals: Record<string, number> } | null;
}

// ---------------------------------------------------------------- what people changed, and what came of it

/** One thing that was done: a number or a rate changed, a place was added, moved, put somewhere or removed. */
export interface Action {
  command: string;
  location_id: string | null; // empty: a rate of the whole plan
  place: string | null;
  field: string | null;
  before: unknown; // for a village that moved: the names of the two sites
  after: unknown;
}

export interface NumberChange {
  location_id: string;
  place: string;
  level: LocationLevel;
  field: string;
  before: unknown;
  after: unknown;
}

/** An answer to a question, or a change by hand (`issue_id` empty). */
export interface StoryEntry {
  seq: number;
  at: string;
  issue_id: string | null;
  rule: string | null;
  question: string | null;
  decision: "accepted" | "edited" | "rejected" | string | null;
  reason: string | null;
  actions: Action[]; // empty: nothing was changed
  numbers: NumberChange[]; // the first of them, only what the plan shows
  numbers_changed: number;
  can_undo: boolean;
}

export interface TotalChange {
  field: string;
  label: string;
  unit: string | null;
  before: number;
  after: number;
}

/** What an answer would change. The server tries it and takes it back, so it is exact. */
export interface Preview {
  totals: TotalChange[];
  entry: StoryEntry;
  closes: string[]; // ids of other questions this answers too
  opens: string[]; // what the plan would ask next
}

export type Slot = "file" | "computed" | "user";
export type LocationLevel = "district" | "health_area" | "site" | "settlement";
export type NumberValue = number | string | null;

export interface PlanNumber {
  final_value: NumberValue;
  unit: string | null;
  chosen: Slot;
  flags: string[];
}

export interface Location {
  id: string;
  level: LocationLevel;
  name: string;
  parent_id: string | null;
  parent_name: string | null;
  served_by_id: string | null;
  site_name: string | null;
  boundary_code: string | null;
  added_by: string | null; // the user who added it; empty: from a file
  moved_by: string | null; // the user who chose its site; empty: the file says so
  latitude: number | null;
  longitude: number | null;
  point_source: string | null;
  located_in_id: string | null; // a site: the village it stands in
  is_temporary: boolean; // a site: a camp for this campaign, not a health centre
  numbers: Record<string, PlanNumber>;
  extras: Record<string, unknown>; // columns of the files the user keeps; the plan does not use them
}

export interface SourceCell {
  file: string;
  sheet: string;
  cell: string;
  text: unknown;
}

export interface PlanNumberDetail extends PlanNumber {
  file_value: NumberValue;
  computed_value: NumberValue;
  user_value: NumberValue;
  formula: string | null;
  filled_down_from: string | null;
  user_reason: string | null;
  updated_by: string | null;
  updated_at: string | null;
  source: SourceCell | null;
}

export interface LocationDetail extends Omit<Location, "numbers"> {
  numbers: Record<string, PlanNumberDetail>;
}

export interface Rate {
  key: string;
  category: string;
  value: number;
  unit: string | null;
  default_value: number;
  source: string;
  location_id: string | null;
  location_name: string | null;
  note: string | null;
  is_confirmed: boolean;
  changed_by: string | null;
  changed_at: string | null;
}

// ---------------------------------------------------------------- L5: editing the plan, the final check

/** What goes with a decision about an issue. */
export interface Answer {
  note?: string;
  edit?: EditFix;
  /** The answer is for now: the field team checks it. */
  askTeam?: boolean;
}

/** Only what the issue's fix has: a number has `value`, a new village the other ones. */
export interface EditFix {
  value?: number | string | null;
  name?: string;
  served_by_id?: string;
  population?: number;
  latitude?: number;
  longitude?: number;
}

interface NewPlace {
  name: string;
  health_area_id: string;
  latitude?: number | null;
  longitude?: number | null;
  reason: string;
}

export interface NewSite extends NewPlace {
  located_in_id?: string | null; // the village it stands in, instead of latitude and longitude
  is_temporary?: boolean;
}

/** A site: `located_in_id` or a pin. A village: a pin. What is left out stays as it is. */
export interface SetPosition {
  located_in_id?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  is_temporary?: boolean | null;
  reason: string;
}

export interface NewSettlement extends NewPlace {
  served_by_id: string;
  population: number;
  boundary_code?: string | null;
}

/** From the first file, or the start of the collection, to the first final version. Empty: not there yet. */
export interface Timing {
  started_at: string | null;
  final_at: string | null;
  minutes: number | null; // breaks included
}

export interface Check {
  run: number;
  check_name: string;
  is_hard: boolean; // keeps the plan from becoming final if it fails
  passed: boolean;
  expected: unknown;
  actual: unknown;
  failures: unknown[];
  change_log_seq: number;
  ran_at: string;
}

export interface PlanOutput {
  id: string;
  version: number;
  format: "package_json" | "xlsx" | string;
  integrity_run: number;
  change_log_seq: number;
  quality_score: number;
  created_by: string;
  created_at: string;
}

export interface Finalised {
  status: MicroplanStatus;
  checks: Check[];
  outputs: PlanOutput[];
}

// ---------------------------------------------------------------- L6: outside data

export type ReferenceSource = "hcm_golden_set" | "worldpop";

export interface Dataset {
  id: string;
  source: ReferenceSource | string;
  label: string;
  data_year: number;
  record_count: number;
  skipped: Record<string, number>;
  licence: string | null;
  sha256: string;
  loaded_by: string;
  loaded_at: string;
}

export interface Comparison {
  source: ReferenceSource | string;
  data_year: number;
  boundary_code: string;
  boundary_name: string;
  location_id: string | null; // empty: the plan does not have this place
  location_name: string | null;
  field: string;
  plan_value: number | null; // what the plan has now; empty: it does not have this place
  value: number;
  gap_percent: number | null;
  method: string;
  detail: Record<string, unknown>;
}

// ---------------------------------------------------------------- L8: HCM's campaign file

export interface TargetColumn {
  column: string;
  key: string;
  label: string;
  measure: string | null;
  measure_label: string | null;
  plan_total: number;
  written_total: number;
  villages_written: number;
  replaced: number;
}

export interface PlanVillage {
  name: string;
  boundary_code: string | null;
  numbers: Record<string, number>;
}

export interface HcmExport {
  version: number;
  sheet: string;
  columns: TargetColumn[];
  measures: Record<string, string>;
  villages_in_plan: number;
  villages_in_file: number;
  villages_filled: number;
  without_code: PlanVillage[];
  not_in_file: PlanVillage[];
  not_in_plan: { name: string; boundary_code: string; has_numbers: boolean }[];
  added_together: PlanVillage[][];
  refused: { name: string; boundary_code: string; column: string; value: number | null }[];
}

// ---------------------------------------------------------------- L7: buildings

export type BuildingStatus = "covered" | "too_far" | "site_unknown" | "not_in_plan" | "outside_plan" | "gap";

export interface Buildings {
  is_on: boolean;
  dataset: Dataset | null;
  counts: Record<string, number>;
  villages_without_buildings: string[];
}

export interface Camp {
  place: string;
  health_area: string;
  latitude: number;
  longitude: number;
  people_gained: number;
  villages: string[];
}

export interface Camps {
  people: number;
  people_in_reach: number;
  steps: { extra_camps: number; people_in_reach: number; share: number; camps: Camp[] }[];
}

export interface Outline {
  boundary_code: string;
  name: string;
  in_plan: boolean;
  is_village: boolean;
  shape: { type: "MultiPolygon"; coordinates: number[][][][] };
}

export interface MapPoints {
  total: number;
  statuses: string[];
  points: [number, number, number][]; // latitude, longitude, index into statuses
}

// ---------------------------------------------------------------- the districts overview (Ch 10.12)

export interface SourceFigure {
  value: number;
  gap_percent: number | null; // of the plan's number
}

export type Attention = "act" | "check" | "fine";

/** One health area of the overview, or the whole plan (`location_id` empty). Empty source: not loaded. */
export interface AreaFigures {
  location_id: string | null;
  name: string;
  boundary_code: string | null;
  villages: number;
  sites: number;
  people: number;
  registered: SourceFigure | null;
  villages_missing: number;
  people_missing: number;
  worldpop: SourceFigure | null;
  buildings: number | null;
  building_people: SourceFigure | null;
  in_reach: number | null;
  buildings_by_status: Record<string, number>;
  open_issues: Record<string, number>;
  largest_gap: { source: string; percent: number } | null; // to the source that differs most
  attention: Attention | string;
  reasons: string[];
}

export interface Dashboard {
  is_built: boolean;
  sources: string[];
  gap_limit_percent: number;
  total: AreaFigures;
  areas: AreaFigures[];
}

// ---------------------------------------------------------------- data from HCM's own tables (December 2026)

/** An HCM boundary found by name or code, before a plan exists. Names repeat: show the type and the path. */
export interface AreaFound {
  code: string;
  name: string;
  boundary_type: string;
  path: string[];
  has_places: boolean; // false: HCM has nothing below it
}

/** An HCM facility of the plan's area: a place a site stood in an earlier campaign. */
export interface EarlierPlace {
  code: string;
  name: string;
  type: string | null;
  is_permanent: boolean;
  health_area: string | null;
  boundary_code: string;
  village: string | null;
  latitude: number | null; // empty: only the village is known
  longitude: number | null;
}

/** A village of the plan that no outside source has a number for. Never "no difference". */
export interface WithoutPastData {
  location_id: string;
  name: string;
  health_area: string;
  boundary_code: string | null;
  population: number | null;
}

// ---------------------------------------------------------------- L9: master data, cost, "Try it out"

/** One table of standard figures: a row per area type, vehicle or road, a number per column. */
export interface FigureTable {
  category: string;
  columns: string[];
  rows: Record<string, number[]>;
  /** The unit of a column; "money" is the master data's currency. */
  units: Record<string, string>;
  /** Vehicles only: the kinds of access each one can use. */
  roads: Record<string, string[]>;
}

export interface Figure {
  key: string;
  value: number;
  category: string;
  unit: string | null;
  note: string | null;
}

/** One version of the organisation's standard figures. Never changed from inside a plan. */
export interface MasterData {
  id: string;
  code: string;
  version: number;
  label: string;
  currency: string;
  note: string | null;
  is_active: boolean;
  tables: Record<string, FigureTable>;
  rates: Figure[];
}

/** One figure to try or apply. `location_id`: only for this health area; empty: the whole plan.
 * `value` null: back to the usual figure (the plan's), or the health area uses the plan's figure again. */
export interface RateChange {
  key: string;
  location_id: string | null;
  value: number | null;
}

/** A scenario kept with the plan (Ch 9.12): only its figures; what they give comes from `/try` each time. */
export interface SavedScenario {
  id: string;
  name: string;
  changes: RateChange[];
  created_by: string;
  created_at: string;
  updated_at: string;
  /** The last time its figures became the plan's; new figures clear it. */
  applied_by: string | null;
  applied_at: string | null;
}

export interface AreaTried {
  location_id: string;
  name: string;
  totals: TotalChange[];
}

export interface SiteTried {
  location_id: string;
  name: string;
  health_area_id: string | null;
  changes: { field: string; before: number | string | null; after: number | string | null }[];
}

/** What other figures would give. Worked out in memory: the server stores nothing. */
export interface Tried {
  totals: TotalChange[];
  areas: AreaTried[];
  sites: SiteTried[];
  currency: string | null;
}

/** What a change by hand would do to the totals, before it is made. */
export interface ChangePreview {
  totals: TotalChange[];
}

/** One vehicle for one site: allowed ones first, cheapest first. */
export interface VehicleOption {
  vehicle: string;
  trips: number | null;
  transport_cost: number | null;
  allowed: boolean;
  /** Why it is not allowed, e.g. "not on a dirt road". */
  reason: string | null;
  is_current: boolean;
}

/** One question to the assistant and its answer. */
export interface Turn {
  question: string;
  answer: string;
  /** The changes below the answer, in words, and what became of them. */
  changes: { what: string; state: "open" | "made" | "undone" }[];
}

export interface ProposedChange extends RateChange {
  value: number;
  /** The name of the health area; null: the whole plan. */
  area: string | null;
  unit: string | null;
  before: number;
  /** The value that takes it back; null: the health area had no figure of its own. */
  undo: number | null;
  /** A buffer, as it was asked for. */
  more_nets_percent: number | null;
}

/** Changes the assistant worked out together. Nothing is stored until the user makes them (`applyRates`). */
export interface Proposal {
  changes: ProposedChange[];
  totals: TotalChange[];
}

export interface AssistantAnswer {
  text: string;
  /** In words: "the numbers of the plan". */
  looked_at: string[];
  /** More than one: alternatives. */
  proposals: Proposal[];
  /** False: the AI was not available, the code answered by the words of the question. */
  by_ai: boolean;
}
