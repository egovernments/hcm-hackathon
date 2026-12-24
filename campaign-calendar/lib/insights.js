// What earlier campaigns teach the next ones. Fixed rules, no AI. An organisation sees its own results and coordinators see all.
// Another verified organisation sees a lesson in words, and only if its owner shares it. Exact numbers stay with the owner.
// Everyone else sees only sums without names, and only where enough organisations are in them to hide each one.
export const WEAK = 80; // below this share of the target, the next campaign there gets a reminder
const ENOUGH = 3;
/** What can go wrong, and what to do about it next time. */
export const CAUSES = [
  ["none", "Nothing major", ""],
  ["transport", "Transport", "Arrange transport before the campaign starts."],
  ["supplies", "Supplies late or short", "Order earlier, and check the stock in the district a week before."],
  ["workers", "Too few health workers", "Train more people, or share a team with another campaign."],
  ["away", "Families were away", "Choose dates outside the farming season, or add an evening visit."],
  ["remote", "Places hard to reach", "Plan extra days for these places."],
  ["missed", "Some groups were missed", "Add a second way to reach them, for example a post at the market."],
  ["refused", "Families refused", "Talk to community leaders before the first day."],
  ["weather", "Weather", "Choose drier dates, or keep spare days."],
  ["other", "Something else", "Read the note before you plan."],
];
const TIPS = new Map(CAUSES.map(([code, label, tip]) => [code, { label, tip }]));
export const causeLabel = (code) => (code && code !== "none" ? TIPS.get(code)?.label : null) || null;
export const tipFor = (code) => TIPS.get(code)?.tip || "";
const percent = (r) => Math.round((100 * r.reached) / r.target);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/** How it went, in words. Others see this instead of the numbers. */
export const levelOf = (r) => (percent(r) >= WEAK ? "good" : percent(r) >= 60 ? "some" : "many");
export const PRIVATE = 0, SHARED = 1, NAMED = 2;

/** One result as its owner and coordinators see it. */
export const resultView = (r) => ({ key: r.key, worked: r.worked, missed: r.missed, shared: r.shared, category: r.category, district: r.district, start: r.start, end: r.end, target: r.target, reached: r.reached, percent: percent(r), cause: causeLabel(r.cause), note: r.note, sample: Boolean(r.sample) });

/** For a campaign still to come: where its organisation did badly last time with the same type, and what would help. Only the latest result in a district counts. */
export const lessonsFor = (c, results) => c.districts.flatMap((district) => {
  const last = results.filter((r) => r.org_id === c.orgId && r.district === district && same(r.category, c.category) && r.end < c.start && r.campaign_id !== c.id).sort((a, b) => b.end.localeCompare(a.end))[0];
  return last && percent(last) < WEAK ? [{ ...resultView(last), tip: TIPS.get(last.cause)?.tip || "" }] : [];
});

/** The same result for another organisation: the month instead of the days, words instead of numbers, and the name only if the owner agreed. */
export const lessonView = (r) => ({ key: r.key, category: r.category, district: r.district, month: r.end.slice(0, 7), level: levelOf(r), cause: causeLabel(r.cause), tip: TIPS.get(r.cause)?.tip || "", note: r.note, worked: r.worked, missed: r.missed, org: r.shared === NAMED ? r.org : null, sample: Boolean(r.sample) });

/** The campaign that will cover a missed place, as long as that promise still holds: not cancelled, same type, same district, later. */
export const coverOf = (r, campaigns) => { const c = r.covered_by && campaigns.find((x) => x.id === r.covered_by); return c && fitsGap(r, c) ? c : null; };
export const fitsGap = (r, c) => c.status !== "cancelled" && c.districts.includes(r.district) && same(c.category, r.category) && c.start > r.end;

/** Missed places that nobody has reached since, newest first. `isOwn` tells whose result it is. */
export const gapsOf = (results, campaigns, isOwn) => results.filter((r) => r.missed && !r.closed).sort((a, b) => b.end.localeCompare(a.end)).map((r) => {
  const c = coverOf(r, campaigns);
  return { key: r.key, category: r.category, district: r.district, month: r.end.slice(0, 7), end: r.end.slice(0, 7), missed: r.missed, cause: causeLabel(r.cause), org: isOwn(r) || r.shared === NAMED ? r.org : null, mine: isOwn(r), private: r.shared === PRIVATE, sample: Boolean(r.sample), cover: c ? { id: c.id, name: c.name, org: c.org, start: c.start, end: c.end } : null };
});

/** Sums by type, by district and by cause, weakest first. With `isOpen` (for coordinators) no sum is held back. */
export const totalsOf = (results, isOpen = false) => {
  const allows = (list) => isOpen || new Set(list.map((r) => r.org_id)).size >= ENOUGH;
  const by = (key) => [...Map.groupBy(results, key)].filter(([, list]) => allows(list)).map(([name, list]) => {
    const target = list.reduce((n, r) => n + r.target, 0), reached = list.reduce((n, r) => n + r.reached, 0);
    return { key: name, target, reached, percent: percent({ target, reached }), results: list.length };
  }).sort((a, b) => a.percent - b.percent || a.key.localeCompare(b.key));
  const causes = allows(results) ? [...Map.groupBy(results.filter((r) => causeLabel(r.cause)), (r) => r.cause)].map(([code, list]) => ({ ...TIPS.get(code), n: list.length })).sort((a, b) => b.n - a.n) : [];
  return { types: by((r) => r.category), districts: by((r) => r.district), causes };
};

const words = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
/** Reads the short form that an owner fills in when a campaign has finished. Throws a message for the person. */
export const readResults = (body, c) => {
  const rows = (Array.isArray(body.rows) ? body.rows : []).map((r) => ({ district: String(r?.district ?? ""), target: Number(r?.target), reached: Number(r?.reached), missed: words(r?.missed) }));
  if (!rows.length) throw new Error("Fill in at least one district");
  if (new Set(rows.map((r) => r.district)).size !== rows.length || rows.some((r) => !c.districts.includes(r.district))) throw new Error("Choose districts of this campaign, each once");
  if (rows.some((r) => !Number.isInteger(r.target) || r.target < 1 || r.target > 1e9)) throw new Error("Enter how many you planned to reach, as a whole number above 0");
  if (rows.some((r) => !Number.isInteger(r.reached) || r.reached < 0 || r.reached > r.target * 10)) throw new Error("Check how many were reached. It must be a whole number, and it looks too high if it is more than ten times the target");
  if (!TIPS.has(body.cause)) throw new Error("Choose what made it difficult");
  return { rows, cause: body.cause, note: words(body.note), worked: words(body.worked), shared: [SHARED, NAMED].includes(body.shared) ? body.shared : PRIVATE, covered: (Array.isArray(body.covered) ? body.covered : []).map(String) };
};
