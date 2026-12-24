// The reading pages as plain HTML, made on the server. The page needs no script to be read; page.js only adds small comforts.
import { filled, isTab } from "./fill.mjs";
import { named as visited } from "../names.mjs";
import { anomalySentence } from "../../../../app/catalogue/anomalies.mjs";
import { LEVEL, REASONS, STATUS, WORD, NEXT, band, n, pct } from "./facts.mjs";
import { cards } from "./completed.mjs";
import { askHtml, countInbox, headerHtml, lowHtml, whoHtml } from "../frame/frame.mjs";
import { CODES, areaName } from "../frame/words.mjs";
import { canDraw, mapFigure } from "./map.mjs";
import { areasSvg } from "../frame/map.mjs";
import { isHeading } from "../superset/plain.ts";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A place in a report has an address of its own: /r/<report>?place=State/District/Ward. */
export const placeHref = (base, p) => base + "?place=" + p.path.split("/").map(encodeURIComponent).join("/");
/** On a phone: "District". The area stands on the first line of the report. */
const SHORT = { national: "National", state: "State", district: "District", supervisor: "Supervisor", partner: "Partner", analyst: "Analyst" };
const shortRole = (me) => SHORT[me?.role] ?? me?.label;
const chip = (s) => `<span class="status" data-status="${s}">${STATUS[s]}</span>`;
const plural = (k, [one, many]) => `${n(k)} ${k === 1 ? one : many}`;
const DAY = (d, year = true) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(d.slice(0, 10) + "T00:00:00Z"));
export const day = DAY;
/** A period is always from and to, both days counted; one day is a period of one. */
export const span = (from, to) => !from || from === to ? DAY(to) : `${from.slice(0, 4) !== to.slice(0, 4) ? DAY(from) : from.slice(0, 7) === to.slice(0, 7) ? +from.slice(8, 10) : DAY(from, false)} to ${DAY(to)}`;
/** Without the year when both ends share it: "27 to 31 August". */
export const shortSpan = (from, to) => from.slice(0, 4) === to.slice(0, 4) ? span(from, to).replace(/ \d{4}$/, "") : span(from, to);
const dates = (d, area, more = "") => d.from ? `<p class="rd-dates">${esc(area)}, ${span(d.from, d.upTo ?? d.to)}${esc(more)}</p>` : "";
export const moment = (iso, zone = "Africa/Lagos") => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: zone }).format(new Date(iso)).replace(" at ", ", ");

// ---- small drawings: bars, with words beside them, so nothing is told by colour or length alone
const track = (x, target, max = 1) => `<span class="rd-track${target ? " rd-target" : ""}" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, (x || 0) / (max || 1) * 100)).toFixed(1)}%"></i></span>`;
const bars = (rows, { target = false, max = 1 } = {}) => `<ul class="rd-bars">${rows.map((r) => `<li>${r.href ? `<a href="${esc(r.href)}">` : "<div>"}<span class="rd-name">${esc(r.name)}</span> <b class="num">${r.value}</b>${r.x === undefined ? "" : track(r.x, target, max)}${r.note ? `<span class="rd-note">${r.note}</span>` : ""}${r.href ? "</a>" : "</div>"}</li>`).join("")}</ul>`;
const lines = (rows, max, target) => `<ul class="rd-lines${target ? " rd-short" : ""}">${rows.map((r) => `<li><span>${esc(r.name)}</span>${r.gap ? '<span class="rd-gap"></span>' : track(r.x, target, max)}<b class="num">${r.value}</b></li>`).join("")}</ul>`;
/** A number a partner may not see: the same words for every reason, and nothing beside it. */
const HELD = "Not shown to partners";
const key = `<p class="rd-key">Target: 100%</p>`;
/** The first few, and the rest one tap away. */
const some = (rows, k, draw) => rows.length <= k + 2 ? draw(rows) : `${draw(rows.slice(0, k))}<details><summary>Show ${rows.length - k} more</summary>${draw(rows.slice(k))}</details>`;

// ---- one part of a saved report, drawn light
// The words for a visit without treatment are the same wherever they appear on the page.
/** The catalogue still says "worth checking" about distributors' rounds. On this page they are "rounds to look at", like the pages they open. */
const toLook = (t) => visited(t).replace(/^([\d,]+) of ([\d,]+) ([a-z ]+) \(([^)]+)\) (?:is|are) worth checking/, (_m, k, all, unit, share) => `${k} ${k === "1" ? unit.replace(/s$/, "") : unit} to look at, of ${all} (${share})`).replace(/^None of ([\d,]+) ([a-z ]+) is worth checking/, "None of $1 $2 needs a look").replace(/^Anomalies: worth checking$/, "Rounds to look at").replace(/\bWorth checking is a reason/, "It is a reason").replace(/^Worth checking$/, "To look at").replace(/has nothing worth checking/, "has nothing to look at").replace(/^Nothing is worth checking here/, "Nothing to look at here").replace(/share of rounds worth checking/, "share of rounds to look at");
/** On the campaign's own page a "round" is said as what it is: the records of one distributor in one cycle. */
const SET = "One set is one distributor's records in one cycle.";
const sets = (t) => t.replace(/^([\d,]+) rounds? to look at, of ([\d,]+) \(([^)]+)\); all were too fast\.$|^([\d,]+) rounds? to look at, of ([\d,]+) \(([^)]+)\): too fast\.$/, (_m, a, b, c, d, e, f) => `${a ?? d} of ${b ?? e} sets of records (${c ?? f}) ${(a ?? d) === "1" ? "looks" : "look"} unusually fast.`).replace(/^([\d,]+) rounds? to look at, of ([\d,]+) \(([^)]+)\)/, (_m, a, b, c) => `${a} of ${b} sets of records (${c}) ${a === "1" ? "looks" : "look"} unusual`).replace(/^None of ([\d,]+) rounds needs a look/, "None of $1 sets of records looks unusual").replace(/(most|all) were too fast/, "$1 were recorded unusually fast").replace(/A round is one distributor(?:'|&#39;)s work in one cycle\./, esc(SET));
/** "699 of 3902" in a finding's own words. */
const big = (t) => t.replace(/\b(\d+) of (\d{4,})\b/g, (_m, a, b) => `${n(+a)} of ${n(+b)}`);
const SAME = { Absent: REASONS.absent, "No stock": REASONS.no_stock, Ineligible: REASONS.ineligible, Referred: REASONS.referred, Migrated: REASONS.migrated, ...Object.fromEntries(Object.entries(CODES).map(([k, v]) => [k.toUpperCase(), v[0]])) };
const PLACE = { lga: "District", state: "State", ward: "Ward", facility: "Health facility", community: "Community" };
/** One paragraph of somebody's words. Lines that start with a dash or a dot are a list. */
const words = (p) => { const l = p.split("\n"), dot = /^\s*[-*•]\s+/; return l.every((x) => dot.test(x)) ? `<ul class="rd-list">${l.map((x) => `<li>${esc(x.replace(dot, ""))}</li>`).join("")}</ul>` : `<p>${esc(p)}</p>`; };
/** A list by two kinds of place is about the smaller one; the larger only says where that is. */
const about = (q) => { const l = within(q)?.dimension ?? q.dimension; return LEVELS.includes(l) && LEVELS.indexOf(q.by) > LEVELS.indexOf(l) ? q.by : l ?? "time"; };
export function part(s, res, { labels, formats, partner, open, change }) {
  const to = (r) => s.opens && open && s.query.dimension === s.opens.filter && r.group ? open(s.opens, r.group) : undefined;
  const label = (k) => toLook(s.columnLabels?.[k] ?? PLACE[k] ?? REASONS[k] ?? labels.get(k) ?? k);
  const show = (v, f, own) => v === null || v === undefined || v === "" ? partner && !own ? HELD : "no records" : typeof v !== "number" ? esc(SAME[v] ?? big(String(v))) : f === "percent" ? pct(v) : f === "duration" ? v.toFixed(1).replace(/\.0$/, "") + " min" : partner && !own && v > 0 && v < 10 ? HELD : Number.isInteger(v) ? n(v) : v.toLocaleString("en-GB", { maximumFractionDigits: 1 });
  const body = () => {
    if (s.show === "text") return s.text?.trim() && !/^\s*Written by the team(\.| from the tables above)/.test(s.text) ? s.text.trim().split(/\n{2,}/).map(words).join("") : "";
    if (s.data) return supplied(s.data);
    if (!s.query?.kind) return "";
    if (s.query.kind === "points" && (partner || !canDraw(s))) return `<p class="rd-quiet">${partner ? "This map is not open to partners." : `This page can't draw this map.${change ? " It opens with “Edit this report”." : ""}`}</p>`;
    if (!res?.ok) return `<p class="rd-quiet">${res?.refused ? "Our data can't answer this part." : "This part could not be read just now. Reload to try again."}</p>`;
    const d = res.data, q = s.query, rows = [...named(s, keepOf(s, d.rows ?? []))], f = (k) => formats.get(k) ?? d.measures?.find((m) => m.key === k)?.format ?? d.format, every = (q.measures ?? []).filter((k) => k !== q.measure), more = every.slice(0, 6), of = (k) => /achievement|net_coverage/.test(k) ? "target" : undefined, left = every.length - more.length;
    const got = (r, k, v) => partner && (v === null || v === undefined || r.had?.includes(k)) ? HELD : r.had?.includes(k) ? "no target" : show(v, f(k), of(k)), note = (r) => more.map((k) => `<span>${esc(label(k))}: <b>${got(r, k, r.values?.[k])}</b></span>`).join("");
    if (q.kind === "points") return mapFigure(s, d.records ?? []);
    if (s.sentence) return `<p class="rd-lead">${esc(toLook(anomalySentence(s.sentence, rows[0], res.reasons)))}</p>`;
    if (q.kind === "value") return `<p class="rd-figure">${got(rows[0] ?? {}, q.measure, rows[0]?.value ?? null)}</p>${more.length && rows[0] ? `<p class="rd-note">${note(rows[0])}</p>` : ""}`;
    if (q.kind === "rows") { const x = byDay(s, d.records ?? []); return (x.said ? `<p class="rd-quiet">${esc(x.said)}</p>` : "") + table(x.records, x.columns); }
    if (!rows.length) return `<p class="rd-quiet">${partner ? HELD + "." : esc(res.none || s.emptyText || "No records.")}</p>`;
    if (partner && q.kind !== "series") { const held = (r) => r.value === null || r.value === undefined || (f(q.measure) !== "percent" && r.value > 0 && r.value < 10); rows.sort((a, b) => held(a) - held(b) || (held(a) ? String(a.group).localeCompare(String(b.group)) : 0)); } // held back ones last, by name
    const small = (r) => partner && f(q.measure) !== "percent" && r.value > 0 && r.value < 10, max = f(q.measure) === "percent" ? 1 : Math.max(...rows.map((r) => r.value ?? 0));
    if (q.kind === "series" && !q.by) { const has = rows.filter((r) => r.value !== null), hi = has.reduce((a, r) => r.value > a.value ? r : a, has[0]), lo = has.reduce((a, r) => r.value < a.value ? r : a, has[0]), when = (r) => /^\d{4}-\d\d-\d\d/.test(r.group) ? DAY(r.group, false) : r.group;
      if (!has.length) return `<p class="rd-quiet">No records.</p>`;
      return `<div class="rd-days" aria-hidden="true">${rows.map((r) => `<i style="height:${Math.max(1, (small(r) ? 0 : r.value ?? 0) / (hi.value || 1) * 100).toFixed(0)}%"></i>`).join("")}</div><p class="rd-ends"><span>${esc(when(rows[0]))}</span><span>${esc(when(rows.at(-1)))}</span></p><p>Highest on ${esc(when(hi))}: ${show(hi.value, f(q.measure))}. Lowest on ${esc(when(lo))}: ${show(lo.value, f(q.measure))}. Days with no records are not drawn.</p>`; }
    return `<p class="rd-quiet">${esc(label(q.measure))}, by ${esc(label(about(q)).toLowerCase())}</p>` + (!more.length && !of(q.measure) && rows.length <= 10 && rows.every((r) => !r.series && !to(r) && String(r.group ?? "").length <= 22) ? lines(rows.map((r) => ({ name: SAME[r.group] ?? r.group ?? "Not recorded", x: small(r) ? 0 : r.value, gap: r.value === null || small(r), value: show(r.value, f(q.measure)) })), max) : some(rows, 8, (l) => bars(l.map((r) => ({ name: (SAME[r.group] ?? r.group ?? "Not recorded") + (q.by ? ": " + (r.series ?? "not recorded") : ""), href: to(r), value: got(r, q.measure, r.value), x: small(r) ? undefined : r.value ?? undefined, note: note(r) })), { max, target: !!of(q.measure) }))) + silentLine(s, d, partner) + (left ? `<p class="rd-quiet">${left} more figure${left === 1 ? "" : "s"} for each one ${change ? "open with “Change”" : `${left === 1 ? "is" : "are"} not shown here`}.</p>` : "");
  };
  const table = (records, cols) => !records.length ? `<p class="rd-quiet">${esc(s.emptyText || "Nothing found.")}</p>` : some(records, 6, (l) => `<ul class="rd-bars">${l.map((r) => `<li><div><span class="rd-name">${esc(r[cols[0]] ?? "Not recorded")}</span><span class="rd-note">${cols.slice(1).filter((k) => r[k] !== null && r[k] !== undefined).map((k) => `<span>${esc(label(k))}: <b>${show(r[k], formats.get(k))}</b></span>`).join("")}</span></div></li>`).join("")}</ul>`);
  const supplied = (d) => { const c = d.columns, dims = c.map((x, i) => i).filter((i) => c[i].kind !== "measure"), ms = c.map((x, i) => i).filter((i) => c[i].kind === "measure"), name = (r) => dims.map((i) => r[i] ?? "not recorded").join(", ") || "All", max = Math.max(...d.rows.map((r) => +r[ms[0]] || 0));
    const from = `<p class="rd-quiet">Figures brought from another tool${d.asOf ? `, read ${moment(d.asOf)}` : ""}. They do not update here.</p>`;
    const never = ms.length === 1 && c[ms[0]].key === "stock_out_days" ? d.rows.filter((r) => r[ms[0]] === 0).length : 0, shown = never ? d.rows.filter((r) => r[ms[0]] !== 0) : d.rows;
    const none = never ? `<p>${shown.length ? `The other ${never === 1 ? "one" : never} shown on the dashboard had no such day: ${never === 1 ? "it" : "they"} never ran out.` : `None of the ${never} shown on the dashboard ever ran out.`}</p>` : "";
    return !d.rows.length ? from : (shown.length ? some(shown, 8, (l) => bars(l.map((r) => ({ name: name(r), value: ms.length ? show(r[ms[0]], c[ms[0]].format, true) : "", x: ms.length ? +r[ms[0]] || 0 : undefined, note: ms.slice(1).map((i) => `<span>${esc(c[i].label || c[i].key)}: <b>${show(r[i], c[i].format, true)}</b></span>`).join("") })), { max: c[ms[0]]?.format === "percent" ? 1 : max })) : "") + none + from; };
  if (isHeading(s)) return `<h2 class="rd-tab">${esc(toLook(s.title))}</h2>`;
  const b = body(); if (!b) return "";
  return `<section${s.block === "conclusion" ? ' class="rd-end"' : ""}><h2>${esc(toLook(titled(s) || "Part of this report"))}</h2>${s.note ? `<p>${esc(toLook(s.note))}</p>` : ""}${b}</section>`;
}

/** The records of some lists are one place on one day. They need these columns to say which. */
export const DAILY = { lga_days: "lga" };
/** One place: a row for each day, in order. Several places: the last day only, or the same names would repeat for every day. The part says which. */
function byDay(s, records) {
  const place = DAILY[s.query.entity], columns = (s.query.columns ?? []).filter((k) => !["cycle", "campaign_day"].includes(k)); if (!place || !records.length || !records[0].campaign_day) return { records, columns };
  const at = (r) => `${r.cycle ?? ""}|${r.campaign_day}`, say = (r) => [r.cycle, r.campaign_day && low(r.campaign_day).replace(/ 0+(?=\d)/, " ")].filter(Boolean).join(", "), l = [...records].sort((a, b) => at(a).localeCompare(at(b), "en", { numeric: true })), names = new Set(l.map((r) => r[place]));
  if (new Set(l.map(at)).size < 2) return { records: l, columns, said: `${say(l[0])}.` };
  if (names.size === 1) return { records: l.map((r) => ({ ...r, when: say(r) })), columns: ["when", ...columns.filter((k) => k !== place)], said: `${l[0][place]}, each day in order.` };
  const end = at(l.at(-1)); return { records: l.filter((r) => at(r) === end), columns, said: `The latest day only: ${say(l.at(-1))}.` };
}
const low = (t) => t.replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase());
/** A list by district on a page about one ward has the ward's figures, not the district's: its row says so, and so do its title and the line under it. */
const LEVELS = ["state", "lga", "ward", "facility"];
const within = (q) => { const at = LEVELS.indexOf(q?.dimension); return at < 0 ? undefined : (q.filters ?? []).filter((f) => (f.op ?? "eq") === "eq" && LEVELS.indexOf(f.dimension) > at).sort((a, b) => LEVELS.indexOf(b.dimension) - LEVELS.indexOf(a.dimension))[0]; };
function named(s, rows) { const f = within(s.query); return f ? rows.map((r) => ({ ...r, group: r.group ? `${f.value}, in ${r.group}` : r.group })) : rows; }
/** "Results by district" about one ward is "Results by ward". A title that doesn't name the level stays. */
export function titled(s) {
  const f = within(s.query), [one, many] = WORD[s.query?.dimension] ?? []; if (!f || !s.title) return s.title;
  return s.title.replace(new RegExp(`\\b(?:${many}|${one})\\b`, "gi"), (m, at) => { const w = WORD[f.dimension][m.toLowerCase() === many ? 1 : 0]; return at ? w : w[0].toUpperCase() + w.slice(1); });
}
/** Places without records are never the lowest, so a short list ends before them. They are named under it, in the editor's words. */
/** Children counted as lost only because their clinic sent nothing in the later cycle: in which area, how many, whose. */
const lostLine = ({ cycle, change, list }) => `<p>${list.slice(0, 2).map((x) => change ? `${esc(x.area)} includes ${esc(x.clinic)}, which had a target of ${n(x.children)} in cycle ${cycle} and sent no records.` : `${esc(x.area)} includes ${n(x.children)} ${x.children === 1 ? "child" : "children"} of ${esc(x.clinic)}, which sent no records in cycle ${cycle}.`).join(" ")}${list.length > 2 ? ` ${list.length - 2} more clinic${list.length === 3 ? "" : "s"} sent none.` : ""} ${change ? "That target counts as not reached." : "We can't tell whether they were treated."}</p>`;
function silentLine(s, d = {}, partner) { return (d.lost && !partner ? lostLine(d.lost) : "") + noneLine(s, d, partner); }
function noneLine(s, { silent, low } = {}, partner) {
  if (partner || s.query.by || (s.query.filters ?? []).some((f) => /_status$/.test(f.dimension))) return ""; const names = (list) => { const l = [...list].sort((a, b) => a.localeCompare(b)), more = l.length - 3; return `${esc(l.slice(0, 3).join(", "))}${more > 0 ? ` and ${more} ${more === 1 ? "other" : "others"}` : ""}`; };
  const said = [silent?.length ? `${/^(achievement_change$|dropoff_|children_lost_)/.test(s.query.measure) ? "No records in one of the cycles" : "No records"} from ${silent.length} more: ${names(silent)}` : "", low?.length ? `Low activity: ${names(low)}` : ""].filter(Boolean);
  return said.length ? `<p class="rd-quiet">${said.join(". ")}</p>` : "";
}

/** The first single figure of a report, for the top of a page that has no share of the target. */
export const firstFigure = (sections, res, o) => { const i = sections.findIndex((s) => s.query?.kind === "value"), said = i < 0 || !sections[i].sentence || !res[i]?.ok ? null : part(sections[i], res[i], o).match(/<p class="rd-lead">[\s\S]*?<\/p>/)?.[0], f = i < 0 ? null : /<p class="rd-figure">([\s\S]*?)<\/p>/.exec(part(sections[i], res[i], o))?.[1]; return said ? said : f ? `<p class="rd-verdict"><b class="rd-figure">${f}</b><span>${esc(sections[i].title)}</span></p>` : ""; };
/** All parts in order. Single figures that follow each other share one block. */
export function partList(sections, res, o) {
  const out = [], run = []; let flat = "";
  const flush = () => { if (run.length > 1) out.push(`<section><h2>In figures</h2><dl class="rd-figures">${run.map(([t, v, note]) => `<div><dt>${esc(t)}</dt><dd>${v}</dd>${note ? `<dd class="rd-note">${esc(note)}</dd>` : ""}</div>`).join("")}</dl></section>`); else if (run.length) out.push(flat); run.length = 0; };
  sections.forEach((s, i) => { const html = part(s, res[i], o), one = s.query?.kind === "value" && !s.query.measures?.length && /<p class="rd-figure">([\s\S]*?)<\/p>/.exec(html)?.[1];
    if (one) { run.push([visited(s.title), one, visited(s.note)]); flat = html; } else { flush(); if (html) out.push(html); } });
  flush(); return out.filter((h, i) => !isTab(h) || (out[i + 1] && !isTab(out[i + 1]))); // a heading with nothing under it says nothing
}

/** The Anomalies parts as one card: the sentence, where to look, and the note that it is no proof, once. */
/** `dropZeros`: rows whose main figure is 0 say nothing and are left out. */
const keepOf = (s, rows) => s.dropZeros ? rows.filter((r) => r.value !== 0) : rows;
export function anomalyCard(sections, res, o) {
  const inner = (i) => part({ ...sections[i], note: "" }, res[i], o).replace(/^<section><h2>[\s\S]*?<\/h2>|<\/section>$/g, "").replace(/^<p class="rd-quiet">[^<]*, by [^<]*<\/p>/, ""), at = (k) => sections.findIndex((s, i) => s[k] && res[i]?.ok), a = at("sentence"), b = at("opens"), rows = b < 0 ? [] : keepOf(sections[b], res[b].data.rows ?? []), unit = sections[a]?.sentence.unit ?? "results", { checked, reasonMeasures } = sections[a]?.sentence ?? {};
  // Each clinic once, with its reasons beside it: a column for each reason, or (older) a row for each.
  const why = (r) => Object.keys(reasonMeasures ?? {}).filter((k) => r.values?.[k] > 0).map((k) => [sections[b].columnLabels?.[k] ?? o.labels.get(k) ?? k, r.values[k]]), all = (r) => r.values?.[checked];
  const by = new Map(); for (const r of rows) by.set(r.group, [...(by.get(r.group) ?? []), r]);
  const places = [...by].map(([name, l]) => { const x = l.reduce((k, r) => k + (r.value ?? 0), 0); return { name: name ?? "Not recorded", x, value: n(x), href: name && o.open ? o.open(sections[b].opens, name) : undefined, note: l.flatMap((r) => r.series ? [[r.series, r.value ?? 0]] : why(r)).map(([k, v]) => `<span>${esc(k)}: <b>${n(v)}</b></span>`).join("") + (l.length === 1 && all(l[0]) ? `<span>Of ${n(all(l[0]))} checked (${Math.round(x / all(l[0]) * 100)}%)</span>` : "") }; }).sort((x, y) => y.x - x.x || x.name.localeCompare(y.name));
  if (a < 0) return []; const note = sections[a].note;
  const own = unit === "rounds" ? inner(a).replace(/>([^<]+)</, (_m, t) => `>${sets(t)}<`) : inner(a);
  return [`<section><h2>Rounds to look at</h2>${own}${note ? `<p>${unit === "rounds" ? sets(esc(toLook(note))) : esc(toLook(note))}</p>` : ""}${rows.length ? `<h3>Where to look first</h3><p class="rd-quiet">${unit === "rounds" ? "Sets of records" : esc(unit[0].toUpperCase() + unit.slice(1))} to look at, by health facility. One can have more than one reason.</p>${bars(places, { max: places[0].x })}` : ""}</section>`];
}

// ---- what every reading page shares
const changed = (was, k, share) => { const w = was?.(k.path); return w === undefined || w === null || pct(w) === pct(share) ? "" : `<span class="rd-was">${pct(w)} when sent</span>`; };
/** Findings about the same place become one paragraph, with the place named once. */
const tell = (found, own) => { const out = []; for (const x of found.slice(0, 2)) { const where = x.where === own ? "" : x.where, text = x.text + (x.more ? ` ${x.more} more like this.` : ""), last = out.at(-1); if (last && last.where === where) last.text += " " + text; else out.push({ where, text }); }
  return out.map((o) => `<p>${o.where ? `<b>${esc(o.where)}.</b> ` : ""}${esc(o.text)}</p>`).join(""); };
const placeNote = (F, k) => { const q = F.counted(k); if (!k.records) return esc(F.silent(k)?.label === "No records" ? `${n(q.target ?? 0)} planned` : F.silent(k)?.label ?? "No records arrived"); return q.share === null && F.partner ? HELD : q.share === null ? (k.records ? `${n(k.treated)} ${F.K.unit}, no target` : esc(F.silent(k)?.label ?? "No records arrived")) : q.short < 0 ? `${n(q.done)} of ${n(q.target)}. Check the target` : `${n(q.short)} ${F.K.still}${F.unstarted(k) ? `. ${F.data.quiet.cycle} hasn't started here` : ""}`; };
/** A place with one place inside it says nothing by itself: what is inside it is shown instead. The whole campaign shows districts, because a state is too big to act on. */
function inside(F, p) { while (p.level !== "all" && F.kids(p).length === 1) p = F.kids(p)[0]; const big = p.level === "all" ? F.places0("lga") : [], kids = big.length ? big : F.kids(p); return { p, kids, level: big.length ? "lga" : NEXT[p.level] }; }
/** The page has said its own status at the top. A place says one only when it is worse or can't be judged. */
const mark = (F, k, own) => { const s = F.status(k); return s === own || (F.partner && F.counted(k).share === null) || s === "HIGH" || s === "MODERATE" || !k.records ? "" : chip(s); };
/** The places to look at first, in the order of look(): only those with something to say. One source for this page and, through /read/campaigns.json, for Home. */
const worth = (F, from) => F.look(inside(F, from).p).list.filter((x) => !x.found[0].plain);
export const firstPlaces = (F, from, base) => worth(F, from).slice(0, 3).map(({ place: k, found: [f] }) => ({ name: k.name, level: k.level, path: k.path, href: placeHref(base, k), status: F.status(k), share: k.records ? F.counted(k).share : null, shareText: k.records ? pct(F.counted(k).share) : "No records", note: placeNote(F, k), theme: f.theme, where: f.where === k.name ? "" : f.where, text: f.text, more: f.more ?? 0, who: f.step[1], step: f.step[0] }));
/** Every check for Home's "Show all", grouped by place, and, where nothing serious was found, the place to start with. Both are empty for partners. */
export const allChecks = (F, from) => { const { p } = inside(F, from), low = F.look(p).list[0], share = (k) => k?.records ? pct(F.counted(k).share) : "No records"; return { calm: F.calm(p), checks: F.checks(p).map((g) => ({ name: g.place?.name ?? g.path.split("/").at(-1), path: g.path, shareText: g.place ? share(g.place) : "", items: g.items })), startWith: low && F.counted(low.place).short > 0 ? { name: low.place.name, path: low.place.path, note: placeNote(F, low.place) } : null }; };
/** "Look here first": up to three of them, each with its reason and who checks it. Advice is said once. */
function lookFirst(F, from, { base, was }) {
  const { p, kids } = inside(F, from); if (!kids.length) return ""; const l = worth(F, from), first = l.slice(0, 3), rest = l.slice(3), said = new Map(), own = F.status(p); if (!first.length) return "";
  const card = ({ place: k, found }, i) => { const [text, who] = found[0].step, before = said.get(text); if (!before) said.set(text, k.name); const c = F.counted(k);
    const share = k.records ? pct(c.share) : "No records", f = found[0], brief = `${f.where ? f.where + ": " + f.text.replace(/^./, (x) => x.toLowerCase()) : f.text}`; // on a phone the second and the third are one line each, opened by a press; no script
    return `<li>${i ? `<input class="rd-tap" type="checkbox" id="look-${i}"><label for="look-${i}"><b>${esc(k.name)}</b><b class="num">${share}</b><span>${esc(brief)}</span></label>` : ""}<div class="rd-place"><h3><a href="${esc(placeHref(base, k))}">${esc(k.name)}</a> <b class="num">${share}</b></h3><p class="rd-note">${mark(F, k, own)}<span>${placeNote(F, k)}</span>${changed(was, k, c.share)}</p></div><div class="rd-tell">${tell(found, k.name)}</div><p class="rd-step"><b>${esc(who)} to check:</b> ${before ? `the same as in ${esc(before)}.` : esc(text)}</p>${i ? `<a class="rd-go" href="${esc(placeHref(base, k))}">Open ${esc(k.name)}</a>` : ""}</li>`; };
  return `<section class="rd-look"><h2>Look here first</h2><ol class="rd-three" data-k="${first.length}">${first.map(card).join("")}</ol>${rest.length ? `<p class="rd-quiet rd-also">Also in the problem log: ${rest.map((x) => `<a href="${esc(placeHref(base, x.place))}">${esc(x.place.name)}</a>`).join(", ")}</p>` : ""}</section>`;
}
/** Every place, one line each: its bar, its share and what is missing. The order is the rule of look(): places that sent no records, then the most still to reach. It is the same order as in files and messages. */
export function placeList(F, from, { base, order, here, was }) {
  const at = inside(F, from), one = F.K.rounded && !at.kids.length ? F.kids(from) : [], { p, kids, level } = one.length ? { p: from, kids: one, level: NEXT[from.level] } /* its only place: the files name it, so it is named here too */ : at; if (!kids.length) return "";
  const l = F.look(p), c = (k) => F.counted(k), none = (k) => !k.records && !["later", "postponed"].includes(F.silent(k)?.state), own = F.status(p);
  const list = kids.slice().sort(order === "low" ? (a, b) => none(b) - none(a) || (c(a).share ?? 9) - (c(b).share ?? 9) : (a, b) => none(b) - none(a) || (c(b).share < .95) - (c(a).share < .95) || !!b.records - !!a.records || (c(b).short ?? 0) - (c(a).short ?? 0) || a.name.localeCompare(b.name));
  const w = WORD[level], rows = (ks) => `<ul class="rd-bars rd-tight">${ks.map((k) => `<li><a href="${esc(placeHref(base, k))}"><span class="rd-name"><span>${esc(k.name)}</span> ${mark(F, k, own)}</span>${k.records && c(k).share !== null ? track(c(k).share, true) : `<span class="rd-notrack"></span>`}<b class="num">${k.records ? pct(c(k).share) : "No records"}</b><span class="rd-note"><span>${placeNote(F, k)}</span>${changed(was, k, c(k).share)}</span></a></li>`).join("")}</ul>`;
  const first = list[0], many = kids.length > 1, cutAt = list.length > 13 ? Math.max(10, list.findLastIndex((k) => none(k) || F.status(k) === "LOW") + 1) : list.length, rest = list.slice(cutAt), gone = rest.filter((k) => !k.records).length;
  const title = many && none(first) ? `${esc(first.name)} sent no records` : many && order !== "low" && c(first).short > 0 ? `${esc(first.name)} has the most ${F.K.still}` : many && order === "low" && c(first).share !== null ? `${esc(first.name)} is furthest from its target` : plural(kids.length, w) + (p.level === "all" ? "" : " in " + esc(p.name));
  const clear = !F.partner && !F.data.unchecked && !l.list.some((x) => x.checked) && F.calm(p) && !F.known(p, true).length && kids.every((k) => F.calm(k)) ? `<p class="rd-quiet">The campaign's problem log has nothing about these places. That does not prove all is well.</p>` : "";
  return `<section id="places"><h2>${title}</h2>
<div class="rd-sort"><p class="rd-key">Target: 100%</p>${kids.length > 6 || order === "low" ? `<p><span>Order:</span> ${[["", `most ${F.K.still}`], ["low", "lowest first"]].map(([k, x]) => (order === "low" ? "low" : "") === k ? `<b aria-current="true">${x}</b>` : `<a href="${esc(here)}${k ? (here.includes("?") ? "&amp;" : "?") + "order=" + k : ""}#places">${x}</a>`).join(" ")}</p>` : ""}</div>${rest.length || list.length < 7 ? "" : `<input class="rd-tap" type="checkbox" id="all-places"><label for="all-places">Show all ${n(list.length)}</label>`}${rows(list.slice(0, cutAt))}
${rest.length ? `<details><summary>${n(rest.length)} more ${w[rest.length > 1 ? 1 : 0]}${gone ? `, ${n(gone)} without records` : ""}</summary>${rows(rest)}</details>` : ""}${clear}</section>`;
}
/** The three cycles against the target: small beside the finding, or as columns where the page has no map. */
const cyclesShown = (F, p) => { const s = F.shares(p); return s.length && p.records && s.some((x) => x !== null) ? s : null; };
const cycleRows = (F, p, s) => s.map((x, i) => { const gap = F.missing(p).includes(i + 1); return { name: "Cycle " + (i + 1), x, gap, value: gap ? F.noneIn(p, [i + 1]).replace(/ in cycle.*/, "").replace(/^n/, "N") : pct(x) + (x !== null && band(x) === "LOW" ? " Low" : "") }; });
const cycleBars = (F, p) => { const s = cyclesShown(F, p); return !s ? reasonsPart(F, p).replace(/^<section>/, `<div class="rd-cycles rd-why">`).replace(/<\/section>$/, "</div>") : `<div class="rd-cycles"><h2>${F.cycleLine(p)}</h2>${lines(cycleRows(F, p, s), 1, true)}${key}</div>`; };
const cycleColumns = (F, p) => { const s = cyclesShown(F, p); return s ? `<figure class="rd-columns"><h2>${F.cycleLine(p)}</h2><ol>${cycleRows(F, p, s).map((r) => `<li><span class="rd-up${r.gap ? " rd-gap" : ""}" aria-hidden="true">${r.gap ? "" : `<i style="height:${Math.max(0, Math.min(100, (r.x ?? 0) * 100)).toFixed(1)}%"></i>`}</span><b class="num">${r.value}</b><span>${r.name}</span></li>`).join("")}</ol><figcaption class="rd-quiet">The dashed line is the target, 100%.</figcaption></figure>` : ""; };
/** The picture on the right: the reader's area by status. Partners and single places have no map: there the cycles stand in its place. */
function areaPicture(F, from, base) {
  const { p, kids, level } = inside(F, from), at = F.partner ? [] : F.data.spots ?? []; if (!at.length || !kids.length) return "";
  const mid = (k) => { const l = at.filter((x) => x.path === k.path || x.path.startsWith(k.path + "/")), avg = (f) => l.reduce((a, x) => a + f(x), 0) / l.length; return l.length ? [avg((x) => x.lat), avg((x) => x.lon)] : undefined; };
  // The lowest first: where two names would touch, the drawing keeps the first one.
  const places = kids.slice().sort((a, b) => (F.counted(a).share ?? 9) - (F.counted(b).share ?? 9)).map((k) => { const s = F.status(k), share = F.counted(k).share, value = !k.records ? "No records" : share === null ? "No target" : pct(share); return { name: k.name, group: k.level === "lga" && p.level === "all" ? F.get(k.parent)?.name : "", at: mid(k), share: k.records ? share : null, status: s, value, href: placeHref(base, k), label: `${k.name}: ${value}, ${STATUS[s]}. Open it` }; }), on = places.filter((x) => x.at), used = Object.keys(STATUS).filter((s) => on.some((x) => x.status === s));
  const title = `Map of ${plural(on.length, WORD[level])}, by share of the target`, wide = areasSvg({ places, width: on.length < 5 ? 480 : 592, title }); if (!wide) return "";
  return `<div class="rd-picture"><h2>${p.level === "all" ? "All areas" : esc(p.name)} by ${esc(WORD[level][0])}</h2><figure class="rd-area"><div class="rd-wide">${wide}</div><div class="rd-narrow">${areasSvg({ places, width: 342, title })}</div><ul class="rd-mapkey">${used.map((s) => `<li>${chip(s)}${MEANS[s] ? ` ${MEANS[s]}` : ""}</li>`).join("")}</ul><figcaption>Areas are drawn around each ${esc(WORD[level][0])}'s records. They are not official borders.</figcaption></figure></div>`;
}
/** The same picture for a card in the list of campaigns: the map, or the cycles for those who have no map. */
export const campaignPicture = (F, p, base) => areaPicture(F, p, base).replace(/<ul class="rd-mapkey">[\s\S]*?<\/ul>/, "") || (cyclesShown(F, p) ? `<div class="rd-picture">${cycleColumns(F, p)}</div>` : "");
/** The first card: the finding, its cycles and what to do with the report on the left; the area on the right. */
export const hero = (F, p, base, top, foot = "") => { const map = areaPicture(F, p, base), side = map || (cyclesShown(F, p) ? `<div class="rd-picture">${cycleColumns(F, p)}</div>` : ""); return `<div class="rd-hero${side ? "" : " rd-alone"}${/ width="480"/.test(map) ? " rd-slim" : ""}"><div class="rd-top">${top}${map ? cycleBars(F, p) : ""}${foot}</div>${side}</div>`; };
/** Two columns whose cards end at the same height; one column when the other has nothing. */
const two = (left, right) => { const a = left.filter(Boolean), b = right.filter(Boolean); return !a.length || !b.length ? [...a, ...b].join("") : `<div class="rd-two"><div>${a.join("")}</div><div>${b.join("")}</div></div>`; };
/** The states of a whole campaign, under a heading that says which is furthest. */
const statesPart = (F, base, was) => { const l = F.places0("state").slice().sort((a, b) => (F.counted(a).share ?? 9) - (F.counted(b).share ?? 9)), low = l.find((k) => k.records && F.counted(k).share !== null); if (l.length < 2 || !low || !F.places0("lga").length) return "";
  return `<section><h2>Of the ${n(l.length)} states, ${esc(low.name)} was furthest from its target</h2>${key}${bars(l.map((k) => ({ name: k.name, href: placeHref(base, k), x: k.records ? F.counted(k).share : undefined, value: k.records ? pct(F.counted(k).share) : "No records", note: `<span>${placeNote(F, k)}</span>` + changed(was, k, F.counted(k).share) })), { target: true })}</section>`; };
const reasonsPart = (F, p) => { const r = F.reasons(p); if (!r.list.length || r.list[0].small) return ""; const known = r.list.filter((x) => !x.small), held = r.list.filter((x) => x.small);
  // The smallest reasons share one line, in every place.
  const cut = r.total && F.K.cycles.length ? Math.min(5, known.length - 1) : known.length, top = known.slice(0, cut), rest = r.total ? r.total - top.reduce((a, x) => a + x.count, 0) : 0, of = (k) => ` (${Math.round(k / r.total * 100)}%)`;
  if (!top.length) return `<section><h2>“${esc(r.list[0].label)}” was the most common reason for ${F.K.none}</h2></section>`;
  return `<section><h2>${held.length ? `Of the reasons shown, “${esc(r.list[0].label)}” was the most common` : `“${esc(r.list[0].label)}” was the most common reason for ${F.K.none}`}</h2>${r.total ? `<p class="rd-quiet">Of ${n(r.total)} visits that ended with ${F.K.none}</p>` : ""}${lines([...top.map((x) => ({ name: x.label, x: x.count, value: n(x.count) + (x.share === null ? "" : of(x.count)) })), ...(cut < known.length ? [{ name: "Other reasons", x: rest, value: n(rest) + of(rest) }] : [])], Math.max(known[0].count, cut < known.length ? rest : 0))}${held.length ? `<ul class="rd-held">${held.map((x) => `<li><span>${esc(x.label)}</span><b>${HELD}</b></li>`).join("")}</ul>` : ""}</section>`; };
/** One quiet line: what is missing from these figures. The counting, the checks and the order of the list are behind it. */
const care = (F, p, { source, silent, cover, sent }) => { const none = F.partner ? [] : F.noTarget(p), given = F.partner ? 0 : F.outside(p), small = false, gap = F.unseen(p), l = F.look(p), some = (l) => F.partner ? plural(l.length, WORD.facility) : esc(l.slice(0, 4).map((f) => f.name).join(", ")) + (l.length > 4 ? ` and ${l.length - 4} more` : "");
  return `<section class="rd-care"><h2 class="visually-hidden">Read this with care</h2><p><b>Read this with care.</b> ${silent ? "Some phones here never synced, so real work may be missing." : "Visits still on a phone that has not synced are not counted."}${gap.target ? ` ${n(gap.target)} of the target is for communities with no records at all.` : ""}${none.length || given ? ` ${small ? "A few" : n(given)} ${F.K.unit} had no target and are left out of the share.` : ""}</p>
<details><summary>How is this counted?</summary><p>Figures read ${moment(source.at)}. ${F.K.how} Low is under 70%, High is 95% or more. Those lines are our choice and still need agreement.</p>
<p>The records show where people were missed. They show the reason the team recorded, not the cause behind it.${cover?.line && !F.silent(p) ? ` ${esc(cover.line)}` : ""}${F.data.unchecked && !F.partner ? " Our checks run on whole cycles, so this page does not say what the problem log has." : ""}</p>
${none.length || given ? `<p>${none.length ? some(none) : "Some health facilities"} had no target, so ${none.length === 1 ? "its" : "their"} ${small ? "few" : n(given)} ${F.K.unit} are left out of the share.</p>` : ""}${gap.target && gap.places.length ? `<p>The communities with no records are at ${some(gap.places)}. They count as not reached, though the records may only be missing.</p>` : gap.target ? `<p>Communities with no records count as not reached, though the records may only be missing.</p>` : ""}
${keptLine(sent)}
${F.partner || !l.rule ? "" : `<h3>How we chose the order</h3><p>${esc(l.rule)}</p>${l.not ? `<p>${esc(l.not)}</p>` : ""}`}</details></section>`; };

const foundPart = (F, p, own = false) => { if (F.partner || F.data.unchecked) return ""; const f = F.known(p, own); if (own && !f.length) return "";
  return `<section class="rd-look${own ? " rd-own" : ""}"><h2>${!f.length ? "Nothing stands out here" : own ? `Worth checking in ${esc(p.name)}` : "Worth checking"}</h2>${f.length ? f.map((x, i) => `<div class="rd-one"><p>${x.where ? `<b>${esc(x.where)}.</b> ` : ""}${esc(x.text)}</p>${f.findIndex((y) => y.step[0] === x.step[0]) < i ? "" : `<p class="rd-step"><b>${esc(x.step[1])} to check:</b> ${esc(x.step[0])}</p>`}</div>`).join("") : `<p>The campaign's problem log has nothing about this place. That does not prove all is well: visits on phones that never synced are not counted.</p>`}</section>`; };
/** The same for a place with places inside it: only what is said about the place itself, when the list under "Look here first" can't say it. */
const ownPart = (F, p) => p.level === "all" || F.kids(p).length < 1 ? "" : F.found(p, true).length || !worth(F, p).length ? foundPart(F, p, true) : "";

/** Why there are no records here, or the coverage where the campaign has started beside the one above, when they differ. */
export const started = (F, p, cover) => { const none = F.silent(p); return none ? `<p>${esc(none.sentence)}</p>` : cover?.short ? `<p>${esc(cover.short)}</p>` : ""; };
/** Communities that sent nothing in the last cycle, by clinic. Never which community, nor who signed in: most have one person. */
function quietPart(F, p) {
  if (!F.quiet(p).length) return ""; const q = F.quietList(p), said = (name, text) => `<li><div><span class="rd-name">${esc(name)}</span><span class="rd-note"><span>${esc(text)}</span></span></div></li>`;
  return `<section><h2>${q.all ? `${n(q.all)} communities` : "Some communities"} sent no records in ${esc(F.data.quiet.cycle.toLowerCase())}</h2>${some(q.clinics, 5, (l) => `<ul class="rd-bars">${l.map((x) => said(x.name, x.reasons.join(" "))).join("")}</ul>`)}${q.areas.length ? `<h3>Reasons, by area</h3><ul class="rd-bars">${q.areas.map((x) => said(x.level === "all" ? "All areas" : `${x.name}, ${WORD[x.level][0]}`, x.many < 5 ? x.sentence.replace("here ", "") : `${n(x.many)} communities${x.state === "postponed" ? " " : ": "}${x.sentence.replace("here ", "").replace(/^./, (c) => c.toLowerCase())}`)).join("")}</ul>` : ""}</section>`;
}
/** What the word in the chip stands for, beside it. */
const MEANS = { LOW: "under 70%", MODERATE: "70% to under 95%", HIGH: "95% or more" };
/** On a wide screen the map stands beside the status, and its legend says the limits; there they are not said twice. */
const inKey = (F, p, base) => new RegExp(`data-status="${F.status(p)}"`).test(areaPicture(F, p, base).match(/<ul class="rd-mapkey">[\s\S]*?<\/ul>/)?.[0] ?? "");
const verdict = (F, p, cover, base) => { const c = F.counted(p); return `<p class="rd-verdict">${chip(F.status(p))}${cover?.word ? `<span>${esc(cover.word)}.</span>` : ""}<span>${!p.records && c.target ? `${n(c.target)} ${F.K.unit} planned` : c.share === null ? `${n(p.treated)} ${F.K.unit}, no target` : `${n(c.done)} ${F.K.unit} of ${n(c.target)} planned${F.K.cycles.length ? ", over three cycles" : ""}`}</span>${MEANS[F.status(p)] ? `<span class="rd-quiet${inKey(F, p, base) ? " rd-inkey" : ""}">${STATUS[F.status(p)]} means ${MEANS[F.status(p)]}.</span>` : ""}</p>`; };
/** "90% now, 88% when sent". When we can't say, that is a detail: keptLine() says it under "How is this counted?". */
export function sentLine(sent) {
  if (!sent || !["changed", "same"].includes(sent.kind)) return "";
  const at = moment(sent.at), then = sent.word === "shared" ? "when shared" : "when sent", did = sent.word === "shared" ? "Shared" : "Sent";
  if (sent.kind === "changed") return `<div class="rd-sent rd-changed"><p><b>${sent.now} now, ${sent.then} ${then}</b> on ${at}. The data changed after that.</p>${sent.first ? `<p>${esc(sent.first)}</p>` : ""}</div>`;
  return `<p class="rd-sent">${did} on ${at}. The figure is still the same.</p>`;
}
const keptLine = (sent) => sent?.kind !== "unknown" ? "" : `<p>${sent.word === "shared" ? "Shared" : "Sent"} on ${moment(sent.at)}. The figures from then were not kept, so we can't say if they changed.</p>`;

const FILE = { pdf: ["PDF", "to print or send"], docx: ["Word", "to keep writing in Word"], xlsx: ["Excel", "to filter and check the figures"] };
/** Works without a script too: the form then answers with the file itself. */
const download = ({ files = [], fileNote }, here, main) => { const l = Object.keys(FILE).filter((k) => files.includes(k)); return !l.length ? "" : `<details class="rd-get"><summary class="${main ? "rd-button rd-main" : "rd-plain"}">Download</summary><form method="post" action="${esc(here.split("?")[0])}?download" data-files>
${l.map((k) => `<button class="rd-button" name="format" value="${k}" data-label="${FILE[k][0]}"><b>${FILE[k][0]}</b> ${FILE[k][1]}</button>`).join("")}<p class="rd-quiet">The file covers your own area. The download goes on the activity list.${fileNote ? " " + esc(fileNote) : ""}</p></form></details>`; };
/** Ask about this report: one button; its three questions wait in the panel. Nothing of the chat loads before a tap, and without a script none of this shows. */
export const askBox = ({ asks: a }) => !a ? "" : a.signIn ? `<a class="rd-asklink" href="${esc(a.signIn)}">Sign in to ask</a>` : `<div class="rd-ask" data-ask="${esc(a.url)}" data-script="${esc(a.script)}" hidden>${askHtml()}<p class="rd-quiet" role="status"></p></div>`;
/** The same way into the editor, with the Send window open. Nothing is sent there without the usual steps. */
const sendHref = (edit) => { const [path, hash] = edit.split("#"); return path + (path.includes("?") ? "&" : "?") + "do=send" + (hash === undefined ? "" : "#" + hash); };
/** Everything there is to do with a report, in one row: one solid button, the rest quieter. */
export const acts = (report, here) => !report.edit ? (report.all ? `<div class="rd-do"><a class="rd-plain" href="${esc(report.all)}">Other states and cycles</a></div>` : "") : `<div class="rd-do">${report.maySend ? "" : download(report, here, true)}${report.maySend ? `<a class="rd-button rd-main" data-edit href="${esc(sendHref(report.edit))}">Send</a>` : ""}<a class="rd-button" data-edit href="${esc(report.edit)}">Edit this report</a>${report.maySend ? download(report, here) : ""}</div>${suggest(report.asks)}`;
/** Two questions this page leaves open, for the chat. Only for people who may use it, and only with a script; a press asks it. */
const suggest = (a) => !a?.questions || a.signIn ? "" : `<div class="rd-chips" data-chips hidden><span>Ask AI:</span>${a.questions.filter((q) => /fall in cycle|most/.test(q)).concat(a.questions).filter((q, i, l) => l.indexOf(q) === i).slice(0, 2).map((q) => `<button type="button" class="rd-chip" data-q="${esc(q)}">${esc(q)}</button>`).join("")}</div>`;
/** Which report, which place, which days: one line. A campaign's own page needs no title beside the campaign's name. */
const what = (report, campaign, partner, when) => `<div class="rd-what"><p>${report.spec ? esc(report.title) + ". " : ""}${esc(campaign)}${!report.spec && report.title ? ", " + esc(report.title[0].toLowerCase() + report.title.slice(1)) : ""}${partner ? ". Partner version" : ""}</p>${when}</div>`;
/** Made from a Superset dashboard: the way back to it. */
export const madeFrom = ({ made: m }) => m?.href ? `<p class="rd-quiet">Made from the Superset dashboard <a href="${esc(m.href)}">${esc(m.title)}</a>.</p>` : "";
/** A part whose heading already says the result: the heading shows, the detail opens. */
const fold = (html) => { const lead = /<p class="rd-lead">([\s\S]*?)<\/p>/.exec(html); let title = ""; const body = html.replace(/^<section[^>]*><h2>([\s\S]*?)<\/h2>|<\/section>$/g, (_m, t) => { if (t) title = t; return ""; });
  return lead && title === "Rounds to look at" ? `<details class="rd-fold"><summary><h3>${lead[1]}</h3></summary><div>${body.replace(lead[0], "")}</div></details>` : `<details class="rd-fold"><summary><h3>${title}</h3></summary><div>${body}</div></details>`; };
const more = (parts) => { const l = parts.filter(Boolean); return l.length ? `<section class="rd-more"><h2 class="visually-hidden">More detail</h2><div>${l.map(fold).join("")}</div></section>` : ""; };
/** The report is not the one that was sent, or was changed since: say so first, with the way to the other one. */
export const turned = ({ turned: t }, at = "") => t ? `<div class="rd-sent rd-changed" role="note"><p><b>${esc(t.text)}</b>${t.href ? ` <a href="${esc(t.href + at)}">${esc(t.link)}</a>` : ""}</p></div>` : "";
/** A report whose main result can't be worked out for its own dates: no result, and no other period's in its place. */
export const unread = ({ report, why, area, parts, first, partner, here }) => `<div class="rd-top">${turned(report)}${what({}, report.campaign.name, partner, report.dates ? dates(report.dates, area) : "")}<h1>${esc(report.title)}</h1>${first}
<p>There is no share of the target for this report. ${esc(why)}</p>${report.notes.slice(0, 3).map((t) => `<p class="rd-quiet">${esc(t)}</p>`).join("")}${acts(report, here)}</div>${parts.join("")}`;
/** The finished report: answer, status, where to look first, then the detail. */
/** Under the parts of a report, whichever way those are drawn: what to look at first, the places to go down to, and how it was counted. */
export function beneath({ F, p, base, here, order, was, parts, also, source, cover, sent }) {
  const silent = F.found(p).some((x) => /sync|report/i.test(x.theme)), kids = F.kids(p), states = p.level === "all" ? statesPart(F, base, was) : "";
  return `${ownPart(F, p)}${lookFirst(F, p, { base, was })}${kids.length ? columns(placeList(F, p, { base, order, here, was }), parts.length ? "" : whyOnce(F, p, base), more([states, quietPart(F, p), ...(parts.length ? [] : also ?? [])])) : two([foundPart(F, p)], parts.length ? [] : [reasonsPart(F, p)]) + (parts.length ? "" : more([quietPart(F, p), ...(also ?? [])]))}${care(F, p, { source, silent, cover, sent })}`;
}
export function reportPage({ F, p, base, here, order, report, lead, parts, also, cover, notes, source, sent, was }) {
  // A saved report shows its own parts in full: they are the report. The campaign's own page folds the rest under headings that say the result.
  const said = [F.answer(p), F.trend(p)].filter(Boolean).join(" ");
  const top = `${turned(report)}${what(report, F.data.campaign, F.partner, dates(F.data, p.name))}<h1>${esc(lead ?? said)}</h1>${lead ? `<p class="rd-lead">${esc(said)}</p>` : ""}${verdict(F, p, cover, base)}${started(F, p, cover)}${madeFrom(report)}${sentLine(sent)}${notes.map((t) => `<p class="rd-quiet">${esc(t)}</p>`).join("")}`;
  return `${hero(F, p, base, top, acts(report, here))}
${parts.length ? `<div class="rd-parts${parts.some(isTab) ? " rd-tabs" : ""}">${filled(parts)}</div>` : ""}${beneath({ F, p, base, here, order, was, parts, also, source, cover, sent })}`;
}

/** Where a campaign has no cycles, the reasons stand in the first card, beside the map. */
const whyOnce = (F, p, base) => !cyclesShown(F, p) && areaPicture(F, p, base) ? "" : reasonsPart(F, p);
/** The list on the left, the reasons on the right. The folded detail stands under both, so an opened one leaves no empty card beside it. */
const columns = (list, why, rest) => (why ? two([list], [why]) : list) + rest;

/** Any place inside the reader's own area, at its own address. */
export function placePage({ F, p, root, base, here, order, report, source, was, cover, parts = [] }) {
  const href = (q) => esc(q === root ? base : placeHref(base, q)), trail = []; for (let q = p; q !== root && q.parent !== null;) { q = F.get(q.parent); trail.unshift(q); if (q === root) break; }
  const up = trail.at(-1), mates = up ? F.kids(up).filter((k) => k.records && F.counted(k).share !== null).sort((a, b) => F.counted(a).share - F.counted(b).share) : [], i = mates.indexOf(p), w = WORD[p.level], c = F.counted(p);
  const rank = i === 0 ? "The lowest" : i === mates.length - 1 ? "The highest" : `${["", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"][i] ?? "Number " + (i + 1)} lowest`;
  const kids = F.kids(p), all = F.places().filter((k) => k.path !== root.path && (root.path === "" || k.path.startsWith(root.path + "/")));
  return `<nav class="rd-crumbs" aria-label="Where you are"><ol>${trail.map((q) => `<li><a href="${href(q)}">${esc(q === root ? report.title : q.name)}</a></li>`).join("")}<li aria-current="page">${esc(p.name)}</li></ol></nav>
${hero(F, p, base, `${what(report.spec ? {} : report, F.data.campaign, F.partner, dates(F.data, p.name))}<h1>${esc([F.answer(p), F.trend(p)].filter(Boolean).join(" "))}</h1>${verdict(F, p, cover, base)}${started(F, p, cover)}${turned(report, p === root ? "" : "?place=" + p.path.split("/").map(encodeURIComponent).join("/"))}
${mates.length > 1 && i >= 0 ? `<p>${rank} of ${plural(mates.length, w)}${up.path ? " in " + esc(up.name) : ""}, which run from ${pct(F.counted(mates[0]).share)} to ${pct(F.counted(mates.at(-1)).share)}.</p>` : ""}${changed(was, p, c.share) ? `<p class="rd-sent rd-changed"><b>${pct(c.share)} now, ${pct(was(p.path))} when sent.</b></p>` : ""}`)}
${ownPart(F, p)}${lookFirst(F, p, { base, was })}${columns(kids.length ? placeList(F, p, { base, order, here, was }) : foundPart(F, p), whyOnce(F, p, base), more([quietPart(F, p)]))}${parts.length ? `<div class="rd-parts${parts.some(isTab) ? " rd-tabs" : ""}">${filled(parts)}</div>` : ""}${care(F, p, { source, silent: F.found(p).some((x) => /sync|report/i.test(x.theme)), cover })}
<form class="rd-find" action="${esc(base)}"><label class="visually-hidden" for="find">Go to a place</label><input id="find" name="find" list="all" placeholder="Go to a place" autocomplete="off" required><datalist id="all">${all.map((x) => `<option value="${esc(x.name)}">${LEVEL[x.level]}</option>`).join("")}</datalist><button class="rd-button">Go</button></form>`;
}

export const campaignsPage = (list, area) => `<div class="rd-title"><h1>Completed campaigns</h1><p>Each one ends in a report. Results are for ${area === "All areas" ? "all areas" : esc(area)}.</p></div><completed-campaigns>${cards(list)}</completed-campaigns>`;
export const messagePage = (title, text, more = "") => `<div class="rd-top"><h1>${esc(title)}</h1><p>${esc(text)}</p>${more}<p class="rd-acts"><a class="rd-button" href="/r/campaigns">See completed campaigns</a></p></div>`;

/** Who is reading, in the shared header. In the demo the line opens, to read as someone else. */
function person(me, people, here) {
  const role = String(me.label ?? "").split(", ")[0], at = /\?place=/.test(here) ? `<input type="hidden" name="place" value="${esc(decodeURIComponent(here.split("?place=")[1]))}">` : "";
  return whoHtml({ role, short: shortRole(me), place: areaName(me.area?.code), inner: !people?.length ? "" : `<form class="rd-as" action="${esc(here.split("?")[0])}">${at}<label for="as">Demo only: anyone can pick any role.</label><select id="as" name="as">${people.map((x) => `<option value="${esc(x.id)}"${x.id === me.id ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select><button class="rd-button">Read as this person</button></form>` });
}
/** The page around it all: the top bar, who is reading, and the styles in the page itself so nothing else has to arrive first. */
export function frame({ title, body, css, js, nonce, me, people, here, stale, ask = "", at = "reports" }) {
  return `<!doctype html><html lang="en" data-theme="digit"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="icon" href="data:,"><style>${css}</style></head>
<body><a class="rd-skip" href="#main">Skip to the report</a>${headerHtml({ at, inbox: !!me, label: "Made-up data", who: me ? person(me, people, here) : "", ask })}<p class="rd-printed">Made-up data. Campaign reports${me ? ", " + esc([String(me.label ?? "").split(", ")[0], areaName(me.area?.code)].join(", ")) : ""}</p>
${stale ? `<p class="rd-stale" role="status">The data service is not answering. These are the figures as read ${stale}.</p>` : ""}
<main id="main" tabindex="-1"><p class="rd-fr" lang="fr" role="note" data-fr hidden>${/^\/r\/campaigns/.test(here) ? "Cette page" : "Ce rapport"} existe seulement en anglais.</p>${body}</main><div class="rd-file" data-file hidden><p role="status"></p><progress aria-label="Making the file"></progress><div></div></div>${lowHtml({ at })}<script nonce="${nonce}">const ME=${JSON.stringify(me?.id ?? null).replace(/</g, "\\u003c")};${me ? `(${countInbox})(document.querySelector("[data-inbox]"));` : ""}${js}</script></body></html>`;
}
