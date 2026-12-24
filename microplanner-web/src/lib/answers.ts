// What a person in the field fills in: reading what they type, and what is still missing or odd. No UI here.
// The server checks everything again when the answer is sent (app/services/collecting/check.py).

import type { Answers, AskedVillage, Layout, Question, Value, Values } from "../api/collectTypes";
import { formatNumber } from "../labels";

export const NAME = "name";
export const SITE = "site";
const PEOPLE = "population";
export const POSITION = ["lat", "lon"]; // two numbers, but one question for a person

export function asksSites(layout: Layout): boolean {
  return layout.villages.some((q) => q.kind === "site");
}

export function isPosition(question: Question): boolean {
  return POSITION.includes(question.key);
}

/** "  Kalgoa  1" and "kalgoá 1" are the same name. */
export function sameName(a: Value | undefined, b: Value | undefined): boolean {
  const plain = (v: Value | undefined) =>
    String(v ?? "")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .join(" ");
  return plain(a) === plain(b);
}

// ---------------------------------------------------------------- one value
/**
 * The number somebody typed: "1 200" and "1,200" people are 1200, "3,5" km is 3.5. What is not a number stays as
 * it was typed, so that they see it and can put it right.
 */
export function readNumber(question: Question, text: string): Value | undefined {
  const typed = text.trim();
  if (typed === "") return undefined;
  const plain = /^\d{1,3}([ ,]\d{3})+$/.test(typed) && question.whole ? typed.replace(/[ ,]/g, "") : typed;
  const number = Number(question.whole ? plain : plain.replace(",", "."));
  return Number.isFinite(number) ? number : typed;
}

/** What is wrong with a value, in words; null: nothing. An empty value is not wrong, only missing. */
export function valueProblem(question: Question, value: Value | undefined): string | null {
  if (value === undefined || question.kind !== "number") return null;
  if (typeof value !== "number") return "Type a number";
  if (question.whole && !Number.isInteger(value)) return "Type a whole number";
  if (question.minimum !== null && value < question.minimum) return `Must be ${formatNumber(question.minimum)} or more`;
  if (question.maximum !== null && value > question.maximum)
    return `Can't be more than ${formatNumber(question.maximum)}`;
  return null;
}

export function isAnswered(question: Question, value: Value | undefined): boolean {
  return value !== undefined && valueProblem(question, value) === null;
}

/** How much more or less people than last campaign, in percent; null: close enough, or not known. */
export function farFromLast(
  values: Values | undefined,
  village: AskedVillage,
  warningPercent: number,
): { percent: number; more: boolean } | null {
  const now = values?.[PEOPLE];
  const last = village.last_people;
  if (typeof now !== "number" || !last) return null;
  const percent = (Math.abs(now - last) / last) * 100;
  return percent > warningPercent ? { percent: Math.round(percent), more: now > last } : null;
}

/** From 0 km the transport costs nothing, so it is asked while the person is there. Often it means "not known". */
export function isAtDepot(site: Values): boolean {
  return site.depot_distance_km === 0;
}

// ---------------------------------------------------------------- the whole answer
export interface Problem {
  /** Where to look: a village by its code, a site or a new village by its place in the list. */
  part: "sites" | "villages" | "new_villages";
  item: string | number;
  name: string;
  text: string;
}

export function problemsOf(answers: Answers, layout: Layout, villages: AskedVillage[]): Problem[] {
  const found: Problem[] = [];
  answers.sites.forEach((site, item) => {
    const name = String(site[NAME] ?? "");
    const add = (text: string) => found.push({ part: "sites", item, name, text });
    rowProblems(layout.sites, site).forEach(add);
    if (!usesSite(answers, name)) add("No village uses this site. Choose it for a village, or remove it");
  });
  for (const village of villages) {
    if (answers.empty.includes(village.code)) continue;
    const values = answers.villages[village.code] ?? {};
    const texts = Object.keys(values).length ? rowProblems(layout.villages, values) : ["Not answered yet"];
    for (const text of texts) found.push({ part: "villages", item: village.code, name: village.name, text });
  }
  answers.new_villages.forEach((values, item) => {
    for (const text of rowProblems(layout.new_villages, values))
      found.push({ part: "new_villages", item, name: String(values[NAME] ?? ""), text });
  });
  return found;
}

/** What must still be answered, as the form names it. */
export function missingOf(questions: Question[], values: Values): string[] {
  const open = questions.filter((q) => q.required && values[q.key] === undefined);
  return [...new Set(open.map((q) => (isPosition(q) ? "Position" : q.label)))];
}

function rowProblems(questions: Question[], values: Values): string[] {
  const missing = missingOf(questions, values);
  const wrong = questions.flatMap((q) => {
    const text = valueProblem(q, values[q.key]);
    return text ? [`${q.label}: ${text.charAt(0).toLowerCase()}${text.slice(1)}`] : [];
  });
  const asksPosition = questions.some((q) => isPosition(q) && !q.required); // a required one is missing already
  const oneOfTwo = asksPosition && (values.lat === undefined) !== (values.lon === undefined);
  return [
    ...(missing.length ? [`Still needed: ${missing.join(", ")}`] : []),
    ...wrong,
    ...(oneOfTwo ? ["A position needs the latitude and the longitude"] : []),
  ];
}

function usesSite(answers: Answers, name: string): boolean {
  const { empty, villages, new_villages } = answers;
  const living = Object.entries(villages).filter(([code]) => !empty.includes(code));
  return [...living.map(([, values]) => values), ...new_villages].some((v) => sameName(v[SITE], name));
}

/** The villages that need nothing more, and all of them; the added ones as well. */
export function villageCount(
  problems: Problem[],
  villages: AskedVillage[],
  answers: Answers,
): { done: number; all: number } {
  const open = new Set(problems.filter((p) => p.part !== "sites").map((p) => p.item)); // a code or a place in the list
  const all = villages.length + answers.new_villages.length;
  return { done: all - open.size, all };
}

export function siteNames(answers: Answers): string[] {
  return answers.sites.map((s) => String(s[NAME] ?? ""));
}

// ---------------------------------------------------------------- changes: each gives a new answer
/** `value` undefined: left empty. */
export function withValue(values: Values | undefined, key: string, value: Value | undefined): Values {
  const changed = { ...values };
  delete changed[key];
  if (value !== undefined && value !== "") changed[key] = value;
  return changed;
}

export function setVillage(answers: Answers, code: string, values: Values): Answers {
  return { ...answers, villages: { ...answers.villages, [code]: values } };
}

export function setEmpty(answers: Answers, code: string, isEmpty: boolean): Answers {
  const others = answers.empty.filter((c) => c !== code);
  return { ...answers, empty: isEmpty ? [...others, code] : others };
}

type Listed = "sites" | "new_villages";

export function addNamed(answers: Answers, list: Listed, name: string): Answers {
  return { ...answers, [list]: [...answers[list], { [NAME]: name }] };
}

export function setListed(answers: Answers, list: Listed, index: number, values: Values): Answers {
  return { ...answers, [list]: answers[list].map((v, i) => (i === index ? values : v)) };
}

export function removeListed(answers: Answers, list: Listed, index: number): Answers {
  const removed = answers[list][index];
  const rest = { ...answers, [list]: answers[list].filter((_, i) => i !== index) };
  return list === "sites" ? everyVillageOf(rest, removed?.[NAME], undefined) : rest;
}

/** The villages that use the site keep it under its new name. */
export function renameSite(answers: Answers, index: number, name: string): Answers {
  const old = answers.sites[index]?.[NAME];
  const renamed = setListed(answers, "sites", index, withValue(answers.sites[index], NAME, name));
  return everyVillageOf(renamed, old, name);
}

function everyVillageOf(answers: Answers, site: Value | undefined, name: string | undefined): Answers {
  const change = (v: Values) => (sameName(v[SITE], site) ? withValue(v, SITE, name) : v);
  return {
    ...answers,
    villages: Object.fromEntries(Object.entries(answers.villages).map(([code, v]) => [code, change(v)])),
    new_villages: answers.new_villages.map(change),
  };
}
