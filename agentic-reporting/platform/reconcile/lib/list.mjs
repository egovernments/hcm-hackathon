// What is compared: which places, and which measures. The measures are those the catalogue's reports show, with the parts they are made of.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, partsOf } from "./pack.mjs";

const SMC = "SMC 2026", NETS = "Bed nets 2026";
/** `path` is the place as State/District/Ward. `dates` are from and to, both days counted. */
export const SCOPES = [
  { id: "smc", campaign: SMC },
  { id: "smc-state", campaign: SMC, path: "Zemebodor" },
  { id: "smc-district", campaign: SMC, path: "Zemebodor/Belepim" },
  { id: "smc-lowest", campaign: SMC, path: "Zemebodor/Dovavimi" },
  { id: "smc-ward", campaign: SMC, path: "Zemebodor/Belepim/Triavizu" },
  { id: "smc-dates", campaign: SMC, dates: ["2026-08-29", "2026-08-31"] },
  // A clinic that sent nothing in cycle 3: no records must read as no records everywhere, not as 0%.
  { id: "smc-silent", campaign: SMC, path: "Tovunambo/Wexavek/Dreunador/Fliezu Primary Health Centre", cycle: "Cycle 3" },
  { id: "nets", campaign: NETS },
  { id: "nets-state", campaign: NETS, path: "Kelerizu" },
  { id: "nets-district", campaign: NETS, path: "Kelerizu/Dreador" },
  { id: "nets-district-2", campaign: NETS, path: "Kelerizu/Yarerisho" },
  { id: "nets-ward", campaign: NETS, path: "Kelerizu/Dreador/Selavimi" },
  { id: "nets-dates", campaign: NETS, dates: ["2026-08-24", "2026-08-27"] },
];
export const LEVELS = ["state", "lga", "ward", "facility"];

/** The scope as conditions on columns. The deepest place is enough: names are not used twice in the made-up data, and `where` keeps the levels above too. */
export function where(s) {
  const at = s.path?.split("/") ?? [];
  return [["campaign", s.campaign], ...at.map((v, i) => [LEVELS[i], v]), ...(s.cycle ? [["cycle", s.cycle]] : [])];
}
const after = (day) => new Date(Date.parse(day + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
export const span = (s) => s.dates && { from: s.dates[0], to: after(s.dates[1]) }; // `to` is the first day no longer in it

export function reportMeasures(catalogue) {
  const found = new Set();
  (function walk(x) {
    if (!x || typeof x !== "object") return;
    if (!Array.isArray(x)) { if (typeof x.measure === "string") found.add(x.measure); if (Array.isArray(x.measures)) x.measures.filter((m) => typeof m === "string").forEach((m) => found.add(m)); }
    Object.values(x).forEach(walk);
  })(catalogue.reports);
  return found;
}
export function measures(pack, catalogue = JSON.parse(readFileSync(join(ROOT, "app/catalogue/catalogue.json"), "utf8"))) {
  const out = new Set(), add = (k) => { const m = pack.measure[k]; if (!m || out.has(k)) return; out.add(k); if (m.derived) partsOf(m).forEach(add); };
  reportMeasures(catalogue).forEach(add);
  return [...out].sort();
}
/** Printed in PDF and Word, where a page has room for a few. */
export const HEADLINE = {
  [SMC]: ["target_achievement", "treated_in_coverage", "treated", "target", "records", "population_coverage", "treatment_coverage", "target_gap", "treated_without_target", "target_without_records", "refusal_rate", "missed_rate",
    "sync_rate", "record_issue_rate", "duplicate_rate", "full_course_rate", "dropoff_1_to_3", "achievement_cycle_1", "achievement_cycle_2", "achievement_cycle_3", "achievement_change", "coverage_where_started"],
  [NETS]: ["net_coverage", "nets_in_coverage", "nets_distributed", "target_nets", "records", "household_coverage", "people_coverage", "target_households", "target_people", "nets_without_target", "target_nets_without_records",
    "refusal_rate", "missed_rate", "sync_rate", "record_issue_rate", "net_scan_rate"],
};
