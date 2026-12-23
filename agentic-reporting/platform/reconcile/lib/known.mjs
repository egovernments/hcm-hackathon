// Differences that were looked at and accepted for a time. An entry that has run out counts as a difference again.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const readKnown = () => JSON.parse(readFileSync(join(import.meta.dirname, "../known.json"), "utf8")).known;
/** Splits a list into { open, accepted }. */
export function sift(list, kind, known, today = new Date().toISOString().slice(0, 10)) {
  const hit = (x) => known.find((k) => k.kind === kind && k.until >= today && k.place === x.place && (k.measure === "*" || k.measure === (x.measure ?? x.figure?.split("|")[1])) && (!k.scope || k.scope === x.figure?.split("|")[0]));
  return { open: list.filter((x) => !hit(x)), accepted: list.filter(hit) };
}
