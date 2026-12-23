// The only place that builds page elements. Text always becomes a text node, never HTML.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "disabled") el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, kids);
  return el;
}
const nodes = (kids) => kids.flat(Infinity).filter((k) => k != null && k !== false && k !== "").map((k) => (k instanceof Node ? k : document.createTextNode(String(k))));
export const add = (el, ...kids) => { el.append(...nodes(kids)); return el; };
export const set = (el, ...kids) => { el.replaceChildren(...nodes(kids)); return el; };
/** Changes the words only when they differ, so that nothing flickers and no screen reader repeats itself. */
export const say = (el, text) => { if (el.textContent !== text) el.textContent = text; return el; };

export const icon = (name) => h("span", { class: "dg-i", "data-i": name, "aria-hidden": "true" });
const ICONS = { wait: "people", good: "success", bad: "error", warn: "warning", plain: "info" };
const KINDS = { wait: "warning", good: "success", bad: "error", warn: "warning", plain: "info" };
/** A state is always a shape and a word, never a colour alone. */
export const state = (s) => h("span", { class: "dg-tag state", "data-kind": KINDS[s.kind] }, icon(ICONS[s.kind]), s.word);
export const simulated = () => h("span", { class: "tag", "data-tag": "simulated" }, "Simulated");
/** What somebody wrote or will get. A language only if it is known; a translation nobody has checked says so. */
export const quote = (text, { lang, native_read } = {}) => [h("blockquote", { class: "quote", lang: /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(lang ?? "") ? lang : null, dir: "auto" }, text),
  native_read === false && h("p", { class: "caution" }, icon("info"), "Not yet read by a native speaker")];
export const card = (...kids) => h("section", { class: "dg-card" }, kids);
export const alertBox = (kind, title, ...kids) => h("div", { class: "dg-alert", "data-kind": kind, role: kind === "error" ? "alert" : "status" }, h("strong", null, title), kids);
/** Random and unique also on plain http, where crypto.randomUUID doesn't exist. */
export const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
