// Bodies of the "collect data" routes. Mirrors microplanner/app/api/collect_schemas.py: keep in step.

export type Kind = "number" | "text" | "choice" | "yes_no" | "date" | "site";

export interface Question {
  /** A column of the campaign template, or own_1, own_2 … */
  key: string;
  label: string;
  kind: Kind;
  required: boolean;
  unit: string | null;
  /** A number of people, not 12.5. */
  whole: boolean;
  minimum: number | null;
  maximum: number | null;
  options: string[];
}

/** First about each site, then about each village. */
export interface Layout {
  sites: Question[];
  villages: Question[];
  /** About a village HCM does not know: the same, and always where it is. */
  new_villages: Question[];
}

export interface OwnQuestion {
  label: string;
  kind: Kind;
  required: boolean;
  options: string[];
}

export interface FormTemplate {
  code: string;
  label: string;
  description: string;
  fields: string[];
  required: string[];
}

export interface FormTemplates {
  templates: FormTemplate[];
  /** Everything a form can ask for, in order. */
  questions: Question[];
  /** The keys that are about a site. */
  site_questions: string[];
  always_required: string[];
}

export interface SetForm {
  based_on: string;
  fields: string[];
  required: string[];
  own_questions: OwnQuestion[];
}

export interface Form {
  version: number;
  based_on: string;
  layout: Layout;
  finished_at: string | null;
}

export type AreaState =
  "nobody" | "no_link_yet" | "link_ready" | "link_off" | "opened" | "started" | "submitted" | "sent_back" | "accepted";

/** From HCM's staff, from an earlier plan, or chosen by the planner. */
export type PersonSource = "hcm" | "last_plan" | "planner";

/** Somebody who could answer for a health area. */
export interface Candidate {
  name: string;
  source: PersonSource;
  /** Only for HCM's staff. */
  hcm_user_id: string | null;
  /** HCM's codes: "TEAM_SUPERVISOR". */
  roles: string[];
}

export interface AreaCandidates {
  boundary_code: string;
  people: Candidate[];
}

/** A name (null: nobody), or somebody of HCM's staff: then HCM says the name. */
export type PersonChoice = { person_name: string | null } | { hcm_user_id: string };

/** One health area with its person and how far they are. */
export interface CollectArea {
  id: string;
  boundary_code: string;
  boundary_name: string;
  person_name: string | null;
  person_source: PersonSource | null;
  person_hcm_id: string | null;
  state: AreaState;
  is_late: boolean;
  /** For the link. Null: no person, or the form or the deadline is not ready. */
  token: string | null;
  round: number | null;
  submitted_at: string | null;
  saved_at: string | null;
  comment: string | null;
  not_mine_note: string | null;
  said_not_mine: boolean;
  /** The plan as it is now has the accepted answer. */
  in_plan: boolean;
  /** Need nothing more. Null: nothing is saved yet. */
  villages_done: number | null;
  /** Of an answer that was sent, never of a draft. */
  people: number | null;
}

/** What HCM knows about a health area; it stays the same while the answers come in. */
export interface AreaFacts {
  boundary_code: string;
  villages: number;
  /** In the last campaign. */
  last_people: number | null;
}

export interface Collection {
  code: string;
  deadline: string | null;
  message: string | null;
  form: Form | null;
  links_are_ready: boolean;
  areas: CollectArea[];
}

export interface ImportedPeople {
  assigned: number;
  problems: string[];
}

export type Value = string | number | boolean;
export type Values = Record<string, Value>;

/** What one health area answers. Villages by HCM code; `empty`: nobody lives there. */
export interface Answers {
  sites: Values[];
  villages: Record<string, Values>;
  new_villages: Values[];
  empty: string[];
}

export interface AskedVillage {
  code: string;
  name: string;
  /** People in HCM's last campaign. */
  last_people: number | null;
}

export interface Round {
  round: number;
  submitted_at: string | null;
  decision: "accepted" | "sent_back" | null;
  comment: string | null;
  decided_at: string | null;
  answers: Answers;
}

export interface AreaAnswer {
  area: CollectArea;
  layout: Layout;
  villages: AskedVillage[];
  rounds: Round[];
  warning_percent: number;
  /** Of the health area. */
  outline: GeoJSON.Geometry | null;
}

/** What a link opens: one health area, nothing about the rest of the plan. */
export interface FillForm {
  plan_name: string;
  health_area: string;
  person_name: string | null;
  deadline: string | null;
  message: string | null;
  is_late: boolean;
  state: AreaState;
  can_edit: boolean;
  comment: string | null;
  layout: Layout;
  villages: AskedVillage[];
  answers: Answers;
  save_number: number;
  warning_percent: number;
  /** Of the health area. */
  outline: GeoJSON.Geometry | null;
}
