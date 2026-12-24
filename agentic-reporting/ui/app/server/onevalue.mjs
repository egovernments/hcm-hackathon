// One value beside a target, on the page as in the files. The rule is in src/onevalue.mjs, the formulas are the files' own.
import { readFileSync } from "node:fs";
import * as rule from "../src/onevalue.mjs";

const FORMULAS = JSON.parse(readFileSync(new URL("../../../services/export/config.json", import.meta.url), "utf8")); // at the start: without it the app must not run and quietly show the other count
export const pairs = (has, formulas = FORMULAS) => rule.pairs(has, formulas);
export const nameBeside = (s, given, has, label) => rule.nameBeside(s, given, has, label, FORMULAS);
/** The parts of a report with the right count in each question. `ask` gives one figure for the whole report, or null when it is refused. Partners get what they got: the service keeps both halves from them. */
export async function oneValue(given, { has, label, partner, ask }) {
  if (partner) return [...given];
  const some = new Map(); for (const rest of rule.needed(given, has, FORMULAS)) some.set(rest, await ask(rest));
  return rule.counted(given, { has, label, some: (rest) => some.get(rest) ?? null, formulas: FORMULAS });
}
