// The nine checks of the final check in simple words, and where to go when one fails. No UI here.

import type { Step } from "../route";

export interface CheckWords {
  name: string;
  what: string;
  /** The step where the user can put it right. */
  fixAt: Step;
}

const CHECKS: Record<string, CheckWords> = {
  row_accounting: {
    name: "No row of the files is lost",
    what: "Each row is used, or there is a reason why not.",
    fixAt: "columns",
  },
  cell_round_trip: {
    name: "Numbers are the same as in the files",
    what: "Every number taken from a file is still the one in its cell.",
    fixAt: "columns",
  },
  population_total: {
    name: "The people add up",
    what: "All villages together are the total of the plan.",
    fixAt: "decisions",
  },
  difference_explained: {
    name: "Every change has a reason",
    what: "Where the plan is different from the files, the history says who changed it and why.",
    fixAt: "decisions",
  },
  subtotal_match: {
    name: "Total rows in the files are right",
    what: "The total rows of the files match the plan. This is only a warning.",
    fixAt: "columns",
  },
  rollup_match: {
    name: "The areas add up",
    what: "Sites, health areas and the whole plan give the same totals.",
    fixAt: "decisions",
  },
  ai_wrote_no_numbers: {
    name: "The AI wrote no numbers",
    what: "Every number comes from a file, a formula or a person.",
    fixAt: "columns",
  },
  no_blocking_issues: {
    name: "Every question that must be decided is decided",
    what: "Other questions and the suggestions may stay open.",
    fixAt: "decisions",
  },
  coverage: {
    name: "Villages are linked to HCM",
    what: "How many villages HCM knows. This is only for information.",
    fixAt: "places",
  },
};

export const CHECK_NAMES = Object.keys(CHECKS);

/** A check this app does not know yet still shows, by its code in words. */
export function checkWords(name: string): CheckWords {
  return CHECKS[name] ?? { name: name.replace(/_/g, " "), what: "", fixAt: "decisions" };
}
