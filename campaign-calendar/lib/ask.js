// "Ask the calendar". An AI model turns a question into a small form. Everything here is ours: it checks
// that form, runs the same rules as the rest of the calendar, writes the answer and suggests what to ask next.
// Only when no step fits does the model write a query instead: see search.js.
import { addDays, readableRange } from "./dates.js";
import { given, listed, openDraft, readAdd, replyToAdd, replyToCreated, tidy } from "./ask-add.js";
import { alertWarning } from "./learned.js";
import { MAX_CHECKS, MAX_STEPS, groupName, list, measureName, monthOf, nameMonth, nextMonth, readPlan, runPlan, unclear } from "./plan.js";
import { readSearch, replyToSearch } from "./search.js";

export const MAX_QUESTION = 300, MAX_ENTRIES = 20;
export const KINDS = ["checks", "add", "unclear", "too_many", "read_only", "search", "help", "unsupported", "unrelated"];
/** What the person is trying to do. It only decides which suggestions come first. */
export const GOALS = ["planning", "clashes", "overview"];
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
  too_many: `That is too much for one answer. I can give up to ${MAX_CHECKS} answers at a time. Which part first?`,
  read_only: "I can add a campaign, but I cannot change anything that is already in the calendar. To edit or cancel your campaign, open it in the calendar. To plan together or record a decision, use the Overlaps tab.",
  unsupported: "The calendar does not hold that. It knows each campaign's name, type, organisation, districts, dates and status, its overlaps, decisions, merges and objections, how earlier campaigns went, places they missed, how their dates changed, and open emergency alerts.",
  unrelated: "I can only answer questions about the campaigns in this calendar.",
};

/** The person's own words for what no check could use. */
const unusedOf = ({ unused }) => { const list = (Array.isArray(unused) ? unused : []).filter((x) => typeof x === "string").map((x) => tidy(x, 60)).filter(Boolean).slice(0, 4); return list.length ? { unused: [...new Set(list)] } : {}; };

/** "Add polio in the quietest district": what a plan found goes into the new campaign, and its steps are shown. */
const fromPlan = (input, context) => {
  const plan = Array.isArray(input.checks) && input.checks.length ? readPlan(input.checks.map((c) => (c?.check === "count" && !c.take ? { ...c, take: 1 } : c)), context) : {};
  if (!plan.steps) return input;
  const results = runPlan(plan.steps, context, true), found = (...kinds) => results.findLast((r) => kinds.includes(r.out.kind) && r.out.keys.length)?.out;
  const place = found("district", "state"), dates = found("dates")?.keys[0], c = input.campaign || {};
  return { ...input, campaign: { ...c, ...(place ? { districts: place.keys } : {}), ...(dates || {}) }, how: results.map(({ n, answer }) => ({ n, title: answer.title, text: answer.text })) };
};

/** Questions about the calendar itself. Claude only chooses the topic. */
const HELP = {
  clash: "A clash is two campaigns in the same district, on the same days or up to 7 days apart, that get in each other's way. They deliver the same thing, or need the same health workers and households. Usually one moves its dates.",
  combine: "A chance to combine is two campaigns, close in place and time, that one visit could deliver together, such as polio and vitamin A. Usually you merge them into one bar. It is a suggestion, and you decide.",
  joint_round: "Merging shows two campaigns as one bar in the districts they share. Drag one bar onto the other in the calendar, or open a campaign and choose Merge with. If both are yours, it happens at once. If the other belongs to another organisation, they have to agree first. A coordinator answers for HCM. Either side can separate them again, and the campaigns themselves do not change.",
  status: "Planned: the dates may still change. Confirmed: the dates are fixed. Completed: it has finished. Cancelled: it will not take place, and it is left out of overlaps. On its first day a campaign counts as running only once its organisation says that it has started. Until then it shows that the start is not confirmed.",
  add: "Tell me the type, districts and dates, and I will ask for what is missing. Or choose Add campaign. You need to be signed in to save it.",
  import: "Choose Import, then upload a file or link your sheet. You check every campaign before it is published.",
  change: "Open your campaign in the calendar and choose Edit. Only the organisation that owns a campaign can change it. A campaign that is in HCM is changed there.",
  decide: "Open the Overlaps tab. There you can record that dates need to change, that there is no problem, or merge the two campaigns. Everyone can see the decision.",
  follow: "Choose Get alerts to put the calendar into Google, Outlook or Apple Calendar, or to get emails about a district. If you are signed in, you find it under your organisation's name.",
  insights: "The Insights tab shows what earlier campaigns teach the next ones: how they went, what was difficult, what worked, and which places were missed. When you plan a campaign, the form shows what applies to it. Fixed rules do this, not AI.",
  results: "When your campaign is over, open it and choose Yes, it has finished, then Add results. Enter how many people you planned and reached in each district, and what was difficult. You decide whether other organisations see the lesson, and whether your name is on it. They never see the numbers.",
  missed: "A place that a campaign missed stays on the Insights tab until another campaign takes it. When you plan the same type there, you can tick Will you cover them. After that campaign, its organisation says whether the places were reached.",
  verified: "A coordinator checks who is behind an organisation, then verifies it. Until then, everyone sees Not verified beside its name, and it cannot read lessons that others share. It can already add campaigns.",
  emergency: "A coordinator chooses Emergency alert, picks the districts, writes what has happened and sees how many people it reaches. Sending takes a second press. It goes by email to health workers there, organisations with a campaign there soon, and people who follow the district. Coordinators, and organisations with a campaign there soon, see a red notice at the top until the last day the coordinator chose, two weeks if nothing else is set. An organisation can close it for itself. Everyone still sees it when they choose the district, and is warned when planning there. Coordinators can change the alert or end it earlier. There is no SMS, and the calendar does not detect outbreaks.",
  find_workers: "Coordinators open a campaign and choose Find workers. It suggests health workers in its districts whose work fits the campaign type, and can email those you tick.",
  sign_in: "Viewing needs no account. To add campaigns, choose Sign in. A new organisation can join there with its name, an email and a password.",
  hcm: "Campaigns in HCM appear here by themselves, and their dates follow HCM. Partners add their own campaigns here. Campaigns that run in HCM are created in HCM.",
  visibility: "Everyone can see campaigns, overlaps, decisions and merges. Microplan links, health workers' names and email addresses are shown only to those who need them. Numbers from past campaigns are for their owner and coordinators. Lessons are for verified organisations, if the owner shares them. Earlier dates of a campaign, and why they changed, are for its owner and coordinators. Everyone sees that there is an emergency alert, and signed-in organisations also see its message.",
  ai: "Claude, an AI service, reads your question. The calendar's own rules find the answer. For an unusual question, Claude writes a search, and the calendar runs it. Claude is not shown the result. When you merge two campaigns, Claude also writes a suggestion. For that it is sent their types, dates, districts and results, without names.",
  abilities: "I can list, count, compare and add up campaigns, check dates, find clear dates, find overlaps and ways to settle them, say how earlier campaigns went and which places were missed, show emergency alerts, and add a campaign. If a question is unusual, I try a special search.",
};
export const TOPICS = Object.keys(HELP);
const helpWith = (topic, { today, me, windowDays }) => ({ today: `Today is ${readableRange(today, today)}.`, me: me ? `You are signed in as ${me}.` : "You are not signed in." })[topic] || HELP[topic].replace("up to 7 days apart", `up to ${windowDays} days apart`);

/** Checks a form from the AI model, or one that a browser saved. Neither is trusted. */
export const readForm = (input, context) => {
  if (![...KINDS, "created"].includes(input?.kind)) return unclear("question");
  if (input.kind === "unclear") return unclear(MISSING.includes(input.missing) ? input.missing : "question", tidy(input.said, 60) || null);
  if (input.kind === "add") return { ...readAdd(input.draft ? input : fromPlan(input, context), context), ...unusedOf(input) };
  if (input.kind === "created") return typeof input.id === "string" && input.id.length <= 80 ? { kind: "created", id: input.id } : unclear("question");
  if (input.kind === "search") return readSearch(input);
  if (input.kind === "help") return [...TOPICS, "today", "me"].includes(input.topic) ? { kind: "help", topic: input.topic } : { kind: "help", topic: "abilities" };
  if (input.kind !== "checks") return { kind: input.kind };
  const plan = readPlan(input.checks, context);
  return plan.steps ? { kind: "checks", checks: plan.steps, ...(["planning", "clashes"].includes(input.goal) ? { goal: input.goal } : {}), ...unusedOf(input) } : plan;
};

const ask = (label, ...checks) => ({ label, form: { kind: "checks", checks: checks.map(given) } });
/** Starts a campaign on dates that were found clear, or uses them for the one being added there. */
const add = ({ start, end }, c, open) => {
  const isHere = open && (!open.districts || list(c.district).every((d) => open.districts.includes(d))), { kept, ...rest } = isHere ? open : {};
  return { label: isHere ? "Use these dates for the new campaign" : "Add a campaign on these dates", form: { kind: "add", draft: given({ category: rest.category || list(c.category)[0], districts: rest.districts || list(c.district), start, end, name: rest.name, status: rest.status }) } };
};

/**
 * For a message the calendar cannot answer: questions about the district the conversation was on, then
 * about the busiest ones. Each such reply moves on through the list, so the same three do not come back.
 */
const wayBack = ({ campaigns, here, nameOf, today }, asked) => {
  const count = new Map();
  campaigns.filter((x) => x.status !== "cancelled" && x.end >= today).forEach((x) => x.districts.forEach((d) => count.set(d, (count.get(d) || 0) + 1)));
  const busiest = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([d]) => d);
  const topic = list(asked.flatMap((f) => f.checks || []).findLast((c) => c.district)?.district)[0] || here;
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
const suggest = (checks, answers, { nameOf, today, learned }, open) => {
  const c = checks.at(-1), a = answers.at(-1);
  if (!c) return [];
  const { district, start, end, category } = c;
  const name = district && listed(list(district).map(nameOf));
  const whenFree = district && ask(`When is ${name} free next?`, { check: "free", district, days: 5 });
  /** What earlier campaigns of this type teach, when there is something this person may see. */
  const learn = district && learned?.results.some((r) => list(district).includes(r.district) && (!category || list(category).includes(r.category))) && ask(`What did earlier campaigns learn in ${name}?`, { check: "results", district, category });
  const month = (day) => ask(`What else is on in ${name} in ${nameMonth(day)}?`, { check: "coming", district, ...monthOf(day) });
  if (c.check === "dates") {
    if (a.passed) return [whenFree];
    if (a.free) return [add(a.free, c, open), learn, month(start)];
    return [a.clear && ask(`What about ${readableRange(a.clear.start, a.clear.end)}?`, { check: "dates", district, ...a.clear, category }), a.combine && ask("Could we merge with another campaign?", { ...c, only: "combine" }), learn, month(start)];
  }
  if (c.check === "results") return [a.cards && ask("Which places were missed?", { ...c, check: "missed", weak: null }), !c.weak && a.cards && ask("Where were people missed?", { ...c, weak: true }), whenFree];
  if (c.check === "missed") return [!c.open && a.waiting > 0 && a.waiting < a.cards.length && ask("Which of them does nobody cover yet?", { ...c, open: true }), a.cards && ask("What was difficult?", { ...c, check: "results", open: null, weak: true }), whenFree];
  if (c.check === "emergencies") return [a.rows.length > 1 && ask("Do these campaigns overlap?", { check: "overlaps", district }), district && ask(`What did earlier campaigns learn in ${name}?`, { check: "results", district })];
  const which = { state: c.state, organisation: c.organisation, status: c.status, source: c.source, progress: c.progress, name: c.name, include_past: c.include_past, min_days: c.min_days, max_days: c.max_days }; // a follow-up keeps what was asked
  if (c.check === "count") {
    const { for_each: by, order, measure, open: isOpen, with_organisation, with_category, with_source } = c, groups = a.groups || [], isLimited = c.at_least !== undefined || c.at_most !== undefined;
    const top = groups.find((g) => g.count > 0), scope = { district, start, end, category, ...which }, quiet = by === "district" && order === "fewest" && groups[0];
    const zoom = top && { district: { district: top.key, state: null }, state: { state: top.key }, organisation: { organisation: top.key }, type: { category: top.key }, month: by === "month" && monthOf(top.key), status: { status: top.key }, source: { source: top.key } }[by];
    if (zoom?.start && (start || today) > zoom.start) zoom.start = start || today;
    if (zoom?.end && end && end < zoom.end) zoom.end = end;
    return [zoom && order === "most" && !c.take && ask(`Show the ${measureName(measure)} ${{ district: "in", state: "in", month: "in", organisation: "of", type: "of type", status: "that are", source: "from" }[by]} ${top.label}`, measure === "campaigns" ? { check: "coming", ...scope, ...zoom } : { check: "overlaps", ...scope, ...zoom, only: { clashes: "clash", chances_to_combine: "combine" }[measure], open: isOpen, with_organisation, with_category, with_source }),
      quiet && ask(`When is ${quiet.label} free next?`, { check: "free", district: quiet.key, days: 5 }),
      ["district", "month"].includes(by) && !isLimited && ask(order === "most" ? `Which ${groupName(by)} have the fewest?` : `Which ${groupName(by)} have the most?`, { ...c, order: order === "most" ? "fewest" : "most" }),
      measure === "campaigns" && by !== "status" && groups.length > 1 && !isLimited && ask("Where are the most clashes?", { ...c, for_each: "district", measure: "clashes", order: "most", take: null })];
  }
  if (c.check === "free") return [a.free && add(a.free, c, open), a.free && month(a.free.start), learn];
  if (c.check === "coming") {
    if (a.unsure) return [ask("Which starts are not confirmed?", { ...c, progress: "not_confirmed" }), a.rows.length > 1 && ask("Do any of these overlap?", { ...c, check: "overlaps" }), whenFree];
    const next = nextMonth(end || start || today);
    const same = checks.filter((x) => x.check === "coming").map((x) => ({ ...x, check: "overlaps" }));
    return answers.some((x) => x.rows.length) ? [answers.some((x) => x.rows.length > 1) && !checks.some((x) => x.take) && ask("Do any of these overlap?", ...same), whenFree]
      : [end && ask(`What about ${nameMonth(next.start)}?`, { check: "coming", district, ...next, category, ...which }), whenFree];
  }
  if (c.check === "fix") return [a.rows.length > 0 && ask("Show these clashes", { ...c, check: "overlaps", only: "clash", open: true }), whenFree];
  if (c.check === "sets") return [];
  if (c.check === "calc") { const { calc, for_each, order, take, at_least, at_most, ...scope } = c; return [ask("Show these campaigns", { ...scope, check: "coming" }), !for_each && ask("Show it for each district", { ...c, for_each: "district", order: "most" }), for_each === "district" && ask("Show it for each month", { ...c, for_each: "month" })]; }
  if (c.check === "overlaps") return [a.open > 0 && a.open < a.rows.length && ask(`Show only the ${a.open} still open`, { ...c, open: true }), a.open > 0 && a.rows.some((r) => r.type === "clash") && ask("Which could be settled by moving one campaign?", { ...c, check: "fix", only: null, open: null }), a.combine && a.rows.some((r) => r.type === "clash") && ask("Which could be combined?", { ...c, only: "combine" }), district && !a.rows.length && ask(`What is coming to ${name}?`, { check: "coming", district }), whenFree];
  return [a.rows.length > 0 && ask("Does it overlap with anything?", { check: "overlaps", ids: c.ids })];
};

const note = (form) => (form.unused ? { note: `I could not take this into account: ${form.unused.map((x) => `“${x}”`).join(", ")}.` } : {});

/** The whole reply to one checked form. `asked` holds earlier forms, so a suggestion never repeats one. */
export const replyTo = (form, context, asked = []) => {
  const keyOf = ({ goal, unused, ...f }) => JSON.stringify(f), done = new Set([form, ...asked].map(keyOf));
  const fresh = (list) => list.filter((s) => s && (s.form.kind === "add" || !done.has(keyOf(s.form))));
  const strip = ({ title, text, rows, free, groups, table, cards }) => ({ title, text, rows, ...(table ? { table } : {}), ...(cards ? { cards } : {}), ...(free ? { free } : {}), ...(groups ? { groups: groups.map(({ label, count, text }) => given({ label, count, text })) } : {}) });
  const open = openDraft(asked);
  if (form.kind === "created") return { form, ...replyToCreated(form, context) };
  if (form.kind === "search") return { ...replyToSearch(form, context.found), next: open ? [{ label: "Continue with the new campaign", form: { kind: "add", draft: open } }] : [] };
  if (form.kind === "help") return { form, text: helpWith(form.topic, context), answers: [], next: open ? [{ label: "Continue with the new campaign", form: { kind: "add", draft: open } }] : fresh(wayBack(context, asked)).slice(0, 3) };
  if (form.kind === "add" && !form.stopped) {
    const more = [note(form).note, form.draft?.districts && alertWarning(context.alerts, form.draft.districts, context.nameOf)].filter(Boolean).join(" ");
    return { form, ...replyToAdd(form, context), ...(more ? { note: more } : {}) };
  }
  if (form.stopped) return { form, text: "All right, I stopped. Nothing was created.", answers: [], next: fresh(wayBack(context, asked)).slice(0, 3) };
  const results = runPlan(form.checks || [], context), shown = results.filter((r) => r.shown), answers = shown.map((r) => r.answer);
  const steps = results.filter((r) => !r.shown).map(({ n, answer }) => ({ n, title: answer.title, text: answer.text }));
  const text = form.kind === "unclear" ? `${form.said ? `“${form.said}” ${form.missing === "organisation" ? "is not an organisation with campaigns" : "is not a district"} in this calendar. ` : ""}${ASK_BACK[form.missing]}` : SAY[form.kind] || "";
  // A step that used several months or a list of campaigns cannot be asked again as a simple question
  const simple = shown.length > 0 && shown.every((r) => r.step && !r.step.within && !r.step.ranges);
  let next = simple ? suggest(shown.map((r) => r.step), answers, context, open).filter(Boolean) : [];
  // Districts that were found, such as those with polio but no vitamin A, lead on to what is there
  const at = shown.length === 1 && shown[0].out.kind === "district" && shown[0].out.keys.length && (["sets", "missed"].includes(shown[0].step?.check) || shown[0].step?.at_least) ? shown[0] : null;
  if (at && form.checks.length < MAX_STEPS) next = [ask("What is coming there?", ...form.checks, { check: "coming", use: [at.n] }), at.out.keys.length < 6 && ask(at.out.keys.length === 1 ? "When is it free next?" : "When are they all free?", ...form.checks, { check: "free", use: [at.n], days: 5 }), ...next].filter(Boolean);
  const goal = form.goal || asked.findLast((f) => f.goal)?.goal, fitsGoal = (s) => (s.form.kind === "add" || ["free", "dates"].includes(s.form.checks.at(-1).check)) === (goal === "planning") && (goal === "planning" || ["overlaps", "fix"].includes(s.form.checks.at(-1).check));
  if (goal) next = [...next.filter(fitsGoal), ...next.filter((s) => !fitsGoal(s))];
  if (isLost(form)) {
    const way = wayBack(context, asked), since = asked.findLastIndex((f) => f.checks?.some((c) => c.district)); // a new district starts the list again
    const from = (3 * asked.slice(since + 1).filter(isLost).length) % way.length;
    next = [...way.slice(from), ...way.slice(0, from)];
  }
  next = fresh(next);
  // A question in the middle of adding a campaign does not lose it
  if (open && !next.slice(0, 3).some((s) => s.form.kind === "add")) next = [...next.slice(0, 2), { label: "Continue with the new campaign", form: { kind: "add", draft: open } }];
  return { form, text, answers: answers.map(strip), next: next.slice(0, 3), ...(steps.length ? { steps } : {}), ...note(form) };
};
