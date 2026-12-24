// What a rule edit changes, in words. Used to preview a change and to read the change log.
import { humanize } from "./format";

export const PARAM_LABEL: Record<string, string> = {
  day_start: "Working day starts",
  day_end: "Working day ends",
  max_per_minute: "Most deliveries in one minute",
  radius_factor: "Allowed distance, as a multiple of the area radius",
  min_events: "Deliveries needed to raise a flag",
  tolerance_pct: "Tolerance (% of the load)",
  include_same_worker: "Also flag two deliveries by the same worker",
  max_gap_minutes: "Longest time without a sync (minutes)",
  grace_minutes: "Grace after each checkpoint (minutes)",
  checkpoints: "Coverage checkpoints",
  at: "At",
  min_pct: "At least (% of households)",
};
export const paramLabel = (k: string) => PARAM_LABEL[k] ?? humanize(k);

function say(v: unknown): string {
  if (v === true) return "yes";
  if (v === false) return "no";
  if (Array.isArray(v)) {
    return (
      v.map((x) => (x && typeof x === "object" ? Object.values(x as object).join(" → ") : String(x))).join("; ") ||
      "none"
    );
  }
  return String(v);
}

type Snapshot = { enabled?: unknown; severity?: unknown; notify?: unknown; params?: unknown; acts_role?: unknown };

export function describeChange(before: Snapshot | null | undefined, after: Snapshot | null | undefined): string[] {
  const b = before ?? {};
  const a = after ?? {};
  const out: string[] = [];
  if (b.enabled !== a.enabled) out.push(a.enabled ? "Switched on" : "Switched off");
  if (b.severity !== a.severity) out.push(`Severity ${say(b.severity)} → ${say(a.severity)}`);
  if (JSON.stringify(b.notify) !== JSON.stringify(a.notify)) out.push(`Alerts via ${say(b.notify)} → ${say(a.notify)}`);
  if ((b.acts_role ?? "supervisor") !== (a.acts_role ?? "supervisor"))
    out.push(`New flags go to the ${say(b.acts_role ?? "supervisor")} → ${say(a.acts_role)}`);
  const bp = (b.params ?? {}) as Record<string, unknown>;
  const ap = (a.params ?? {}) as Record<string, unknown>;
  for (const k of new Set([...Object.keys(bp), ...Object.keys(ap)])) {
    if (JSON.stringify(bp[k]) !== JSON.stringify(ap[k])) out.push(`${paramLabel(k)}: ${say(bp[k])} → ${say(ap[k])}`);
  }
  return out;
}
