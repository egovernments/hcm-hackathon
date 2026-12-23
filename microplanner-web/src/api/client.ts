// One function per API route. Every call goes through `request`, which adds the user id and turns errors into
// ApiError with the server's message (the server never echoes rejected values, so it is safe to show).

import type {
  BoundaryFound,
  ChangeLogEntry,
  Issue,
  Location,
  LocationDetail,
  LocationLevel,
  Mapping,
  Microplan,
  Places,
  PlanSummary,
  Rate,
  Rows,
  Slot,
  Template,
  UploadedFile,
} from "./types";

const BASE = "/api";
const USER_ID: string = import.meta.env.VITE_USER_ID ?? "u_demo";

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

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "X-User-Id": USER_ID };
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

const plan = (id: string) => `/microplans/${encodeURIComponent(id)}`;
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
  createMicroplan: (body: { name: string; campaign_template_id: string; boundary_code: string }) =>
    request<Microplan>("POST", "/microplans", body),
  changeLog: (id: string) => request<ChangeLogEntry[]>("GET", `${plan(id)}/change-log`),
  issues: (id: string) => request<Issue[]>("GET", `${plan(id)}/issues`),
  decideIssue: (id: string, issueId: string, decision: "accepted" | "rejected", note?: string) =>
    request<Issue>("POST", `${plan(id)}/issues/${issueId}/decision`, { decision, note: note || null }),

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
  setColumn: (id: string, sheetId: string, letter: string, field: string) =>
    request<Mapping>("PATCH", `${plan(id)}/sheets/${sheetId}/columns/${letter}`, { field }),
  setValue: (id: string, valueId: string, code: string | null) =>
    request<Mapping>("PATCH", `${plan(id)}/values/${valueId}`, { code }),
  confirmSheet: (id: string, sheetId: string) => request<Mapping>("POST", `${plan(id)}/sheets/${sheetId}/confirm`),
  ignoreSheet: (id: string, sheetId: string, reason?: string) =>
    request<Mapping>("POST", `${plan(id)}/sheets/${sheetId}/ignore`, { reason: reason || null }),

  places: (id: string, toDecide = false, offset = 0, limit = 500) =>
    request<Places>("GET", `${plan(id)}/boundaries${q({ to_decide: toDecide, offset, limit })}`),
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
  locations: (id: string, filter: { level?: LocationLevel; parent_id?: string; served_by_id?: string } = {}) =>
    request<Location[]>("GET", `${plan(id)}/plan/locations${q({ ...filter, limit: 500 })}`),
  location: (id: string, locationId: string) =>
    request<LocationDetail>("GET", `${plan(id)}/plan/locations/${locationId}`),
  changeNumber: (
    id: string,
    locationId: string,
    field: string,
    change: { value: number | string; reason: string } | { choose: Slot; reason: string },
  ) => request<LocationDetail>("PATCH", `${plan(id)}/plan/locations/${locationId}/values/${field}`, change),
  rates: (id: string) => request<Rate[]>("GET", `${plan(id)}/rates`),
  setRate: (id: string, key: string, value: number | null, locationId?: string | null, note?: string) =>
    request<Rate[]>("PATCH", `${plan(id)}/rates/${key}`, {
      value,
      location_id: locationId ?? null,
      note: note || null,
    }),
};
