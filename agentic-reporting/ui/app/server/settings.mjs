// The settings that decide dates, for the app. What they are and how they are read is in app/catalogue/settings.mjs, the same for every service.
import path from "node:path"; import { fileURLToPath } from "node:url";
import * as S from "../../../app/catalogue/settings.mjs";

const stop = S.stopFor("The app");
export const fixedNow = (file, given = process.env.LENS_NOW, no = stop) => S.fixedNow(file, given, no);
export const firstBook = (file, no = stop, good = S.isCatalogue) => S.firstBook(file, no, good);
/** The catalogue this app reads. */
export const CATALOGUE = process.env.CATALOGUE ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../app/catalogue/catalogue.json");
let book = null;
/** One reader for the whole app. While the file is missing or broken: the last whole one, closed to partners. */
export const catalogue = () => (book ??= S.lastWhole(CATALOGUE, { first: firstBook(CATALOGUE), good: S.isCatalogue, whileBroken: S.shut }))();
export const openToPartners = () => { catalogue(); return book.whole(); };
/** The day after the last visit is "today" for the data. Without a last day there is no today: never the clock's. */
export const asOfFrom = (day, from) => day ? { now: new Date(Date.parse(day + "T00:00:00Z") + 864e5).toISOString(), lastDay: day, from } : { now: null, lastDay: null, from: null };
/** Does a question count back from the data's "today", such as "the last 7 days"? */
export const countsBack = (q) => !!q?.time && !("from" in q.time);
export const NO_LAST_DAY = { ok: false, code: "NO_LAST_DAY", error: "The last day of this data isn't known just now, so the latest days can't be shown." };
