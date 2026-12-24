// "I can't hear the desk": says plainly when the browser keeps the page silent, plays the last sentence again, and shows where the sound goes.
import { h, icon, set } from "/engine-ui/js/dom.js";

/** voice(): the line, or null while there is none. again(): the desk says its last sentence once more. -> { box, state({ blocked }) } */
export function soundHelp({ voice, again }) {
  let blocked = false, open = false; const panel = h("div", { class: "sound-panel", id: "sound-panel", hidden: true }), box = h("div", { class: "sound-help" });
  const wake = h("button", { class: "dg-btn dg-btn-primary wide sound-on", type: "button", onclick: async () => { if (await voice()?.resume()) again(); } }, icon("info"), "Turn sound on");
  const toggle = h("button", { class: "sound-toggle", type: "button", "aria-expanded": "false", "aria-controls": "sound-panel", onclick: () => { open = !open; toggle.setAttribute("aria-expanded", open); panel.hidden = !open; if (open) void fill(); } }, "I can't hear the desk");
  async function fill() {
    const list = await (voice()?.outputs() ?? []), said = h("p", { class: "small", role: "status" });
    const where = h("select", { class: "dg-input", id: "sound-to", onchange: async () => { try { await voice().choose(where.value); again(); } catch { said.textContent = "The sound can't go there. Choose another one."; } } }, list.map((d) => h("option", { value: d.id }, d.label)));
    set(panel, h("button", { class: "dg-btn wide", type: "button", onclick: async () => { await voice()?.resume(); again(); } }, "Say it again"),
      list.length ? h("label", { class: "dg-field", for: "sound-to" }, h("span", { class: "dg-label" }, "The sound goes to"), where) : null, said, h("p", { class: "small" }, "Is the volume up? Everything the desk says also stands here as text."));
  }
  const draw = () => { set(box, blocked ? [h("p", { class: "blocked", role: "alert" }, "Your browser keeps this page silent. The desk is talking: read it here, or turn the sound on."), wake] : toggle, panel); if (blocked) panel.hidden = true; else panel.hidden = !open; };
  draw(); return { box, state(s) { if (s.blocked !== blocked) { blocked = s.blocked; draw(); } } };
}
