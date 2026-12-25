// "Completed campaigns": one small part with no dependencies, so another page (the HCM console) can take it as it is.
//   <link rel="stylesheet" href="…/completed.css"> <script type="module" src="…/completed.mjs"></script>
//   <completed-campaigns src="/r/campaigns.json"></completed-campaigns>
// or give it the list yourself: element.campaigns = [{ name, type, dates (or start and end), cycles, status, statusWord, line, href }].
// `picture` is made by the reading pages themselves, as finished markup; the list as JSON never has it.
// A page that already draws its own cards only needs `result(campaign)`: the result line and "See the report".
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const link = (h) => /^(\/(?!\/)|https?:\/\/)/.test(h ?? "") ? esc(h) : "";

export const resultLine = (c) => `<p class="cc-result"><span class="status" data-status="${esc(c.status)}">${esc(c.statusWord)}</span><span>${esc(c.line)}</span></p>`;
export const seeReport = (c) => link(c.href) ? `<a class="cc-button" href="${link(c.href)}">See the report<span class="visually-hidden"> on ${esc(c.name)}</span></a>` : "";
export const result = (c) => resultLine(c) + seeReport(c);
export const card = (c) => `<article class="cc-card${c.picture ? " cc-two" : ""}"><div class="cc-text"><h2>${esc(c.name)} <span class="cc-type">${esc(c.type)}</span></h2>${resultLine(c)}
<dl>${[["Dates", c.dates ?? [c.start, c.end].filter(Boolean).join(" to ")], ["Cycles", c.cycles], ["Area", c.area]].filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>${seeReport(c)}</div>${c.picture ?? ""}</article>`;
export const cards = (list) => list.length ? list.map(card).join("") : `<p class="cc-empty">No campaign has finished in your area yet.</p>`;

if (globalThis.customElements && !customElements.get("completed-campaigns")) customElements.define("completed-campaigns", class extends HTMLElement {
  set campaigns(list) { this.innerHTML = cards(list); }
  async connectedCallback() {
    if (!this.getAttribute("src") || this.children.length) return;
    this.innerHTML = `<p class="cc-empty" role="status">Reading the results…</p>`;
    try { const r = await fetch(this.getAttribute("src"), { credentials: "same-origin" }), d = await r.json(); if (!r.ok) throw new Error(d.error); this.campaigns = d.campaigns; }
    catch { this.innerHTML = `<p class="cc-empty" role="alert">We can't reach the results right now. Try again in a minute.</p>`; }
  }
});
