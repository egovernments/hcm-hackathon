// What "Ask the calendar" can say about Insights and emergency alerts. Fixed rules, no AI.
// `learned` is already limited to what the person asking may see: lib/insights.js decides that, and app.js puts it together.
import { SOON } from "./emergency.js";
import { WEAK } from "./insights.js";
import { given, listed, plural } from "./ask-add.js";
import { addDays, readable, readableRange } from "./dates.js";

const NONE = { access: null, results: [], gaps: [], totals: { types: [], districts: [], causes: [] } };
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }), nameMonth = (month) => monthName.format(new Date(`${month}-01`));
const SIGN_IN = "Sign in to see this. It is shown to the organisation it is about, and to verified organisations when the owner shares it.";
const NOT_VERIFIED = "To see what other organisations share, yours must be verified by a coordinator first.";
const isWeak = (r) => (r.percent === null ? r.level !== "good" : r.percent < WEAK);
const inMonths = (c, month) => (!c.start || month >= c.start.slice(0, 7)) && (!c.end || month <= c.end.slice(0, 7));
const ofOrg = (c, x) => !c.organisation || [c.organisation].flat().includes(x.org);

export const alertsIn = (alerts = [], districts) => alerts.filter((e) => !districts || e.districts.some((d) => districts.includes(d)));
/** One sentence for whoever looks at dates in a district with an open alert. */
export const alertWarning = (alerts, districts, nameOf) => alertsIn(alerts, districts).map((e) => `Emergency alert: ${e.title} in ${listed(e.districts.filter((d) => districts.includes(d)).map(nameOf))}. Ask the coordinator before you plan there.`).join(" ");

/** How earlier campaigns went. Numbers only for the owner and coordinators, words for others, sums for a visitor. */
const runResults = (c, { learned = NONE, nameOf }, { title, isPlace, isType }) => {
  const districtsOf = (list) => [...new Set(list.map((r) => r.district))];
  if (!learned.access) {
    if (c.organisation) return { answer: { title, text: SIGN_IN, rows: [] }, keys: [] };
    const byDistrict = Boolean(c.district || c.state), sums = (byDistrict ? learned.totals.districts.filter((s) => isPlace(s.key)) : learned.totals.types.filter((s) => isType(s.key, c.category))).filter((s) => !c.weak || s.percent < WEAK);
    // Sums are by type or by district, not both, and over all time
    const isBoth = byDistrict && c.category, isTimed = c.start || c.end;
    if (!sums.length || isBoth || isTimed) return { answer: { title, text: SIGN_IN, rows: [] }, keys: [] };
    return { answer: { title, text: "All organisations together, weakest first. Sign in to see lessons from single campaigns.", rows: [], table: { columns: [byDistrict ? "district" : "campaign type", "reached", "results"], rows: sums.map((s) => ({ cells: [byDistrict ? nameOf(s.key) : s.key, `${s.percent}%`, s.results] })) } }, keys: byDistrict ? sums.map((s) => s.key) : [] };
  }
  const found = learned.results.filter((r) => isPlace(r.district) && isType(r.category, c.category) && ofOrg(c, r) && inMonths(c, r.month) && (!c.weak || isWeak(r))).sort((a, b) => (c.weak && a.percent !== null && b.percent !== null ? a.percent - b.percent : 0) || b.month.localeCompare(a.month) || a.district.localeCompare(b.district));
  const causes = [...Map.groupBy(found.filter((r) => r.cause), (r) => r.cause)].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])), top = causes.filter(([, l]) => l.length === causes[0][1].length).map(([cause]) => cause);
  const often = causes[0]?.[1].length > 1 ? ` Most often difficult: ${listed(top).toLowerCase()}.` : "";
  const text = [found.length ? `${plural(found.length, "result")}${c.weak ? " where people were missed" : ""}.${often}` : "Nothing found that you can see.", learned.access === "own" ? NOT_VERIFIED : ""].filter(Boolean).join(" ");
  const cards = found.map((r) => ({
    title: `${r.category}, ${nameOf(r.district)}`, about: [nameMonth(r.month), r.org || "Another organisation", r.percent !== null && `${r.percent}% reached`].filter(Boolean).join(" · "), level: r.level,
    lines: [["Difficult", [r.cause, r.note].filter(Boolean).join(": ")], ["Worked", r.worked], ["Next time", isWeak(r) && r.tip]].filter(([, v]) => v),
  }));
  return { answer: { title, text, rows: [], ...(cards.length ? { cards } : {}) }, keys: districtsOf(found) };
};

/** Places that an earlier campaign missed and nobody has reached since. `open` leaves out those that a campaign will cover. */
const runMissed = (c, { learned = NONE, nameOf }, { title, isPlace, isType }) => {
  if (!learned.access) return { answer: { title, text: SIGN_IN, rows: [] }, keys: [] };
  const every = learned.gaps.filter((g) => isPlace(g.district) && isType(g.category, c.category) && ofOrg(c, g) && inMonths(c, g.month)), found = c.open ? every.filter((g) => !g.cover) : every, waiting = every.filter((g) => !g.cover).length;
  const text = [!found.length ? (every.length ? "A campaign is planned for every one of these places." : "No missed places found that you can see.") : c.open ? `${plural(found.length, "place")} that nobody plans to cover yet.` : `${plural(found.length, "place")}. ${waiting ? `Nobody plans to cover ${waiting === found.length ? (waiting === 1 ? "it" : "them") : `${waiting} of them`} yet.` : "A campaign is planned for each."}`, learned.access === "own" ? NOT_VERIFIED : ""].filter(Boolean).join(" ");
  const cards = found.map((g) => given({
    id: g.cover?.id, title: g.missed, about: `${g.category}, ${nameOf(g.district)}, ${nameMonth(g.month)}`,
    lines: [["Reason", g.cause], ["Covered by", g.cover ? `${g.cover.name}, ${readableRange(g.cover.start, g.cover.end)}` : "Nobody yet"]].filter(([, v]) => v),
  }));
  return { answer: { title, text, rows: [], waiting, ...(cards.length ? { cards } : {}) }, keys: [...new Set(found.map((g) => g.district))] };
};

/** Open emergency alerts, and the campaigns that they may touch. */
const runAlerts = (c, { alerts = [], campaigns, today, nameOf }, { title, isPlace }) => {
  const found = alerts.filter((e) => e.districts.some(isPlace)), where = [...new Set(found.flatMap((e) => e.districts.filter(isPlace)))];
  const near = campaigns.filter((x) => x.status !== "cancelled" && x.end >= today && x.start <= addDays(today, SOON) && x.districts.some((d) => where.includes(d))).sort((a, b) => a.start.localeCompare(b.start));
  const told = found.map((e) => `${e.title} in ${listed(e.districts.filter(isPlace).map(nameOf))}, since ${readable(e.day)}${e.until ? `, shown until ${readable(e.until)}` : ""}.${e.message ? ` “${e.message}”` : ""}`).join(" ");
  return { answer: { title, text: !found.length ? "There is no open emergency alert." : `${told} ${near.length ? `${plural(near.length, "campaign")} running there or starting within ${SOON} days. Check whether the dates still work.` : `No campaign is running there or starts within ${SOON} days.`}`, rows: near.map((x) => ({ ids: [x.id] })) }, keys: where };
};

export const LEARNED = { results: runResults, missed: runMissed, emergencies: runAlerts };
export const LEARNED_TITLE = { results: "How earlier campaigns went", missed: "Places missed before", emergencies: "Emergency alerts" };

/** Puts own results and shared lessons into one shape. `own` are resultView rows with org and tip, `shared` are lessonView rows. */
export const joinResults = (own, shared, levelOf) => [
  ...own.map((r) => ({ category: r.category, district: r.district, month: r.end.slice(0, 7), org: r.org, percent: r.percent, target: r.target, reached: r.reached, level: levelOf(r), cause: r.cause, note: r.note, worked: r.worked, tip: r.tip })),
  ...shared.map((r) => ({ category: r.category, district: r.district, month: r.month, org: r.org, percent: null, target: null, reached: null, level: r.level, cause: r.cause, note: r.note, worked: r.worked, tip: r.tip })),
];
