// One function per engine route. Every call goes through `request`, which adds the session token and turns failures into
// ApiError with a readable message. A 401 on a signed-in call means the session ended: the app is told once and signs out.

import type {
  AppState,
  CampaignDetail,
  CampaignList,
  CampaignTeamDetail,
  ProblemDetail,
  ReviewState,
  ConfigLogEntry,
  FeedbackRule,
  FlagDetail,
  Investigation,
  Login,
  LoginOption,
  Metrics,
  OutboxRow,
  Rule,
  RuleChange,
  RulePatch,
} from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfter: number | null = null,
  ) {
    super(message);
  }
}

let token: string | null = null;
let onSessionEnded: (() => void) | null = null;

export function setToken(t: string | null) {
  token = t;
}
export function onUnauthorised(handler: (() => void) | null) {
  onSessionEnded = handler;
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

async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth && token) headers["X-Token"] = token;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Cannot reach the engine. Check that it is running.");
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // An HTML or empty reply (for example a proxy error page) is not a result.
    if (res.ok) throw new ApiError(res.status, "The engine sent a reply that could not be read.");
  }
  if (!res.ok) {
    if (res.status === 401 && auth && token && path !== "/login") onSessionEnded?.();
    const detail = (json as { detail?: unknown } | null)?.detail;
    const wait = Number.parseInt(res.headers.get("Retry-After") ?? "", 10);
    throw new ApiError(res.status, describe(detail), Number.isFinite(wait) && wait > 0 ? wait : null);
  }
  return json as T;
}

const get = <T>(path: string) => request<T>("GET", path);
const post = <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {});

export const api = {
  loginOptions: () => request<LoginOption[]>("GET", "/login-options", undefined, false),
  login: (user_id: string, pin: string) => request<Login>("POST", "/login", { user_id, pin }, false),
  logout: () => request<{ ok: boolean }>("POST", "/logout"),
  health: () => request<{ ok: boolean }>("GET", "/health", undefined, false),
  state: () => get<AppState>("/state"),
  flag: (id: number) => get<FlagDetail>(`/flags/${id}`),
  transition: (id: number, to: string, note: string, reason_code?: string) =>
    post<FlagDetail>(`/flags/${id}/transition`, { to, note, ...(reason_code ? { reason_code } : {}) }),
  comment: (id: number, note: string) => post<{ ok: boolean }>(`/flags/${id}/comment`, { note }),
  investigation: (id: number) => get<Investigation>(`/flags/${id}/investigation`),
  regenerate: (id: number, ai = false) =>
    post<{ queued: boolean; already_pending: boolean }>(`/flags/${id}/investigation/regenerate${ai ? "?ai=true" : ""}`),
  campaigns: () => get<CampaignList>("/campaigns"),
  campaign: (id: string) => get<CampaignDetail>(`/campaigns/${encodeURIComponent(id)}`),
  campaignReview: (id: string) => get<ReviewState>(`/campaigns/${encodeURIComponent(id)}/review`),
  askCampaignReview: (id: string) => post<ReviewState>(`/campaigns/${encodeURIComponent(id)}/review`),
  campaignProblem: (id: string, rule: string) =>
    get<ProblemDetail>(`/campaigns/${encodeURIComponent(id)}/problems/${encodeURIComponent(rule)}`),
  campaignTeam: (id: string, team: string) =>
    get<CampaignTeamDetail>(`/campaigns/${encodeURIComponent(id)}/teams/${encodeURIComponent(team)}`),
  rules: () => get<Rule[]>("/rules"),
  updateRule: (id: string, patch: RulePatch) => request<RuleChange>("PUT", `/rules/${id}`, patch),
  configLog: () => get<ConfigLogEntry[]>("/config-log"),
  feedback: () => get<FeedbackRule[]>("/feedback"),
  metrics: () => get<Metrics>("/metrics"),
  outbox: () => get<OutboxRow[]>("/outbox"),
  replay: (action: "speed" | "jump" | "reset", speed?: number) =>
    post<{ ok: boolean; speed: number; sim_now: number }>("/replay", {
      action,
      ...(speed === undefined ? {} : { speed }),
    }),
};
