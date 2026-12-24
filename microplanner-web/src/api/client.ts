// One function per API route. Every call goes through `request`, which adds the user id and turns errors into
// ApiError with the server's message (the server never echoes rejected values, so it is safe to show).

import type {
  Answer,
  AreaFound,
  AssistantAnswer,
  BoundaryFound,
  ChangePreview,
  ChangeLogEntry,
  Check,
  Buildings,
  Camps,
  Comparison,
  DataSource,
  Dashboard,
  Dataset,
  EarlierPlace,
  EditFix,
  Finalised,
  HcmExport,
  Issue,
  Location,
  LocationDetail,
  LocationLevel,
  Mapping,
  MapPoints,
  MasterData,
  Microplan,
  NewSettlement,
  NewSite,
  PlanOutput,
  Places,
  PlanSummary,
  Preview,
  Outline,
  Rate,
  RateChange,
  SavedScenario,
  ReferenceSource,
  SetPosition,
  Rows,
  Slot,
  StoryEntry,
  Template,
  Timing,
  TotalChange,
  Tried,
  Turn,
  UploadedFile,
  VehicleOption,
  WithoutPastData,
} from "./types";

import { config } from "../config";

const BASE = "/api"; // the dev server and a deployment forward /api to the microplanner API (vite.config.ts)
const USER_ID = config.userId;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function describe(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((e: { loc?: unknown[]; msg?: string }) => `${(e.loc ?? []).slice(1).join(".")}: ${e.msg ?? ""}`)
      .join("; ");
  }
  return "Something went wrong";
}

/** `who`: how the caller is known; the page behind a link has no user. */
export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  who: Record<string, string> = { "X-User-Id": USER_ID },
): Promise<T> {
  const headers: Record<string, string> = { ...who };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let response: Response;
  try {
    response = await fetch(BASE + path, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, "Cannot reach the microplanner API. Is it running?");
  }
  const text = await response.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail;
    throw new ApiError(response.status, describe(detail ?? response.statusText));
  }
  return data as T;
}

/** A file from the API, saved by the browser under the name the server gives it. */
export async function download(method: string, path: string, body?: FormData): Promise<string> {
  let response: Response;
  try {
    response = await fetch(BASE + path, { method, headers: { "X-User-Id": USER_ID }, body });
  } catch {
    throw new ApiError(0, "Cannot reach the microplanner API. Is it running?");
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    throw new ApiError(response.status, describe(data?.detail ?? response.statusText));
  }
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "download";
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

function campaignForm(file: File, columns?: Record<string, string | null>): FormData {
  const form = new FormData();
  form.append("file", file);
  if (columns && Object.keys(columns).length) form.append("columns", JSON.stringify(columns));
  return form;
}

/** The API's largest page for list routes (`limit` is at most 500). */
export const MAX_PAGE = 500;
/** The most buildings the API sends at once; `total` says how many there are. */
export const MAX_POINTS = 50_000;

/**
 * Every item of a paged list route: asks for one page after the other until a page comes back short.
 * `page(offset, limit)` asks for one page.
 */
export async function allPages<T>(
  page: (offset: number, limit: number) => Promise<T[]>,
  size = MAX_PAGE,
): Promise<T[]> {
  const items: T[] = [];
  for (;;) {
    const next = await page(items.length, size);
    items.push(...next);
    if (next.length < size) return items;
  }
}

export const plan = (id: string) => `/microplans/${encodeURIComponent(id)}`;
const q = (params: Record<string, string | number | boolean | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : "";
};

export const api = {
  templates: () => request<Template[]>("GET", "/campaign-templates"),
  microplans: () => request<Microplan[]>("GET", "/microplans"),
  microplan: (id: string) => request<Microplan>("GET", plan(id)),
  /** HCM boundaries by name or code (2 characters or more), before a plan exists. Villages are never in it. */
  searchAreas: (text: string, limit = 20) => request<AreaFound[]>("GET", `/boundaries/search${q({ q: text, limit })}`),
  /** `master_data_id` empty: the only master data offered, if there is one. */
  createMicroplan: (body: {
    name: string;
    campaign_template_id: string;
    boundary_code: string;
    data_source: DataSource;
    master_data_id?: string | null;
  }) => request<Microplan>("POST", "/microplans", body),
  /** The active versions of the standard figures. */
  masterDataList: () => request<MasterData[]>("GET", "/master-data"),
  masterData: (id: string) => request<MasterData>("GET", `/master-data/${encodeURIComponent(id)}`),
  changeLog: (id: string) => request<ChangeLogEntry[]>("GET", `${plan(id)}/change-log`),
  issues: (id: string) => request<Issue[]>("GET", `${plan(id)}/issues`),
  decideIssue: (id: string, issueId: string, decision: "accepted" | "edited" | "rejected", answer: Answer = {}) =>
    request<Issue>("POST", `${plan(id)}/issues/${issueId}/decision`, {
      decision,
      note: answer.note || null,
      edit: answer.edit ?? null,
      ask_team: answer.askTeam ?? false,
    }),
  /** Somebody on the ground is asked about these. Changes no number. */
  askTeam: (id: string, issueIds: string[]) =>
    request<{ asked: number }>("POST", `${plan(id)}/issues/ask-team`, { issue_ids: issueIds }),
  /** The team answered, or need not look any more. What was decided stays. */
  teamIsDone: (id: string, issueId: string) => request<Issue>("DELETE", `${plan(id)}/issues/${issueId}/ask-team`),
  /** The Excel list of everything still to check on the ground, with empty columns for the answers. */
  downloadFieldChecks: (id: string) => download("GET", `${plan(id)}/field-checks`),

  /** What an answer would change. Changes nothing. */
  previewDecision: (id: string, issueId: string, decision: "accepted" | "edited" | "rejected", edit?: EditFix) =>
    request<Preview>("POST", `${plan(id)}/issues/${issueId}/preview`, { decision, edit: edit ?? null }),
  /** Take an answer back, with everything it changed. The question is open again. */
  undoDecision: (id: string, issueId: string) => request<Issue>("POST", `${plan(id)}/issues/${issueId}/undo`),
  /** What people decided and changed, newest first, with the numbers that followed. */
  story: (id: string) => request<StoryEntry[]>("GET", `${plan(id)}/story`),

  /** The same answer to every open issue of one kind, all or nothing. */
  decideAll: (id: string, rule: string, decision: "accepted" | "rejected", note?: string) =>
    request<{ decided: number }>("POST", `${plan(id)}/issues/decide-all`, { rule, decision, note: note || null }),

  files: (id: string) => request<UploadedFile[]>("GET", `${plan(id)}/files`),
  upload: (id: string, file: File, replacesFileId?: string) => {
    const form = new FormData();
    form.append("file", file);
    if (replacesFileId) form.append("replaces_file_id", replacesFileId);
    return request<UploadedFile>("POST", `${plan(id)}/files`, form);
  },
  rows: (id: string, sheetId: string, after = 0, limit = 100) =>
    request<Rows>("GET", `${plan(id)}/sheets/${sheetId}/rows${q({ after, limit })}`),

  mapping: (id: string) => request<Mapping>("GET", `${plan(id)}/mapping`),
  proposeMapping: (id: string) => request<Mapping>("POST", `${plan(id)}/mapping`),
  remapSheet: (id: string, sheetId: string, headerRow: number | null) =>
    request<Mapping>("POST", `${plan(id)}/sheets/${sheetId}/mapping`, { header_row_number: headerRow }),
  /** `label`: only for "extra_info", the name to keep the column under. */
  setColumn: (id: string, sheetId: string, letter: string, field: string, label?: string) =>
    request<Mapping>("PATCH", `${plan(id)}/sheets/${sheetId}/columns/${letter}`, { field, label: label ?? null }),
  setValue: (id: string, valueId: string, code: string | null) =>
    request<Mapping>("PATCH", `${plan(id)}/values/${valueId}`, { code }),
  confirmSheet: (id: string, sheetId: string) => request<Mapping>("POST", `${plan(id)}/sheets/${sheetId}/confirm`),
  ignoreSheet: (id: string, sheetId: string, reason?: string) =>
    request<Mapping>("POST", `${plan(id)}/sheets/${sheetId}/ignore`, { reason: reason || null }),

  places: (id: string, toDecide = false, offset = 0, limit = MAX_PAGE) =>
    request<Places>("GET", `${plan(id)}/boundaries${q({ to_decide: toDecide, offset, limit })}`),
  /** Every place of the files, with the counts of the first answer (they are of all places). */
  allPlaces: async (id: string): Promise<Places> => {
    const first = await api.places(id);
    const places = [...first.places];
    while (places.length < first.total) {
      const next = await api.places(id, false, places.length, MAX_PAGE);
      if (!next.places.length) break; // the list shrank meanwhile: what we have is all there is
      places.push(...next.places);
    }
    return { ...first, places };
  },
  matchPlaces: (id: string, levelMap?: { health_area?: string; settlement?: string }) =>
    request<Places>("POST", `${plan(id)}/boundaries`, levelMap ?? null),
  boundaryTypes: (id: string) => request<string[]>("GET", `${plan(id)}/boundaries/types`),
  searchBoundaries: (id: string, level: "health_area" | "settlement", text: string) =>
    request<BoundaryFound[]>("GET", `${plan(id)}/boundaries/search${q({ level, q: text })}`),
  resolvePlace: (id: string, matchId: string, boundaryCode: string | null, note?: string) =>
    request<Places>("PATCH", `${plan(id)}/boundaries/${matchId}`, { boundary_code: boundaryCode, note: note || null }),

  plan: (id: string) => request<PlanSummary>("GET", `${plan(id)}/plan`),
  buildPlan: (id: string) => request<PlanSummary>("POST", `${plan(id)}/plan`),
  reopenPlan: (id: string) => request<PlanSummary>("POST", `${plan(id)}/plan/reopen`),
  locations: (
    id: string,
    filter: { level?: LocationLevel; parent_id?: string; served_by_id?: string } = {},
    offset = 0,
    limit = MAX_PAGE,
  ) => request<Location[]>("GET", `${plan(id)}/plan/locations${q({ ...filter, offset, limit })}`),
  /** Every place of the plan, however many pages that takes. */
  allLocations: (id: string, filter: { level?: LocationLevel; parent_id?: string; served_by_id?: string } = {}) =>
    allPages((offset, limit) => api.locations(id, filter, offset, limit)),
  location: (id: string, locationId: string) =>
    request<LocationDetail>("GET", `${plan(id)}/plan/locations/${locationId}`),
  changeNumber: (
    id: string,
    locationId: string,
    field: string,
    change: { value: number | string; reason: string } | { choose: Slot; reason: string },
  ) => request<LocationDetail>("PATCH", `${plan(id)}/plan/locations/${locationId}/values/${field}`, change),
  /** What `changeNumber` would do to the totals. Changes nothing. */
  previewNumber: (
    id: string,
    locationId: string,
    field: string,
    change: { value: number | string } | { choose: Slot },
  ) => request<ChangePreview>("POST", `${plan(id)}/plan/locations/${locationId}/values/${field}/preview`, change),
  /** What moving a village would do to the totals. Changes nothing. */
  previewMove: (id: string, locationId: string, servedById: string) =>
    request<ChangePreview>("POST", `${plan(id)}/plan/locations/${locationId}/preview`, { served_by_id: servedById }),
  /** Every vehicle for one site, with its trips and cost; those its access does not allow say why. */
  vehicleOptions: (id: string, siteId: string) =>
    request<VehicleOption[]>("GET", `${plan(id)}/plan/locations/${siteId}/vehicles`),
  addSettlement: (id: string, body: NewSettlement) =>
    request<LocationDetail>("POST", `${plan(id)}/plan/settlements`, body),
  addSite: (id: string, body: NewSite) => request<LocationDetail>("POST", `${plan(id)}/plan/sites`, body),
  moveSettlement: (id: string, locationId: string, servedById: string, reason: string) =>
    request<LocationDetail>("PATCH", `${plan(id)}/plan/locations/${locationId}`, { served_by_id: servedById, reason }),
  /** HCM's facilities in the area: where sites stood in earlier campaigns. Empty without HCM's tables. */
  earlierPlaces: (id: string) => request<EarlierPlace[]>("GET", `${plan(id)}/plan/earlier-places`),
  setPosition: (id: string, locationId: string, body: SetPosition) =>
    request<LocationDetail>("PATCH", `${plan(id)}/plan/locations/${locationId}/position`, body),
  removePlace: (id: string, locationId: string, reason: string) =>
    request<null>("DELETE", `${plan(id)}/plan/locations/${locationId}${q({ reason })}`),
  rates: (id: string) => request<Rate[]>("GET", `${plan(id)}/rates`),
  /** "Try it out": the plan with other figures, worked out in memory. Stores nothing. */
  tryRates: (id: string, changes: RateChange[]) => request<Tried>("POST", `${plan(id)}/try`, { changes }),
  /** Every figure of a tried set becomes a plan rate, with one reason. */
  applyRates: (id: string, changes: RateChange[], reason: string) =>
    request<TotalChange[]>("POST", `${plan(id)}/rates/apply`, { changes, reason }),
  /** Scenarios kept with the plan: only their figures. */
  scenarios: (id: string) => request<SavedScenario[]>("GET", `${plan(id)}/scenarios`),
  /** Keeps figures under a name; the same name again replaces them. */
  saveScenario: (id: string, name: string, changes: RateChange[]) =>
    request<SavedScenario>("POST", `${plan(id)}/scenarios`, { name, changes }),
  deleteScenario: (id: string, scenarioId: string) => request<null>("DELETE", `${plan(id)}/scenarios/${scenarioId}`),
  /** The scenario's figures become the plan's, with one reason. */
  applyScenario: (id: string, scenarioId: string, reason: string) =>
    request<TotalChange[]>("POST", `${plan(id)}/scenarios/${scenarioId}/apply`, { reason }),
  setRate: (id: string, key: string, value: number | null, locationId?: string | null, note?: string) =>
    request<Rate[]>("PATCH", `${plan(id)}/rates/${key}`, {
      value,
      location_id: locationId ?? null,
      note: note || null,
    }),

  // L5: the final check and the files
  finalise: (id: string) => request<Finalised>("POST", `${plan(id)}/finalise`),
  /** A question in plain words. Stores nothing; `before` is the conversation so far. */
  ask: (id: string, question: string, before: Turn[]) =>
    request<AssistantAnswer>("POST", `${plan(id)}/ask`, { question, before }),
  timing: (id: string) => request<Timing>("GET", `${plan(id)}/timing`),
  checks: (id: string) => request<Check[]>("GET", `${plan(id)}/checks`),
  outputs: (id: string) => request<PlanOutput[]>("GET", `${plan(id)}/outputs`),
  downloadOutput: (id: string, outputId: string) => download("GET", `${plan(id)}/outputs/${outputId}/file`),
  reopenReview: (id: string, reason: string) => request<Microplan>("POST", `${plan(id)}/reopen-review`, { reason }),

  // L6: outside data
  datasets: (id: string) => request<Dataset[]>("GET", `${plan(id)}/reference-datasets`),
  loadGoldenSet: (id: string, file: File, label: string, dataYear: number) => {
    const form = new FormData();
    form.append("file", file);
    form.append("label", label);
    form.append("data_year", String(dataYear));
    return request<Dataset>("POST", `${plan(id)}/reference-datasets/golden-set`, form);
  },
  removeGoldenSet: (id: string) => request<null>("DELETE", `${plan(id)}/reference-datasets/golden-set`),
  loadShapes: (id: string, file: File, label: string, dataYear: number, licence?: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("label", label);
    form.append("data_year", String(dataYear));
    if (licence) form.append("licence", licence);
    return request<Dataset>("POST", `${plan(id)}/reference-datasets/boundary-shapes`, form);
  },
  removeShapes: (id: string) => request<null>("DELETE", `${plan(id)}/reference-datasets/boundary-shapes`),

  // L7: buildings
  buildings: (id: string) => request<Buildings>("GET", `${plan(id)}/buildings`),
  buildingsOn: (id: string) => request<Buildings>("POST", `${plan(id)}/buildings`),
  buildingsOff: (id: string) => request<Buildings>("DELETE", `${plan(id)}/buildings`),
  camps: (id: string, extra = 5) => request<Camps>("GET", `${plan(id)}/camps${q({ extra })}`),
  /** The buildings themselves; `around` one place: only those within `km` of it. */
  buildingPoints: (id: string, around: { locationId: string; km: number } | null = null, limit = MAX_POINTS) =>
    request<MapPoints>(
      "GET",
      `${plan(id)}/buildings/points${q({ around: around?.locationId, km: around?.km, limit })}`,
    ),
  outlines: (id: string) => request<Outline[]>("GET", `${plan(id)}/boundary-shapes`),
  comparison: (id: string, source?: ReferenceSource, offset = 0, limit = MAX_PAGE) =>
    request<Comparison[]>("GET", `${plan(id)}/comparison${q({ source, offset, limit })}`),
  /** Per health area: the plan, every outside source, and which areas need someone first. */
  dashboard: (id: string) => request<Dashboard>("GET", `${plan(id)}/dashboard`),
  withoutPastData: (id: string) => request<WithoutPastData[]>("GET", `${plan(id)}/comparison/without-past-data`),
  allComparison: (id: string, source?: ReferenceSource) =>
    allPages((offset, limit) => api.comparison(id, source, offset, limit)),

  // L8: HCM's campaign file. Never stored on our side: it also has the campaign's users.
  hcmPreview: (id: string, file: File, columns?: Record<string, string | null>) =>
    request<HcmExport>("POST", `${plan(id)}/hcm-export/preview`, campaignForm(file, columns)),
  hcmFill: (id: string, file: File, columns?: Record<string, string | null>) =>
    download("POST", `${plan(id)}/hcm-export`, campaignForm(file, columns)),
};
