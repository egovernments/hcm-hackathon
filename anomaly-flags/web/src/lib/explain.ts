// Says what a flag is about in plain words, from the evidence the engine sent. When the evidence is not what we expect, the
// engine's own title is used, so nothing is ever invented.
import type { FlagDetail, FlagRow } from "../api/types";
import { duration, humanize, num, plural } from "./format";

export const RULES = [
  "RATE",
  "LOAD_MISMATCH",
  "DUPLICATE_BENEFICIARY",
  "GEOFENCE",
  "COVERAGE_GAP",
  "ODD_HOURS",
  "DOWN_SYNC",
] as const;

const NAMES: Record<string, string> = {
  RATE: "Too many in one minute",
  LOAD_MISMATCH: "Medicine unaccounted for",
  DUPLICATE_BENEFICIARY: "Same child twice",
  GEOFENCE: "Out of area",
  COVERAGE_GAP: "Coverage behind plan",
  ODD_HOURS: "Outside working hours",
  DOWN_SYNC: "Phone not syncing",
};
export const ruleName = (id: string) => NAMES[id] ?? humanize(id);

export function teamName(id: string): string {
  return `${humanize(id.replace(/^T-/, ""))} team`;
}

/** A shorter wording of the engine's title for lists. Distances are from the centre of the area, so it says so. */
const SHORTER: Record<string, [RegExp, string]> = {
  RATE: [/^(\d+) deliveries recorded within one minute.*$/, "$1 deliveries in one minute"],
  LOAD_MISMATCH: [/^(\d+ units .*?)( \(.*\))?$/, "$1"],
  DUPLICATE_BENEFICIARY: [/^Beneficiary (\S+) has (\d+) successful deliveries.*$/, "Child $1 recorded $2 times"],
  GEOFENCE: [
    /^(\d+) deliveries up to ([\d.]+ km) from the assigned area$/,
    "$1 deliveries up to $2 from the area centre",
  ],
  COVERAGE_GAP: [
    /^(\d+%) of assigned households visited by (\d\d:\d\d) \(expected at least ([\d.]+%)\)$/,
    "$1 visited by $2, $3 expected",
  ],
  ODD_HOURS: [/^(\d+) deliveries recorded outside (\d\d:\d\d)-(\d\d:\d\d)$/, "$1 deliveries outside $2 to $3"],
  DOWN_SYNC: [/^(No sync since \d\d:\d\d).*$/, "$1"],
};
export function shortTitle(f: Pick<FlagRow, "rule_id" | "title">): string {
  const rule = SHORTER[f.rule_id];
  return (rule ? f.title.replace(rule[0], rule[1]) : f.title).replace(/^1 deliveries/, "1 delivery");
}

const km = (m: number) => (m >= 1000 ? `${num(m / 1000, 1)} km` : `${num(m)} m`);

/** One or two sentences on why the flag was raised. */
export function why(d: Pick<FlagDetail, "flag" | "rule" | "worker">): string {
  const e = d.flag.evidence;
  const w = d.worker.id;
  const n = (key: string) => (typeof e[key] === "number" ? (e[key] as number) : null);
  const s = (key: string) => (typeof e[key] === "string" ? (e[key] as string) : null);
  switch (d.flag.rule_id) {
    case "RATE": {
      const [peak, limit, at] = [n("peak_per_minute"), n("limit"), s("minute")];
      if (peak !== null && limit !== null && at)
        return `At ${at}, ${w} recorded ${plural(peak, "delivery", "deliveries")} in a single minute. The limit is ${num(limit)}.`;
      break;
    }
    case "LOAD_MISMATCH": {
      const [issued, given, back, un, tol] = [
        n("issued"),
        n("delivered"),
        n("returned"),
        n("unaccounted"),
        n("tolerance_pct"),
      ];
      if (issued !== null && given !== null && back !== null && un !== null && tol !== null)
        return (
          `${w} was issued ${num(issued)} units, recorded ${num(given)} as delivered and returned ${num(back)}. ` +
          (un > 0
            ? `The remaining ${num(un)} are more than the ${num(tol, 1)}% the campaign allows.`
            : `That is ${num(-un)} more than were issued, beyond the ${num(tol, 1)}% the campaign allows.`)
        );
      break;
    }
    case "DUPLICATE_BENEFICIARY": {
      const child = s("beneficiary");
      const cycle = n("cycle");
      if (child && cycle !== null) {
        const list = Array.isArray(e["deliveries"]) ? (e["deliveries"] as { worker?: string; time?: string }[]) : [];
        const seen = list.filter((x) => x.worker && x.time).map((x) => `${x.worker} at ${x.time}`);
        return (
          `Child ${child} has more than one successful delivery in cycle ${num(cycle)}` +
          (seen.length ? `: ${seen.join(" and ")}` : "") +
          (e["cross_team_match"] === true ? ", and one from another team." : ".")
        );
      }
      break;
    }
    case "GEOFENCE": {
      const [count, far, radius] = [n("count"), n("max_distance_m"), n("allowed_radius_m")];
      if (count !== null && far !== null && radius !== null)
        return `${w} recorded ${plural(count, "delivery", "deliveries")} up to ${km(far)} from the centre of ${d.worker.area_name ?? d.worker.area ?? "the assigned area"}. Up to ${km(radius)} is allowed.`;
      break;
    }
    case "COVERAGE_GAP": {
      const [seen, all, min, at] = [n("visited"), n("assigned"), n("expected_min_pct"), s("checkpoint")];
      if (seen !== null && all !== null && min !== null && at)
        return `${w} had visited ${num(seen)} of ${num(all)} assigned households. At least ${num(min, 1)}% was expected by ${at}.`;
      break;
    }
    case "ODD_HOURS": {
      const window = e["window"];
      const times = e["times"];
      if (Array.isArray(window) && window.length === 2 && Array.isArray(times) && times.length)
        return `${w} recorded deliveries at ${times.slice(0, 6).join(", ")}${times.length > 6 ? " and later" : ""}. Working hours are ${window[0]} to ${window[1]}.`;
      break;
    }
    case "DOWN_SYNC": {
      const [last, back, gap, limit] = [s("last_sync"), s("resumed"), n("gap_minutes"), n("limit_minutes")];
      if (last && limit !== null)
        return back
          ? `The phone of ${w} last synced at ${last} and started again at ${back}${gap !== null ? `, after ${duration(gap)}` : ""}. The limit is ${num(limit)} minutes.`
          : `The phone of ${w} last synced at ${last} and has not synced since. The limit is ${num(limit)} minutes.`;
      break;
    }
  }
  return d.rule.description;
}
