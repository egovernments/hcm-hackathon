// "Ask the calendar". An AI model turns a question into a small form. Everything here is ours: it checks
// that form, runs the same rules as the rest of the calendar, writes the answer and suggests what to ask next.
import { CATEGORIES } from "./categories.js";
import { addDays, daysBetween, isDay, readable, readableRange } from "./dates.js";
import { gapBetween, overlapsWith, suggestClearDates } from "./overlaps.js";

export const MAX_QUESTION = 300, MAX_CHECKS = 3, MAX_ENTRIES = 20;
export const KINDS = ["checks", "add", "unclear", "too_many", "read_only", "unsupported", "unrelated"];
export const CHECKS = ["coming", "dates", "free", "overlaps", "campaign"];
const ASK_BACK = {
  district: "Which district do you mean?",
  dates: "Which dates do you mean? For example, 1 to 3 February 2027.",
  category: "Which type of campaign do you mean? For example, Polio or Vitamin A.",
  item: "Which campaign do you mean? I could not match that to the last list.",
  question: "I did not understand that. Could you put it another way?",
};
export const MISSING = Object.keys(ASK_BACK);
const SAY = {
  too_many: `I can compare ${MAX_CHECKS} at a time. Which ${MAX_CHECKS}?`,
  read_only: "I cannot change anything. To edit or cancel your campaign, open it in the calendar. To plan together or record a decision, use the Overlaps tab.",
  unsupported: "I cannot answer that one. I can list campaigns by district, dates and type, check dates, find clear dates, and find overlaps.",
  unrelated: "I can only answer questions about the campaigns in this calendar.",
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const tidy = (v, max) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const given = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
const unclear = (missing, said) => ({ kind: "unclear", ...given({ missing, said }) });

/** Returns a checked copy, or {kind: "unclear"} naming what to ask back. */
const readCheck = (c, { find, today, shown }) => {
  if (!CHECKS.includes(c?.check)) return unclear("question");
  let district = null, ids = null;
  if (c.district) {
    district = find(c.district);
    if (typeof district !== "string") return unclear("district", tidy(c.district, 60)); // also when two states share the name
  }
  if (Array.isArray(c.ids) || Number.isInteger(c.item)) {
    ids = Array.isArray(c.ids) ? c.ids : shown[c.item - 1];
    if (!Array.isArray(ids) || !ids.length || ids.length > 2 || !ids.every((id) => typeof id === "string" && id.length <= 80)) return unclear("item");
  }
  let start = c.start || null, end = c.end || null;
  if ((start && !isDay(start)) || (end && !isDay(end))) return unclear("dates");
  if (end && !start) start = today;
  if (end && (end < start || daysBetween(start, end) > 730)) return unclear("dates");
  const typed = tidy(c.category, 80);
  const category = CATEGORIES.find((x) => x.toLowerCase() === typed.toLowerCase()) || typed || null;
  const only = ["clash", "combine"].includes(c.only) ? c.only : null;
  switch (c.check) {
    case "coming": return given({ check: "coming", district, start, end, category });
    case "dates":
      if (!district) return unclear("district");
      if (!start) return unclear("dates");
      if (only && !category) return unclear("category");
      return given({ check: "dates", district, start, end: end || start, category, only });
    case "free":
      if (!district) return unclear("district");
      return given({ check: "free", district, start, days: Number.isInteger(c.days) && c.days >= 1 && c.days <= 60 ? c.days : 5 });
    case "overlaps": return given({ check: "overlaps", district, start, end, category, only, ids, open: c.open === true || null });
    default: return ids ? { check: "campaign", ids } : unclear("item");
  }
};

/** What was said about a campaign to add. Anything that cannot be used is left out: the person fills it in. */
const readAdd = (c, { find, today }) => {
  const district = c?.district ? find(c.district) : null;
  const start = isDay(c?.start) && c.start > today ? c.start : null;
  const end = start && (isDay(c.end) && c.end >= start && daysBetween(start, c.end) <= 730 ? c.end : start);
  const typed = tidy(c?.category, 80);
  return given({ district: typeof district === "string" ? district : null, start, end, category: CATEGORIES.find((x) => x.toLowerCase() === typed.toLowerCase()) || typed || null });
};

/** Checks a form from the AI model, or one that a browser saved. Neither is trusted. */
export const readForm = (input, context) => {
  if (!KINDS.includes(input?.kind)) return unclear("question");
  if (input.kind === "unclear") return unclear(MISSING.includes(input.missing) ? input.missing : "question", tidy(input.said, 60) || null);
  if (input.kind === "add") return { kind: "add", checks: [readAdd(Array.isArray(input.checks) ? input.checks[0] : null, context)] };
  if (input.kind !== "checks") return { kind: input.kind };
  if (!Array.isArray(input.checks) || !input.checks.length) return unclear("question");
  if (input.checks.length > MAX_CHECKS) return { kind: "too_many" };
  const checks = input.checks.map((c) => readCheck(c, context));
  return checks.find((c) => c.kind) || { kind: "checks", checks };
};

const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const nameMonth = (day) => monthName.format(new Date(day));
const monthOf = (day) => { const start = `${day.slice(0, 7)}-01`; return { start, end: addDays(`${addDays(start, 31).slice(0, 7)}-01`, -1) }; };
const nextMonth = (day) => monthOf(addDays(monthOf(day).end, 1));

/**
 * One answer: a title that repeats what was understood, a sentence, and rows. Each row is one campaign,
 * or the two campaigns of an overlap. The page fills in names and dates from the calendar it already has.
 */
const runCheck = (c, { campaigns, overlaps, today, windowDays, nameOf }) => {
  const live = campaigns.filter((x) => x.status !== "cancelled");
  const place = c.district ? nameOf(c.district) : "All districts";
  const when = c.end ? readableRange(c.start, c.end) : c.start ? `from ${readable(c.start)}` : "from today";
  const title = [place, when, c.category].filter(Boolean).join(", ");
  const from = c.start || today;

  if (c.check === "coming") {
    const found = live.filter((x) => (!c.district || x.districts.includes(c.district)) && x.end >= from && (!c.end || x.start <= c.end) && (!c.category || x.category.toLowerCase() === c.category.toLowerCase()))
      .sort((a, b) => a.start.localeCompare(b.start));
    return { title, text: found.length ? `${plural(found.length, "campaign")}.` : "No campaigns in the calendar.", rows: found.map((x) => ({ ids: [x.id] })) };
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
  if (c.check === "overlaps") {
    const found = overlaps.filter((o) => (!c.district || o.districts.includes(c.district)) && o.end >= from && (!c.end || o.start <= c.end) && (!c.only || kindOf(o) === c.only)
      && (!c.category || [o.a, o.b].some((x) => x.category.toLowerCase() === c.category.toLowerCase())) && (!c.ids || c.ids.some((id) => o.a.id === id || o.b.id === id))).sort((a, b) => a.start.localeCompare(b.start));
    const isSettled = (o) => o.decision === "dismissed" || (c.district ? o.joint.includes(c.district) : o.settled);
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
/** The same reading as the Overlaps page: a recorded "needs a date change" makes it a clash. */
const kindOf = (o) => (o.decision === "clash" ? "clash" : o.type);

const ask = (label, ...checks) => ({ label, form: { kind: "checks", checks: checks.map(given) } });
const add = ({ start, end }, c) => ({ label: "Add a campaign on these dates", add: given({ districts: [c.district], start, end, category: c.category }) });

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
    topic && ask("Which overlaps still need a decision?", { check: "overlaps", open: true }), ask(`What is on in ${nameMonth(nextMonth(today).start)}?`, { check: "coming", ...nextMonth(today) }), free(second),
  ].filter(Boolean);
};
const isLost = (form) => ["read_only", "unsupported", "unrelated"].includes(form.kind) || (form.kind === "unclear" && form.missing === "question");

/** Likely next questions. Each carries its own form, so choosing one does not use the AI. */
const suggest = (form, answers, { nameOf, today }) => {
  const c = form.checks?.at(-1), a = answers.at(-1);
  if (!c) return [];
  const { district, start, end, category } = c;
  const name = district && nameOf(district);
  const whenFree = district && ask(`When is ${name} free next?`, { check: "free", district, days: 5 });
  const month = (day) => ask(`What else is on in ${name} in ${nameMonth(day)}?`, { check: "coming", district, ...monthOf(day) });
  if (c.check === "dates") {
    if (a.passed) return [whenFree];
    if (a.free) return [add(a.free, c), month(start)];
    return [a.clear && ask(`What about ${readableRange(a.clear.start, a.clear.end)}?`, { check: "dates", district, ...a.clear, category }), a.combine && ask("Could we do a joint round?", { ...c, only: "combine" }), month(start)];
  }
  if (c.check === "free") return [a.free && add(a.free, c), a.free && month(a.free.start)];
  if (c.check === "coming") {
    const next = nextMonth(end || start || today);
    const listed = form.checks.filter((x) => x.check === "coming").map((x) => ({ check: "overlaps", district: x.district, start: x.start, end: x.end, category: x.category }));
    return answers.some((x) => x.rows.length) ? [answers.some((x) => x.rows.length > 1) && ask("Do any of these overlap?", ...listed), whenFree]
      : [end && ask(`What about ${nameMonth(next.start)}?`, { check: "coming", district, ...next, category }), whenFree];
  }
  if (c.check === "overlaps") return [a.combine && a.rows.some((r) => r.type === "clash") && ask("Which could be combined?", { ...c, only: "combine" }), district && !a.rows.length && ask(`What is coming to ${name}?`, { check: "coming", district }), whenFree];
  return [a.rows.length > 0 && ask("Does it overlap with anything?", { check: "overlaps", ids: c.ids })];
};

/** Opens the form with what was said, after showing what those dates would meet. Saving stays with the person. */
const replyToAdd = (form, context) => {
  const { district, ...rest } = form.checks[0];
  const answer = district && rest.start ? runCheck({ check: "dates", ...form.checks[0] }, context) : null;
  const said = [district && context.nameOf(district), rest.start && readableRange(rest.start, rest.end), rest.category].filter(Boolean);
  const clear = answer?.clear;
  return {
    text: `${said.length ? `I can open the form with what you told me: ${said.join(", ")}.` : "I can open the form for you."} Check it, then save it yourself.`, answers: answer ? [answer] : [],
    next: [{ label: said.length ? "Open the filled-in form" : "Add a campaign", add: given({ ...(district ? { districts: [district] } : {}), ...rest }) },
      clear && { label: `Use ${readableRange(clear.start, clear.end)} instead`, add: given({ ...rest, districts: [district], ...clear }) }],
  };
};

/** The whole reply to one checked form. `asked` holds earlier forms, so a suggestion never repeats one. */
export const replyTo = (form, context, asked = []) => {
  const done = new Set([form, ...asked].map((f) => JSON.stringify(f)));
  const fresh = (list) => list.filter((s) => s && (s.add || !done.has(JSON.stringify(s.form))));
  const strip = ({ title, text, rows, free }) => ({ title, text, rows, ...(free ? { free } : {}) });
  if (form.kind === "add") {
    const { text, answers, next } = replyToAdd(form, context);
    const { district } = form.checks[0], way = wayBack(context, [...asked, form]);
    return { form, text, answers: answers.map(strip), next: [...fresh(next), ...(answers.length ? [] : fresh(way).filter((s) => s.form.checks[0].check === "free" || (!district && s.form.checks[0].check === "coming")))].slice(0, 3) };
  }
  const answers = (form.checks || []).map((c) => runCheck(c, context));
  const text = form.kind === "unclear" ? `${form.said ? `“${form.said}” is not a district in this calendar. ` : ""}${ASK_BACK[form.missing]}` : SAY[form.kind] || "";
  let next = suggest(form, answers, context);
  if (isLost(form)) {
    const way = wayBack(context, asked), since = asked.findLastIndex((f) => f.checks?.some((c) => c.district)); // a new district starts the list again
    const from = (3 * asked.slice(since + 1).filter(isLost).length) % way.length;
    next = [...way.slice(from), ...way.slice(0, from)];
  }
  return { form, text, answers: answers.map(strip), next: fresh(next).slice(0, 3) };
};
