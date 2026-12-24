// Facts about a place (L9): a village's area type, a site's access and its distance from the depot. They are not
// tried out: they come from the file, open data or the user, and the user corrects them with a reason. No UI here.

import type { PlanNumber } from "../api/types";

/** The fields that are facts, with the level they belong to. */
export const VILLAGE_FACTS = ["residence_type"];
export const SITE_FACTS = ["access", "depot_distance_km"];

/** Set by the server when no file had the value and the template's default counts. */
export const ASSUMED_FLAG = "template_default";

export type FactSource = "file" | "open_data" | "calculated" | "assumed" | "you";

/** Where the value that counts comes from. A computed area type or access comes from open data. */
export function factSource(field: string, n: PlanNumber | undefined): FactSource | null {
  if (!n || n.final_value === null) return null;
  if (n.chosen === "user") return "you";
  if (n.chosen === "file") return "file";
  if (n.flags.includes(ASSUMED_FLAG)) return "assumed";
  return field === "residence_type" || field === "access" ? "open_data" : "calculated";
}

export const FACT_SOURCE_WORDS: Record<FactSource, string> = {
  file: "from your data",
  open_data: "from building density",
  calculated: "calculated",
  assumed: "default value, not in your data",
  you: "your change",
};
