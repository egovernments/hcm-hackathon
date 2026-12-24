/* A report as the file service lays it out (services/export/exporter/layout.py), drawn for a screen. Order, titles, sentences and figures are the PDF's own:
   nothing is worked out or worded here. A phone gets the same blocks under each other. */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const p = (t, cls = "") => t ? `<p${cls && ` class="${cls}"`}>${esc(t)}</p>` : "";
const tone = (t) => t ? ` data-tone="${esc(t)}"` : "";

const text = (l) => { // neighbouring list items make one list
  let out = "", list = false;
  for (const { item, bits } of l) { if (item !== list) { out += item ? '<ul class="rd-list">' : "</ul>"; list = item; } const t = bits.map(([w, bold]) => bold ? `<b>${esc(w)}</b>` : esc(w)).join(""); out += item ? `<li>${t}</li>` : `<p>${t}</p>`; }
  return out + (list ? "</ul>" : "");
};
const tiles = (b) => `<ul class="rb-tiles">${b.tiles.map((t) => `<li data-part="${esc(t.id)}"><span>${esc(t.title)}</span><b>${esc(t.value)}</b>${t.change ? `<small${tone(t.tone)}>${esc(t.change)}</small>` : p(t.label, "rd-quiet")}</li>`).join("")}</ul>${b.tiles.filter((t) => t.note).map((t) => `<p class="rd-quiet"><b>${esc(t.title)}:</b> ${esc(t.note)}</p>`).join("")}`;
const answer = (b) => `<section class="rb-answer">${b.title ? `<h2>${esc(b.title)}</h2>` : ""}${p(b.line, "rd-lead")}${p(b.detail)}${b.places.length ? `<h3>${esc(b.heading)}</h3><ol>${b.places.map((x) => `<li><b>${esc(x.name)}</b>${x.value ? ` <span>${esc(x.value)}</span>` : ""}${x.status ? ` <span class="rb-status"${tone(x.tone)}>${esc(x.status)}</span>` : ""}${x.text ? ` <span>${esc(x.text)}</span>` : ""}</li>`).join("")}</ol>` : ""}${b.next ? `<p><b>Next:</b> ${esc(b.next)}</p>` : ""}</section>`;
const width = (x) => `style="--x:${((x ?? 0) * 100).toFixed(1)}%"`;
/** Every bar has its figure in words beside it, so the drawing itself is hidden from a screen reader. */
const bars = (c) => `<ul class="rb-bars">${c.names.map((name, i) => `<li><span>${esc(name)}</span>${c.series.map((s) => `<span class="rb-bar"${tone(c.tones?.[i])}><i aria-hidden="true" ${width(s.sizes[i])}></i><b>${c.series.length > 1 ? `${esc(s.name)}: ` : ""}${esc(s.words[i] || "No data")}</b></span>`).join("")}</li>`).join("")}</ul>`;
const known = (s) => s.words.map((w, i) => [w, i]).filter(([w, i]) => w && s.sizes[i] !== null);
/** The figures the PDF writes at a line: its highest day and its last one. */
const ends = (c, s) => { const l = known(s); if (c.kind !== "line" || !l.length) return ""; const last = l.at(-1), high = l.reduce((a, x) => s.sizes[x[1]] > s.sizes[a[1]] ? x : a), say = ([w, i]) => `${esc(c.names[i])}: <b>${esc(w)}</b>`; return `<p class="rd-quiet">${high[1] === last[1] ? "" : `Highest, ${say(high)}. `}Last, ${say(last)}.</p>`; };
/** Over time: one column for each day, and in words the days at both ends. The table below has every day. */
const columns = (c) => c.series.map((s) => `<figure class="rb-days" role="img" aria-label="${esc(`${s.name}, from ${c.names[0]} to ${c.names.at(-1)}`)}"><div aria-hidden="true">${s.sizes.map((x, i) => `<i ${width(x)} title="${esc(s.words[i] === null ? c.names[i] : `${c.names[i]}: ${s.words[i] || "No data"}`)}"></i>`).join("")}</div><figcaption><span>${esc(c.names[0])}</span><span>${esc(c.names.at(-1))}</span></figcaption>${ends(c, s)}</figure>`).join("");
const chart = (c, b, map) => !c ? "" : c.kind === "map" ? map?.(b.id) ?? "" : `${c.kind === "bar" ? bars(c) : columns(c)}${c.target ? '<p class="rd-key">Target: 100%</p>' : ""}`;
const table = (t) => { if (!t) return "";
  const cell = (v, i, tag, more = "") => `<${tag}${t.columns[i].number ? ' class="rb-n"' : ""}${more}>${esc(v)}</${tag}>`;
  return `<div class="rb-table" tabindex="0"><table><thead><tr>${t.columns.map((c, i) => cell(c.label, i, "th", ' scope="col"')).join("")}</tr></thead><tbody>${t.rows.map((r, k) => `<tr>${r.map((v, i) => cell(v, i, i ? "td" : "th", (i ? "" : ' scope="row"') + (t.status?.column === i ? tone(t.status.tones[k]) : ""))).join("")}</tr>`).join("")}</tbody>${t.total ? `<tfoot><tr>${t.total.map((v, i) => cell(v, i, i ? "td" : "th")).join("")}</tr></tfoot>` : ""}</table></div>`; };
const part = (b, more) => `<section data-part="${esc(b.id)}"><h2>${b.n}. ${esc(b.title)}</h2>${p(b.finding, "rb-finding")}${p(b.note, "rd-quiet")}${p(b.before, "rd-quiet")}${text(b.text)}${b.notice ? `<p class="rb-notice"${tone(b.notice.tone)}><b>${esc(b.notice.head)}.</b> ${esc(b.notice.why)}</p>` : ""}${chart(b.chart, b, more.map)}${p(b.remarks.join(" "), "rd-quiet")}${p(b.lead, "rd-quiet")}${table(b.table)}${p(b.below, "rd-quiet")}${more.under?.(b.id) ?? ""}</section>`;
const how = (b) => `<details class="rb-how"><summary>${esc(b.title)}</summary>${p(b.source)}${b.measures.map((m) => `<p><b>${esc(m.label)}</b>: ${esc(m.plain || "No description yet")}${m.formula ? ` <span class="rd-quiet">${esc(m.formula)}</span>` : ""}</p>`).join("")}${b.notes.map(([k, v]) => `<p><b>${esc(k)}.</b> ${esc(v)}</p>`).join("")}${b.asked.length ? `<h3>What each section asked</h3>${b.asked.map(([k, v]) => `<p><b>${esc(k)}:</b> ${esc(v)}</p>`).join("")}` : ""}</details>`;

/** `map(id)`: the map of a part, which the page draws from its own question. `under(id)`: what only a page can do, such as looking closer at a figure. */
export function drawBlocks(report, more = {}) {
  const draw = { tiles, answer, part: (b) => part(b, more), how, tab: (b) => `<h2 class="rd-tab">${esc(b.title)}</h2>` };
  return report.blocks.map((b) => { if (!draw[b.type]) throw new Error(`Unknown block: ${b.type}`); return draw[b.type](b); }).join("\n");
}
