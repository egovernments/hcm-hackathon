// The reading pages as plain HTML, made on the server. The page needs no script to be read; page.js only adds small comforts.
import { anomalySentence } from "../../../../app/catalogue/anomalies.mjs";
import { LEVEL, REASONS, STATUS, WORD, NEXT, band, n, pct } from "./facts.mjs";
import { cards } from "./completed.mjs";
import { canDraw, mapFigure } from "./map.mjs";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A place in a report has an address of its own: /r/<report>?place=State/District/Ward. */
export const placeHref = (base, p) => base + "?place=" + p.path.split("/").map(encodeURIComponent).join("/");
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
const key = `<p class="rd-key">Target: 100%</p>`;
/** The first few, and the rest one tap away. */
const some = (rows, k, draw) => rows.length <= k + 2 ? draw(rows) : `${draw(rows.slice(0, k))}<details><summary>Show ${rows.length - k} more</summary>${draw(rows.slice(k))}</details>`;

// ---- one part of a saved report, drawn light
// The words for a visit without treatment are the same wherever they appear on the page.
const SAME = { Absent: REASONS.absent, "No stock": REASONS.no_stock, Ineligible: REASONS.ineligible, Referred: REASONS.referred, Migrated: REASONS.migrated };
const PLACE = { lga: "District", state: "State", ward: "Ward", facility: "Health facility", community: "Community" };
export function part(s, res, { labels, formats, partner, open, change }) {
  const to = (r) => s.opens && open && s.query.dimension === s.opens.filter && r.group ? open(s.opens, r.group) : undefined;
  const share = (v) => { const x = v * 100, r = Math.round(x); return x > 0 && x < 10 && r !== x ? x.toFixed(1).replace(/\.0$/, "") + "%" : (r === 100 && x < 100 ? x.toFixed(1) : r) + "%"; };
  const label = (k) => s.columnLabels?.[k] ?? PLACE[k] ?? REASONS[k] ?? labels.get(k) ?? k;
  const show = (v, f, own) => v === null || v === undefined || v === "" ? "no records" : typeof v !== "number" ? esc(SAME[v] ?? v) : f === "percent" ? (own === "target" ? pct(v) : share(v)) : f === "duration" ? v.toFixed(1).replace(/\.0$/, "") + " min" : partner && !own && v > 0 && v < 10 ? "under 10" : Number.isInteger(v) ? n(v) : v.toLocaleString("en-GB", { maximumFractionDigits: 1 });
  const body = () => {
    if (s.show === "text") return s.text?.trim() && !/^\s*Written by the team(\.| from the tables above)/.test(s.text) ? s.text.trim().split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join("") : "";
    if (s.data) return supplied(s.data);
    if (!s.query?.kind) return "";
    if (s.query.kind === "points" && (partner || !canDraw(s))) return `<p class="rd-quiet">${partner ? "This map is not open to partners." : `This page can't draw this map.${change ? " It opens with “Change this report”." : ""}`}</p>`;
    if (!res?.ok) return `<p class="rd-quiet">${res?.refused ? "Our data can't answer this part." : "This part could not be read just now. Reload to try again."}</p>`;
    const d = res.data, q = s.query, rows = named(s, keepOf(s, d.rows ?? [])), f = (k) => formats.get(k) ?? d.measures?.find((m) => m.key === k)?.format ?? d.format, every = (q.measures ?? []).filter((k) => k !== q.measure), more = every.slice(0, 6), of = (k) => /achievement|net_coverage/.test(k) ? "target" : undefined, left = every.length - more.length;
    const got = (r, k, v) => r.had?.includes(k) ? "no target" : show(v, f(k), of(k)), note = (r) => more.map((k) => `<span>${esc(label(k))}: <b>${got(r, k, r.values?.[k])}</b></span>`).join("");
    if (q.kind === "points") return mapFigure(s, d.records ?? []);
    if (s.sentence) return `<p class="rd-lead">${esc(anomalySentence(s.sentence, rows[0], res.reasons))}</p>`;
    if (q.kind === "value") return `<p class="rd-figure">${got(rows[0] ?? {}, q.measure, rows[0]?.value ?? null)}</p>${more.length && rows[0] ? `<p class="rd-note">${note(rows[0])}</p>` : ""}`;
    if (q.kind === "rows") return table(d.records ?? [], q.columns ?? []);
    if (!rows.length) return `<p class="rd-quiet">${esc(s.emptyText || "No records.")}</p>`;
    const small = (r) => partner && f(q.measure) !== "percent" && r.value > 0 && r.value < 10, max = f(q.measure) === "percent" ? 1 : Math.max(...rows.map((r) => r.value ?? 0));
    if (q.kind === "series" && !q.by) { const has = rows.filter((r) => r.value !== null), hi = has.reduce((a, r) => r.value > a.value ? r : a, has[0]), lo = has.reduce((a, r) => r.value < a.value ? r : a, has[0]), when = (r) => /^\d{4}-\d\d-\d\d/.test(r.group) ? DAY(r.group, false) : r.group;
      if (!has.length) return `<p class="rd-quiet">No records.</p>`;
      return `<div class="rd-days" aria-hidden="true">${rows.map((r) => `<i style="height:${Math.max(1, (small(r) ? 0 : r.value ?? 0) / (hi.value || 1) * 100).toFixed(0)}%"></i>`).join("")}</div><p class="rd-ends"><span>${esc(when(rows[0]))}</span><span>${esc(when(rows.at(-1)))}</span></p><p>Highest on ${esc(when(hi))}: ${show(hi.value, f(q.measure))}. Lowest on ${esc(when(lo))}: ${show(lo.value, f(q.measure))}. Days with no records are not drawn.</p>`; }
    return `<p class="rd-quiet">${esc(label(q.measure))}, by ${esc(label(q.dimension ?? "time").toLowerCase())}</p>` + (!more.length && !of(q.measure) && rows.length <= 10 && rows.every((r) => !r.series && !to(r) && String(r.group ?? "").length <= 22) ? lines(rows.map((r) => ({ name: SAME[r.group] ?? r.group ?? "Not recorded", x: small(r) ? 0 : r.value, gap: r.value === null, value: show(r.value, f(q.measure)) })), max) : some(rows, 8, (l) => bars(l.map((r) => ({ name: (SAME[r.group] ?? r.group ?? "Not recorded") + (q.by ? ": " + (r.series ?? "not recorded") : ""), href: to(r), value: got(r, q.measure, r.value), x: small(r) ? 0 : r.value ?? undefined, note: note(r) })), { max, target: !!of(q.measure) }))) + silentLine(s, d, partner) + (left ? `<p class="rd-quiet">${left} more figure${left === 1 ? "" : "s"} for each one ${change ? "open with “Change this report”" : `${left === 1 ? "is" : "are"} not shown here`}.</p>` : "");
  };
  const table = (records, cols) => !records.length ? `<p class="rd-quiet">${esc(s.emptyText || "Nothing found.")}</p>` : some(records, 6, (l) => `<ul class="rd-bars">${l.map((r) => `<li><div><span class="rd-name">${esc(r[cols[0]] ?? "Not recorded")}</span><span class="rd-note">${cols.slice(1).filter((k) => r[k] !== null && r[k] !== undefined).map((k) => `<span>${esc(label(k))}: <b>${show(r[k], formats.get(k))}</b></span>`).join("")}</span></div></li>`).join("")}</ul>`);
  const supplied = (d) => { const c = d.columns, dims = c.map((x, i) => i).filter((i) => c[i].kind !== "measure"), ms = c.map((x, i) => i).filter((i) => c[i].kind === "measure"), name = (r) => dims.map((i) => r[i] ?? "not recorded").join(", ") || "All", max = Math.max(...d.rows.map((r) => +r[ms[0]] || 0));
    const from = `<p class="rd-quiet">Figures brought from another tool${d.asOf ? `, read ${moment(d.asOf)}` : ""}. They do not update here.</p>`;
    return !d.rows.length ? from : some(d.rows, 8, (l) => bars(l.map((r) => ({ name: name(r), value: ms.length ? show(r[ms[0]], c[ms[0]].format, true) : "", x: ms.length ? +r[ms[0]] || 0 : undefined, note: ms.slice(1).map((i) => `<span>${esc(c[i].label || c[i].key)}: <b>${show(r[i], c[i].format, true)}</b></span>`).join("") })), { max: c[ms[0]]?.format === "percent" ? 1 : max })) + from; };
  const b = body(); if (!b) return "";
  return `<section><h2>${esc(s.title || "Part of this report")}</h2>${s.note ? `<p>${esc(s.note)}</p>` : ""}${b}</section>`;
}

/** A list by district on a page about one ward has the ward's figures, not the district's: its row says so. */
const LEVELS = ["state", "lga", "ward", "facility"];
function named(s, rows) {
  const at = LEVELS.indexOf(s.query.dimension), inside = at < 0 ? null : (s.query.filters ?? []).filter((f) => (f.op ?? "eq") === "eq" && LEVELS.indexOf(f.dimension) > at).sort((a, b) => LEVELS.indexOf(b.dimension) - LEVELS.indexOf(a.dimension))[0];
  return inside ? rows.map((r) => ({ ...r, group: r.group ? `${inside.value}, in ${r.group}` : r.group })) : rows;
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
    if (one) { run.push([s.title, one, s.note]); flat = html; } else { flush(); if (html) out.push(html); } });
  flush(); return out;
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
  return [`<section><h2>Anomalies</h2>${inner(a)}${note ? `<p>${esc(note)}</p>` : ""}${rows.length ? `<h3>Where to look first</h3><p class="rd-quiet">${esc(unit[0].toUpperCase() + unit.slice(1))} worth checking, by health facility. One can have more than one reason.</p>${bars(places, { max: places[0].x })}` : ""}</section>`];
}

// ---- what every reading page shares
const changed = (was, k, share) => { const w = was?.(k.path); return w === undefined || w === null || pct(w) === pct(share) ? "" : `<span class="rd-was">${pct(w)} when sent</span>`; };
/** Findings about the same place become one paragraph, with the place named once. */
const tell = (found, own) => { const out = []; for (const x of found.slice(0, 2)) { const where = x.where === own ? "" : x.where, text = x.text + (x.more ? ` ${x.more} more like this.` : ""), last = out.at(-1); if (last && last.where === where) last.text += " " + text; else out.push({ where, text }); }
  return out.map((o) => `<p>${o.where ? `<b>${esc(o.where)}.</b> ` : ""}${esc(o.text)}</p>`).join(""); };
const placeNote = (F, k) => { const q = F.counted(k); if (!k.records) return esc(F.silent(k)?.label === "No records" ? `${n(q.target ?? 0)} planned` : F.silent(k)?.label ?? "No records arrived"); return q.share === null ? (k.records ? `${n(k.treated)} ${F.K.unit}, no target` : esc(F.silent(k)?.label ?? "No records arrived")) : q.short < 0 ? `${n(q.done)} of ${n(q.target)}. Check the target` : `${n(q.short)} ${F.K.still}${F.unstarted(k) ? `. ${F.data.quiet.cycle} hasn't started here` : ""}`; };
function placeList(F, p, { base, order, here, was, title }) {
  while (F.kids(p).length === 1) p = F.kids(p)[0]; // a list of one says nothing: show what is inside it
  const kids = F.kids(p); if (!kids.length) return "";
  const list = kids.slice().sort(order === "most" ? (a, b) => F.counted(b).short - F.counted(a).short : (a, b) => (F.counted(a).share ?? 9) - (F.counted(b).share ?? 9));
  const row = (mark) => (k) => ({ name: k.name, href: placeHref(base, k), x: k.records ? F.counted(k).share : undefined, value: k.records ? pct(F.counted(k).share) : "No records", note: (mark ? chip(F.status(k)) : "") + `<span>${placeNote(F, k)}</span>` + changed(was, k, F.counted(k).share) });
  const groups = new Map(); if (order !== "most") for (const k of list) groups.set(F.status(k), [...(groups.get(F.status(k)) ?? []), k]);
  const w = WORD[NEXT[p.level]];
  return `<section id="places"><h2>${title ?? plural(kids.length, w) + (p.level === "all" ? "" : " in " + esc(p.name))}</h2>
${kids.length > 2 ? `<p class="rd-sort"><span>Order:</span> ${[["", "lowest first"], ["most", `most ${F.K.still}`]].map(([k, t]) => (order ?? "") === k ? `<b aria-current="true">${t}</b>` : `<a href="${esc(here)}${k ? (here.includes("?") ? "&amp;" : "?") + "order=" + k : ""}#places">${t}</a>`).join("")}</p>` : ""}${key}
${order === "most" ? bars(list.map(row(true)), { target: true }) : [...groups].map(([s, ks]) => `<div class="rd-group">${chip(s)}${bars(ks.map(row(false)), { target: true })}</div>`).join("")}</section>`;
}
const cyclesPart = (F, p) => { const s = F.shares(p); return s.length && p.records && s.some((x) => x !== null) ? `<section><h2>${F.cycleLine(p)}</h2>${key}${lines(s.map((x, i) => ({ name: "Cycle " + (i + 1), x, gap: F.missing(p).includes(i + 1), value: F.missing(p).includes(i + 1) ? F.noneIn(p, [i + 1]).replace(/ in cycle.*/, "").replace(/^n/, "N") : pct(x) + (x !== null && band(x) === "LOW" ? " Low" : "") })), 1, true)}</section>` : ""; };
const reasonsPart = (F, p) => { const r = F.reasons(p, { judged: true }); if (!r.list.length) return ""; const known = r.list.filter((x) => !x.small), max = r.list[0].count;
  return `<section><h2>“${esc(r.list[0].label)}” was the most common reason for ${F.K.none}</h2>${r.total ? `<p class="rd-quiet">Of ${n(r.total)} visits that ended with ${F.K.none}</p>` : ""}${lines([...known.slice(0, 5).map((x) => ({ name: x.label, x: x.count, value: n(x.count) + (x.share === null ? "" : ` (${Math.round(x.share * 100)}%)`) })), ...r.list.filter((x) => x.small).map((x) => ({ name: x.label, x: 0, value: "Under 10" }))], max)}</section>`; };
const care = (F, p, { source, silent, parts }) => { const none = F.noTarget(p), given = p.outside === null ? 1 : F.outside(p), small = F.partner && given < 10, gap = F.unseen(p), some = (l) => F.partner ? plural(l.length, WORD.facility) : esc(l.slice(0, 4).map((f) => f.name).join(", ")) + (l.length > 4 ? ` and ${l.length - 4} more` : "");
  return `<section class="rd-care"><h2>Read this with care</h2><p>Data from ${span(F.data.from, F.data.upTo)}, read ${moment(source.at)}. ${silent ? "Some phones here never synced, so real work may be missing." : "Visits still on a phone that has not synced are not counted."} The records show where people were missed. They do not show why.${F.data.unchecked && !F.partner ? " Our checks run on whole cycles, so this page does not say what the problem log has." : ""}</p>
${none.length || given ? `<p>${none.length ? some(none) : "Some health facilities"} had no target, so ${none.length === 1 ? "its" : "their"} ${small ? "few" : n(given)} ${F.K.unit} are left out of the share${parts || !none.length ? "" : ", and their visits out of the reasons"}.</p>` : ""}${gap.target ? `<p>${n(gap.target)} of the target is for communities with no records at all${gap.places.length ? `, at ${some(gap.places)}` : ""}. They count as not reached, though the records may only be missing.</p>` : ""}
<details><summary>How is this counted?</summary><p>${F.K.how} Low is under 70%, High is 95% or more. Those lines are our choice and still need agreement.</p></details></section>`; };

function lookPart(F, p, { base }) {
  const l = F.look(p); if (F.partner) return "";
  if (!l.of) return "";
  if (!l.list.length && F.data.unchecked) return "";
  if (!l.list.length) return `<section><h2>Nothing stands out here</h2><p>The campaign's problem log has nothing about this place. That does not prove all is well: visits on phones that never synced are not counted.</p></section>`;
  const href = (k) => esc(placeHref(base, k)), left = l.list.length - l.top.length;
  return `<section class="rd-look"><h2>Look here first</h2>
<ol>${l.top.map((x) => { const s = x.found[0].step, c = F.counted(x.place); return `<li><div class="rd-head"><h3><a href="${href(x.place)}">${esc(x.place.name)}</a></h3>${chip(F.status(x.place))}<span class="num">${c.share === null ? "" : pct(c.share) + " of target"}${c.short > 0 ? `, ${n(c.short)} ${F.K.still}` : ""}</span></div>
${x.found[0].plain ? F.data.unchecked ? "" : `<p>The problem log has nothing about this place.</p>` : tell(x.found, x.place.name)}<p class="rd-step"><b>To consider:</b> ${esc(s[0])}<br><b>Who should check:</b> ${esc(s[1])}</p></li>`; }).join("")}</ol>
<div class="rd-rule"><p><b>How we chose.</b> ${esc(l.rule)}</p>${l.not ? `<p>${esc(l.not)}</p>` : ""}</div>
${left ? `<details><summary>${n(left)} more ${l.word[left > 1 ? 1 : 0]} to check</summary>${bars(l.list.slice(3).map((x) => ({ name: x.place.name, href: placeHref(base, x.place), value: pct(F.counted(x.place).share), note: `<span>${esc((x.found[0].where ? x.found[0].where + ": " : "") + x.found[0].text)}</span>` })))}</details>` : ""}</section>`;
}
const foundPart = (F, p) => { const f = F.found(p); if (F.partner || F.data.unchecked) return ""; return `<section class="rd-look"><h2>${f.length ? "Worth checking" : "Nothing stands out here"}</h2>${f.length ? f.slice(0, 3).map((x) => `<div class="rd-one"><p>${x.where ? `<b>${esc(x.where)}.</b> ` : ""}${esc(x.text)}</p><p class="rd-step"><b>To consider:</b> ${esc(x.step[0])}<br><b>Who should check:</b> ${esc(x.step[1])}</p></div>`).join("") : `<p>The campaign's problem log has nothing about this place. That does not prove all is well: visits on phones that never synced are not counted.</p>`}</section>`; };

/** Why there are no records here, or the coverage where the campaign has started beside the one above, when they differ. */
const started = (F, p, cover) => { const none = F.silent(p); return none ? `<p>${esc(none.sentence)}</p>` : cover?.line ? `<p>${esc(cover.line)}</p>` : ""; };
/** Communities that sent nothing in the last cycle, by clinic. Never which community, nor who signed in: most have one person. */
function quietPart(F, p) {
  if (!F.quiet(p).length) return ""; const q = F.quietList(p), said = (name, text) => `<li><div><span class="rd-name">${esc(name)}</span><span class="rd-note"><span>${esc(text)}</span></span></div></li>`;
  return `<section><h2>${q.all ? `${n(q.all)} communities` : "Some communities"} sent no records in ${esc(F.data.quiet.cycle.toLowerCase())}</h2>${some(q.clinics, 5, (l) => `<ul class="rd-bars">${l.map((x) => said(x.name, x.reasons.join(" "))).join("")}</ul>`)}${q.areas.length ? `<h3>Reasons, by area</h3><ul class="rd-bars">${q.areas.map((x) => said(x.level === "all" ? "All areas" : `${x.name}, ${WORD[x.level][0]}`, x.many < 5 ? x.sentence.replace("here ", "") : `${n(x.many)} communities${x.state === "postponed" ? " " : ": "}${x.sentence.replace("here ", "").replace(/^./, (c) => c.toLowerCase())}`)).join("")}</ul>` : ""}</section>`;
}
const verdict = (F, p, cover) => { const c = F.counted(p); return `<p class="rd-verdict">${chip(F.status(p))}${cover?.word ? `<span>${esc(cover.word)}.</span>` : ""}<span>${!p.records && c.target ? `${n(c.target)} ${F.K.unit} planned` : c.share === null ? `${n(p.treated)} ${F.K.unit}, no target` : `${n(c.done)} ${F.K.unit} of ${n(c.target)} planned${F.K.cycles.length ? ", over three cycles" : ""}`}</span></p>`; };
/** "90% now, 88% when sent", or why we can't say. */
export function sentLine(sent) {
  if (!sent) return "";
  const at = moment(sent.at), then = sent.word === "shared" ? "when shared" : "when sent", did = sent.word === "shared" ? "Shared" : "Sent";
  if (sent.kind === "changed") return `<div class="rd-sent rd-changed"><p><b>${sent.now} now, ${sent.then} ${then}</b> on ${at}. The data changed after that.</p>${sent.first ? `<p>${esc(sent.first)}</p>` : ""}</div>`;
  if (sent.kind === "same") return `<p class="rd-sent">${did} on ${at}. The figure is still the same.</p>`;
  return `<p class="rd-sent">${did} on ${at}. The figures from then were not kept, so we can't say if they changed.</p>`;
}

const FILE = { pdf: ["PDF", "to print or send"], docx: ["Word", "to keep writing in Word"], xlsx: ["Excel", "to filter and check the figures"] };
/** Works without a script too: the form then answers with the file itself. */
const download = ({ files = [], fileNote }, here) => { const l = Object.keys(FILE).filter((k) => files.includes(k)); return !l.length ? "" : `<details class="rd-get"><summary class="rd-button">Download</summary><form method="post" action="${esc(here.split("?")[0])}?download" data-files>
${l.map((k) => `<button class="rd-button" name="format" value="${k}" data-label="${FILE[k][0]}"><b>${FILE[k][0]}</b> ${FILE[k][1]}</button>`).join("")}<p class="rd-quiet">The file covers your own area. The download goes on the activity list.${fileNote ? " " + esc(fileNote) : ""}</p></form></details>`; };
/** Ask about this report: one button and three questions of its own. Nothing of the chat loads before a tap, and without a script none of this shows. */
const askBox = ({ asks: a }) => !a ? "" : a.signIn ? `<p class="rd-ask"><a class="rd-button" href="${esc(a.signIn)}">Sign in to ask</a></p>` : `<div class="rd-ask" data-ask="${esc(a.url)}" data-script="${esc(a.script)}" hidden><button type="button" class="rd-button">Ask about this report</button><ul aria-label="Questions to start with">${a.questions.map((q) => `<li><button type="button" data-q>${esc(q)}</button></li>`).join("")}</ul>${a.note ? `<p class="rd-quiet">${esc(a.note)}</p>` : ""}<p class="rd-quiet" role="status"></p></div>`;
/** The report is not the one that was sent, or was changed since: say so first, with the way to the other one. */
const turned = ({ turned: t }, at = "") => t ? `<div class="rd-sent rd-changed" role="note"><p><b>${esc(t.text)}</b>${t.href ? ` <a href="${esc(t.href + at)}">${esc(t.link)}</a>` : ""}</p></div>` : "";
/** A report whose main result can't be worked out for its own dates: no result, and no other period's in its place. */
export const unread = ({ report, why, area, parts, first, partner, here }) => `<div class="rd-top">${turned(report)}<p class="rd-quiet">${esc(report.campaign.name)}${partner ? ". Partner version" : ""}</p>${report.dates ? dates(report.dates, area) : ""}<h1>${esc(report.title)}</h1>${first}
<p>There is no share of the target for this report. ${esc(why)}</p>${report.notes.slice(0, 3).map((t) => `<p class="rd-quiet">${esc(t)}</p>`).join("")}<p class="rd-acts"><a class="rd-button" data-edit href="${esc(report.edit)}">Change this report</a></p>${download(report, here)}${askBox(report)}</div><div class="rd-cols"><div>${parts.join("")}</div></div>`;
/** The finished report: answer, status, where to look first, then the detail. */
export function reportPage({ F, p, base, here, order, report, lead, parts, also, cover, notes, source, sent, was }) {
  const look = lookPart(F, p, { base }), silent = F.found(p).some((x) => /sync|report/i.test(x.theme)), kids = F.kids(p);
  const lowest = kids.filter((k) => k.records && F.counted(k).share !== null).sort((a, b) => F.counted(a).share - F.counted(b).share)[0];
  const title = kids.length > 1 && lowest && order !== "most" ? `${esc(lowest.name)} was furthest from its target` : undefined;
  const places = placeList(F, p, { base, order, here, was, title });
  const own = parts.length ? parts.join("") : cyclesPart(F, p) + (also ?? []).join(""), why = parts.length ? "" : reasonsPart(F, p);
  return `<div class="rd-top">${turned(report)}<p class="rd-quiet">${esc(report.title)}. ${esc(F.data.campaign)}${F.partner ? ". Partner version" : ""}</p>
${dates(F.data, p.name)}<h1>${esc(lead ?? [F.answer(p), F.trend(p)].filter(Boolean).join(" "))}</h1>${lead ? `<p class="rd-lead">${esc([F.answer(p), F.trend(p)].filter(Boolean).join(" "))}</p>` : ""}${verdict(F, p, cover)}${started(F, p, cover)}${sentLine(sent)}${notes.map((t) => `<p class="rd-quiet">${esc(t)}</p>`).join("")}
<p class="rd-acts"><a class="rd-button" data-edit href="${esc(report.edit)}">Change this report</a></p>${download(report, here)}${askBox(report)}</div>
<div class="rd-cols"><div>${look || (kids.length ? "" : foundPart(F, p))}${quietPart(F, p)}${own}</div><div>${places}${why}${care(F, p, { source, silent, parts: parts.length })}</div></div>`;
}

/** Any place inside the reader's own area, at its own address. */
export function placePage({ F, p, root, base, here, order, report, source, was, cover, parts = [] }) {
  const href = (q) => esc(q === root ? base : placeHref(base, q)), trail = []; for (let q = p; q !== root && q.parent !== null;) { q = F.get(q.parent); trail.unshift(q); if (q === root) break; }
  const up = trail.at(-1), mates = up ? F.kids(up).filter((k) => k.records && F.counted(k).share !== null).sort((a, b) => F.counted(a).share - F.counted(b).share) : [], i = mates.indexOf(p), w = WORD[p.level], c = F.counted(p);
  const rank = i === 0 ? "The lowest" : i === mates.length - 1 ? "The highest" : `${["", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"][i] ?? "Number " + (i + 1)} lowest`;
  const kids = F.kids(p), all = F.places().filter((k) => k.path !== root.path && (root.path === "" || k.path.startsWith(root.path + "/")));
  return `<nav class="rd-crumbs" aria-label="Where you are"><ol>${trail.map((q) => `<li><a href="${href(q)}">${esc(q === root ? report.title : q.name)}</a></li>`).join("")}<li aria-current="page">${esc(p.name)}</li></ol></nav>
<form class="rd-find" action="${esc(base)}"><label class="visually-hidden" for="find">Go to a place</label><input id="find" name="find" list="all" placeholder="Go to a place" autocomplete="off" required><datalist id="all">${all.map((x) => `<option value="${esc(x.name)}">${LEVEL[x.level]}</option>`).join("")}</datalist><button class="rd-button">Go</button></form>
<div class="rd-top"><p class="rd-quiet">${LEVEL[p.level]}, ${esc(F.data.campaign)}</p>${dates(F.data, p.name)}<h1>${esc([F.answer(p), F.trend(p)].filter(Boolean).join(" "))}</h1>${verdict(F, p, cover)}${started(F, p, cover)}${turned(report, p === root ? "" : "?place=" + p.path.split("/").map(encodeURIComponent).join("/"))}
${mates.length > 1 && i >= 0 ? `<p>${rank} of ${plural(mates.length, w)}${up.path ? " in " + esc(up.name) : ""}, which run from ${pct(F.counted(mates[0]).share)} to ${pct(F.counted(mates.at(-1)).share)}.</p>` : ""}${changed(was, p, c.share) ? `<p class="rd-sent rd-changed"><b>${pct(c.share)} now, ${pct(was(p.path))} when sent.</b></p>` : ""}${askBox(report)}</div>
<div class="rd-cols${kids.length ? "" : " rd-leaf"}"><div>${placeList(F, p, { base, order, here, was })}${kids.length ? lookPart(F, p, { base }) : foundPart(F, p)}${quietPart(F, p)}${parts.join("")}</div><div>${cyclesPart(F, p)}${reasonsPart(F, p)}${care(F, p, { source, silent: F.found(p).some((x) => /sync|report/i.test(x.theme)) })}</div></div>`;
}

export const campaignsPage = (list, area) => `<div class="rd-top"><h1>Completed campaigns</h1><p>Each one ends in a report. Results are for ${area === "All areas" ? "all areas" : esc(area)}.</p></div><completed-campaigns>${cards(list)}</completed-campaigns>`;
export const messagePage = (title, text, more = "") => `<div class="rd-top"><h1>${esc(title)}</h1><p>${esc(text)}</p>${more}<p class="rd-acts"><a class="rd-button" href="/r/campaigns">See completed campaigns</a></p></div>`;

/** The page around it all: the top bar, who is reading, and the styles in the page itself so nothing else has to arrive first. */
export function frame({ title, body, css, js, nonce, me, people, here, stale }) {
  return `<!doctype html><html lang="en" data-theme="digit"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="icon" href="data:,"><style>${css}</style></head>
<body><a class="rd-skip" href="#main">Skip to the report</a><header class="rd-bar"><a href="/">Campaign reports</a><a href="/r/campaigns">Completed campaigns</a></header>
<div class="rd-demo"><p><b>Made-up data.</b> ${me ? `Reading as: ${esc(me.label)}.` : ""}</p>${people?.length ? `<details><summary>Read as someone else</summary><form action="${esc(here.split("?")[0])}">${/\?place=/.test(here) ? `<input type="hidden" name="place" value="${esc(decodeURIComponent(here.split("?place=")[1]))}">` : ""}<label for="as">Demo only: anyone can pick any role.</label><select id="as" name="as">${people.map((x) => `<option value="${esc(x.id)}"${x.id === me?.id ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select><button class="rd-button">Read as this person</button></form></details>` : ""}</div>
${stale ? `<p class="rd-stale" role="status">The data service is not answering. These are the figures as read ${stale}.</p>` : ""}
<main id="main" tabindex="-1">${body}</main><div class="rd-file" data-file hidden><p role="status"></p><progress aria-label="Making the file"></progress><div></div></div><script nonce="${nonce}">const ME=${JSON.stringify(me?.id ?? null).replace(/</g, "\\u003c")};${js}</script></body></html>`;
}
