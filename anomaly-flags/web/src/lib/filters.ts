// Choosing and ordering the flags shown in the list. Pure functions, tested.
import type { AppState, FlagRow, Severity, Worker } from "../api/types";
import { ACTIVE, FINISHED } from "../labels";
import { ruleName, shortTitle } from "./explain";

export type Scope = "active" | "all" | "finished";
export interface Filter {
  scope: Scope;
  severity: Severity | "";
  rule: string;
  text: string;
}
export const NO_FILTER: Filter = { scope: "active", severity: "", rule: "", text: "" };

const SEVERITY_RANK: Record<Severity, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

export function filterFlags(flags: FlagRow[], f: Filter): FlagRow[] {
  const needle = f.text.trim().toLowerCase();
  return flags.filter((x) => {
    if (x.status === "SUPERSEDED") return false;
    if (f.scope === "active" && !ACTIVE.includes(x.status)) return false;
    if (f.scope === "finished" && !FINISHED.includes(x.status)) return false;
    if (f.severity && x.severity !== f.severity) return false;
    if (f.rule && x.rule_id !== f.rule) return false;
    if (
      needle &&
      !`#${x.id} ${x.title} ${shortTitle(x)} ${x.worker_id} ${ruleName(x.rule_id)}`.toLowerCase().includes(needle)
    )
      return false;
    return true;
  });
}

/** The most serious first, then the one raised earliest. Status plays no part, so a flag does not jump when it moves on. */
export function sortFlags(flags: FlagRow[]): FlagRow[] {
  return [...flags].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.flagged_sim - b.flagged_sim || a.id - b.id,
  );
}

export interface WorkerGroup {
  worker: string;
  team: string;
  flags: FlagRow[];
}
/** One group per worker, so one conversation can cover all of that worker's flags. Keeps the order of the input. */
export function groupByWorker(flags: FlagRow[]): WorkerGroup[] {
  const groups = new Map<string, WorkerGroup>();
  for (const f of flags) {
    const g = groups.get(f.worker_id);
    if (g) g.flags.push(f);
    else groups.set(f.worker_id, { worker: f.worker_id, team: f.team_id, flags: [f] });
  }
  return [...groups.values()];
}

/** Campaign time, which stops at the end of the day even though the replay clock runs on. */
export const dayNow = (s: Pick<AppState, "sim_now" | "sim_end">) => Math.min(s.sim_now, s.sim_end);
export const waitedMinutes = (f: FlagRow, now: number) => Math.max(0, (now - f.flagged_sim) / 60);
/** Not started yet, longest wait first. */
export const waiting = (flags: FlagRow[]) =>
  flags.filter((f) => f.status === "OPEN").sort((a, b) => a.flagged_sim - b.flagged_sim || a.id - b.id);

export type WorkerSort = "id" | "deliveries" | "per_hour" | "coverage_pct" | "route_km" | "open_flags";
export function sortWorkers(workers: Worker[], by: WorkerSort, descending: boolean): Worker[] {
  const sign = descending ? -1 : 1;
  return [...workers].sort((a, b) => {
    const x = by === "id" ? a.id : a[by];
    const y = by === "id" ? b.id : b[by];
    return (x < y ? -1 : x > y ? 1 : a.id.localeCompare(b.id)) * sign;
  });
}
