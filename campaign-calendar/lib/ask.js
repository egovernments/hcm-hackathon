// "Ask the calendar". An AI model turns a question into a small form. Everything here is ours: it checks
// that form, runs the same rules as the rest of the calendar, writes the answer and suggests what to ask next.
import { CATEGORIES } from "./categories.js";
import { addDays, daysBetween, isDay, readable, readableRange } from "./dates.js";
import { given, listed, openDraft, plural, readAdd, readCategory, replyToAdd, replyToCreated, tidy } from "./ask-add.js";
import { gapBetween, overlapsWith, suggestClearDates } from "./overlaps.js";

export const MAX_QUESTION = 300, MAX_CHECKS = 3, MAX_ENTRIES = 20;
export const KINDS = ["checks", "add", "unclear", "too_many", "read_only", "unsupported", "unrelated"];
export const CHECKS = ["coming", "dates", "free", "overlaps", "count", "campaign"];
/** What can be counted, and for each of what. */
export const MEASURES = ["campaigns", "overlaps", "clashes", "chances_to_combine"], GROUPS = ["district", "state", "organisation", "type", "month", "status", "source"];
export const STATUSES = ["planned", "confirmed", "cancelled"], SOURCES = ["hcm", "partner"];
const ONLY = { clashes: "clash", chances_to_combine: "combine" };
const ASK_BACK = {
  district: "Which district do you mean?",
  dates: "Which dates do you mean? For example, 1 to 3 February 2027.",
  category: "Which type of campaign do you mean? For example, Polio or Vitamin A.",
  organisation: "Which organisation do you mean?",
  sign_in: "Sign in first, so that I know which campaigns are yours.",
  item: "Which campaign do you mean? I could not match that to the last list.",
  question: "I did not understand that. Could you put it another way?",
};
export const MISSING = Object.keys(ASK_BACK);
const SAY = {
  too_many: `I can compare ${MAX_CHECKS} at a time. Which ${MAX_CHECKS}?`,
  read_only: "I can add a campaign, but I cannot change anything that is already in the calendar. To edit or cancel your campaign, open it in the calendar. To plan together or record a decision, use the Overlaps tab.",
  unsupported: "I cannot answer that one. I can list and count campaigns by district, dates, type, organisation and status, check dates, find clear dates, and find overlaps.",
  unrelated: "I can only answer questions about the campaigns in this calendar.",
};

const unclear = (missing, said) => ({ kind: "unclear", ...given({ missing, said }) });

/** The full name of an organisation with campaigns here. Part of the name is enough when only one fits. */
const findOrg = (typed, orgs) => {
  const wanted = typed.toLowerCase(), near = orgs.filter((o) => wanted.length > 2 && (o.toLowerCase().includes(wanted) || wanted.includes(o.toLowerCase())));
  return orgs.find((o) => o.toLowerCase() === wanted) || (near.length === 1 ? near[0] : null);
};

/** Returns a checked copy, or {kind: "unclear"} naming what to ask back. */
const readCheck = (c, { find, today, shown, districts = [], orgs = [], me = null }) => {
  if (!CHECKS.includes(c?.check)) return unclear("question");
  let district = null, ids = null, state = null, organisation = null;
  const stateOf = (name) => districts.find((d) => d.state && d.state.toLowerCase() === tidy(name, 80).toLowerCase())?.state || null;
  if (c.state) state = stateOf(c.state);
  if (c.district) {
    district = find(c.district);
    if (typeof district !== "string" && ["coming", "overlaps", "count"].includes(c.check) && stateOf(c.district)) { state = stateOf(c.district); district = null; }
    else if (typeof district !== "string") return unclear("district", tidy(c.district, 60)); // also when two states share the name
  }
  if (Array.isArray(c.ids) || Number.isInteger(c.item)) {
    ids = Array.isArray(c.ids) ? c.ids : shown[c.item - 1];
    if (!Array.isArray(ids) || !ids.length || ids.length > 2 || !ids.every((id) => typeof id === "string" && id.length <= 80)) return unclear("item");
  }
  let start = c.start || null, end = c.end || null;
  if ((start && !isDay(start)) || (end && !isDay(end))) return unclear("dates");
  if (end && !start) start = today;
  if (end && (end < start || daysBetween(start, end) > 730)) return unclear("dates");
  const category = readCategory(c.category);
  const only = ["clash", "combine"].includes(c.only) ? c.only : null;
  if (c.organisation && ["coming", "overlaps", "count"].includes(c.check)) {
    const name = tidy(c.organisation, 80);
    if (name.toLowerCase() === "me" && !me) return unclear("sign_in");
    organisation = name.toLowerCase() === "me" ? me : findOrg(name, orgs);
    if (!organisation) return unclear("organisation", name.slice(0, 60));
  }
  const which = { state, organisation, status: STATUSES.includes(c.status) ? c.status : null, source: SOURCES.includes(c.source) ? c.source : null };
  switch (c.check) {
    case "coming": return given({ check: "coming", district, start, end, category, ...which });
    case "count": {
      const measure = MEASURES.includes(c.measure) ? c.measure : "campaigns", open = (measure !== "campaigns" && c.open === true) || null;
      // Without groups the ordinary list answers it, and also shows which ones
      if (!GROUPS.includes(c.for_each)) return measure === "campaigns" ? given({ check: "coming", district, start, end, category, ...which }) : given({ check: "overlaps", district, start, end, category, only: ONLY[measure], open, ...which });
      return given({ check: "count", measure, for_each: c.for_each, order: c.order === "fewest" ? "fewest" : "most", district, start, end, category, open, ...which });
    }
    case "dates":
      if (!district) return unclear("district");
      if (!start) return unclear("dates");
      if (only && !category) return unclear("category");
      return given({ check: "dates", district, start, end: end || start, category, only });
    case "free":
      if (!district) return unclear("district");
      return given({ check: "free", district, start, days: Number.isInteger(c.days) && c.days >= 1 && c.days <= 60 ? c.days : 5 });
    case "overlaps": return given({ check: "overlaps", district, start, end, category, only, ids, open: c.open === true || null, ...which });
    default: return ids ? { check: "campaign", ids } : unclear("item");
  }
};

/** The person's own words for what no check could use. */
const unusedOf = ({ unused }) => { const list = (Array.isArray(unused) ? unused : []).filter((x) => typeof x === "string").map((x) => tidy(x, 60)).filter(Boolean).slice(0, 4); return list.length ? { unused: [...new Set(list)] } : {}; };

/** Checks a form from the AI model, or one that a browser saved. Neither is trusted. */
export const readForm = (input, context) => {
  if (![...KINDS, "created"].includes(input?.kind)) return unclear("question");
  if (input.kind === "unclear") return unclear(MISSING.includes(input.missing) ? input.missing : "question", tidy(input.said, 60) || null);
  if (input.kind === "add") return { ...readAdd(input, context), ...unusedOf(input) };
  if (input.kind === "created") return typeof input.id === "string" && input.id.length <= 80 ? { kind: "created", id: input.id } : unclear("question");
  if (input.kind !== "checks") return { kind: input.kind };
  if (!Array.isArray(input.checks) || !input.checks.length) return unclear("question");
  if (input.checks.length > MAX_CHECKS) return { kind: "too_many" };
  const checks = input.checks.map((c) => readCheck(c, context));
  return checks.find((c) => c.kind) || { kind: "checks", checks, ...unusedOf(input) };
};

const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const nameMonth = (day) => monthName.format(new Date(day));
const monthOf = (day) => { const start = `${day.slice(0, 7)}-01`; return { start, end: addDays(`${addDays(start, 31).slice(0, 7)}-01`, -1) }; };
const nextMonth = (day) => monthOf(addDays(monthOf(day).end, 1));

/**
 * One answer: a title that repeats what was understood, a sentence, and rows. Each row is one campaign,
 * or the two campaigns of an overlap. The page fills in names and dates from the calendar it already has.
 */
const runCheck = (c, { campaigns, overlaps, today, windowDays, nameOf, districts = [] }) => {
  const live = campaigns.filter((x) => x.status !== "cancelled");
  const place = c.district ? nameOf(c.district) : c.state || "All districts";
  const inState = new Set(c.state ? districts.filter((d) => d.state === c.state).map((d) => d.code) : []);
  const isPlace = (d) => (c.district ? d === c.district : !c.state || inState.has(d));
  // "Malaria" also finds "Seasonal malaria chemoprevention", unless some campaign's type is exactly "Malaria"
  const wanted = c.category?.toLowerCase(), isExact = [...CATEGORIES, ...campaigns.map((x) => x.category)].some((x) => x.toLowerCase() === wanted);
  const isType = (type) => !wanted || type.toLowerCase() === wanted || (!isExact && wanted.length > 2 && type.toLowerCase().includes(wanted));
  /** One campaign must fit everything that was asked about it. */
  const fits = (x) => isType(x.category) && (!c.organisation || x.org === c.organisation) && (c.status ? x.status === c.status : x.status !== "cancelled") && (!c.source || (x.source === "HCM") === (c.source === "hcm"));
  const when = c.end ? readableRange(c.start, c.end) : c.start ? `from ${readable(c.start)}` : "from today";
  const title = [place, when, c.category, c.organisation, c.status, c.source && SOURCE_NAME[c.source]].filter(Boolean).join(", ");
  const from = c.start || today;

  if (c.check === "coming") {
    const found = campaigns.filter((x) => fits(x) && ((!c.district && !c.state) || x.districts.some(isPlace)) && x.end >= from && (!c.end || x.start <= c.end))
      .sort((a, b) => a.start.localeCompare(b.start));
    return { title, text: found.length ? `${plural(found.length, "campaign")}.` : "No campaigns found.", rows: found.map((x) => ({ ids: [x.id] })) };
  }
  if (c.check === "dates") {
    if (c.end < today) return { title, text: "These dates have passed.", rows: [], passed: true };
    const draft = { id: null, category: c.category || "", start: c.start, end: c.end, districts: [c.district] };
    const near = overlapsWith(draft, campaigns, windowDays).sort((a, b) => a.gap - b.gap || a.other.start.localeCompare(b.other.start));
    const rows = near.filter((o) => !c.only || o.type === c.only)
      .map((o) => ({ ids: [o.other.id], ...(c.category ? { type: o.type, note: o.reason } : { note: o.gap ? `${plural(o.gap, "day")} apart.` : "On the same days." }) }));
    if (c.only === "combine") return { title, rows, text: rows.length ? `${plural(rows.length, "campaign")} nearby could be combined with yours. Add your campaign first, then choose Plan a joint round on the Overlaps tab.` : "No campaign nearby is one that is usually combined with this type." };
    if (!near.length) return { title, rows, text: `These dates are clear. No other campaign is within ${windowDays} days.`, free: { start: c.start, end: c.end } };
    const clear = suggestClearDates(draft, campaigns, windowDays, addDays(today, 1));
    return { title, rows, clear, combine: near.some((o) => c.category && o.type === "combine"), text: `${plural(rows.length, "campaign")} on these dates or within ${windowDays} days of them. ${clear ? `Nearest clear dates: ${readableRange(clear.start, clear.end)}.` : "There are no clear dates within 90 days."}` };
  }
  if (c.check === "free") {
    const earliest = from > today ? from : addDays(today, 1);
    const draft = { id: null, category: "", start: earliest, end: addDays(earliest, c.days - 1), districts: [c.district] };
    const near = live.filter((x) => x.districts.includes(c.district)).some((x) => gapBetween(draft, x) <= windowDays);
    const free = near ? suggestClearDates(draft, campaigns, windowDays, earliest, 365) : { start: draft.start, end: draft.end };
    return { title: `${place}, ${plural(c.days, "day")}${c.days === 1 ? "" : " in a row"}, ${c.start ? when : "from tomorrow"}`, rows: [], free, text: free ? `The first clear dates are ${readableRange(free.start, free.end)}. No other campaign is within ${windowDays} days.` : "There are no clear dates in the next year." };
  }
  if (c.check === "count") return { title: `${MEASURE_NAME[c.measure]} by ${c.for_each}: ${title}`, rows: [], ...countUp(c, { campaigns, overlaps, districts, nameOf, from, fits, isPlace }) };
  if (c.check === "overlaps") {
    const found = overlaps.filter((o) => o.districts.some(isPlace) && o.end >= from && (!c.end || o.start <= c.end) && (!c.only || kindOf(o) === c.only)
      && [o.a, o.b].some(fits) && (!c.ids || c.ids.some((id) => o.a.id === id || o.b.id === id))).sort((a, b) => a.start.localeCompare(b.start));
    const isSettled = (o) => settledIn(o, c.district);
    if (c.open) {
      const waiting = found.filter((o) => !isSettled(o));
      return { title, rows: waiting.map((o) => ({ ids: [o.a.id, o.b.id], type: kindOf(o), note: `${o.reason}${toMove(o)}` })), text: waiting.length ? `${plural(waiting.length, "overlap")} still open.` : "Every overlap is settled." };
    }
    const open = found.filter((o) => !isSettled(o)).length;
    const word = c.only === "combine" ? "chance to combine" : c.only === "clash" ? "clash" : "overlap";
    const count = c.only === "combine" ? `${found.length} ${found.length === 1 ? word : "chances to combine"}` : c.only === "clash" ? `${found.length} ${found.length === 1 ? word : "clashes"}` : plural(found.length, word);
    const names = c.ids && campaigns.filter((x) => c.ids.includes(x.id)).map((x) => x.name).join(" and ");
    return { title: names ? `Overlaps with ${names}` : title, combine: !c.only && found.some((o) => kindOf(o) === "combine"), rows: found.map((o) => ({ ids: [o.a.id, o.b.id], type: kindOf(o), note: `${o.reason}${isSettled(o) ? " Already settled." : toMove(o)}` })), text: found.length ? `${count}. ${open ? `${open} still open.` : "All are settled."}` : "No overlaps found." };
  }
  const found = c.ids.filter((id) => campaigns.some((x) => x.id === id));
  return { title: found.length > 1 ? "The two campaigns" : "The campaign", text: found.length ? "" : "It is no longer in the calendar.", rows: found.map((id) => ({ ids: [id] })) };
};
const toMove = (o) => (o.waiting ? " Needs a date change, and the dates have not changed yet." : "");
const settledIn = (o, district) => o.decision === "dismissed" || (district ? o.joint.includes(district) : o.settled);
const SOURCE_NAME = { hcm: "HCM campaigns", partner: "partner campaigns" };
const MEASURE_NAME = { campaigns: "Campaigns", overlaps: "Overlaps", clashes: "Clashes", chances_to_combine: "Chances to combine" };
const GROUP_NAME = { district: ["district", "districts"], state: ["state", "states"], organisation: ["organisation", "organisations"], type: ["campaign type", "campaign types"], month: ["month", "months"], status: ["status", "statuses"], source: ["source", "sources"] };

/** Counts campaigns or overlaps for each district, organisation, type, month and so on. Places and months with none are counted too: a gap is an answer. */
const countUp = (c, { campaigns, overlaps, districts, nameOf, from, fits, isPlace }) => {
  const inTime = (x) => x.end >= from && (!c.end || x.start <= c.end), isAnywhere = !c.district && !c.state;
  const things = c.measure === "campaigns" ? campaigns.filter((x) => fits(x) && inTime(x) && (isAnywhere || x.districts.some(isPlace))).map((x) => ({ ...x, sides: [x] }))
    : overlaps.filter((o) => inTime(o) && o.districts.some(isPlace) && [o.a, o.b].some(fits) && (!ONLY[c.measure] || kindOf(o) === ONLY[c.measure]) && (!c.open || !settledIn(o, c.district))).map((o) => ({ ...o, sides: [o.a, o.b] }));
  const last = c.end || things.reduce((m, x) => (x.end > m ? x.end : m), from), months = [];
  for (let m = monthOf(from); m.start <= last && months.length < 25; m = nextMonth(m.start)) months.push(m);
  const state = new Map(districts.map((d) => [d.code, d.state]));
  // When a person asks about one organisation, type or source, only that side of an overlap counts
  const sides = (x) => (c.for_each === "organisation" && c.organisation) || (c.for_each === "type" && c.category) || (c.for_each === "source" && c.source) || (c.for_each === "status" && c.status) ? x.sides.filter(fits) : x.sides;
  const keysOf = {
    district: (x) => x.districts.filter(isPlace), state: (x) => x.districts.filter(isPlace).map((d) => state.get(d)).filter(Boolean),
    month: (x) => months.filter((m) => x.end >= m.start && x.start <= m.end && x.end >= from).map((m) => m.start),
    organisation: (x) => sides(x).map((s) => s.org), type: (x) => sides(x).map((s) => s.category), status: (x) => sides(x).map((s) => s.status), source: (x) => sides(x).map((s) => (s.source === "HCM" ? "hcm" : "partner")),
  }[c.for_each];
  const count = new Map(c.for_each === "district" ? districts.filter((d) => isPlace(d.code)).map((d) => [d.code, 0]) : c.for_each === "state" ? districts.filter((d) => isPlace(d.code)).map((d) => [d.state, 0]) : c.for_each === "month" ? months.map((m) => [m.start, 0]) : []);
  things.forEach((x) => new Set(keysOf(x)).forEach((k) => count.set(k, (count.get(k) || 0) + 1)));
  const label = { district: nameOf, month: nameMonth, source: (k) => ({ hcm: "HCM", partner: "Partners" })[k] }[c.for_each] || ((k) => k);
  const way = c.order === "fewest" ? 1 : -1;
  const groups = [...count].map(([key, n]) => ({ key, label: label(key), count: n })).sort((a, b) => way * (a.count - b.count) || (c.for_each === "month" ? a.key.localeCompare(b.key) : a.label.localeCompare(b.label)));
  const unit = (n) => { const [one, many] = { campaigns: ["campaign", "campaigns"], overlaps: ["overlap", "overlaps"], clashes: ["clash", "clashes"], chances_to_combine: ["chance to combine", "chances to combine"] }[c.measure]; return `${n} ${c.open ? "open " : ""}${n === 1 ? one : many}`; };
  if (!things.length && c.order === "most") return { groups: [], text: c.measure === "campaigns" ? "No campaigns found." : `No ${c.open ? "open " : ""}${MEASURE_NAME[c.measure].toLowerCase()} found.` };
  if (!groups.length) return { groups, text: "There is nothing to count." };
  const top = groups.filter((g) => g.count === groups[0].count), names = listed(top.map((g) => g.label)), none = groups[0].count === 0;
  const lead = none ? `${names} ${top.length === 1 ? "has" : "have"} none.` : groups.length === 1 ? `${names}: ${unit(top[0].count)}.` : top.length === groups.length ? `${top.length > 4 ? `All ${groups.length} ${GROUP_NAME[c.for_each][1]}` : names} have the same: ${unit(top[0].count)} each.` : `${names} ${top.length === 1 ? "has" : "have"} the ${c.order}: ${unit(top[0].count)}${top.length === 1 ? "" : " each"}.`;
  const several = groups.reduce((n, g) => n + g.count, 0) > things.length;
  // HCM campaigns can arrive before their district is chosen
  const nowhere = ["district", "state"].includes(c.for_each) ? things.filter((x) => !x.districts.length).length : 0;
  return { groups, text: `${lead} ${unit(things.length)} in all${several ? `, and one can count in more than one ${GROUP_NAME[c.for_each][0]}` : ""}.${c.for_each === "month" && !c.end && months.length < 25 ? ` None after ${nameMonth(months.at(-1).start)}.` : ""}${nowhere ? ` ${nowhere} of them ${nowhere === 1 ? "has" : "have"} no district yet.` : ""}` };
};
/** The same reading as the Overlaps page: a recorded "needs a date change" makes it a clash. */
const kindOf = (o) => (o.decision === "clash" ? "clash" : o.type);

const ask = (label, ...checks) => ({ label, form: { kind: "checks", checks: checks.map(given) } });
/** Starts a campaign on dates that were found clear, or uses them for the one being added there. */
const add = ({ start, end }, c, open) => {
  const isHere = open && (!open.districts || open.districts.includes(c.district)), { kept, ...rest } = isHere ? open : {};
  return { label: isHere ? "Use these dates for the new campaign" : "Add a campaign on these dates", form: { kind: "add", draft: given({ category: rest.category || c.category, districts: rest.districts || [c.district], start, end, name: rest.name, status: rest.status }) } };
};

/**
 * For a message the calendar cannot answer: questions about the district the conversation was on, then
 * about the busiest ones. Each such reply moves on through the list, so the same three do not come back.
 */
const wayBack = ({ campaigns, here, nameOf, today }, asked) => {
  const count = new Map();
  campaigns.filter((x) => x.status !== "cancelled" && x.end >= today).forEach((x) => x.districts.forEach((d) => count.set(d, (count.get(d) || 0) + 1)));
  const busiest = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([d]) => d);
  const topic = asked.flatMap((f) => f.checks || []).findLast((c) => c.district)?.district || here;
  const [first, second] = [...new Set([topic, ...busiest].filter(Boolean))];
  const coming = (d) => d && ask(`What is coming to ${nameOf(d)}?`, { check: "coming", district: d });
  const free = (d) => d && ask(`When is ${nameOf(d)} free next?`, { check: "free", district: d, days: 5 });
  return [
    coming(first), free(first), topic ? ask(`What overlaps in ${nameOf(topic)}?`, { check: "overlaps", district: topic }) : ask("Which overlaps still need a decision?", { check: "overlaps", open: true }),
    ask("What is on in the next 2 weeks?", { check: "coming", start: today, end: addDays(today, 13) }), coming(second), ask("Which campaigns could be combined?", { check: "overlaps", only: "combine" }),
    topic && ask("Which overlaps still need a decision?", { check: "overlaps", open: true }), ask(`What is on in ${nameMonth(nextMonth(today).start)}?`, { check: "coming", ...nextMonth(today) }), free(second), ask("Which districts are busiest?", BUSIEST),
  ].filter(Boolean);
};
const isLost = (form) => ["read_only", "unsupported", "unrelated"].includes(form.kind) || (form.kind === "unclear" && form.missing === "question");

const BUSIEST = { check: "count", measure: "campaigns", for_each: "district", order: "most" };
/** Likely next questions. Each carries its own form, so choosing one does not use the AI. */
const suggest = (form, answers, { nameOf, today }, open) => {
  const c = form.checks?.at(-1), a = answers.at(-1);
  if (!c) return [];
  const { district, start, end, category } = c;
  const name = district && nameOf(district);
  const whenFree = district && ask(`When is ${name} free next?`, { check: "free", district, days: 5 });
  const month = (day) => ask(`What else is on in ${name} in ${nameMonth(day)}?`, { check: "coming", district, ...monthOf(day) });
  if (c.check === "dates") {
    if (a.passed) return [whenFree];
    if (a.free) return [add(a.free, c, open), month(start)];
    return [a.clear && ask(`What about ${readableRange(a.clear.start, a.clear.end)}?`, { check: "dates", district, ...a.clear, category }), a.combine && ask("Could we do a joint round?", { ...c, only: "combine" }), month(start)];
  }
  const which = { state: c.state, organisation: c.organisation, status: c.status, source: c.source }; // a follow-up keeps what was asked
  if (c.check === "count") {
    const top = a.groups.find((g) => g.count > 0), { for_each: by, order, measure, open } = c, scope = { district, start, end, category, ...which };
    const zoom = top && { district: { district: top.key, state: null }, state: { state: top.key }, organisation: { organisation: top.key }, type: { category: top.key }, month: by === "month" && monthOf(top.key), status: { status: top.key }, source: { source: top.key } }[by];
    if (zoom?.start && (start || today) > zoom.start) zoom.start = start || today;
    if (zoom?.end && end && end < zoom.end) zoom.end = end;
    return [zoom && order === "most" && ask(`Show the ${MEASURE_NAME[measure].toLowerCase()} ${{ district: "in", state: "in", month: "in", organisation: "of", type: "of type", status: "that are", source: "from" }[by]} ${top.label}`, measure === "campaigns" ? { check: "coming", ...scope, ...zoom } : { check: "overlaps", ...scope, ...zoom, only: ONLY[measure], open }),
      ["district", "month"].includes(by) && ask(order === "most" ? `Which ${GROUP_NAME[by][1]} have the fewest?` : `Which ${GROUP_NAME[by][1]} have the most?`, { ...c, order: order === "most" ? "fewest" : "most" }),
      measure === "campaigns" && by !== "status" && a.groups.length > 1 && ask("Where are the most clashes?", { ...c, for_each: "district", measure: "clashes", order: "most" })];
  }
  if (c.check === "free") return [a.free && add(a.free, c, open), a.free && month(a.free.start)];
  if (c.check === "coming") {
    const next = nextMonth(end || start || today);
    const listed = form.checks.filter((x) => x.check === "coming").map((x) => ({ check: "overlaps", district: x.district, start: x.start, end: x.end, category: x.category, state: x.state, organisation: x.organisation, status: x.status, source: x.source }));
    return answers.some((x) => x.rows.length) ? [answers.some((x) => x.rows.length > 1) && ask("Do any of these overlap?", ...listed), whenFree]
      : [end && ask(`What about ${nameMonth(next.start)}?`, { check: "coming", district, ...next, category, ...which }), whenFree];
  }
  if (c.check === "overlaps") return [a.combine && a.rows.some((r) => r.type === "clash") && ask("Which could be combined?", { ...c, only: "combine" }), district && !a.rows.length && ask(`What is coming to ${name}?`, { check: "coming", district }), whenFree];
  return [a.rows.length > 0 && ask("Does it overlap with anything?", { check: "overlaps", ids: c.ids })];
};

const note = (form) => (form.unused ? { note: `I could not take this into account: ${form.unused.map((x) => `“${x}”`).join(", ")}.` } : {});

/** The whole reply to one checked form. `asked` holds earlier forms, so a suggestion never repeats one. */
export const replyTo = (form, context, asked = []) => {
  const done = new Set([form, ...asked].map((f) => JSON.stringify(f)));
  const fresh = (list) => list.filter((s) => s && (s.form.kind === "add" || !done.has(JSON.stringify(s.form))));
  const strip = ({ title, text, rows, free, groups }) => ({ title, text, rows, ...(free ? { free } : {}), ...(groups ? { groups: groups.map(({ label, count }) => ({ label, count })) } : {}) });
  const open = openDraft(asked);
  if (form.kind === "created") return { form, ...replyToCreated(form, context) };
  if (form.kind === "add" && !form.stopped) return { form, ...replyToAdd(form, context), ...note(form) };
  if (form.stopped) return { form, text: "All right, I stopped. Nothing was created.", answers: [], next: fresh(wayBack(context, asked)).slice(0, 3) };
  const answers = (form.checks || []).map((c) => runCheck(c, context));
  const text = form.kind === "unclear" ? `${form.said ? `“${form.said}” ${form.missing === "organisation" ? "is not an organisation with campaigns" : "is not a district"} in this calendar. ` : ""}${ASK_BACK[form.missing]}` : SAY[form.kind] || "";
  let next = suggest(form, answers, context, open);
  if (isLost(form)) {
    const way = wayBack(context, asked), since = asked.findLastIndex((f) => f.checks?.some((c) => c.district)); // a new district starts the list again
    const from = (3 * asked.slice(since + 1).filter(isLost).length) % way.length;
    next = [...way.slice(from), ...way.slice(0, from)];
  }
  next = fresh(next);
  // A question in the middle of adding a campaign does not lose it
  if (open && !next.slice(0, 3).some((s) => s.form.kind === "add")) next = [...next.slice(0, 2), { label: "Continue with the new campaign", form: { kind: "add", draft: open } }];
  return { form, text, answers: answers.map(strip), next: next.slice(0, 3), ...note(form) };
};
