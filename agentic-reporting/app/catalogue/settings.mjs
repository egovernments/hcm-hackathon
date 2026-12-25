// Settings that decide dates, for every service that needs them. Nothing starts without them, because files and pages would then
// quietly count from today. While a service runs, a file that is missing or broken leaves the last whole one in use for our own roles, with everything closed to
// partners, and the log says so.
import { readFileSync, statSync } from "node:fs";

export const stopFor = (what) => (why) => { console.error(`${what} does not start: ${why}`); process.exit(1); };
const stop = stopFor("The service");
/** The data's own "today" from the data server's settings file. LENS_NOW, when given, goes first. */
export function fixedNow(file, given = process.env.LENS_NOW, no = stop) {
  if (given !== undefined) return Number.isNaN(Date.parse(given)) ? no(`LENS_NOW is not a date: "${given}"`) : given;
  let text; try { text = readFileSync(file, "utf8"); } catch { return no(`${file} is missing or can't be read. It holds the date of the data.`); }
  const now = /^[^#\n]*\bnow:\s*"?(\d{4}-\d\d-\d\d[^"\s,}]*)/m.exec(text)?.[1];
  return now && !Number.isNaN(Date.parse(now)) ? now : no(`${file} has no "now", the date of the data.`);
}
/** A catalogue holds these three lists. Anything else, even readable JSON such as {} or [], counts as broken. */
export const isCatalogue = (x) => !!x && [x.measures, x.entities, x.reports].every(Array.isArray);
/** The catalogue as it is at the start: it says when each campaign and cycle was, and which numbers partners may see. */
export function firstBook(file, no = stop, good = isCatalogue) {
  let book; try { book = JSON.parse(readFileSync(file, "utf8")); } catch { /* said below */ }
  return good(book) ? book : no(`${file} is missing or can't be read. It holds the campaigns' dates.`);
}
/** The same catalogue with every partner mark closed, in measures, fields and the parts of reports. Set to false, not taken away: some readers count a missing mark as open. */
export const shut = (book) => {
  const off = (l) => (l ?? []).map((x) => ({ ...x, partnerSafe: false }));
  return { ...book, measures: off(book.measures), entities: (book.entities ?? []).map((e) => ({ ...e, partnerSafe: false, fields: off(e.fields) })), reports: (book.reports ?? []).map((r) => ({ ...r, sections: off(r.sections) })) };
};
/** A file read again whenever it changes. Missing or broken: the last whole one, or `first`, as `whileBroken` hands it out, and one line in the log; another when it is whole again.
 *  `.whole()` says which of the two the last reading was. Nothing may open to partners from a file that isn't whole, so a catalogue goes with `whileBroken: shut`. */
export function lastWhole(file, { first = null, good = (x) => !!x && typeof x === "object" && !Array.isArray(x), whileBroken = (x) => x, log = console.error } = {}) {
  let last = first, at = null, bad = false, out = null;
  const read = () => {
    try {
      const t = statSync(file).mtimeMs; if (t === at && !bad) return last;
      const next = JSON.parse(readFileSync(file, "utf8")); if (!good(next)) throw new Error("not as expected");
      last = next; at = t; if (bad) log(`${file} is whole again and back in use.`); bad = false; return last;
    } catch {
      if (!bad) { out = whileBroken(last); log(`SETTINGS MISSING: ${file} is missing or can't be read. ${at === null && last === first ? "Nothing was read from it yet." : "The last whole one stays in use for our own roles; what it opens to partners is closed."}`); }
      bad = true; return out;
    }
  };
  return Object.assign(read, { whole: () => !bad });
}
