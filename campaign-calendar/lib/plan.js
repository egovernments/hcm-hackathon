// The engine behind "Ask the calendar" and the MCP tool run_plan. A plan is a few steps, and each step is one
// building block: list, count, overlaps, free dates and so on. A step can use what an earlier step found.
// Whoever wrote the plan is not trusted: readPlan checks it, runPlan answers it with the calendar's own rules.
import { given, isIn, listed, plain, plural, readCategory, tidy } from "./ask-add.js";
import { CATEGORIES } from "./categories.js";
import { addDays, daysBetween, isDay, readable, readableRange } from "./dates.js";
import { gapBetween, overlapsWith, suggestClearDates } from "./overlaps.js";
import { LEARNED, LEARNED_TITLE, alertWarning } from "./learned.js";
import { nearestFree } from "./untangle.js";

export const MAX_CHECKS = 3, MAX_STEPS = 5; // answers shown, and steps in all
export const CHECKS = ["coming", "dates", "free", "overlaps", "count", "campaign", "sets", "fix", "calc", "results", "missed", "emergencies"];
export const CALCS = ["total_days", "average_days", "busy_days", "longest_gap"], SORTS = ["start", "end", "days", "name", "changed"];
export const MEASURES = ["campaigns", "overlaps", "clashes", "chances_to_combine"], STATUSES = ["planned", "confirmed", "completed", "cancelled"], SOURCES = ["hcm", "partner"], OPS = ["both", "either", "but_not"], PROGRESS = ["running", "not_confirmed"];
/** The same reading as the campaign windows: a campaign whose first day has passed runs only once its owner says so. */
export const progressOf = (c, today) => (["cancelled", "completed"].includes(c.status) || c.start > today || c.end < today ? null : c.status === "confirmed" ? "running" : "not_confirmed");
const PROGRESS_NAME = { running: "running now", not_confirmed: "start not confirmed" };
const ONLY = { clashes: "clash", chances_to_combine: "combine" };
const SOURCE_NAME = { hcm: "HCM campaigns", partner: "partner campaigns" };
const MEASURE_NAME = { campaigns: "Campaigns", overlaps: "Overlaps", clashes: "Clashes", chances_to_combine: "Chances to combine" };
export const measureName = (m) => MEASURE_NAME[m].toLowerCase();
const UNIT = { campaigns: ["campaign", "campaigns"], overlaps: ["overlap", "overlaps"], clashes: ["clash", "clashes"], chances_to_combine: ["chance to combine", "chances to combine"] };

export const list = (v) => (v === null || v === undefined ? [] : [v].flat());
/** One value stays plain, so that a simple question keeps a simple form. */
export const packed = (values) => { const all = [...new Set(list(values))]; return all.length > 1 ? all : all[0] ?? null; };
const all = (words) => new Intl.ListFormat("en-GB").format(words.length > 40 ? [...words.slice(0, 39), `${words.length - 39} more`] : words);
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export const nameMonth = (day) => monthName.format(new Date(day));
export const monthOf = (day) => { const start = `${day.slice(0, 7)}-01`; return { start, end: addDays(`${addDays(start, 31).slice(0, 7)}-01`, -1) }; };
export const nextMonth = (day) => monthOf(addDays(monthOf(day).end, 1));
const sourceOf = (c) => (c.source === "HCM" ? "hcm" : "partner");
/** The same reading as the Overlaps page: a recorded "needs a date change" makes it a clash. */
export const kindOf = (o) => (o.decision === "clash" ? "clash" : o.type);
const toMove = (o) => (o.waiting ? " Needs a date change, and the dates have not changed yet." : "");
const settledIn = (o, places) => o.decision === "dismissed" || (places.length ? o.districts.filter((d) => places.includes(d)).every((d) => o.joint.includes(d)) : o.settled);

/**
 * What campaigns can be grouped by, and what one step can hand to the next. To add a field, add a line here:
 * `fills` is the part of a later step it goes into.
 */
const FIELDS = {
  district: { names: ["district", "districts"], fills: "district", of: (c) => c.districts, label: (k, { nameOf }) => nameOf(k) },
  state: { names: ["state", "states"], fills: "state", of: (c, { stateOf }) => c.districts.map((d) => stateOf.get(d)).filter(Boolean) },
  organisation: { names: ["organisation", "organisations"], fills: "organisation", of: (c) => [c.org] },
  type: { names: ["campaign type", "campaign types"], fills: "category", of: (c) => [c.category] },
  month: { names: ["month", "months"], label: nameMonth },
  status: { names: ["status", "statuses"], fills: "status", of: (c) => [c.status] },
  source: { names: ["source", "sources"], fills: "source", of: (c) => [sourceOf(c)], label: (k) => ({ hcm: "HCM", partner: "Partners" })[k] },
};
export const GROUPS = Object.keys(FIELDS);
export const groupName = (field) => FIELDS[field].names[1];

/* ---------- reading ---------- */
export const unclear = (missing, said) => ({ kind: "unclear", ...given({ missing, said }) });
/** The full name of an organisation with campaigns here. Part of the name is enough when only one fits. */
const findOrg = (typed, orgs) => {
  const wanted = typed.toLowerCase(), near = orgs.filter((o) => wanted.length > 2 && (o.toLowerCase().includes(wanted) || wanted.includes(o.toLowerCase())));
  return orgs.find((o) => o.toLowerCase() === wanted) || (near.length === 1 ? near[0] : null);
};
/** What a step finds that a later one can use. */
const provides = (step, steps) => ({ results: "district", missed: "district", emergencies: "district", count: step.for_each, calc: step.for_each, free: "dates", coming: "campaigns", sets: step.check === "sets" ? provides(steps[step.a - 1], steps) : null })[step.check] || null;
const whole = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);

/** Returns a checked copy of one step, or {kind: "unclear"} naming what to ask back. */
const readStep = (c, { find, today, shown = [], districts = [], orgs = [], me = null }, before) => {
  if (!CHECKS.includes(c?.check)) return unclear("question");
  const isLearned = Object.hasOwn(LEARNED, c.check), isSearch = isLearned || ["coming", "overlaps", "count", "fix", "calc"].includes(c.check), isEarlier = (n) => whole(n, 1, before.length);
  const stateOf = (name) => districts.find((d) => d.state && d.state.toLowerCase() === tidy(name, 80).toLowerCase())?.state || null;
  if (c.check === "sets") {
    if (!OPS.includes(c.op) || !isEarlier(c.a) || !isEarlier(c.b) || c.a === c.b) return unclear("question");
    const kinds = [c.a, c.b].map((n) => provides(before[n - 1], before));
    return kinds[0] && kinds[0] === kinds[1] && kinds[0] !== "dates" ? { check: "sets", op: c.op, a: c.a, b: c.b } : unclear("question");
  }
  const places = [], states = list(c.state).map(stateOf).filter(Boolean);
  for (const name of list(c.district).slice(0, 200)) {
    const code = find(name);
    if (typeof code === "string") places.push(code);
    else if (isSearch && stateOf(name)) states.push(stateOf(name));
    else return unclear("district", tidy(name, 60)); // also when two states share the name
  }
  const use = [...new Set(list(c.use))];
  if (!use.every(isEarlier)) return unclear("question");
  const given_ = use.map((n) => provides(before[n - 1], before));
  if (given_.includes(null) || (isLearned && given_.some((k) => !["district", "state", "type", "organisation"].includes(k))) || (!isSearch && given_.some((k) => !["district", "state", "month", "dates"].includes(k)))) return unclear("question");
  const district = packed(places), hasPlace = district || given_.some((k) => ["district", "state"].includes(k)), hasDates = given_.some((k) => ["month", "dates"].includes(k));
  let ids = null;
  if (Array.isArray(c.ids) || Number.isInteger(c.item)) {
    ids = Array.isArray(c.ids) ? c.ids : shown[c.item - 1];
    if (!Array.isArray(ids) || !ids.length || ids.length > 2 || !ids.every((id) => typeof id === "string" && id.length <= 80)) return unclear("item");
  }
  let start = c.start || null, end = c.end || null;
  if ((start && !isDay(start)) || (end && !isDay(end))) return unclear("dates");
  const isPast = (isSearch && (c.include_past === true || isLearned)) || null;
  if (end && !start && !isPast) start = today;
  if (end && start && (end < start || daysBetween(start, end) > (isSearch ? 3660 : 730))) return unclear("dates");
  const category = packed(list(c.category).slice(0, 20).map(readCategory).filter(Boolean)), only = ["clash", "combine"].includes(c.only) ? c.only : null;
  const who = {};
  if (isSearch) for (const field of ["organisation", "with_organisation"]) {
    const found = [];
    for (const typed of list(c[field]).slice(0, 20).map((x) => tidy(x, 80)).filter(Boolean)) {
      const isMe = typed.toLowerCase() === "me", org = isMe ? me : findOrg(typed, orgs);
      if (!org) return isMe ? unclear("sign_in") : unclear("organisation", typed.slice(0, 60));
      found.push(org);
    }
    who[field] = packed(found);
  }
  const uses = use.length ? use : null, min = whole(c.min_days, 1, 730), max = whole(c.max_days, 1, 730);
  const which = { name: isSearch ? packed(list(c.name).slice(0, 5).map((x) => tidy(x, 120)).filter((x) => plain(x))) : null, include_past: isPast, state: packed(states), organisation: who.organisation, status: STATUSES.includes(c.status) ? c.status : null, source: SOURCES.includes(c.source) ? c.source : null, progress: PROGRESS.includes(c.progress) ? c.progress : null, min_days: min, max_days: max && (!min || max >= min) ? max : null, use: uses };
  const other = { with_organisation: who.with_organisation, with_category: packed(list(c.with_category).slice(0, 20).map(readCategory).filter(Boolean)), with_source: SOURCES.includes(c.with_source) ? c.with_source : null };
  switch (c.check) {
    case "results": case "missed": return given({ check: c.check, district, state: which.state, start, end, category, organisation: who.organisation, ...(c.check === "results" ? { weak: c.weak === true || null } : { open: c.open === true || null }), use: uses });
    case "emergencies": return given({ check: "emergencies", district, state: which.state, use: uses });
    case "coming": return given({ check: "coming", district, start, end, category, ...which, sort: SORTS.includes(c.sort) ? c.sort : null, order: SORTS.includes(c.sort) && c.order === "fewest" ? "fewest" : null, take: whole(c.take, 1, 50) });
    case "calc": {
      if (!CALCS.includes(c.calc)) return unclear("question");
      const by = GROUPS.includes(c.for_each) ? c.for_each : null;
      return given({ check: "calc", calc: c.calc, for_each: by, order: by && (c.order === "fewest" ? "fewest" : "most"), ...(by ? { take: whole(c.take, 1, 50), at_least: whole(c.at_least, 0, 10000), at_most: whole(c.at_most, 0, 10000) } : {}), district, start, end, category, ...which });
    }
    case "fix": return given({ check: "fix", district, start, end, category, ids, ...which, ...other });
    case "count": {
      const measure = MEASURES.includes(c.measure) ? c.measure : "campaigns", open = (measure !== "campaigns" && c.open === true) || null, pair = measure === "campaigns" ? {} : other;
      // Without groups the ordinary list answers it, and also shows which ones
      if (!GROUPS.includes(c.for_each)) return measure === "campaigns" ? given({ check: "coming", district, start, end, category, ...which }) : given({ check: "overlaps", district, start, end, category, only: ONLY[measure], open, ...which, ...pair });
      return given({ check: "count", measure, for_each: c.for_each, order: c.order === "fewest" ? "fewest" : "most", take: whole(c.take, 1, 50), at_least: whole(c.at_least, 0, 10000), at_most: whole(c.at_most, 0, 10000), district, start, end, category, open, ...which, ...pair });
    }
    case "dates":
      if (!hasPlace) return unclear("district");
      if (!start && !hasDates) return unclear("dates");
      if (only && !category) return unclear("category");
      return given({ check: "dates", district, start, end: end || start, category: list(category)[0], only, use: uses });
    case "free":
      if (!hasPlace) return unclear("district");
      return given({ check: "free", district, start, end, days: whole(c.days, 1, 60) ?? 5, use: uses });
    case "overlaps": return given({ check: "overlaps", district, start, end, category, only, ids, open: c.open === true || null, ...which, ...other });
    default: return ids ? { check: "campaign", ids } : unclear("item");
  }
};

const usedBy = (step) => (step.check === "sets" ? [step.a, step.b] : list(step.use));
/** Returns {steps}, or a form that says what is wrong. */
export const readPlan = (input, context) => {
  if (!Array.isArray(input) || !input.length) return unclear("question");
  if (input.length > MAX_STEPS) return { kind: "too_many" };
  const steps = [];
  for (const c of input) { const step = readStep(c, context, steps); if (step.kind) return step; steps.push(step); }
  const used = new Set(steps.flatMap(usedBy));
  return steps.length - used.size > MAX_CHECKS ? { kind: "too_many" } : { steps };
};

/* ---------- running ---------- */
/** Fills a step with what the earlier ones found. */
const resolve = (step, results, { districts }) => {
  const { use, ...c } = step;
  for (const n of list(use)) {
    const { kind, keys } = results[n - 1].out;
    if (!keys.length) return { empty: n };
    const isSearch = !["dates", "free"].includes(c.check), fills = FIELDS[kind]?.fills;
    if (kind === "campaigns") c.within = new Set(c.within ? keys.filter((k) => c.within.has(k)) : keys);
    else if (kind === "dates") Object.assign(c, keys[0]);
    else if (kind === "month") {
      const ranges = (isSearch ? keys : keys.slice(0, 1)).map(monthOf).sort((a, b) => a.start.localeCompare(b.start));
      c.start = ranges[0].start; c.end = ranges.at(-1).end;
      if (ranges.length > 1) c.ranges = ranges;
    } else if (kind === "state" && !isSearch) c.district = packed(districts.filter((d) => keys.includes(d.state)).map((d) => d.code));
    else { // both what was asked and what was found
      const asked = list(c[fills]), both = asked.length ? keys.filter((k) => asked.includes(k)) : keys;
      if (!both.length) return { empty: n };
      c[fills] = packed(both);
    }
  }
  return { step: c };
};

const run = (c, context, isUsed, results) => {
  const { campaigns, overlaps, today, windowDays, nameOf, districts = [], fixed = new Set() } = context;
  const NONE = { kind: null, keys: [] };
  if (c.check === "sets") return runSets(c, context, results);
  const stateOf = new Map(districts.map((d) => [d.code, d.state])), places = list(c.district), states = list(c.state), isAnywhere = !places.length && !states.length;
  const isPlace = (d) => isAnywhere || places.includes(d) || states.includes(stateOf.get(d));
  // "Malaria" also finds "Seasonal malaria chemoprevention", unless some campaign's type is exactly "Malaria"
  const known = new Set([...CATEGORIES, ...campaigns.map((x) => x.category)].map((x) => x.toLowerCase()));
  const isType = (type, asked) => !list(asked).length || list(asked).some((x) => { const w = x.toLowerCase(); return type.toLowerCase() === w || (!known.has(w) && w.length > 2 && type.toLowerCase().includes(w)); });
  const length = (x) => daysBetween(x.start, x.end) + 1;
  const isAmong = (value, asked) => !list(asked).length || list(asked).includes(value);
  /** One campaign must fit everything that was asked about it. */
  const fits = (x) => isType(x.category, c.category) && isAmong(x.org, c.organisation) && (c.status ? isAmong(x.status, c.status) : x.status !== "cancelled") && isAmong(sourceOf(x), c.source) && (!c.progress || progressOf(x, today) === c.progress) && (!c.name || list(c.name).some((n) => isIn(n, x.name) || plain(x.name).includes(plain(n))))
    && (!c.min_days || length(x) >= c.min_days) && (!c.max_days || length(x) <= c.max_days) && (!c.within || c.within.has(x.id));
  const fitsOther = (x) => isType(x.category, c.with_category) && isAmong(x.org, c.with_organisation) && isAmong(sourceOf(x), c.with_source);
  const fitsPair = (o) => (c.with_category || c.with_organisation || c.with_source ? (fits(o.a) && fitsOther(o.b)) || (fits(o.b) && fitsOther(o.a)) : fits(o.a) || fits(o.b));
  const from = c.start || (c.include_past ? "2000-01-01" : today), inTime = (x) => (c.ranges ? c.ranges.some((r) => x.end >= r.start && x.start <= r.end) : x.end >= from && (!c.end || x.start <= c.end));
  const place = isAnywhere ? "All districts" : listed([...places.map(nameOf), ...states]);
  const when = c.ranges ? listed(c.ranges.map((r) => nameMonth(r.start))) : c.end ? (c.start ? readableRange(c.start, c.end) : `until ${readable(c.end)}`) : c.start ? `from ${readable(c.start)}` : c.include_past ? "past and coming" : "from today";
  if (Object.hasOwn(LEARNED, c.check)) {
    const about = [LEARNED_TITLE[c.check], !isAnywhere && place, (c.start || c.end) && when, ...list(c.category), ...list(c.organisation), c.weak && "where people were missed", c.open && "not covered yet"].filter(Boolean).join(", ");
    const { answer, keys } = LEARNED[c.check](c, context, { title: about, isPlace, isType });
    return { answer, out: { kind: "district", keys } };
  }
  const others = [...list(c.with_organisation), ...list(c.with_category), ...list(c.with_source).map((s) => SOURCE_NAME[s])];
  const title = [c.name && list(c.name).map((n) => `“${n}”`).join(" or "), place, when, ...list(c.category), ...list(c.organisation), ...list(c.status), ...list(c.source).map((s) => SOURCE_NAME[s]), PROGRESS_NAME[c.progress], c.min_days && `at least ${plural(c.min_days, "day")} long`, c.max_days && `at most ${plural(c.max_days, "day")} long`, others.length && `with ${listed(others)}`, c.within && "from the step before"].filter(Boolean).join(", ");
  const pairs = () => overlaps.filter((o) => o.districts.some(isPlace) && inTime(o) && fitsPair(o) && (!c.ids || c.ids.some((id) => o.a.id === id || o.b.id === id)));

  if (c.check === "coming") {
    const every = campaigns.filter((x) => fits(x) && (isAnywhere || x.districts.some(isPlace)) && inTime(x)), way = c.order === "fewest" ? 1 : -1;
    // Plain order is by first day. "The longest" and "the last to end" start with the most
    const value = { start: (x) => x.start, end: (x) => x.end, days: length, name: (x) => x.name.toLowerCase(), changed: (x) => x.updated || 0 }[c.sort || "start"], turn = c.sort ? way : 1;
    every.sort((a, b) => turn * (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0) || a.start.localeCompare(b.start));
    const found = c.take ? every.slice(0, c.take) : every, level = c.take && c.sort && every.length > c.take ? every.filter((x) => value(x) === value(found.at(-1))).length - found.filter((x) => value(x) === value(found.at(-1))).length : 0;
    const extra = `${found.length < every.length ? ` ${every.length} in all.` : ""}${level ? ` ${level} more ${level === 1 ? "is" : "are"} level with the last one.` : ""}${c.sort === "days" && found.length ? ` ${listed(found.map((x) => `${x.name}: ${plural(length(x), "day")}`))}.` : ""}`;
    // Campaigns that should have started are not counted as running, and that must not be hidden
    const unsure = c.progress === "running" ? campaigns.filter((x) => progressOf(x, today) === "not_confirmed" && (isAnywhere || x.districts.some(isPlace)) && isType(x.category, c.category) && isAmong(x.org, c.organisation)).length : 0, more = unsure ? ` ${unsure} more should have started, but the organisation has not confirmed it.` : "";
    return { answer: { unsure, title: c.sort ? `${title}, ${SORT_NAME[c.sort][c.order === "fewest" ? 1 : 0]} first` : title, text: found.length ? `${plural(found.length, "campaign")}.${extra}${more}` : `No campaigns found.${more}`, rows: found.map((x) => ({ ids: [x.id] })) }, out: { kind: "campaigns", keys: found.map((x) => x.id) } };
  }
  const alarm = ["dates", "free"].includes(c.check) ? alertWarning(context.alerts, places, nameOf) : "", warned = (text) => (alarm ? `${alarm} ${text}` : text);
  if (c.check === "dates") { const answer = runDates(c, { ...context, title, places }); return { answer: { ...answer, text: warned(answer.text) }, out: NONE }; }
  if (c.check === "free") {
    const earliest = from > today ? from : addDays(today, 1), draft = { id: null, category: "", start: earliest, end: addDays(earliest, c.days - 1), districts: places };
    const near = campaigns.filter((x) => x.status !== "cancelled" && x.districts.some((d) => places.includes(d))).some((x) => gapBetween(draft, x) <= windowDays);
    const free = near ? suggestClearDates(draft, campaigns, windowDays, earliest, 365) : { start: draft.start, end: draft.end };
    const isIn = free && (!c.end || free.end <= c.end), clear = `No other campaign is within ${windowDays} days${places.length > 1 ? " in any of these districts" : ""}.`;
    const text = !free ? "There are no clear dates in the next year." : isIn ? `The first clear dates are ${readableRange(free.start, free.end)}. ${clear}` : `There are no clear dates in that time. The first after it are ${readableRange(free.start, free.end)}. ${clear}`;
    return { answer: { title: `${place}, ${plural(c.days, "day")}${c.days === 1 ? "" : " in a row"}, ${c.start ? when : "from tomorrow"}`, rows: [], free, text: warned(text) }, out: { kind: "dates", keys: isIn ? [free] : [] } };
  }
  if (c.check === "count") {
    const things = c.measure === "campaigns" ? campaigns.filter((x) => fits(x) && inTime(x) && (isAnywhere || x.districts.some(isPlace))).map((x) => ({ ...x, sides: [x] }))
      : pairs().filter((o) => (!ONLY[c.measure] || kindOf(o) === ONLY[c.measure]) && (!c.open || !settledIn(o, places))).map((o) => ({ ...o, sides: [o.a, o.b] }));
    const { keys, ...answer } = countUp(c, things, { ...context, districts, isPlace, fits, from, isUsed, stateOf });
    return { answer: { title: `${MEASURE_NAME[c.measure]} by ${c.for_each}: ${title}`, rows: [], ...answer }, out: { kind: c.for_each, keys } };
  }
  if (c.check === "calc") {
    const things = campaigns.filter((x) => fits(x) && inTime(x) && (isAnywhere || x.districts.some(isPlace)));
    const { keys = [], ...answer } = calculate(c, things, { ...context, districts, isPlace, stateOf, isUsed });
    return { answer: { title: `${CALC_NAME[c.calc]}${c.for_each ? ` by ${c.for_each}` : ""}: ${title}`, rows: [], ...answer }, out: { kind: c.for_each || null, keys } };
  }
  if (c.check === "overlaps") {
    const found = pairs().filter((o) => !c.only || kindOf(o) === c.only).sort((a, b) => a.start.localeCompare(b.start)), isSettled = (o) => settledIn(o, places);
    if (c.open) {
      const waiting = found.filter((o) => !isSettled(o));
      return { answer: { title, open: waiting.length, rows: waiting.map((o) => ({ ids: [o.a.id, o.b.id], type: kindOf(o), note: `${o.reason}${toMove(o)}` })), text: waiting.length ? `${plural(waiting.length, "overlap")} still open.` : "Every overlap is settled." }, out: NONE };
    }
    const open = found.filter((o) => !isSettled(o)).length, [one, many] = UNIT[{ combine: "chances_to_combine", clash: "clashes" }[c.only] || "overlaps"];
    const names = c.ids && campaigns.filter((x) => c.ids.includes(x.id)).map((x) => x.name).join(" and ");
    return { answer: { title: names ? `Overlaps with ${names}` : title, open, combine: !c.only && found.some((o) => kindOf(o) === "combine"), rows: found.map((o) => ({ ids: [o.a.id, o.b.id], type: kindOf(o), note: `${o.reason}${isSettled(o) ? " Already settled." : toMove(o)}` })), text: found.length ? `${found.length} ${found.length === 1 ? one : many}. ${open ? `${open} still open.` : "All are settled."}` : "No overlaps found." }, out: NONE };
  }
  if (c.check === "fix") {
    // The same choice as Untangle clashes: dates that are not confirmed move first, then partners' campaigns, then the shortest move
    const settled = new Set(overlaps.filter((o) => o.settled).map((o) => o.key)), live = campaigns.filter((x) => x.status !== "cancelled" && x.end >= today);
    const canMove = (x) => x.start > today && ["planned", "confirmed"].includes(x.status) && !fixed.has(x.id), isHcm = (x) => x.source === "HCM";
    const open = pairs().filter((o) => kindOf(o) === "clash" && !settledIn(o, places)).sort((a, b) => a.start.localeCompare(b.start));
    const moves = open.map((o) => [o.a, o.b].filter(canMove).map((x) => ({ x, to: nearestFree(x, { campaigns: live, today, windowDays, settled }) })).filter((m) => m.to)
      .sort((p, q) => (p.x.status === "confirmed") - (q.x.status === "confirmed") || isHcm(p.x) - isHcm(q.x) || p.to.days - q.to.days || p.x.id.localeCompare(q.x.id))[0]);
    const can = moves.filter(Boolean).length;
    return { answer: { title, rows: open.map((o, i) => ({ ids: [o.a.id, o.b.id], type: "clash", note: moves[i] ? `Move ${moves[i].x.name} to ${readableRange(moves[i].to.moved.start, moves[i].to.moved.end)}.` : "Moving one of them within 60 days does not settle it." })),
      text: !open.length ? "No open clashes found." : `${can} of ${open.length} open ${open.length === 1 ? "clash" : "clashes"} can be settled by moving one campaign. Each move is worked out on its own, and nothing is changed.` }, out: NONE };
  }
  const found = c.ids.filter((id) => campaigns.some((x) => x.id === id));
  return { answer: { title: found.length > 1 ? "The two campaigns" : "The campaign", text: found.length ? "" : "It is no longer in the calendar.", rows: found.map((id) => ({ ids: [id] })) }, out: NONE };
};

const runDates = (c, { campaigns, today, windowDays, title, places }) => {
  if (c.end < today) return { title, text: "These dates have passed.", rows: [], passed: true };
  const draft = { id: null, category: c.category || "", start: c.start, end: c.end, districts: places };
  const near = overlapsWith(draft, campaigns, windowDays).sort((a, b) => a.gap - b.gap || a.other.start.localeCompare(b.other.start));
  const rows = near.filter((o) => !c.only || o.type === c.only)
    .map((o) => ({ ids: [o.other.id], ...(c.category ? { type: o.type, note: o.reason } : { note: o.gap ? `${plural(o.gap, "day")} apart.` : "On the same days." }) }));
  if (c.only === "combine") return { title, rows, text: rows.length ? `${plural(rows.length, "campaign")} nearby could be combined with yours. Add your campaign first, then choose Merge on the Overlaps tab.` : "No campaign nearby is one that is usually combined with this type." };
  if (!near.length) return { title, rows, text: `These dates are clear. No other campaign is within ${windowDays} days.`, free: { start: c.start, end: c.end } };
  const clear = suggestClearDates(draft, campaigns, windowDays, addDays(today, 1));
  return { title, rows, clear, combine: near.some((o) => c.category && o.type === "combine"), text: `${plural(rows.length, "campaign")} on these dates or within ${windowDays} days of them. ${clear ? `Nearest clear dates: ${readableRange(clear.start, clear.end)}.` : "There are no clear dates within 90 days."}` };
};

/** Counts for each district, organisation, type, month and so on. Places and months with none are counted too: a gap is an answer. */
const countUp = (c, things, context) => {
  const { districts, isPlace, fits, from, isUsed } = context, by = c.for_each, field = FIELDS[by];
  const last = c.end || things.reduce((m, x) => (x.end > m ? x.end : m), from), months = [];
  for (let m = monthOf(from); m.start <= last && months.length < 25; m = nextMonth(m.start)) if (!c.ranges || c.ranges.some((r) => r.start === m.start)) months.push(m);
  // When a person asks about one organisation, type or source, only that side of an overlap counts
  const isOneSide = { organisation: c.organisation, type: c.category, source: c.source, status: c.status }[by];
  const keysOf = by === "month" ? (x) => months.filter((m) => x.end >= m.start && x.start <= m.end).map((m) => m.start)
    : ["district", "state"].includes(by) ? (x) => field.of({ districts: x.districts.filter(isPlace) }, context) : (x) => (isOneSide ? x.sides.filter(fits) : x.sides).flatMap((s) => field.of(s, context));
  const count = new Map(by === "month" ? months.map((m) => [m.start, 0]) : ["district", "state"].includes(by) ? districts.filter((d) => isPlace(d.code)).map((d) => [by === "state" ? d.state : d.code, 0]) : []);
  // Who has none? Everyone who has a campaign in the calendar is asked
  if ((c.order === "fewest" || c.at_most !== undefined) && ["organisation", "type", "source"].includes(by)) context.campaigns.filter((x) => x.status !== "cancelled").flatMap((x) => field.of(x, context)).filter((k) => !isOneSide || list(isOneSide).includes(k)).forEach((k) => count.set(k, 0));
  things.forEach((x) => new Set(keysOf(x)).forEach((k) => count.set(k, (count.get(k) || 0) + 1)));
  const way = c.order === "fewest" ? 1 : -1;
  const every = [...count].map(([key, n]) => ({ key, label: field.label ? field.label(key, context) : key, count: n })).sort((a, b) => way * (a.count - b.count) || (by === "month" ? a.key.localeCompare(b.key) : a.label.localeCompare(b.label)));
  const [one, many] = UNIT[c.measure], adjective = c.open ? "open " : "", unit = (n) => `${n} ${adjective}${n === 1 ? one : many}`, [oneGroup, groupsName] = field.names;
  const isLimited = c.at_least !== undefined || c.at_most !== undefined;
  if (isLimited) {
    const low = c.at_least ?? 0, high = c.at_most ?? Infinity, fit = every.filter((g) => g.count >= low && g.count <= high), groups = c.take ? fit.slice(0, c.take) : fit;
    const what = high === 0 ? `no ${adjective}${many}` : low === high ? `exactly ${unit(low)}` : high === Infinity ? `${unit(low)} or more` : low ? `${low} to ${unit(high)}` : `${unit(high)} or fewer`;
    return { keys: groups.map((g) => g.key), groups: high === 0 ? undefined : groups, text: groups.length ? `${groups.length} ${groups.length === 1 ? oneGroup : groupsName} with ${what}: ${all(groups.map((g) => g.label))}.` : high === 0 ? `Every ${oneGroup} has at least one ${adjective}${one}.` : `No ${oneGroup} has ${what}.` };
  }
  if (!things.length && c.order === "most") return { keys: [], groups: [], text: c.measure === "campaigns" ? "No campaigns found." : `No ${adjective}${many} found.` };
  if (!every.length) return { keys: [], groups: [], text: "There is nothing to count." };
  const groups = c.take ? every.slice(0, c.take) : every, top = every.filter((g) => g.count === every[0].count), names = listed(top.map((g) => g.label));
  const lead = every[0].count === 0 ? `${names} ${top.length === 1 ? "has" : "have"} none.` : every.length === 1 ? `${names}: ${unit(top[0].count)}.`
    : top.length === every.length ? `${top.length > 4 ? `All ${every.length} ${groupsName}` : names} have the same: ${unit(top[0].count)} each.` : `${names} ${top.length === 1 ? "has" : "have"} the ${c.order}: ${unit(top[0].count)}${top.length === 1 ? "" : " each"}.`;
  const isMore = every.reduce((n, g) => n + g.count, 0) > things.length;
  const nowhere = ["district", "state"].includes(by) ? things.filter((x) => !x.districts.length).length : 0; // HCM campaigns can arrive before their district is chosen
  // A tie is settled by name, and that must not be hidden
  const level = c.take ? every.filter((g) => g.count === groups.at(-1).count) : [], isCut = isUsed && level.length > groups.filter((g) => g.count === groups.at(-1).count).length;
  const used = isCut ? ` ${listed(level.map((g) => g.label))} are level, so this uses ${all(groups.map((g) => g.label))}, first by ${by === "month" ? "date" : "name"}.` : "";
  return {
    keys: groups.filter((g) => c.order === "fewest" || g.count > 0).map((g) => g.key), groups,
    text: `${lead} ${unit(things.length)} in all${isMore ? `, and one can count in more than one ${oneGroup}` : ""}.${by === "month" && !c.end && months.length < 25 ? ` None after ${nameMonth(months.at(-1).start)}.` : ""}${nowhere ? ` ${nowhere} of them ${nowhere === 1 ? "has" : "have"} no district yet.` : ""}${used}`,
  };
};

const SORT_NAME = { start: ["last to start", "first to start"], end: ["last to end", "first to end"], days: ["longest", "shortest"], name: ["Z to A", "A to Z"], changed: ["last changed", "longest unchanged"] };
const CALC_NAME = { total_days: "Campaign days in total", average_days: "Average length", busy_days: "Days with a campaign", longest_gap: "Longest gap" };
const decimal = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });
const days = (n) => `${decimal.format(n)} ${n === 1 ? "day" : "days"}`;

/**
 * Adds up days. Inside a period only the days in it count, except for the average, which is about whole campaigns.
 *   total_days  every day of every campaign, so two campaigns on one day are two
 *   busy_days   days with at least one campaign, each counted once
 *   longest_gap the longest run of days with none: in the period, or between the first and the last campaign
 */
const calculate = (c, things, context) => {
  const { districts, isPlace, stateOf, today } = context, by = c.for_each, field = by && FIELDS[by];
  const measure = (list_, from, to) => {
    const spans = list_.map((x) => [from && x.start < from ? from : x.start, to && x.end > to ? to : x.end]).filter(([a, b]) => a <= b).sort((p, q) => p[0].localeCompare(q[0]));
    if (c.calc === "average_days") return list_.length ? { value: list_.reduce((n, x) => n + daysBetween(x.start, x.end) + 1, 0) / list_.length } : null;
    if (c.calc === "total_days") return { value: spans.reduce((n, [a, b]) => n + daysBetween(a, b) + 1, 0) };
    let busy = 0, last = from && to ? addDays(from, -1) : null, gap = null;
    for (const [a, b] of spans) {
      if (last === null) { busy += daysBetween(a, b) + 1; last = b; continue; }
      const free = daysBetween(last, a) - 1;
      if (free > (gap?.value || 0)) gap = { value: free, from: addDays(last, 1), to: addDays(a, -1) };
      if (b > last) { busy += daysBetween(a > last ? a : addDays(last, 1), b) + 1; last = b; }
    }
    if (from && to && last < to && daysBetween(last, to) > (gap?.value || 0)) gap = { value: daysBetween(last, to), from: addDays(last, 1), to };
    if (c.calc === "busy_days") return { value: busy };
    return gap || ((from && to) || spans.length > 1 ? { value: 0 } : null);
  };
  const since = c.start || (c.include_past ? null : today), ranges = c.ranges || [{ start: since, end: c.end || null }];
  if (c.ranges && !by && c.calc !== "average_days") return { text: "Ask about one month at a time, or for each month.", keys: [] };
  const whenOf = (r) => (r.from ? `, ${readableRange(r.from, r.to)}` : "");
  if (!by) {
    const r = measure(things, ranges[0].start, ranges[0].end), of = plural(things.length, "campaign");
    if (!things.length) return { text: c.calc === "longest_gap" && r?.from ? `No campaigns, so all ${days(r.value)} are free.` : "No campaigns found.", value: r?.value ?? 0 };
    if (!r) return { text: "There is only one campaign, so there is no gap between campaigns." };
    return { value: r.value, text: { total_days: `${days(r.value)}, over ${of}. Two campaigns on the same day count as two.${c.start || c.end || things.some((x) => since && x.start < since) ? " Only days inside this period count." : ""}`, average_days: `${days(r.value)} on average, over ${of}.`, busy_days: `${days(r.value)} with at least one campaign, over ${of}. Each day counts once.`,
      longest_gap: r.value ? `${days(r.value)}${whenOf(r)}.${c.start && c.end ? "" : " This is between campaigns, not before the first or after the last."}` : "There is no gap." }[c.calc] };
  }
  const start = since || (things.length ? things.reduce((m, x) => (x.start < m ? x.start : m), things[0].start) : today), last = c.end || things.reduce((m, x) => (x.end > m ? x.end : m), start), members = new Map(), put = (k, x) => members.set(k, [...(members.get(k) || []), ...(x ? [x] : [])]);
  if (by === "month") for (let m = monthOf(start), n = 0; m.start <= last && n < 36; m = nextMonth(m.start), n++) if (!c.ranges || c.ranges.some((r) => r.start === m.start)) members.set(m.start, things.filter((x) => x.end >= m.start && x.start <= m.end));
  if (by === "district") districts.filter((d) => isPlace(d.code)).forEach((d) => put(d.code));
  if (by === "state") districts.filter((d) => isPlace(d.code)).forEach((d) => put(d.state));
  if (by !== "month") things.forEach((x) => new Set(["district", "state"].includes(by) ? field.of({ districts: x.districts.filter(isPlace) }, { stateOf }) : field.of(x, context)).forEach((k) => put(k, x)));
  const found = [...members].flatMap(([key, list_]) => {
    const month = by === "month" ? monthOf(key) : ranges.length === 1 ? ranges[0] : { start: null, end: null };
    const from = by === "month" && since && since > month.start ? since : month.start, to = by === "month" && c.end && c.end < month.end ? c.end : month.end;
    const r = measure(list_, from, to);
    return r ? [{ key, label: field.label ? field.label(key, context) : key, count: Math.round(r.value * 10) / 10, text: `${days(r.value)}${whenOf(r)}` }] : [];
  }), way = c.order === "fewest" ? 1 : -1;
  found.sort((a, b) => way * (a.count - b.count) || (by === "month" ? a.key.localeCompare(b.key) : a.label.localeCompare(b.label)));
  const fit = found.filter((g) => g.count >= (c.at_least ?? 0) && g.count <= (c.at_most ?? Infinity)), groups = c.take ? fit.slice(0, c.take) : fit;
  if (!groups.length) return { groups, text: things.length ? `No ${field.names[0]} fits.` : "No campaigns found." };
  const top = fit.filter((g) => g.count === fit[0].count), names = listed(top.map((g) => g.label)), out = found.length < members.size ? ` ${members.size - found.length} ${members.size - found.length === 1 ? field.names[0] : field.names[1]} left out, with too few campaigns to work it out.` : "";
  const level = c.take ? fit.filter((g) => g.count === groups.at(-1).count).length > groups.filter((g) => g.count === groups.at(-1).count).length : false;
  return { groups, keys: groups.map((g) => g.key), text: `${names}: ${days(fit[0].count)}${top.length > 1 ? " each" : (c.calc === "longest_gap" && fit[0].text.includes(", ") ? fit[0].text.slice(fit[0].text.indexOf(",")) : "")}.${out}${level && context.isUsed ? ` This uses ${all(groups.map((g) => g.label))}, first by ${by === "month" ? "date" : "name"}.` : ""}` };
};

const runSets = (c, context, results) => {
  const [a, b] = [c.a, c.b].map((n) => results[n - 1].out), inB = new Set(b.keys), { kind } = a;
  const keys = c.op === "both" ? a.keys.filter((k) => inB.has(k)) : c.op === "but_not" ? a.keys.filter((k) => !inB.has(k)) : [...new Set([...a.keys, ...b.keys])];
  const what = kind === "campaigns" ? "campaigns" : groupName(kind), title = `${what[0].toUpperCase()}${what.slice(1)} in ${{ both: `both step ${c.a} and step ${c.b}`, either: `step ${c.a} or step ${c.b}`, but_not: `step ${c.a} but not in step ${c.b}` }[c.op]}`;
  if (kind === "campaigns") return { answer: { title, text: keys.length ? `${plural(keys.length, "campaign")}.` : "No campaigns found.", rows: keys.map((id) => ({ ids: [id] })) }, out: { kind, keys } };
  const labels = keys.map((k) => (FIELDS[kind].label ? FIELDS[kind].label(k, context) : k)).sort((x, y) => (kind === "month" ? 0 : x.localeCompare(y)));
  return { answer: { title, rows: [], text: keys.length ? `${keys.length} ${FIELDS[kind].names[keys.length === 1 ? 0 : 1]}: ${all(labels)}.` : `No ${FIELDS[kind].names[0]} fits.` }, out: { kind, keys } };
};

/** Runs each step in order. `shown` marks the answers; the other steps only led to them, as all do when the results fill a new campaign. */
export const runPlan = (steps, context, isLookup = false) => {
  const used = new Set(steps.flatMap(usedBy)), results = [];
  steps.forEach((s, i) => {
    const { empty, step } = resolve(s, results, { districts: [], ...context });
    results.push({ n: i + 1, shown: !used.has(i + 1), ...(empty ? { step: null, answer: { title: "Nothing to look at", text: `Step ${empty} found nothing that this step could use.`, rows: [] }, out: { kind: provides(s, steps), keys: [] } }
      : { step, ...run(step, context, isLookup || used.has(i + 1), results) }) });
  });
  return results;
};
