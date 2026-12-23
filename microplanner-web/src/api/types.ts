// Response and request bodies of the microplanner API. Mirrors microplanner/app/api/schemas.py: keep in step.

export type MicroplanStatus = "draft" | "mapping_review" | "engine_running" | "issue_review" | "final";

export interface Template {
  id: string;
  code: string;
  version: number;
  label: string;
}

export interface Microplan {
  id: string;
  campaign_template_id: string;
  tenant_id: string;
  name: string;
  boundary_code: string;
  boundary_type: string;
  boundary_name: string;
  status: MicroplanStatus;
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
  status: "open" | "accepted" | "rejected" | string;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: string | null;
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
  latitude: number | null;
  longitude: number | null;
  point_source: string | null;
  numbers: Record<string, PlanNumber>;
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
