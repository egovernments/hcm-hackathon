/**
 * How Kalenda answers (design prototype Kalenda.tsx): from the campaigns on this calendar only, in the browser.
 * It reads the country, the disease and the dates out of the question, then lists the rounds that begin,
 * run or end in those dates. Nothing is sent anywhere, and nothing is made up: an empty result says so.
 *
 * The words it looks for ("who", "next", "today", month and country names) come from the messages and Intl,
 * so they follow the site's language.
 */
import { mk, parts } from "../features/calendar-view/dates";
import { diseaseFor, orgKey, span } from "../features/calendar-view/model";

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOT_LETTER = "[^\\p{L}\\p{N}]";

/** A test for any of the words or phrases in a list ("next, upcoming"), as whole words. */
export const anyOf = (list) => {
  const words = (Array.isArray(list) ? list : String(list || "").split(","))
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  if (!words.length) return () => false;
  const re = new RegExp(`(?:^|${NOT_LETTER})(?:${words.map(escape).join("|")})(?=$|${NOT_LETTER})`, "u");
  return (text) => re.test(String(text).toLowerCase());
};

/**
 * What the question asks.
 * vocab: { who, next, today, thisWeek, thisMonth, nextMonth, everywhere } (word lists, see anyOf),
 *        months: 12 lists of month names, diseases: [[key, [names]]].
 * Returns { place: country key or null, disease: key or null, from, to (day numbers), mode: today | range | next | who }.
 */
export const readQuestion = (text, { here = null, today, countries = [], vocab }) => {
  const q = String(text).toLowerCase();
  const named = [...countries].sort((a, b) => b.name.length - a.name.length).find((c) => c.name && anyOf([c.name])(q));
  const place = named ? named.key : vocab.everywhere(q) ? null : here;
  const byName = vocab.diseases.find(([, names]) => anyOf(names)(q));
  const byWord = diseaseFor(q);
  const disease = byName ? byName[0] : byWord !== diseaseFor("") ? byWord : null;

  const { y: y0, m: m0 } = parts(today);
  const year = Number(q.match(/\b(20\d\d)\b/)?.[1] || 0);
  const month = vocab.months.findIndex((names) => anyOf(names)(q));
  const plan = (mode, from, to) => ({ place, disease, from, to, mode });

  if (vocab.who(q)) return plan("who", today, today + 365);
  if (vocab.nextMonth(q)) return plan("range", mk(y0, m0 + 1, 1), mk(y0, m0 + 2, 0));
  if (vocab.next(q) && month < 0) return plan("next", today + 1, today + 730);
  if (month >= 0) {
    const y = year || (month < m0 ? y0 + 1 : y0);
    return plan("range", mk(y, month, 1), mk(y, month + 1, 0));
  }
  if (vocab.thisWeek(q)) return plan("range", today, today + 6);
  if (vocab.thisMonth(q)) return plan("range", mk(y0, m0, 1), mk(y0, m0 + 1, 0));
  if (vocab.today(q)) return plan("today", today, today);
  return plan("range", today, today + 30);
};

/**
 * What the calendar holds for a question.
 * rows: [{ day, c, what: { kind: "begins" | "round" | "last" | "running", n?, until? } }], by day.
 * count: how many campaigns are on in those dates; begin / end: how many rounds begin / end.
 * next: for "next", the first round to begin. orgs: for "who", [{ key, n }] most campaigns first.
 */
export const answerQuestion = (plan, campaigns) => {
  const pool = campaigns.filter((c) => (!plan.place || c.countryKey === plan.place) && (!plan.disease || c.disease === plan.disease));
  const base = { ...plan, rows: [], count: 0, begin: 0, end: 0 };

  if (plan.mode === "next") {
    const first = pool
      .flatMap((c) => c.rounds.map((r) => ({ c, s: r.s })))
      .filter((x) => x.s >= plan.from)
      .sort((a, b) => a.s - b.s)[0];
    return first ? { ...base, next: first, count: 1, rows: [{ day: first.s, c: first.c, what: { kind: "begins" } }] } : base;
  }

  if (plan.mode === "who") {
    const by = new Map();
    pool.filter((c) => span(c).e >= plan.from).forEach((c) => by.set(orgKey(c), (by.get(orgKey(c)) || 0) + 1));
    const orgs = [...by].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
    return { ...base, orgs, count: orgs.reduce((sum, o) => sum + o.n, 0) };
  }

  const rows = [];
  const on = new Set();
  let begin = 0;
  let end = 0;
  pool.forEach((c) =>
    c.rounds.forEach((r, i) => {
      if (r.e < plan.from || r.s > plan.to) return;
      on.add(c.id);
      if (r.s >= plan.from) {
        begin += 1;
        rows.push({ day: r.s, c, what: c.rounds.length > 1 ? { kind: "round", n: i + 1, until: r.e } : { kind: "begins" } });
      }
      if (r.e <= plan.to && r.e !== r.s) {
        end += 1;
        rows.push({ day: r.e, c, what: { kind: "last" } });
      }
      if (r.s < plan.from && r.e > plan.to) rows.push({ day: plan.from, c, what: { kind: "running", until: r.e } });
    })
  );
  rows.sort((a, b) => a.day - b.day);
  return { ...base, rows, count: on.size, begin, end };
};
