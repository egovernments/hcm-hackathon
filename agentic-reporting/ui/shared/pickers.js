// Two shared controls: <date-range> and <place-picker>. Plain custom elements, no dependencies, need only tokens.css.
// Usage, properties and events: ui/shared/README.md. Try them: ui/shared/pickers.html
const CSS = `
date-range, place-picker { display: block; min-width: 0; color: var(--text); font: var(--text-base)/1.4 var(--font-sans); }
date-range *, place-picker * { box-sizing: border-box; }
.pk { border: 0; margin: 0; padding: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
.pk legend { padding: 0; margin-bottom: var(--space-2); font-weight: 700; color: var(--heading, var(--text)); }
.pk-quick { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.pk button { font: 500 var(--text-base)/1.2 var(--font-sans); min-height: 2.5rem; padding: var(--space-2) var(--space-4); cursor: pointer; color: var(--link); background: var(--surface); border: 1px solid var(--border-control); border-radius: var(--radius-control); }
.pk button:hover { background: var(--surface-2); }
.pk button[aria-pressed="true"] { background: var(--selected); color: var(--selected-text, var(--text)); border-color: var(--primary); box-shadow: inset 0 0 0 1px var(--primary); font-weight: 700; }
.pk button.pk-link { border-color: transparent; background: none; padding-inline: var(--space-1); text-decoration: underline; text-underline-offset: .2em; }
.pk-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); max-width: 30rem; }
.pk-pair label { display: grid; gap: var(--space-1); min-width: 0; }
.pk select, .pk input[type="search"] { width: 100%; min-width: 0; min-height: 2.5rem; padding: var(--space-2) var(--space-3); font: var(--text-base)/1.2 var(--font-sans); color: var(--text); background-color: var(--surface); border: 1px solid var(--border-control); border-radius: var(--radius-field, var(--radius-control)); }
.pk select[aria-invalid="true"] { border: 2px solid var(--error-text); }
.pk :is(button, select, input):focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.pk-say { margin: 0; color: var(--text-2); font-size: var(--text-sm); }
.pk-bad { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); color: var(--error-text); font-weight: 700; }
.pk-list { list-style: none; margin: 0; padding: 0; max-height: 20rem; overflow-y: auto; border: 1px solid var(--border); border-radius: var(--radius-field, var(--radius-control)); background: var(--surface); }
.pk-list li { display: flex; align-items: center; gap: var(--space-2); padding-right: var(--space-2); border-top: 1px solid var(--border); }
.pk-list li:first-child { border-top: 0; }
.pk-list label { flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--space-3); min-height: 2.75rem; padding: var(--space-1) var(--space-2) var(--space-1) calc(var(--space-3) + var(--deep, 0) * var(--space-5)); cursor: pointer; }
.pk-list input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0; accent-color: var(--primary); }
.pk-list small { display: block; color: var(--text-muted); font-size: var(--text-sm); }
.pk-list button { flex: none; font-size: var(--text-sm); }
/* an empty message takes no room, but stays in the page so screen readers hear it change */
.pk > :empty { margin-top: calc(-1 * var(--space-3)); }
.pk-none { padding: var(--space-3); }
.pk-gone { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 40rem) { .pk button, .pk select, .pk input[type="search"] { min-height: 2.75rem; } }
@media (forced-colors: active) { .pk button[aria-pressed="true"] { outline: 2px solid Highlight; } }
`;
const WORDS = {
  dates: "Dates", from: "First day", to: "Last day", all: "All days", swap: "Swap them",
  wrongWay: "The first day is after the last day.", noDays: "There are no days with data yet.", noneInside: "There is no data in those dates. Choose other days.",
  oneDay: "1 day with data", manyDays: "{n} days with data", gapOne: "Includes 1 day without work.", gaps: "Includes {n} days without work.", choose: "Choose a day",
  places: "Places", allPlaces: "All places", find: "Find a place", open: "Show places inside", shut: "Hide places inside",
  inside: "Included in {name}", nowhere: "No place has that name.", more: "{n} more. Type a name to find one.", clear: "Clear", chosen: "Chosen: {names}", others: "{names} and {n} more",
};
let sheet, serial = 0;
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v === undefined || v === false) continue; else if (k in e && k !== "list") e[k] = v; else e.setAttribute(k, v === true ? "" : v);
  e.append(...kids.filter((k) => k != null)); return e;
};
const dayOf = (iso) => new Date(iso + "T00:00:00Z");
const nextDay = (iso) => new Date(+dayOf(iso) + 864e5).toISOString().slice(0, 10);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

class Picker extends HTMLElement {
  #p = {};
  static props = [];
  static define(name, cls) {
    for (const k of cls.props) Object.defineProperty(cls.prototype, k, {
      configurable: true, get() { return this.read(k); },
      set(v) { if (same(v ?? null, this.read(k) ?? null)) return; this.keep(k, v ?? null); this.changed(k); },
    });
    if (!customElements.get(name)) customElements.define(name, cls);
  }
  read(k) { return this.#p[k]; }
  keep(k, v) { this.#p[k] = v; }
  get w() { return { ...WORDS, ...this.read("words") }; }
  get lang_() { return this.closest("[lang]")?.lang === "fr" ? "fr" : this.read("locale") || "en-GB"; }
  connectedCallback() {
    if (!sheet) { sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); }
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    for (const k of this.constructor.props) {
      // set before this file loaded, or written as an attribute
      if (Object.hasOwn(this, k)) { const v = this[k]; delete this[k]; this.keep(k, v); }
      else if (this.read(k) === undefined && this.hasAttribute(k)) { const a = this.getAttribute(k); let v = a; try { v = JSON.parse(a); } catch { /* a plain word */ } this.keep(k, v); }
    }
    this.id_ ??= `pk${++serial}`; this.ready = true; this.build();
  }
  changed(k) { if (this.ready) this.update(k); }
  tell(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true })); }
}

/** One date range, made only of days that have data. */
class DateRange extends Picker {
  static props = ["days", "choices", "value", "label", "words", "locale"];
  get all() {
    const seen = new Map();
    for (const d of this.days ?? []) { const x = typeof d === "string" ? { date: d } : d; if (/^\d{4}-\d\d-\d\d/.test(x.date ?? "")) seen.set(x.date.slice(0, 10), { ...x, date: x.date.slice(0, 10) }); }
    return [...seen.values()].sort((a, b) => a.date < b.date ? -1 : 1);
  }
  inside(from, to) { return this.all.filter((d) => d.date >= from && d.date <= to); }
  words_(from, to) {
    const f = (d, o) => dayOf(d).toLocaleDateString(this.lang_, { timeZone: "UTC", day: "numeric", month: "long", ...o });
    return from === to ? f(from, { year: "numeric" }) : `${f(from, from.slice(0, 4) === to.slice(0, 4) ? {} : { year: "numeric" })} – ${f(to, { year: "numeric" })}`;
  }
  build() {
    const w = this.w, all = this.all;
    if (!all.length) { this.replaceChildren(el("fieldset", { className: "pk" }, el("legend", {}, this.label || w.dates), el("p", { className: "pk-say" }, w.noDays))); return; }
    const first = all[0].date, last = all.at(-1).date;
    this.quick = [{ label: w.all, from: first, to: last }, ...(this.choices ?? [])].map((c) => {
      const i = this.inside(c.from, c.to); return i.length ? { label: c.label, from: i[0].date, to: i.at(-1).date } : null; // a choice with no data isn't offered
    }).filter(Boolean);
    const options = () => {
      const groups = new Map();
      for (const d of all) { const g = d.group ?? dayOf(d.date).toLocaleDateString(this.lang_, { timeZone: "UTC", month: "long", year: "numeric" }); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(d); }
      return [el("option", { value: "", disabled: true, hidden: true }, w.choose), ...[...groups].map(([g, ds]) => el("optgroup", { label: g }, ...ds.map((d) => el("option", { value: d.date }, dayOf(d.date).toLocaleDateString(this.lang_, { timeZone: "UTC", day: "numeric", month: "short" }) + (d.note ? `, ${d.note}` : "")))))];
    };
    this.a = el("select", { id: this.id_ + "a", onchange: () => this.picked() }, ...options());
    this.b = el("select", { id: this.id_ + "b", onchange: () => this.picked() }, ...options());
    this.say = el("p", { className: "pk-say", role: "status" });
    this.bad = el("div", { role: "alert", id: this.id_ + "e" });
    this.buttons = this.quick.map((c) => el("button", { type: "button", onclick: () => this.put(c.from, c.to, true) }, c.label));
    this.replaceChildren(el("fieldset", { className: "pk" }, el("legend", {}, this.label || w.dates), el("div", { className: "pk-quick" }, ...this.buttons),
      el("div", { className: "pk-pair" }, el("label", { htmlFor: this.a.id }, w.from, this.a), el("label", { htmlFor: this.b.id }, w.to, this.b)), this.bad, this.say));
    this.show();
  }
  /** Show `value`. With none, it means all days. */
  show() {
    const all = this.all; if (!all.length) return;
    const v = this.value; let i = v?.from && v?.to ? this.inside(v.from.slice(0, 10), v.to.slice(0, 10)) : all;
    if (v?.from > v?.to) { this.a.value = v.from; this.b.value = v.to; return this.paint(); }
    this.a.value = i[0]?.date ?? ""; this.b.value = i.at(-1)?.date ?? ""; this.paint();
  }
  put(from, to, tell) { this.a.value = from; this.b.value = to; this.paint(); if (tell) this.report(); }
  picked() { this.paint(); this.report(); }
  /** "ok", "wrongWay" or "none" */
  get state() { const a = this.a.value, b = this.b.value; return !a || !b ? "none" : a > b ? "wrongWay" : "ok"; }
  paint() {
    const w = this.w, a = this.a.value, b = this.b.value, s = this.state, n = s === "ok" ? this.inside(a, b).length : 0;
    let hit = false;
    this.buttons.forEach((x, i) => { const c = this.quick[i], on = !hit && s === "ok" && c.from === a && c.to === b; hit ||= on; x.setAttribute("aria-pressed", on); });
    for (const x of [this.a, this.b]) { if (s === "ok") { x.removeAttribute("aria-invalid"); x.removeAttribute("aria-describedby"); } else { x.setAttribute("aria-invalid", "true"); x.setAttribute("aria-describedby", this.bad.id); } }
    if (s === "ok") this.bad.replaceChildren();
    else if (s === "wrongWay") this.bad.replaceChildren(el("p", { className: "pk-bad" }, w.wrongWay, el("button", { type: "button", onclick: () => { const x = this.a.value; this.put(this.b.value, x, true); this.a.focus(); } }, w.swap)));
    else this.bad.replaceChildren(el("p", { className: "pk-bad" }, w.noneInside));
    const idle = s === "ok" ? Math.round((dayOf(b) - dayOf(a)) / 864e5) + 1 - n : 0;
    this.say.textContent = s === "ok" ? `${this.words_(a, b)}. ${n === 1 ? w.oneDay : fill(w.manyDays, { n })}.${idle ? " " + (idle === 1 ? w.gapOne : fill(w.gaps, { n: idle })) : ""}` : "";
  }
  report() {
    if (this.state !== "ok") return; // never hand over a range that is the wrong way round
    const from = this.a.value, to = this.b.value, v = { from, to }; if (same(v, this.value)) return;
    this.keep("value", v); const c = this.quick.find((q) => q.from === from && q.to === to);
    this.tell("rangechange", { from, to, until: nextDay(to), label: c?.label ?? this.words_(from, to), days: this.inside(from, to).length, idle: Math.round((dayOf(to) - dayOf(from)) / 864e5) + 1 - this.inside(from, to).length, all: from === this.all[0].date && to === this.all.at(-1).date });
  }
  update(k) { if (k === "value" && this.a) this.show(); else this.build(); }
}

/** One, several or all places. Ticking a place includes every place inside it. */
class PlacePicker extends Picker {
  static props = ["places", "value", "label", "words", "locale", "limit"];
  opened = new Set(); text = "";
  index() { const m = new Map((this.places ?? []).map((p) => [String(p.id), { ...p, id: String(p.id), parent: p.parent == null ? null : String(p.parent), kids: [] }])); this.tops = []; for (const p of m.values()) { const up = p.parent !== null && m.get(p.parent); if (up) up.kids.push(p); else this.tops.push(p); } this.map = m; }
  ups(p) { const out = []; for (let u = this.map.get(p.parent); u && !out.includes(u); u = this.map.get(u.parent)) out.push(u); return out; }
  get ids() { return (this.value ?? []).map(String).filter((i) => this.map.has(i)); }
  build() {
    const w = this.w; this.index();
    this.find_ = el("input", { type: "search", id: this.id_ + "f", autocomplete: "off", oninput: () => { this.text = this.find_.value; this.draw(); } });
    this.find_.value = this.text;
    this.list = el("ul", { className: "pk-list" });
    this.every = el("button", { type: "button", onclick: () => this.pick([]) }, w.allPlaces);
    this.say = el("p", { className: "pk-say", role: "status" });
    this.replaceChildren(el("fieldset", { className: "pk" }, el("legend", {}, this.label || w.places), el("div", { className: "pk-quick" }, this.every),
      this.map.size > 7 ? el("label", { htmlFor: this.find_.id }, w.find, this.find_) : null, this.list, this.say));
    this.draw();
  }
  rows() {
    const t = this.text.trim().toLocaleLowerCase(), out = [];
    if (t) { for (const p of this.map.values()) if (p.name.toLocaleLowerCase().includes(t)) out.push([p, 0]); return out; }
    const go = (p, d) => { out.push([p, d]); if (this.opened.has(p.id)) p.kids.forEach((k) => go(k, d + 1)); };
    this.tops.forEach((p) => go(p, 0)); if (this.tops.length === 1 && !this.touched) { this.touched = true; this.opened.add(this.tops[0].id); return this.rows(); }
    return out;
  }
  draw() {
    const w = this.w, on = new Set(this.ids), rows = this.rows(), max = this.limit || 200, held = document.activeElement?.dataset?.pk, searching = !!this.text.trim();
    this.list.replaceChildren(...rows.slice(0, max).map(([p, deep]) => {
      const ups = this.ups(p), by = ups.find((u) => on.has(u.id)), open = this.opened.has(p.id);
      const note = by ? fill(w.inside, { name: by.name }) : searching && ups.length ? ups.map((u) => u.name).join(", ") : p.note;
      const box = el("input", { type: "checkbox", checked: on.has(p.id) || !!by, disabled: !!by, onchange: (e) => this.toggle(p, e.target.checked) }); box.dataset.pk = "c" + p.id;
      const li = el("li", {}, el("label", {}, box, el("span", {}, p.name, note ? el("small", {}, note) : null)));
      li.style.setProperty("--deep", deep);
      if (p.kids.length && !searching) { const b = el("button", { type: "button", className: "pk-link", "aria-expanded": String(open), onclick: () => { open ? this.opened.delete(p.id) : this.opened.add(p.id); this.draw(); } }, open ? w.shut : w.open, el("span", { className: "pk-gone" }, ` ${p.name}`)); b.dataset.pk = "o" + p.id; li.append(b); }
      return li;
    }), ...(rows.length > max ? [el("li", { className: "pk-none" }, fill(w.more, { n: rows.length - max }))] : rows.length ? [] : [el("li", { className: "pk-none" }, w.nowhere)]));
    if (held) [...this.list.querySelectorAll("[data-pk]")].find((x) => x.dataset.pk === held)?.focus();
    this.every.setAttribute("aria-pressed", String(!on.size));
    const names = [...on].map((i) => this.map.get(i).name);
    this.say.textContent = fill(w.chosen, { names: !names.length ? w.allPlaces : names.length > 4 ? fill(w.others, { names: names.slice(0, 3).join(", "), n: names.length - 3 }) : names.join(", ") });
  }
  toggle(p, on) {
    const inside = (i) => this.ups(this.map.get(i)).includes(p); // a ticked parent replaces its ticked children
    this.pick(on ? [...this.ids.filter((i) => !inside(i)), p.id] : this.ids.filter((i) => i !== p.id));
  }
  pick(ids) { if (same(ids, this.ids)) return; this.keep("value", ids); this.draw(); this.tell("placechange", { ids, names: ids.map((i) => this.map.get(i).name), all: !ids.length }); }
  update(k) { if (k === "value" && this.map) this.draw(); else this.build(); }
}
Picker.define("date-range", DateRange); Picker.define("place-picker", PlacePicker);
