// <drill-down>: from one figure of treated against target down to smaller places, days and the rows behind it. Plain custom element,
// no dependencies, needs only tokens.css. It asks nothing itself: `el.ask(step)` is the page's own function and returns the answer of
// drill-steps.mjs, which the page's server makes as the person reading.
//   el.ask = async ({ view: "places" | "days" | "rows", at: [state, district, …] }) => answer   a refusal: throw an Error with a sentence
//   el.link = (at) => address of that place's own page, or nothing        el.open(at)            attribute `inline`: a box in a column
// Events: "drill-close"; "drill-ask" { at, name, question }, only if the attribute `asks` is set.
const CSS = `
drill-down { display: block; box-sizing: border-box; color: var(--text); background: var(--surface); font: var(--text-base)/1.45 var(--font-sans); overflow-wrap: break-word; }
drill-down[hidden] { display: none; }
drill-down:not([inline]) { position: fixed; z-index: 30; inset: 0 0 0 auto; width: min(30rem, 100%); overflow-y: auto; overscroll-behavior: contain; box-shadow: var(--shadow-pop); }
drill-down * { box-sizing: border-box; }
.dr { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); padding: var(--space-4); }
.dr :is(h2, h3, p, ol, ul, dl, dd) { margin: 0; padding: 0; }
.dr :is(ol, ul) { list-style: none; }
.dr h2 { font: 700 var(--text-xl)/1.2 var(--font-head, var(--font-sans)); color: var(--heading, var(--text)); }
.dr h2:focus { outline: none; }
.dr h3 { font: 700 var(--text-base)/1.35 var(--font-sans); }
.dr-top { display: flex; gap: var(--space-2); align-items: start; justify-content: space-between; }
.dr-trail { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); font-size: var(--text-sm); }
.dr-trail li + li::before { content: "/"; color: var(--text-2); margin-right: var(--space-2); }
.dr button { font: 500 var(--text-base)/1.3 var(--font-sans); color: var(--link); background: var(--surface); border: 1px solid var(--border-control); border-radius: var(--radius-control); min-height: 2.75rem; padding: var(--space-2) var(--space-3); cursor: pointer; text-align: left; }
.dr button:hover { background: var(--surface-2); }
.dr :focus-visible { outline: none; box-shadow: var(--focus-ring); }
.dr .dr-trail button { border: 0; background: none; padding: 0; font-size: var(--text-sm); text-decoration: underline; text-underline-offset: 3px; }
.dr .dr-trail b, .dr .dr-trail button { display: inline-flex; align-items: center; min-height: 2.75rem; }
.dr .dr-x { flex: none; }
.dr-big { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
.dr-big > b { font: 700 var(--text-2xl)/1.1 var(--font-head, var(--font-sans)); }
.dr-quiet { color: var(--text-2); font-size: var(--text-sm); }
.dr-tabs { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.dr button[aria-pressed="true"] { background: var(--selected); color: var(--selected-text, var(--text)); border-color: var(--primary); box-shadow: inset 0 0 0 1px var(--primary); font-weight: 700; }
.dr-list > li { border-top: 1px solid var(--border); }
.dr-list > li > :is(button, div) { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 var(--space-3); width: 100%; padding: var(--space-2) var(--space-1); border: 0; border-radius: 0; font-weight: 400; color: var(--text); }
.dr-list button .dr-name { color: var(--link); text-decoration: underline; text-underline-offset: 3px; }
.dr-list b { font-variant-numeric: tabular-nums; }
.dr-list small { grid-column: 1 / -1; font-size: var(--text-sm); color: var(--text-2); }
.dr-bar { grid-column: 1 / -1; height: .5rem; margin: var(--space-1) 0; background: var(--surface-sunk); }
.dr-bar i { display: block; height: 100%; background: var(--primary); }
.dr-table { overflow-x: auto; }
.dr table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
.dr :is(th, td) { padding: var(--space-2) var(--space-1); border-bottom: 1px solid var(--border); text-align: right; font-variant-numeric: tabular-nums; vertical-align: top; }
.dr :is(th, td):first-child { text-align: left; }
.dr tr[data-first] th { background: var(--surface-2); }
.dr details { border: 1px solid var(--border); border-radius: var(--radius-control); }
.dr summary { min-height: 2.75rem; padding: var(--space-2) var(--space-3); font-weight: 700; cursor: pointer; }
.dr details > div { display: grid; gap: var(--space-3); padding: 0 var(--space-3) var(--space-3); }
.dr ol.dr-steps { list-style: decimal; padding-left: 1.25rem; }
.dr dl { display: grid; grid-template-columns: 7rem minmax(0, 1fr); gap: var(--space-1) var(--space-3); font-size: var(--text-sm); }
.dr dt { color: var(--text-2); }
.dr code { font-family: var(--font-code, monospace); font-size: var(--text-sm); }
.dr-calc { padding: var(--space-3); background: var(--surface-2); }
.dr-warn { padding: var(--space-3); background: var(--warn-bg); color: var(--warn-text); }
.dr .dr-do { font-weight: 700; }
.dr[aria-busy="true"] .dr-body { opacity: .5; }
.dr-foot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
@media print { drill-down { display: none !important; } }
`;
const WORD = { all: ["area", "areas"], state: ["state", "states"], lga: ["district", "districts"], ward: ["ward", "wards"], facility: ["health facility", "health facilities"], day: ["day", "days"], "facility day": ["row", "rows"], records: ["visit record", "visit records"] };
const LABEL = { campaign: "Campaign", state: "State", lga: "District", ward: "Ward", facility: "Health facility", cycle: "Cycle" };
const FIELD = { treated_in_coverage: "treated, at facilities with a target", nets_in_coverage: "nets given, at facilities with a target", target: "target", target_nets: "target nets", records: "visit records" };
const PAGE = 60;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (x) => Math.round(x).toLocaleString("en-GB"), count = (k, w) => `${n(k)} ${WORD[w]?.[k === 1 ? 0 : 1] ?? w}`;
/** One decimal, but never one that lands on the other side of a limit: 69.96% is "69.9%", not "70.0%" beside the word Low. */
export const percent = (x) => { if (x === null || x === undefined) return "no target"; let v = Math.round(x * 1000) / 10; for (const l of [70, 95, 100]) if (x * 100 < l && v >= l) v = l - .1; return v.toFixed(1) + "%"; };
const band = (x) => x.none === "records" ? ["NOT REPORTED", "No records"] : x.share === null ? ["NO TARGET", "No target"] : x.share < .7 ? ["LOW", "Low"] : x.share < .95 ? ["MODERATE", "Moderate"] : ["HIGH", "High"];
const value = (x) => x.none === "records" ? "no records" : x.none === "target" ? "no target" : percent(x.share);
const date = (d, year) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(d + "T00:00:00Z"));
const moment = (t) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(t));
const short = (x) => x.short === null ? "" : x.short > 0 ? `${n(x.short)} short` : x.short < 0 ? `${n(-x.short)} above the target` : "target met";
/** A day of a campaign whose target is for the whole time: what was done, and no share. */
const byDay = (x, w) => x.none === "records" ? "no records" : `${n(x.done)} ${w.done}`;
const detail = (x, w) => x.none === "records" ? `${x.target ? `${n(x.target)} planned. ` : ""}Nothing has arrived; that does not mean zero` : x.none === "target" ? "No target was set" : `${n(x.done)} ${w.done} of ${n(x.target)}, ${short(x)}`;

/** The panel as text, so it can be tested without a browser. */
export function draw(d, { shown = PAGE, asks = false, href = "" } = {}) {
  const x = d.figure, w = d.words, [status, said] = band(x), smaller = d.kind !== "day" && d.view === "places", last = d.trail.at(-1);
  const trail = `<nav aria-label="Where you are"><ol class="dr-trail">${d.trail.map((t, i) => `<li>${i === d.trail.length - 1 ? `<b aria-current="true">${esc(t.name)}</b>` : `<button type="button" data-at="${esc(JSON.stringify(t.at))}">${esc(t.name)}</button>`}</li>`).join("")}</ol></nav>`;
  const row = (y) => { const inner = `<span class="dr-name">${esc(y.day ? date(y.day) : y.name)}</span><b>${d.whole ? byDay(y, w) : value(y)}</b>${y.none ? "" : `<span class="dr-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(0, y.share * 100)).toFixed(1)}%"></i></span>`}<small>${d.whole && y.records ? count(y.records, "records") : detail(y, w)}</small>`; return `<li>${smaller ? `<button type="button" data-at="${esc(JSON.stringify([...d.at, y.name]))}">${inner}</button>` : `<div>${inner}</div>`}</li>`; };
  const order = d.view === "places" && d.kind !== "day" ? [...d.list].sort((a, b) => (b.none === "records") - (a.none === "records") || (a.share ?? 9) - (b.share ?? 9)) : d.list, cut = order.slice(0, shown);
  const table = () => `<div class="dr-table" tabindex="0" role="region" aria-label="Rows"><table><thead><tr><th scope="col">Day</th>${d.whole ? "" : `<th scope="col">Target</th>`}<th scope="col">${esc(w.done.replace(/^./, (c) => c.toUpperCase()))}</th>${d.whole ? "" : `<th scope="col">Share</th>`}<th scope="col">Visit records</th></tr></thead><tbody>${cut.map((y, i) => `${cut[i - 1]?.name === y.name ? "" : `<tr data-first><th colspan="${d.whole ? 3 : 5}" scope="rowgroup">${esc(y.name)}</th></tr>`}<tr><td>${date(y.day)}</td>${d.whole ? "" : `<td>${y.target === null ? "none" : n(y.target)}</td>`}<td>${y.none === "records" ? "–" : n(y.done)}</td>${d.whole ? "" : `<td>${value(y)}</td>`}<td>${y.none === "records" ? "none" : n(y.records)}</td></tr>`).join("")}</tbody></table></div>`;
  const adds = `<p class="dr-quiet" data-sum>${d.adds ? `${d.list.length === 1 ? "This" : "These"} ${count(d.list.length, d.kind)} ${d.list.length === 1 ? "gives" : "add up to"} ${n(d.sum.done)}${d.whole ? ` ${w.done}` : ` of ${n(d.sum.target)}`}: the same as the figure above.${d.whole ? " The target is for the whole campaign, not for a day." : ""}` : `These ${count(d.list.length, d.kind)} add up to ${n(d.sum.done)} of ${n(d.sum.target)}. That is not the figure above, so please don't rely on this list.`}</p>`;
  const tab = (view, text) => `<button type="button" data-view="${view}" aria-pressed="${view === d.view}">${text}</button>`;
  const why = d.why ? `<details data-why><summary>Why might it be ${x.share !== null && x.share < .95 ? "low" : "so"}?</summary><div>${d.why.list.length ? `<p>Possible reasons. These were found here; they don't prove the cause.</p><ul>${d.why.list.map((y) => `<li><p>${y.where ? `<b>${esc(y.where)}.</b> ` : ""}${esc(y.text)}${y.more ? ` The same at ${n(y.more)} more ${y.more === 1 ? "place" : "places"}.` : ""}</p><p class="dr-quiet">${esc(y.ask)} to check: ${esc(y.step)}</p></li>`).join("")}</ul><p class="dr-quiet">Source: the campaign's problem log.</p>` : `<p>${esc(d.why.text)}</p>`}${d.why.around?.list.length ? `<p>Found in ${esc(d.why.around.name)}, the area around it:</p><ul>${d.why.around.list.map((y) => `<li><p>${esc(y.text)}</p></li>`).join("")}</ul><p class="dr-quiet">Source: the campaign's problem log.</p>` : ""}${d.why.said?.length ? `<p>What teams recorded most often for visits that ended with ${esc(d.why.unit)}: ${d.why.said.map((y) => `${esc(y.label.toLowerCase())} (${n(y.count)})`).join(", ")}.</p><p class="dr-quiet">Source: visit records.</p>` : ""}</div></details>` : "";
  const warn = [x.unseen ? `${n(x.unseen)} of the target is for communities with no records at all. They count as not reached, though the records may only be missing.` : "", x.outside ? `${n(x.outside)} ${w.unit} at places with no target are left out of the share.` : "", "Visits still on a phone that has not synced are not counted."].filter(Boolean);
  return `<div class="dr-top">${trail}<button type="button" class="dr-x" data-close>Close</button></div>
<div class="dr-body dr" style="padding:0"><div><h2 tabindex="-1">${esc(d.name)}</h2><p class="dr-quiet">${esc(d.campaign)}, ${date(d.from)} to ${date(d.upTo, true)}</p></div>
<div><div class="dr-big"><b>${value(x)}</b><span class="status" data-status="${status}">${said}</span></div><p>${detail(x, w)}.</p>${d.page && !d.page.same ? `<p class="dr-warn">The page was read a little earlier and says ${n(d.page.done)} of ${n(d.page.target)}. Load it again to see the same figure.</p>` : ""}</div>
<details><summary>How this is worked out</summary><div>${x.none ? "" : `<p class="dr-calc"><code>${n(x.done)} ${esc(w.done)} ÷ ${n(x.target)} target = ${percent(x.share)}</code></p>`}<ol class="dr-steps"><li>Adds up everything ${esc(w.done)} at health facilities that have a target.</li><li>Adds up the targets of the same facilities.</li><li>Divides the first by the second. Under 70% is Low, 95% or more is High.</li></ol><dl><dt>Source</dt><dd>Campaign data, table <code>${esc(d.source.table)}</code></dd><dt>Fields</dt><dd>${d.source.fields.map((f) => esc(FIELD[f] ?? f)).join("; ")}</dd><dt>Filters</dt><dd>${d.source.filters.map((f) => `${esc(LABEL[f.dimension] ?? f.dimension)} is ${esc([f.value].flat().join(" or "))}`).join("; ")}${d.source.time ? `; ${date(d.from)} to ${date(d.upTo, true)}` : ""}</dd><dt>Data up to</dt><dd>${date(d.upTo, true)}</dd><dt>Read</dt><dd>${d.readAt ? moment(d.readAt) : "just now"}</dd></dl></div></details>
<div class="dr-warn"><p><b>Watch out for</b></p>${warn.map((t) => `<p>${t}</p>`).join("")}</div>
<div class="dr-tabs" role="group" aria-label="What to show">${last.level === "facility" ? "" : tab("places", "By place")}${tab("days", "By day")}${tab("rows", "Show the rows behind this")}</div>
<section aria-label="${d.view === "rows" ? "Rows" : "List"}"><h3>${d.view === "rows" ? "Each health facility, day by day" : d.kind === "day" ? "Day by day" : `By ${WORD[d.kind][0]}${d.list.length > 1 ? ", lowest first" : ""}`}</h3>${d.view === "rows" ? table() : `<ul class="dr-list">${cut.map(row).join("")}</ul>`}${order.length > shown ? `<button type="button" data-more>Show ${n(Math.min(PAGE, order.length - shown))} more of ${n(order.length)}</button>` : ""}${adds}</section>
${why}<div class="dr-foot">${asks ? `<button type="button" class="dr-do" data-askit>Ask about this</button>` : ""}${href ? `<a href="${esc(href)}">Open the page of ${esc(d.name)}</a>` : ""}</div></div>`;
}
export const questionFor = (d) => d.figure.none ? `What do we know about ${d.name}?` : `Why did ${d.name} reach ${percent(d.figure.share)} of its target?`;

if (typeof HTMLElement !== "undefined" && typeof customElements !== "undefined") {
  class DrillDown extends HTMLElement {
    #turn = 0; #d = null; #shown = PAGE; #step = null;
    connectedCallback() {
      if (this.firstChild) return;
      if (!document.getElementById("drill-css")) { const s = document.createElement("style"); s.id = "drill-css"; s.textContent = CSS; document.head.append(s); }
      this.setAttribute("role", "region"); this.setAttribute("aria-label", "Look closer"); this.innerHTML = `<div class="dr" data-in></div><p class="visually-hidden" role="status"></p>`;
      this.addEventListener("click", (e) => this.#click(e)); this.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); this.close(); } });
    }
    open(at = [], view = "places") { this.hidden = false; return this.#go({ view, at }); }
    close() { if (this.hidden) return; this.#turn++; this.hidden = true; this.dispatchEvent(new CustomEvent("drill-close", { bubbles: true })); }
    #click(e) {
      const b = e.target.closest("button"); if (!b) return;
      if ("close" in b.dataset) return this.close();
      if (b.dataset.at) return this.#go({ view: "places", at: JSON.parse(b.dataset.at) });
      if (b.dataset.view) return this.#go({ view: b.dataset.view, at: this.#d.at }, b.dataset.view);
      if ("more" in b.dataset) { const y = this.scrollTop; this.#shown += PAGE; this.#show(); this.scrollTop = y; return this.querySelector("[data-more], .dr-table")?.focus(); }
      if ("again" in b.dataset) return this.#go(this.#step);
      if ("askit" in b.dataset) this.dispatchEvent(new CustomEvent("drill-ask", { bubbles: true, detail: { at: this.#d.at, name: this.#d.name, question: questionFor(this.#d) } }));
    }
    async #go(step, focus) {
      const me = ++this.#turn, box = this.querySelector("[data-in]"), say = this.querySelector("[role=status]"); this.#step = step; box.setAttribute("aria-busy", "true"); say.textContent = "Reading…"; if (!box.firstChild) box.innerHTML = `<div class="dr-top"><p>Reading…</p><button type="button" class="dr-x" data-close>Close</button></div>`;
      try { const d = await this.ask(step); if (me !== this.#turn) return; this.#d = d; this.#shown = PAGE; this.#show(); say.textContent = `${d.name}: ${value(d.figure)}`; if (focus) this.querySelector(`[data-view="${focus}"]`)?.focus(); else { this.scrollTop = 0; this.querySelector("h2")?.focus({ preventScroll: true }); } }
      catch (e) { if (me !== this.#turn) return; box.innerHTML = `<div class="dr-top"><p role="alert">${esc(e.message || "This could not be read.")}</p><button type="button" class="dr-x" data-close>Close</button></div><p><button type="button" data-again>Try again</button>${this.#d ? ` <button type="button" data-at="${esc(JSON.stringify(this.#d.at))}">Back to ${esc(this.#d.name)}</button>` : ""}</p>`; say.textContent = ""; box.querySelector("[data-again]").focus(); }
      finally { if (me === this.#turn) box.removeAttribute("aria-busy"); }
    }
    #show() { this.querySelector("[data-in]").innerHTML = draw(this.#d, { shown: this.#shown, asks: this.hasAttribute("asks"), href: this.link?.(this.#d.at) ?? "" }); }
  }
  if (!customElements.get("drill-down")) customElements.define("drill-down", DrillDown);
}
