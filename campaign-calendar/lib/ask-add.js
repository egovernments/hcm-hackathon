// Adding a campaign in "Ask the calendar". The AI only reads what each message says. Everything here is ours:
// it keeps the draft, decides what to ask next, looks for overlaps, and shows the summary. Only the Create button saves.
import { CATEGORIES } from "./categories.js";
import { addDays, daysBetween, isDay, readable, readableRange } from "./dates.js";
import { overlapsWith, suggestClearDates } from "./overlaps.js";

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const tidy = (v, max) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
export const given = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
export const listed = (words) => new Intl.ListFormat("en-GB").format(words.length > 4 ? [...words.slice(0, 3), `${words.length - 3} more`] : words);
export const readCategory = (v) => { const typed = tidy(v, 80); return CATEGORIES.find((x) => x.toLowerCase() === typed.toLowerCase()) || typed || null; };
export const plain = (v) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether these words are in the question. What Claude adds in its own words is never shown. */
export const isIn = (words, question) => Boolean(plain(words)) && ` ${plain(question)} `.includes(` ${plain(words)} `);

export const ACCEPTS = ["none", "suggestion", "keep_dates", "change", "stop"];
const MAX_DAYS = 730, USUAL_DAYS = 5, NOTICE_DAYS = 30; // the same start as the empty form

/** Keeps what can be used, and says what could not. */
const clean = (r, { find, today, districts: all = [] }) => {
  const codes = [], unknown = [];
  (Array.isArray(r.districts) ? r.districts : []).slice(0, 200).map((d) => tidy(d, 120)).filter(Boolean).forEach((d) => {
    const code = find(d), state = all.filter((x) => x.state && x.state.toLowerCase() === d.toLowerCase()).map((x) => x.code);
    if (typeof code === "string") codes.push(code); else if (state.length) codes.push(...state); else unknown.push(d.slice(0, 60));
  });
  const isLate = isDay(r.start) && r.start <= today, start = isDay(r.start) && !isLate ? r.start : null;
  const end = start && isDay(r.end) && r.end >= start && daysBetween(start, r.end) <= MAX_DAYS ? r.end : null;
  return {
    draft: given({
      category: readCategory(r.category)?.replace(/^\p{Ll}/u, (x) => x.toUpperCase()), districts: codes.length ? [...new Set(codes)] : null, start, end,
      kept: (r.kept === true && codes.length && end && true) || null, name: tidy(r.name, 120) || null, status: r.status === "confirmed" ? "confirmed" : null,
    }),
    problems: given({ unknown: unknown.length ? unknown.slice(0, 4) : null, late: isLate || null, wrong: (start && r.end && !end) || null }),
  };
};
const near = (d, { campaigns, windowDays, made }) => overlapsWith({ id: null, ...d }, campaigns.filter((c) => !made?.has(c.id)), windowDays).sort((a, b) => a.gap - b.gap || a.other.start.localeCompare(b.other.start));
/** What the draft still needs, in the order it is asked. */
export const stepOf = (d, context) => (!d.category ? "type" : !d.districts ? "districts" : !d.start ? "dates" : !d.end ? "end" : !d.kept && near(d, context).length ? "clash" : !d.name ? "name" : "ready");
/** The campaign this conversation is adding, if it has not been created or stopped. */
export const openDraft = (forms) => { const last = forms.findLast((f) => ["add", "created"].includes(f?.kind)); return last?.kind === "add" && !last.stopped ? last.draft : null; };

const firstClear = (d, { campaigns, windowDays, today, made }) => {
  const start = addDays(today, NOTICE_DAYS), draft = { id: null, category: d.category, districts: d.districts, start, end: addDays(start, USUAL_DAYS - 1) }, others = campaigns.filter((c) => !made?.has(c.id));
  return overlapsWith(draft, others, windowDays).length ? suggestClearDates(draft, others, windowDays, start, 365) : { start: draft.start, end: draft.end };
};
const nearestClear = (d, { campaigns, windowDays, today, made }) => suggestClearDates({ id: null, ...d }, campaigns.filter((c) => !made?.has(c.id)), windowDays, addDays(today, 1));
const monthYear = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const suggestName = (d, { nameOf }) => `${d.category}${d.districts.length > 2 ? `, ${d.districts.length} districts` : ` ${d.districts.map(nameOf).join(" and ")}`}, ${monthYear.format(new Date(d.start))}`.slice(0, 120);

/** The steps that led to a district or dates. They are kept as text, because the calendar may change before it is opened again. */
const readHow = ({ how }) => { const steps = (Array.isArray(how) ? how : []).slice(0, 5).filter((s) => Number.isInteger(s?.n)).map((s) => ({ n: s.n, title: tidy(s.title, 400), text: tidy(s.text, 1000) })); return steps.length ? { how: steps } : {}; };
/** Reads a draft that a browser kept, or adds what the AI read in the last message to the open draft. */
export const readAdd = (input, context) => {
  if (input.stopped === true) return { kind: "add", draft: {}, stopped: true };
  if (input.draft) {
    const { draft, problems } = clean(input.draft, context), seen = Array.isArray(input.unknown) ? input.unknown.filter((x) => typeof x === "string").map((x) => tidy(x, 60)).filter(Boolean).slice(0, 4) : [];
    return { kind: "add", draft, ...problems, ...(seen.length ? { unknown: seen } : {}), ...given({ late: input.late === true || problems.late || null, wrong: input.wrong === true || problems.wrong || null, change: input.change === true || null }), ...readHow(input) };
  }
  const c = input.campaign || {}, base = (!c.is_new && context.open) || {};
  if (c.accept === "stop") return { kind: "add", draft: {}, stopped: true };
  const read = clean(c, context), start = c.start || (c.end && base.start) || null;
  // "Start on the 12th instead" keeps the length
  const end = c.end || (c.start && base.end && isDay(c.start) ? addDays(c.start, daysBetween(base.start, base.end)) : null);
  const { draft, problems } = clean({
    category: read.draft.category || base.category, districts: read.draft.districts || base.districts, start: start || base.start, end: start ? end : base.end,
    name: isIn(c.name, context.question) ? c.name : base.name, status: ["planned", "confirmed"].includes(c.status) ? c.status : base.status,
  }, context);
  const isSame = ["category", "districts", "start", "end"].every((k) => JSON.stringify(draft[k]) === JSON.stringify(base[k]));
  if (draft.end && draft.districts && ((isSame && base.kept) || c.accept === "keep_dates")) draft.kept = true;
  if (c.accept === "suggestion" && isSame) {
    const step = stepOf(draft, context);
    if (step === "dates") Object.assign(draft, firstClear(draft, context));
    if (step === "clash") Object.assign(draft, nearestClear(draft, context));
    if (step === "name") draft.name = suggestName(draft, context);
  }
  return { kind: "add", draft: clean(draft, context).draft, ...problems, ...given({ unknown: read.problems.unknown, change: c.accept === "change" || null }), ...readHow(input) };
};

const wordsFor = (found) => { const n = found.filter((o) => o.type === "combine").length, m = found.length - n; return [m && `${m} ${m === 1 ? "clash" : "clashes"}`, n && `${n} ${n === 1 ? "chance" : "chances"} to combine`].filter(Boolean).join(" and "); };

/** The next question, or the summary with the Create button. */
export const replyToAdd = (form, context) => {
  const { campaigns, nameOf, today, here, me } = context, d = form.draft;
  const go = (label, changes = {}) => ({ label, form: { kind: "add", draft: given({ ...d, ...changes }) } });
  const dates = d.end ? readableRange(d.start, d.end) : d.start && `from ${readable(d.start)}`;
  const known = [d.name, d.category, d.districts && listed(d.districts.map(nameOf)), dates].filter(Boolean);
  const sorry = [form.unknown && `${form.unknown.map((x) => `“${x}”`).join(", ")} ${form.unknown.length === 1 ? "is not a district" : "are not districts"} in this calendar.`, form.late && "The first day must be after today.", form.wrong && "The last day must be on or after the first, and at most two years later."].filter(Boolean).join(" ");
  const reply = (text, next, more = {}) => ({ text: [sorry, known.length && !more.card ? "" : text].filter(Boolean).join(" "), answers: known.length && !more.card ? [{ title: `New campaign: ${known.join(", ")}`, text, rows: more.rows || [] }] : [], next, ...(more.card ? { card: more.card } : {}), ...(form.how ? { steps: form.how } : {}), asks: true });
  const live = campaigns.filter((c) => c.status !== "cancelled"), most = (values) => { const n = new Map(); values.forEach((v) => n.set(v, (n.get(v) || 0) + 1)); return [...n].sort((a, b) => b[1] - a[1]).map(([v]) => v); };
  const step = stepOf(d, context);

  if (step === "type") return reply("Which type of campaign is it? Choose one, or type your own.", [...new Set([...most(live.map((c) => c.category)), ...CATEGORIES])].filter((x) => x !== "Other").slice(0, 4).map((x) => go(x, { category: x })));
  if (step === "districts") return reply("Which districts? You can name more than one, or a whole state.", [...new Set([here, ...most(live.filter((c) => c.org === me).flatMap((c) => c.districts)), ...most(live.filter((c) => c.end >= today).flatMap((c) => c.districts))].filter(Boolean))].slice(0, 3).map((x) => go(nameOf(x), { districts: [x] })));
  if (step === "dates") {
    const clear = firstClear(d, context);
    return reply(`Which dates? For example, 10 to 14 March.${clear ? ` ${readableRange(clear.start, clear.end)} is clear.` : ""}`, clear ? [go(`Use ${readableRange(clear.start, clear.end)}`, clear)] : []);
  }
  if (step === "end") return reply("What is the last day?", [3, 5, 7].map((n) => { const end = addDays(d.start, n - 1); return go(`${readable(end)} (${n} days)`, { end }); }));
  const found = near(d, context);
  if (step === "clash") {
    const clear = nearestClear(d, context), join = found.find((o) => o.type === "combine" && o.other.start > today && (o.other.start !== d.start || o.other.end !== d.end))?.other;
    return reply(`${wordsFor(found)} on or near these dates. ${clear ? `Nearest clear dates: ${readableRange(clear.start, clear.end)}.` : "There are no clear dates within 90 days."} Which dates do you want?`, [
      clear && go(`Use ${readableRange(clear.start, clear.end)}`, clear), join && go(`Join ${tidy(join.name, 40)}: ${readableRange(join.start, join.end)}`, { start: join.start, end: join.end, kept: true }), go(`Keep ${dates}`, { kept: true }),
    ].filter(Boolean), { rows: found.map((o) => ({ ids: [o.other.id], type: o.type, note: o.reason })) });
  }
  if (step === "name") { const name = suggestName(d, context); return reply("What should it be called? Use this name, or type your own.", [go(name, { name })]); }
  if (form.change) return reply("What should change? Choose one, or type it, for example: make it 3 days.", [go("The type", { category: null, kept: null }), go("The districts", { districts: null, kept: null }), go("The dates", { start: null, end: null, kept: null }), go("The name", { name: null }), go("Nothing, it is right")]);
  const { kept, ...fields } = d;
  return reply(`Please check this. It is saved when you choose ${me ? "Create campaign" : "Sign in and create"}, and then everyone who uses this calendar can see it.`, [
    { label: me ? "Create campaign" : "Sign in and create", create: true }, { label: "Change something", form: { kind: "add", draft: d, change: true } }, { label: "Open the form instead", add: fields },
  ], { card: [["Name", d.name], me && ["Organisation", me], ["Type", d.category], [d.districts.length === 1 ? "District" : "Districts", listed(d.districts.map(nameOf))], ["Dates", dates], ["Status", d.status === "confirmed" ? "Confirmed" : "Not confirmed yet"], ["On or near these dates", found.length ? wordsFor(found) : "No other campaign"]].filter(Boolean) });
};

/** After the Create button. */
export const replyToCreated = ({ id }, { campaigns, windowDays }) => {
  const c = campaigns.find((x) => x.id === id);
  if (!c) return { text: "This campaign is no longer in the calendar.", answers: [], next: [] };
  const found = overlapsWith(c, campaigns, windowDays), combine = found.some((o) => o.type === "combine");
  return {
    text: `Created. Everyone who uses this calendar can now see it.${combine ? " To deliver it together with another campaign, choose Merge on the Overlaps tab, or drag one bar onto the other in the calendar." : ""}`,
    answers: [{ title: "Your new campaign", text: "", rows: [{ ids: [id] }] }],
    next: [found.length && { label: "What does it overlap with?", form: { kind: "checks", checks: [{ check: "overlaps", ids: [id] }] } }, { label: "Add another campaign", form: { kind: "add", draft: {} } }].filter(Boolean),
  };
};
