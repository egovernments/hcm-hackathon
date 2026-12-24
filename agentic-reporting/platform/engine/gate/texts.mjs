// Finished texts: filled in from the rule, or checked when an agent wrote them.
import { percent } from "../../../app/catalogue/figures.mjs";
import { inside } from "./places.mjs";

export const shown = (f) => (f?.value === null || f?.value === undefined ? `not known${f?.below?.reported ? ` (${f.below.reported} of the ${f.below.of} places directly below ${f.below.reported === 1 ? "has" : "have"} a current one)` : ""}` : f.unit === "percent" && typeof f.value === "number" ? percent(f.value / 100) : typeof f.value === "boolean" ? (f.value ? "yes" : "no") : typeof f.value === "number" ? `${f.value.toLocaleString("en-US")}${f.unit ? ` ${f.unit}` : ""}` : String(f.value));
export const dateText = (at, timeZone) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(Date.parse(at)).replace(" at ", ", ");

/** As people say it: "Belozu, Belepim", never a path. */
export const placeName = (place) => String(place ?? "").split("/").slice(-2).reverse().join(", ");

/** Fills a rule's text. Only place, date and facts: there is no placeholder for what somebody wrote. */
export const fill = (text, { place, at, facts, timeZone }) => text.replace(/\{([^{}]*)\}/g, (_, p) => (p === "place" ? placeName(place) : p === "date" ? dateText(at, timeZone) : shown(facts.find((f) => f.fact === p.slice(5)))));

/** Problems that no text may have, whoever wrote it: a number to call, an address, a link, control characters. */
export function contactProblems(text) {
  const out = [], digits = text.replace(/\b\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?/g, " ");
  if (/\+?\d(?:[\s().-]{0,2}\d){6,}/.test(digits)) out.push("it has something like a phone number");
  if (/\S@\S|https?:|www\.|\b[\w-]+\.(com|org|net|info|io|me|ly|link|app|xyz)\b/i.test(text)) out.push("it has an address or a link");
  if (/[\p{Cc}\p{Cf}]/u.test(text)) out.push("it has characters that can't be seen");
  return out;
}
/** Places outside the area that the text names, as a path or by their last name, when that name isn't also one of ours. */
export function foreignPlaces(text, area, places) {
  const names = (p) => p.split("/"), ours = new Set([...places.filter((p) => inside(area, p)).flatMap(names), ...names(area)]);
  const words = new Set(text.match(/[\p{L}\d'’-]+/gu) ?? []);
  return [...new Set(places.filter((p) => !inside(area, p)).flatMap(names))].filter((n) => !ours.has(n) && (/[\s]/.test(n) ? text.includes(n) : words.has(n)));
}
