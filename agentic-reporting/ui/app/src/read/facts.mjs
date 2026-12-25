// Turns the campaign's counts and issue log into plain sentences. Fixed rules only: no AI, no network, no HTML, so tests run it as it is.
// One place in the code decides what a share of the target is, which status it gets, and which place to look at first.

import { percent } from "../../../../app/catalogue/figures.mjs";
import { placeState, together } from "../../../../app/catalogue/place-state.mjs";

import { REASONS } from "../frame/words.mjs"; // one set of names for the pages and the app
import { rangeText } from "../../../../services/share/ranges.mjs"; // the same dates as the messages about a report
export { REASONS };
export const LEVEL = { all: "Whole campaign", state: "State", lga: "District", ward: "Ward", facility: "Health facility" };
export const WORD = { all: ["area", "areas"], state: ["state", "states"], lga: ["district", "districts"], ward: ["ward", "wards"], facility: ["health facility", "health facilities"] };
export const STATUS = { LOW: "Low", MODERATE: "Moderate", HIGH: "High", "NO TARGET": "No target", "LOW ACTIVITY": "Low activity", "NOT REPORTED": "Not reported" };
export const NEXT = { all: "state", state: "lga", lga: "ward", ward: "facility" };
const SMALLEST = 10; // a partner never sees a count of people from 1 to 9

/** What each type of campaign counts. */
export const KINDS = {
  SMC: { type: "Malaria medicine", name: "Target achievement", target: "target", done: "treated", share: "target_achievement", outside: "treated_without_target", unseen: "target_without_records", cycles: [1, 2, 3], unit: "treatments", still: "still to treat", none: "no treatment",
    how: "Target achievement = visits marked treated ÷ target, for all three cycles added together. A place with no visit records in our data shows “No records”. A child treated in every cycle counts three times, in both numbers." },
  ITN: { type: "Bed nets", name: "Net coverage", target: "target_nets", done: "nets_distributed", share: "net_coverage", outside: "nets_without_target", unseen: "target_nets_without_records", cycles: [], unit: "nets", still: "still to give out", none: "no nets",
    how: "Net coverage = nets given out ÷ nets planned. A place with no visit records in our data shows “No records”." },
};

// What to consider next, and which role usually can. A theme that is not here still shows, in the issue log's own words.
const ORDERED = Object.keys(REASONS);
const STEP = {
  "Out of stock": ["Was too little planned, or did it arrive late? Compare the plan with the stock card.", "District stores"],
  "Not reported": ["Find the phones and sync them. This may be missing data, not missing work.", "Supervisor"],
  "Not syncing": ["Sync the silent phones first. The real figure may be higher.", "Supervisor"],
  "Falling coverage": ["What changed after cycle 1: teams, stock, or willingness?", "District team"],
  "Low coverage": ["What stopped the teams? Ask them before planning more days.", "Supervisor"],
  "Households missed": ["Were these homes on the route plan? Check it against the household list.", "Supervisor"],
  "Refusals": ["Was the community told before the visit? Speak to local leaders first.", "Supervisor"],
  "Visits without success": ["See which reason leads, then fix that one.", "Supervisor"],
  "No target": ["Set a target, or this place cannot be judged.", "State team"],
  "Over 100% of target": ["Check the target: it may be too low, or people were counted twice.", "State team"],
  "Duplicate records": ["Check who entered the same children twice.", "District team"],
  "Stock does not add up": ["Count again and compare with the delivery notes.", "District stores"],
  "Net codes not scanned": ["Check the scanner, and show the team how to scan.", "Supervisor"],
  "Records worth checking": ["Ask how the records were made: at each home, or from paper later?", "Supervisor"],
  "Low activity": ["Too few records to judge. Did work happen?", "Supervisor"],
};
// What was found, in words, for someone who may not see the figure behind it.
const BARE = { "Out of stock": "Stock ran out", "Low coverage": "Reached well under its target", "Falling coverage": "Reached fewer people in each cycle than in the first", "Households missed": "More households were missed than elsewhere", "Refusals": "More visits were refused than elsewhere", "Visits without success": "More visits than elsewhere ended without treatment", "Not syncing": "Some phones never synced, or stopped, so visits are missing here", "Over 100% of target": "Reached more than its target", "Duplicate records": "Some records were entered twice", "Stock does not add up": "The stock counted is not the stock expected", "Net codes not scanned": "Many nets had their code typed by hand, or no code", "Records worth checking": "Some records look unusual. A reason to ask, not proof of a mistake", "Low activity": "Very few records arrived" };
// Causes before symptoms. A symptom is dropped when a listed cause already explains it.
const ORDER = ["Out of stock", "Not reported", "Not syncing", "Stock does not add up", "Households missed", "Refusals", "Visits without success", "Falling coverage", "Low coverage", "No target", "Over 100% of target", "Net codes not scanned", "Duplicate records", "Records worth checking", "Low activity"], SAID = { "Visits without success": ["Out of stock", "Refusals"], "Low coverage": ["Falling coverage"] };

export const n = (x) => Math.round(x).toLocaleString("en-GB");
export const band = (share) => share === null ? "NO TARGET" : share < .7 ? "LOW" : share < .95 ? "MODERATE" : "HIGH";
/** A share of the target, written the one way the pack says: one decimal, never on the other side of a limit. */
export const pct = (x) => percent(x, "no target");
const lower = (s) => /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;

/** `data` is what server/read.mjs keeps: { campaign, type, from, upTo, places, issues }, and for part of a campaign `scoped`, with `unchecked` when the issue log can't be cut to it. `whole`: this person sees the whole campaign, so notes may compare with it.
    Newer data says for each place how many were reached where there is no target (`outside`) and how much target has no records (`unseen`). Older copies don't, and still read. */
export function makeFacts(data, { partner = false, whole: everything = false } = {}) {
  // Figures for some dates only, or with a filter, are never set side by side by cycle.
  const kind = KINDS[data.type]; if (!kind) throw new Error("This type of campaign is not known here."); // never read as another type's figures
  const K = data.scoped ? { ...kind, cycles: [], how: kind.how.replace(/, for all three cycles.*$/s, ', both only for the dates and filters of this report. A place with no visit records in our data shows “No records”.').replace(/planned\./, 'planned, both only for the dates and filters of this report.') } : kind, COUNTS = Object.keys(data.places[0] ?? {}).filter((k) => !["name", "level", "path", "parent"].includes(k) && !/^share(_cycle_\d+)?$/.test(k));
  const root = { name: "All areas", level: "all", path: "", parent: null };
  for (const c of COUNTS) root[c] = data.places.filter((p) => p.level === "state").reduce((a, p) => a === null || p[c] === null ? null : a + p[c], 0);
  Object.assign(root, data.total); // the shares of everything together, as the data service gives them
  // `about`: the report picked several places by name. The place that holds them has only their counts here, so it goes by their names.
  if (data.about) data = { ...data, places: data.places.map((p) => p.path === data.about.path ? { ...p, name: data.about.name, many: data.about.many } : p) };
  if (data.about?.path === "") Object.assign(root, { name: data.about.name, many: data.about.many, picked: true });
  const byPath = new Map([["", root], ...data.places.map((p) => [p.path, p])]);
  const inside = (path, p) => p === "" || path === p || path.startsWith(p + "/");
  const deepest = partner ? ["all", "state", "lga"] : ["all", "state", "lga", "ward", "facility"];
  const get = (path) => { const p = byPath.get(path); return p && deepest.includes(p.level) ? p : undefined; };
  const kids = (p) => deepest.includes(NEXT[p.level]) ? data.places.filter((k) => k.parent === p.path) : [];

  // People reached where no target was set would make the share look better than it is, so they stay out of it, and the page says so.
  const without = new Map();
  const noTarget = (p) => { if (!without.has(p.path)) without.set(p.path, data.places.filter((f) => f.level === "facility" && inside(f.path, p.path) && (f.outside === undefined ? !f.target && f.records : f.outside > 0))); return without.get(p.path); };
  /** Reached there, in one cycle or in all. A place can lack a target in one cycle only, so it goes cycle by cycle where the data allows. */
  const outside = (p, cycle) => cycle ? p["inside_cycle_" + cycle] !== undefined ? p["treated_cycle_" + cycle] - p["inside_cycle_" + cycle] : noTarget(p).reduce((a, f) => a + f["treated_cycle_" + cycle], 0) : p.outside ?? noTarget(p).reduce((a, f) => a + f.treated, 0);
  const unseen = (p) => ({ target: p.unseen ?? 0, places: !p.unseen ? [] : data.places.filter((f) => f.level === "facility" && inside(f.path, p.path) && f.unseen > 0) });
  /** The share is the data service's own figure for this place. `divide` is only for a place it has none for: see SHARES in server/read.mjs. Empty stays empty, except where a target is known and nothing arrived, in all or in this cycle. */
  const shareOf = (p, cycle, divide) => { const s = p[cycle ? "share_cycle_" + cycle : "share"]; return s === undefined ? divide() : s ?? (p[cycle ? "target_cycle_" + cycle : "target"] && (cycle ? p["treated_cycle_" + cycle] : p.records) === 0 ? 0 : null); };
  const counted = (p, cycle) => {
    const t = cycle ? "target_cycle_" + cycle : "target", d = cycle ? "treated_cycle_" + cycle : "treated";
    const done = p[d] - outside(p, cycle);
    return { done, target: p[t], share: shareOf(p, cycle, () => (p[t] ? done / p[t] : null)), short: p[t] ? p[t] - done : 0 };
  };
  const status = (p) => !p.records ? "NOT REPORTED" : p.records < SMALLEST ? "LOW ACTIVITY" : band(counted(p).share);
  const where = (p) => p.level === "all" && !p.picked ? "The campaign" : p.name;
  /** Another place than the one a message named first, or "". A message about certain dates names a state where the page names a district: two levels are no change. */
  const otherFirst = (p, area) => { const a = look(p).top[0]?.place, b = area && get(area); return b && a?.path !== b.path && (!a || a.level === b.level) ? `${b.name} was first to look at then${a ? `; now it is ${a.name}` : ""}.` : ""; };
  // A share for some of the days must not read like the whole campaign's.
  const when = data.scoped && data.from && data.upTo ? ` ${data.from === data.upTo ? "on" : "from"} ${rangeText({ from: data.from, to: data.upTo })}` : "";
  const answer = (p) => { const c = counted(p);
    if (!p.records) return `Nothing has arrived from ${p.name}. That does not mean zero.`;
    return c.share === null ? `${n(p.treated)} ${K.unit} were given in ${p.name}${when}. No target was set, so we can't say if that is enough.` : `${where(p)} reached ${pct(c.share)} of ${p.many ? "their" : "its"} target${when}.`; };
  /** A count that was held back is not 0: that cycle has no share, and nothing is said about the change. */
  const shares = (p) => K.cycles.map((c) => [p["treated_cycle_" + c], p["target_cycle_" + c]].includes(null) ? null : counted(p, c).share);
  /** The cycles with a target in which not one treatment has come in, after or before cycles that had some. No records is not 0%: the work may not have started, or its records are missing. */
  const missing = (p) => { const s = shares(p); return s.some((x) => x > 0) ? s.flatMap((x, i) => (x === 0 ? [i + 1] : [])) : []; };
  /** "no records" only where the log says that every clinic here with a target sent nothing in that cycle. Else visits without a treatment may have come in. */
  const nothing = (p, c) => { const l = data.places.filter((x) => x.level === "facility" && inside(x.path, p.path) && x["target_cycle_" + c]); return l.length > 0 && l.every((x) => (data.issues ?? []).some((i) => i.issue_theme === "Not reported" && i.cycle === "Cycle " + c && pathOf(i) === x.path)); };
  const noneIn = (p, l = missing(p)) => `no ${l.every((c) => nothing(p, c)) ? "records" : K.unit + " recorded"} in cycle ${l.join(" or ")}`;
  /** Clinics inside `p` that sent nothing in the last cycle, when that alone moves its share by 5 points or more: the change is then said with its reason. */
  function because(p) {
    const c = K.cycles.at(-1), l = p.level === "facility" ? [] : data.places.filter((x) => x.level === "facility" && inside(x.path, p.path) && missing(x).includes(c) && nothing(x, c)); if (!l.length) return "";
    const all = counted(p, c), target = all.target - l.reduce((a, x) => a + x["target_cycle_" + c], 0); if (target <= 0 || all.done / target - all.share < .05) return "";
    return `, where ${l.length === 1 ? l[0].name : `${l.length} health facilities`} sent no records`;
  }
  const trend = (p) => { const s = shares(p); if (!s.length || !p.records || s.some((x) => x === null)) return ""; const none = missing(p), it = p.many ? "Together they" : "It";
    if (none.length) { const c = s.map((x, i) => i + 1).filter((x) => !none.includes(x)), [a, z] = [c[0], c.at(-1)]; return none.includes(s.length) || a === z ? `${it} reached ${pct(s[a - 1])} in cycle ${a}; ${noneIn(p)}.` : `${it} had ${pct(s[a - 1])} in cycle ${a} and ${pct(s[z - 1])} in cycle ${z}; ${noneIn(p)}.`; }
    const d = s.at(-1) - s[0]; return Math.abs(d) < .03 ? `${p.many ? "They" : "It"} stayed about the same in all three cycles.` : `${p.many ? "Together they" : "It"} ${d < 0 ? "fell" : "rose"} from ${pct(s[0])} in cycle 1 to ${pct(s.at(-1))} in cycle ${s.length}${because(p)}.`; };
  /** Says where the change came, not just that there was one. */
  const cycleLine = (p) => { const [a, b, c] = shares(p); if (a === null || b === null || c === null) return "Cycle by cycle"; if (missing(p).length) return noneIn(p).replace(/^n/, "N"); if (Math.abs(c - a) < .03) return "All three cycles were about the same";
    const w = c < a ? "fall" : "rise", d = (b - a) / (c - a); return d < .35 ? `Most of the ${w} came in cycle 3` : d > .65 ? `Most of the ${w} came in cycle 2` : `The ${w} was steady, cycle by cycle`; };
  /** The data service's own counts: everybody who was not treated, also at places with no target, as on Home and in the files. Only the share leaves those places out. */
  const reasons = (p) => {
    const l = Object.entries(REASONS).map(([k, label]) => ({ key: k, label, count: p[k] ?? 0, held: p[k] === null })).filter((r) => r.count || r.held).sort((a, b) => b.count - a.count), died = p.died ?? 0, total = l.reduce((a, r) => a + r.count, 0) + died; // deaths are in the total, and never in a list of reasons
    // One hidden small count could be worked out from the rest and the total, so the total goes too.
    const hide = partner && (p.died === null || l.some((r) => r.count < SMALLEST) || (died > 0 && died < SMALLEST));
    return { total: hide ? null : total, list: l.map((r) => ({ ...r, small: partner && (r.held || r.count < SMALLEST), share: hide ? null : r.count / total })).sort((a, b) => a.small - b.small || (a.small ? ORDERED.indexOf(a.key) - ORDERED.indexOf(b.key) : 0)) }; }; // held back: last, in the catalogue's order, so the place says nothing about the size

  const pathOf = (i) => [i.state, i.lga, i.ward, i.facility].filter(Boolean).join("/");
  /** The log stores a share of the target as whole percent. Here it is written as everywhere else, from the figures of this page, but only where they are plainly the same share. */
  const exact = (i, said, cycle) => { const p = get(pathOf(i)), k = +(/\d/.exec(cycle ?? "")?.[0] ?? 0), x = p && (k ? shares(p)[k - 1] : counted(p).share); return typeof x === "number" && Math.abs(x * 100 - said) <= .51 ? pct(x) : `${said}%`; };
  function say(i) {
    const f = String((everything ? i.issue_finding : i.issue_finding_own) || (i.issue_finding ?? "").replace(/; campaign: \d+(?:\.\d+)?%/, "")), c = /^Cycle/.test(i.cycle) ? " in " + i.cycle.toLowerCase() : "", s = f.match(/^(\d+(?:\.\d+)?)% \((\d+) of (\d+)\)(?:; campaign: (\d+(?:\.\d+)?)%)?/), num = +(f.match(/\d+/)?.[0] ?? NaN), cover = f.match(/(\d+(?:\.\d+)?)% of target/)?.[1];
    if (!f && BARE[i.issue_theme]) return BARE[i.issue_theme] + c + ".";
    const base = s && `${s[1]}% (${n(+s[2])} of ${n(+s[3])})${s[4] ? `, against ${s[4]}% in the whole campaign` : ""}`;
    const own = () => `${i.issue_theme}: ${lower(f)}${/[.!?]$/.test(f) ? "" : "."}`;
    switch (i.issue_theme) {
      case "Out of stock": { const age = f.match(/\((\d+)-(\d+) months/), d = f.match(/of (\d+)/)?.[1]; return age && d ? `Medicine for ages ${age[1]} to ${age[2]} months ran out: none left at the end of ${d} days${c}.` : own(); }
      case "Low coverage": return cover ? `Reached ${exact(i, cover, i.cycle)} of its target${c}.` : own();
      case "Over 100% of target": return cover ? `Reached ${exact(i, cover, i.cycle)} of its target${c}.` : own();
      case "Falling coverage": return /^From/.test(f) ? `Fell ${f.replace(/^From/, "from").replace("of target", "of its target").replace(/(\d+(?:\.\d+)?)%((?: of its target)? in (cycle \d))/g, (_, x, rest, k) => exact(i, x, k) + rest)}.` : own();
      case "Households missed": return base ? `Households never visited: ${base}.` : own();
      case "Refusals": return base ? `Visits refused: ${base}.` : own();
      case "Visits without success": return base ? `Visits that ended without treatment: ${base}.` : own();
      case "Not syncing": return num ? `${num === 1 ? "1 distributor's phone" : `${num} distributors' phones`} never synced, or stopped,${c}. Their visits are missing here.` : own();
      case "Records worth checking": { const [what, who] = f.split(":"), k = who?.match(/\d+/)?.[0]; return k ? `Some records${c} look unusual (${lower(what)}), from ${k} distributor${k === "1" ? "" : "s"}. A reason to ask, not proof of a mistake.` : own(); }
      case "No target": return `${kind === KINDS.SMC ? "Treated children" : "Gave out nets"}, but no target was set.`;
      case "Not reported": return `Nothing arrived${c}. This does not mean zero.`;
      case "Duplicate records": { const d = /(\d{4}-\d\d-\d\d)/.exec(f)?.[1]; return num ? `${n(num)} duplicate records on ${d ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(d)) : "one day"}${c}.` : own(); }
      case "Stock does not add up": { const m = f.match(/(\d+) expected, (\d+) counted/); return m ? `${n(+m[1])} ${K.unit} should be left in the store, but ${n(+m[2])} were counted.` : own(); }
      case "Net codes not scanned": { const m = f.match(/(\d+) of (\d+)/); return m ? `${n(+m[1])} of ${n(+m[2])} nets had their code typed by hand, or no code.` : own(); }
      default: return own(); }
  }
  const themes = [...ORDER, ...new Set((data.issues ?? []).map((i) => i.issue_theme).filter((t) => !STEP[t]))];
  /** Where every community of a clinic that sent nothing has not started or was postponed, "find the phones" would contradict that: say how many of each instead. */
  const START = ["Ask if the work has started here. If it has, sync the phones: one that never synced looks the same.", "Supervisor"];
  function notStarted(i) {
    const c = i.facility && i.cycle === data.quiet?.cycle && get(pathOf(i)); if (!c) return null;
    const l = quiet(c).map((x) => placeState(x, data.upTo)); if (l.length < 5 || !l.every((s) => ["waiting", "postponed", "later"].includes(s.state)) || l.some((s) => few(c, s.state))) return null;
    return `Nothing arrived in ${i.cycle.toLowerCase()}. ${each(l).join(" ")}`;
  }
  /** Nothing arrived from this clinic in the last cycle, and every community of it was postponed or has nobody signed in. */
  const unstarted = (k) => { const c = +(/\d+$/.exec(data.quiet?.cycle ?? "")?.[0] ?? 0), l = k.level === "facility" && missing(k).includes(c) ? quiet(k).map((x) => placeState(x, data.upTo).state) : []; return l.length > 4 && l.every((s) => ["waiting", "postponed", "later"].includes(s) && !few(k, s)); };
  /** Each reason with the number of communities it is true of, so two reasons are never read as true of all of them. */
  const each = (l) => { const m = new Map(); for (const s of l) m.set(s.sentence, (m.get(s.sentence) ?? 0) + (s.many ?? 1)); return [...m].sort((a, b) => b[1] - a[1]).map(([t, k]) => `${n(k)} ${k === 1 ? "community" : "communities"}${t.startsWith("Postponed") ? " " : ": "}${lower(t)}`); };
  /** Everything found in one place, deeper places folded in: [{ theme, where, text, more }]. `own`: only what is said about the place itself. */
  function found(p, own = false) {
    if (partner) return [];
    const all = data.issues.filter((i) => own ? pathOf(i) === p.path : inside(pathOf(i), p.path)), out = [];
    for (const theme of themes) {
      const same = all.filter((i) => i.issue_theme === theme); if (!same.length || (SAID[theme] ?? []).some((x) => out.some((g) => g.theme === x))) continue;
      const i = same.at(-1), wait = ["Not reported", "Not syncing"].includes(theme) ? notStarted(i) : null; if (wait && out.some((g) => g.text === wait)) continue;
      out.push({ theme, where: pathOf(i) === p.path ? "" : i.issue_place, text: wait ?? say(i), more: new Set(same.map(pathOf)).size - 1, step: wait ? START : STEP[theme] ?? [String(i.issue_next_step ?? "Ask what happened.").replace(/([^.!?])$/, "$1."), "Supervisor"] });
    }
    return out;
  }
  /** Every line of the problem log inside `p`, in the same words as found(), under the place just below it (a district for the whole campaign). The places come in the order of look(). */
  function checks(p) {
    if (partner) return [];
    const depth = p.level === "all" ? 2 : p.path.split("/").length + 1, first = look(p).list.map((x) => x.place.path), rows = new Map();
    for (const i of data.issues) { const path = pathOf(i); if (inside(path, p.path)) rows.set(i.issue_theme + "|" + path, { i, path }); } // the last cycle that has it
    const groups = new Map(); for (const { i, path } of rows.values()) { const g = path.split("/").slice(0, depth).join("/"); if (!groups.has(g)) groups.set(g, []); const wait = ["Not reported", "Not syncing"].includes(i.issue_theme) ? notStarted(i) : null, step = wait ? START : STEP[i.issue_theme] ?? [String(i.issue_next_step ?? "Ask what happened."), "Supervisor"]; if (wait && groups.get(g).some((x) => x.path === path && x.text === wait)) continue; groups.get(g).push({ theme: i.issue_theme, path, name: i.issue_place, text: wait ?? say(i), who: step[1], step: step[0] }); }
    const at = (g) => { const k = first.indexOf(g); return k < 0 ? 999 : k; };
    return [...groups].sort((a, b) => at(a[0]) - at(b[0]) || a[0].localeCompare(b[0])).map(([path, items]) => ({ place: get(path), path, items: items.sort((a, b) => themes.indexOf(a.theme) - themes.indexOf(b.theme) || a.name.localeCompare(b.name)) }));
  }
  /** Fell by 5 points or more from the first cycle to the last, with records in all of them. */
  const fell = (p) => { const s = shares(p); return s.length > 1 && s.every((x) => x !== null) && !missing(p).length && s[0] - s.at(-1) >= .05; };
  /** Only a place that is neither Low, silent nor falling may read "nothing stands out". */
  const calm = (p) => !["LOW", "NOT REPORTED", "LOW ACTIVITY"].includes(status(p)) && !fell(p);
  /** A finding about the area around a place, said as that. */
  const around = (a, f) => { const m = /^(Households never visited|Visits refused|Visits that ended without treatment): (\d+%) \(([^)]*)\)(.*)\.$/.exec(f.text), what = m && { H: "of households were never visited", r: "of visits were refused", t: "of visits ended without treatment" }[m[1][0] === "H" ? "H" : /refused/.test(m[1]) ? "r" : "t"]; return { ...f, where: "", text: m ? `In ${a.name}, ${m[2]} ${what} (${m[3]})${m[4]}.` : `In ${a.name}: ${lower(f.text)}`, more: 0 }; };
  /** What is known about one place: its own findings; where it is Low or fell and the log says nothing, what is missing and what the log says about the area around it. */
  function known(p, own = false) {
    if (partner || data.unchecked) return []; const l = found(p, own); if (l.length || calm(p) || !p.records) return l.slice(0, 3);
    const c = counted(p), up = []; for (let q = p; q?.parent != null && q.path;) { q = get(q.parent); if (q && q.path) up.push(...found(q, true).filter((f) => !["Low coverage", "Falling coverage", "Not reported"].includes(f.theme)).map((f) => around(q, f))); }
    const s = shares(p), first = { theme: fell(p) ? "Falling coverage" : "Low coverage", where: "", more: 0, text: [c.short > 0 ? `${n(c.short)} ${K.still}.` : "", fell(p) ? `The share fell from ${pct(s[0])} to ${pct(s.at(-1))} over the cycles.` : "", "The problem log gives no reason for this place."].filter(Boolean).join(" "), step: STEP[fell(p) ? "Falling coverage" : "Low coverage"] };
    return [first, ...up].slice(0, 3);
  }
  /** Why a place with no records shows none, as far as the data can tell. The words are the catalogue's, shared by the page, files and messages. */
  const quiet = (p) => partner ? [] : (data.quiet?.of ?? []).filter((x) => !p.path || x.path === p.path || x.path.startsWith(p.path + "/"));
  const count = (p, state) => quiet(p).filter((x) => placeState(x, data.upTo).state === state).length;
  /** Most communities have one person, so where fewer than 5 sent nothing, or share a reason about signing in, no number and no reason is given. */
  const SOFT = "Some communities here sent no records.", few = (p, state) => quiet(p).length < 5 || (!["postponed", "later"].includes(state) && count(p, state) < 5);
  const silent = (p) => { if (p.records) return null; if (partner) return { state: "none", label: "No records", sentence: "No records." }; if (!quiet(p).length) return placeState({ records: 0 }, data.upTo); const s = placeState(together(quiet(p)), data.upTo); return few(p, s.state) ? { state: s.state, label: "No records", sentence: SOFT } : s; };
  /** The clinics in `p` whose communities sent nothing in the last cycle, and the reasons, each at the smallest area where it points at nobody. */
  function quietList(p) {
    const list = quiet(p), clinics = new Map(), areas = new Map(); for (const x of list) { const s = placeState(x, data.upTo), k = x.path; if (!clinics.has(k)) clinics.set(k, new Map()); const m = clinics.get(k); m.set(s.state + s.sentence, { ...s, many: (m.get(s.state + s.sentence)?.many ?? 0) + 1 }); }
    let hidden = 0; const out = [...clinics].map(([path, m]) => { const c = get(path) ?? { path, name: path.split("/").at(-1) }, l = [...m.values()], all = l.reduce((a, x) => a + x.many, 0), soft = all < 5 || l.some((x) => few(c, x.state));
      if (soft) { hidden += all; for (const x of l) for (let up = c.parent; path !== p.path && up !== undefined && up !== null; up = get(up)?.parent) { const q = up ? get(up) : p; if (!q || (p.path && up !== p.path && !up.startsWith(p.path + "/"))) break; if (["postponed", "later"].includes(x.state) || count(q, x.state) >= 5) { areas.set(up + x.sentence, { name: q.name ?? "", level: q.level, state: x.state, sentence: x.sentence, many: quiet(q).filter((y) => placeState(y, data.upTo).sentence === x.sentence).length }); break; } if (!up) break; } }
      return { name: c.name, soft, many: all, reasons: soft ? [SOFT] : each(l), state: l.map((x) => x.state) }; });
    return { clinics: out.sort((a, b) => a.soft - b.soft || (a.soft ? 0 : b.many - a.many) || a.name.localeCompare(b.name)), areas: [...areas.values()], all: list.length < 5 || (hidden > 0 && hidden < 5) ? null : list.length };
  }
  /** The rule, in one place, for the page, files and messages: first the places that sent no records, then those with the most people still to reach.
      Places at 95% or more come last, and only when a check found something. The whole campaign looks at districts, because a state is too big to act on. */
  function look(p) {
    const level = p.level === "all" ? "lga" : NEXT[p.level], pool = partner || !level ? [] : p.level === "all" ? data.places.filter((k) => k.level === "lga") : kids(p);
    const gap = (place, c, none) => ({ theme: none ? "Not reported" : "Low coverage", where: "", text: none ? none.sentence : `${n(c.short)} ${K.still}.`, more: 0, step: STEP[none ? "Not reported" : "Low coverage"], plain: !none });
    const list = pool.map((place) => { const c = counted(place), none = silent(place), wait = ["later", "postponed"].includes(none?.state), hits = found(place), low = c.share !== null && c.share < .95; return { place, short: c.short, checked: hits.length > 0, rank: wait ? 2 : none ? 0 : low ? 1 : 2, found: wait ? hits : none && c.target && !hits.some((h) => h.theme === "Not reported" && !h.where) ? [gap(place, c, none), ...hits] : hits.length ? hits : low ? [gap(place, c)] : [] }; })
      .filter((x) => x.found.length).sort((a, b) => a.rank - b.rank || b.short - a.short || a.place.name.localeCompare(b.place.name));
    const top = list.slice(0, 3), w = WORD[level] ?? WORD.all, hit = list.filter((x) => x.checked).length;
    // The place with the lowest share is the one people expect to see first. If it isn't, say why.
    const lowest = pool.filter((k) => k.records && counted(k).share !== null).sort((a, b) => counted(a).share - counted(b).share)[0], i = list.findIndex((x) => x.place === lowest);
    const not = i > list.findIndex((x) => x.rank > 0) ? `${lowest.name} has the lowest share, ${pct(counted(lowest).share)}, but fewer ${K.still}: ${n(list[i].short)}.` : "";
    const rule = !list.length ? "" : `${data.unchecked || !hit ? "" : `The problem log has something about ${hit === pool.length && pool.length > 1 ? pool.length === 2 ? "both" : `all ${pool.length}` : `${hit} of ${pool.length}`} ${w[pool.length > 1 ? 1 : 0]}. `}${list.length === 1 ? "" : `First come ${w[1]} that sent no records, then those with the most ${K.still}. `}This is a place to start, not a judgement.`;
    return { list, top, rule, not, word: w, of: pool.length };
  }
  /** Three questions for the chat, made from what this page found. By rule, no AI. A place that sent nothing is asked about as that, never as "lowest". */
  function questions(p) {
    const q = [], near = kids(p), pool = (near.length < 2 && p.level === "all" ? data.places.filter((k) => k.level === "lga") : near).filter((k) => counted(k).target), none = pool.map((k) => [k, silent(k)]).find(([, s]) => s && !["later", "postponed"].includes(s.state)), seen = pool.filter((k) => k.records && counted(k).share !== null).sort((a, b) => counted(a).share - counted(b).share), s = shares(p);
    if (none && !partner) q.push(`Why has ${none[0].name} sent no records?`);
    if (seen.length > 1 && counted(seen[0]).share < .95 && pct(counted(seen[0]).share) !== pct(counted(seen[1]).share)) q.push(`Why is ${seen[0].name} lowest?`);
    if (s.length && !missing(p).length && s.every((x) => x !== null)) { const falls = s.slice(1).map((x, i) => [s[i] - x, i + 2]).sort((a, b) => b[0] - a[0])[0]; if (falls[0] >= .03) q.push(`Why did ${p.name && p.level !== "all" ? p.name : "the campaign"} fall in cycle ${falls[1]}?`); }
    const top = reasons(p).list[0]; if (top && !top.small) q.push(top.label === "Refused" ? "Where were most visits refused?" : `Where was “${top.label}” most common?`);
    return [...q, "What does this report show?", "What did we reach, and what is left?", "How is the share of the target worked out?"].slice(0, 3);
  }
  return { data, K, root, get, kids, counted, status, answer, trend, cycleLine, missing, unstarted, noneIn, shares, reasons, found, known, calm, checks, look, otherFirst, silent, quiet, quietList, few, questions, noTarget, outside, unseen, partner, whole: everything, places: () => data.places.filter((p) => deepest.includes(p.level)), places0: (level) => deepest.includes(level) ? data.places.filter((p) => p.level === level) : [] };
}
