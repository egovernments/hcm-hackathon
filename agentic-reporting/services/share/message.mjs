// What a message says: the finding first, two or three numbers, one link. Rule-based; no AI.
import { percent } from "../../app/catalogue/figures.mjs"; // how a share is written, the same everywhere
import { niceTime } from "./reading.mjs";
import { SETTINGS } from "./config.mjs";
import { smallestCount, placeLabel, unsafeForPartners } from "./policy.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
const PLACES = { state: ["state", "states"], lga: ["district", "districts"], ward: ["ward", "wards"], facility: ["facility", "facilities"], community: ["community", "communities"] };
export const niceDate = (d) => d ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : "unknown";

/** A limit as the person typed it: 70% or 72.5%. Only measured shares always have a decimal. */
export const formatLimit = (v, format) => format === "percent" ? `${Number((v * 100).toFixed(8))}%` : formatValue(v, format);
export function formatValue(v, format) {
  if (v === null || v === undefined || Number.isNaN(v)) return "No records";
  if (format === "percent") return percent(v);
  if (format === "duration") return `${v.toFixed(1).replace(/\.0$/, "")} min`;
  return v.toLocaleString("en", { maximumFractionDigits: 1 });
}

const AIM = /^(target|target_nets|target_gap|target_achievement|target_achievement_once|net_coverage|target_whole|target_nets_whole|coverage_of_(day|whole)_target(_so_far)?|net_coverage_of_whole_target_so_far)$/;
/** Up to three numbers from the report's own sections, then the sentence that matters most. */
export async function readFacts(lens, scoped, { partner = false, tenant } = {}) {
  const limit = smallestCount(tenant);
  const { measures } = await lens.meta();
  const facts = [], seen = new Set(), noTarget = "No target set";
  const usable = scoped.spec.sections.filter((s) => s.query?.measure && measures.has(s.query.measure));
  for (const s of [...usable.filter((s) => s.query.kind === "value"), ...usable.filter((s) => s.query.kind !== "value")]) {
    if (facts.length === 3) break;
    const q = { measure: s.query.measure, time: s.query.time, filters: s.query.filters }, key = JSON.stringify(q);
    if (seen.has(key) || seen.has(q.measure)) continue;
    // Never add a number to a partner message that the partner rules would hide. The area limit itself is ours, so leave it out of the check.
    if (partner && unsafeForPartners({ query: { kind: "value", measure: q.measure } }, [], tenant)) continue;
    seen.add(key).add(q.measure);
    const m = measures.get(q.measure), { value, records, keptBack } = await lens.value(q);
    const isShare = m.format === "percent";
    let shown = formatValue(value, m.format), caution = "";
    // Without a target there is no share and no gap, only what was done.
    const aim = AIM.exec(q.measure) && (/^(net|target_nets)/.test(q.measure) ? "target_nets" : "target"), aimed = aim && (records || records === null) && measures.has(aim) ? q.measure === aim ? { value, keptBack } : await lens.value({ ...q, measure: aim }) : null;
    if (aimed && !aimed.keptBack && !(aimed.value > 0)) { facts.push({ measure: q.measure, label: s.title || m.label, plain: m.plain, value: null, records, shown: noTarget, caution: "", hidden: false, noTarget: true }); continue; }
    if (keptBack) { facts.push({ measure: q.measure, label: s.query.kind === "value" && s.title ? s.title : m.label, plain: m.plain, value: null, records: null, shown: "Not shown to partners", caution: "", hidden: true, keptBack: true }); continue; }
    if (partner && ((!isShare && value > 0 && value < limit) || (records > 0 && records < limit))) { shown = isShare ? "Too few to show" : `Under ${limit}`; }
    else if (isShare && records > 0 && records < 10) caution = `Only ${plural(records, "record")}, so a percentage could mislead.`;
    facts.push({ measure: q.measure, label: s.query.kind === "value" && s.title ? s.title : m.label, plain: m.plain, value, records, shown, caution, hidden: shown.startsWith("Under") || shown.startsWith("Too few") });
  }
  return facts;
}

/** Places with a target and no records: never "low", because nobody knows yet. */
export const silentLine = (none, per) => { const [one, many] = PLACES[per] ?? ["area", "areas"]; return per === "all" ? `No records yet from ${none[0].label}. That is not the same as a low result.` : `No records yet from ${plural(none.length, one, many)}: ${none.slice(0, 3).map((x) => x.label).join(", ")}${none.length > 3 ? ` and ${none.length - 3} more` : ""}. That is not the same as a low result.`; };
export function finding({ facts, area, campaign, hits, none, condition, measure }) {
  const where = area === "All areas" ? "" : ` in ${area}`;
  if (none?.length && !hits?.length) return silentLine(none, condition.per);
  if (none?.length) return `${finding({ facts, area, campaign, hits, condition, measure })} ${silentLine(none, condition.per)}`;
  if (hits?.length) {
    const value = (h) => formatValue(h.value, measure.format);
    const word = condition.op === "below" ? "below" : "above", limit = formatLimit(condition.value, measure.format);
    if (hits[0].key === "all") return `${measure.label} is ${value(hits[0])}${where}, ${word} ${limit}.`;
    const [one, many] = PLACES[condition.per];
    const worst = [...hits].sort((a, b) => condition.op === "below" ? a.value - b.value : b.value - a.value);
    const names = worst.slice(0, 3).map((h) => `${h.label} (${value(h)})`).join(", ");
    return `${plural(hits.length, one, many)} went ${word} ${limit} for ${measure.label.toLowerCase()}: ${names}${hits.length > 3 ? ` and ${hits.length - 3} more` : ""}.`;
  }
  const f = Object.fromEntries(facts.filter((x) => !x.hidden && x.value !== null).map((x) => [x.measure, x]));
  if (facts[0]?.noTarget) { const done = facts.find((x) => x.value !== null && !x.hidden); return `No target set${where}${done ? `. ${cap(done.label)}: ${done.shown}` : ""}.`; }
  if (f.target_achievement) return `${f.target_achievement.shown} of the target reached${where}${f.treated ? `, with ${f.treated.shown} treated` : ""}.`;
  if (f.net_coverage) return `${f.net_coverage.shown} of the target nets given out${where}.`;
  if (f.areas_flagged) return f.areas_flagged.value ? `${plural(f.areas_flagged.value, "area needs", "areas need")} a look${where}.` : `No area stands out${where} today.`;
  if (f.households_missed) return `${plural(f.households_missed.value, "enrolled household")} still to visit${where}${f.missed_rate ? `, ${f.missed_rate.shown} of those enrolled` : ""}.`;
  if (f.tasks) return `${plural(f.tasks.value, "visit")} so far${where}${f.success_rate ? `, ${f.success_rate.shown} of them successful` : ""}.`;
  const [a, b] = facts.filter((x) => x.value !== null);
  const kept = !a && facts.find((x) => x.keptBack); if (kept) return `${cap(kept.label)}${where}: Not shown to partners.`;
  if (!a) return `Nothing recorded yet${where}${campaign ? ` for ${campaign}` : ""}.`;
  return `${cap(a.label)}${where}: ${a.shown}${b ? `. ${cap(b.label)}: ${b.shown}` : ""}.`;
}

/** Where messages must not quote figures: they say that the report is there, and the figures stay behind the link and its sign-in. */
export const mayQuote = (m, on = SETTINGS.mailFigures) => on ? m : { ...m, finding: "The report is ready. Open it to see the figures for your area.", look: null, started: null, early: null };

/** The finding, where to look first, one link. Everything else is small and below. */
export function email(m) {
  const { finding: line, look, report, reader, sender, campaign, dataUpTo, dates, covers, attachment, notes, link, note, test, early } = m;
  const partner = reader.role === "partner" || report.audience === "partner", read = `Read the report (${partner ? "1 minute" : "2 minutes"})`;
  const file = attachment.ok ? `Attached: ${attachment.name}${attachment.but ? `. ${attachment.but}` : ""}` : attachment.why;
  const about = `${report.title}. ${campaign ?? "All campaigns"}, ${m.area}${dates ? `, ${dates}` : covers ? `, ${covers.text}` : ""}${partner ? ". Partner version" : ""}.${dataUpTo ? ` Data up to ${niceTime(dataUpTo)}.` : ""}`;
  const demo = `${SETTINGS.label ?? "Demo with made-up data and made-up people"}. This email stays in a test inbox.`;
  // Most people read only this line: which report, then what it says, with its dates. The first sentence of the finding names the place.
  const bare = m.started ? line.replace(` ${m.started.email}`, "") : line, said = (bare.match(/.+?[.!?](?= [A-Z]|$)/)?.[0] ?? bare).replace(/[.:]$/, "").replace(/: [\d,]+ of [\d,]+$/, ""), title = report.title.replace(/\s+/g, " ").trim();
  // The subject and the first line both say which area and which dates, once.
  const missing = (t) => [m.area !== "All areas" && !t.includes(m.area.split(",")[0].replace(/ ward$/, "")) && m.area, dates ? !t.includes(dates) && dates : campaign && !/whole campaign/i.test(t) && (covers?.text ?? "whole campaign")].filter(Boolean).join(", ");
  const short = dates && title.includes(dates) ? said.replace(new RegExp(`,? ?(from |on |for )?${dates}`), "") : said, more = missing(`${title} ${short}`);
  const subject = shorten(`${test ? "[Test run] " : ""}${shorten(title, 70)}: ${short}${more ? `, ${more}` : ""}${early ? " (not all data is in)" : ""}`, 190);
  const rest = missing(title), head = `${title}${rest ? `${/[.!?]$/.test(title) ? "" : ","} ${rest}` : ""}`, text = [head, "", ...(early ? [early] : []), line, ...(look ? ["", look] : []), ...(note ? ["", `${sender.label} says: ${note}`] : []), "", ...(link ? [`${read}: ${link}`, ""] : []), ...(file ? [file] : []), about,
    ...(notes.length ? ["", "Good to know:", ...notes.map((n) => `- ${n}`)] : []), "", m.why, demo].join("\n");
  const small = 'style="margin:12px 0 0;font-size:14px;line-height:20px;color:#363636"';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title>
<style>@media (max-width:480px){.b{padding:20px 16px!important}.go{display:block!important;text-align:center}}</style></head>
<body style="margin:0;background:#eeeeee;font-family:Arial,Helvetica,sans-serif;color:#000"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border:1px solid #d6d5d4">
<!-- logo goes here -->
<tr><td class="b" style="padding:24px"><p style="margin:0 0 6px;font-size:14px;line-height:20px;color:#505a5f">${esc(head)}</p>${early ? `<p style="margin:0 0 6px;font-size:16px;line-height:23px"><b>${esc(early)}</b></p>` : ""}<h1 style="margin:0;font-size:22px;line-height:29px">${esc(line)}</h1>
${look ? `<p style="margin:14px 0 0;font-size:17px;line-height:25px">${esc(look)}</p>` : ""}
${note ? `<p style="margin:14px 0 0;font-size:15px;line-height:22px;color:#363636">${esc(sender.label)} says: ${esc(note)}</p>` : ""}
${link ? `<p style="margin:22px 0 0"><a class="go" href="${esc(link)}" style="display:inline-block;background:#c84c0e;border:1px solid #c84c0e;color:#ffffff;font-size:16px;font-weight:700;padding:12px 22px;text-decoration:none">${read}</a></p>` : ""}
${file ? `<p ${small}>${esc(file)}</p>` : ""}<p ${small}>${esc(about)}</p>
${notes.length ? `<div style="margin-top:14px;font-size:14px;line-height:20px;color:#363636"><b>Good to know</b><ul style="margin:4px 0 0;padding-left:20px">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>` : ""}
<p style="margin:16px 0 0;font-size:13px;line-height:18px;color:#505a5f">${esc(m.why)}</p></td></tr>
<tr><td class="b" style="background:#deefff;color:#363636;font-size:13px;line-height:18px;padding:8px 24px">${test ? "<b>Test run.</b> " : ""}${demo}</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// ---- SMS and WhatsApp: previews only
const GSM = new Set([..."@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"]);
const EXT = new Set([..."^{}\\[~]|€\f"]);
/** How a phone network would count this text. */
export function smsSize(text) {
  const plain = [...text].every((c) => GSM.has(c) || EXT.has(c));
  const units = plain ? [...text].reduce((n, c) => n + (EXT.has(c) ? 2 : 1), 0) : text.length;
  const [one, many] = plain ? [160, 153] : [70, 67];
  return { characters: units, parts: units <= one ? 1 : Math.ceil(units / many), encoding: plain ? "standard (GSM-7)" : "wide (UCS-2)", limit: one };
}
const shorten = (s, n) => s.length <= n ? s : `${s.slice(0, Math.max(0, n - 3)).replace(/\s+\S*$/, "")}...`;
/** One finding, one place, one link, in a single SMS. */
export function sms({ finding: line, look, link, dataUpTo, early, started, covers }) {
  if (started) line = line.replace(` ${started.email}`, ""); // its short form comes right after the answer
  // Every message says how new the data is. The year goes: a phone message is read the same day.
  const upTo = niceTime(dataUpTo)?.replace(/ (\w{3})\w* \d{4}/, " $1"), year = dataUpTo?.slice(0, 4);
  if (year) line = line.replaceAll(` ${year}`, ""); if (early) line = `${early.replaceAll(` ${year}`, "")} ${line}`;
  const gsm = (t) => [...t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-")].map((c) => GSM.has(c) && c !== "\n" ? c : EXT.has(c) ? " " : "?").join("");
  const end = `${covers ? ` Covers: ${covers.text.replaceAll(/(\w{3})\w* (?=to )/g, "$1 ").replace(/ (\w{3})\w* \d{4}$/, " $1")}.` : ""}${upTo ? ` Data to ${upTo}.` : ""}${link ? ` ${link}` : ""} (demo)`, sentences = (t) => gsm(t ?? "").match(/.+?[.!?](?= [A-Z]|$)|.+$/g) ?? [];
  const [first = "", ...rest] = sentences(line), [place = ""] = sentences(look); // the answer, why it is what it is, then the place, then the trend if it still fits
  const short = first.trim().replace(/: [\d,]+ of [\d,]+\.$/, "."), why = started ? gsm(started.sms) : "", room = (early || (why && short.length + 1 + why.length > 160 - end.length) ? 306 : 160) - end.length; // two parts rather than a figure without its explanation
  let text = shorten(first.trim().length > room ? first.trim().replace(/: [\d,]+ of [\d,]+\.$/, ".") : first.trim(), room);
  const answer = early ? rest.shift() : ""; // after "not all data is in", still the answer first
  for (const more of [answer, why, place, ...rest]) if (more && text.length + 1 + more.trim().length <= room) text += ` ${more.trim()}`;
  text = `${text}${end}`;
  return { text, size: smsSize(text) };
}
export const WHATSAPP_LIMITS = { header: 60, body: 1024, footer: 60, button: 25 };
export function whatsapp({ document, finding: line, look, report, area, campaign, dataUpTo, dates, covers, note, link, sender, early }) {
  const L = WHATSAPP_LIMITS, plain = (s) => String(s).replace(/[*_~`]/g, " ").replace(/\s+/g, " ").trim();
  const tail = `${note ? `\n\n${plain(sender.label)} says: ${shorten(plain(note), 200)}` : ""}\n\n${plain(area)}, ${plain(campaign ?? "all campaigns")}${dates ? `, ${dates}` : covers ? `, ${covers.text}` : ""}.${dataUpTo ? ` Data up to ${niceTime(dataUpTo)}.` : ""} Sent by ${plain(sender.label)}.`, first = look ? `\n\n${shorten(plain(look), 400)}` : "";
  const start = early ? `${plain(early)}\n\n` : "", body = `${start}*${shorten(plain(line), L.body - start.length - tail.length - first.length - 2)}*${first}${tail}`;
  const parts = { ...(document && { document }), header: shorten(plain(report.title), L.header), body, footer: shorten(SETTINGS.label ?? "Demo with made-up data", L.footer), button: link ? { text: "Read the report", url: link } : null };
  return { parts, text: `${document ? `[PDF] ${document}\n\n` : ""}${body}${link ? `\n\n[${parts.button.text}] ${link}` : ""}\n\n${parts.footer}`, size: { header: parts.header.length, body: body.length, footer: parts.footer.length, limits: L } };
}
export const SIMULATED = "Simulated, not sent";
export { placeLabel };
