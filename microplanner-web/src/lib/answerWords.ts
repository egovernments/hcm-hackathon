// How the answers of the field read on the screen.

import type { Question, Value } from "../api/collectTypes";
import { codeLabel, formatNumber } from "../labels";
import { isPosition } from "./answers";
import { dayInWords } from "./collect";

/** The template has codes ("truck_6t"); the planner's own questions and the names of sites are words already. */
export function optionLabel(question: Question, option: string): string {
  return question.key.startsWith("own_") || question.kind === "site" ? option : codeLabel(option);
}

export function valueInWords(question: Question, value: Value | undefined): string {
  if (value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (isPosition(question)) return String(value); // every digit counts
  if (typeof value === "number") return formatNumber(value);
  if (question.kind === "date") return dayInWords(value);
  return question.kind === "choice" ? optionLabel(question, value) : value;
}

/** "People living there", "Distance to the site (km)". People need no unit. */
export function heading(question: Question): string {
  return question.unit && question.unit !== "people" ? `${question.label} (${question.unit})` : question.label;
}
