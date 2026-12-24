// Subtitles for both sides of a call, large and always at the same place; and the whole conversation as a list, for reading back during the call and after it.
import { h, say, set } from "/engine-ui/js/dom.js";
import { at, past, pieces } from "./pieces.js";

const NAME = { desk: "Desk: ", caller: "You: " };
/** Everything that was said, oldest first. */
export const lines = (said) => said.map((s) => h("li", { class: s.who, dir: s.who === "caller" ? "auto" : null }, h("span", { class: "who-says" }, NAME[s.who]), s.text));
/** After the call. */
export const conversation = (said) => said.length > 0 && h("section", { class: "report" }, h("h2", null, "The whole conversation"), h("ol", { class: "talk read" }, lines(said)));
/** While somebody speaks the words are still being recognised. */
export const open = (partial) => (partial ? `${partial.replace(/[.…]+$/, "")}…` : "");

/** voice(): the line, or null. draw({ said, partial }): what the server says. -> { box, draw, stop }. The box repeats what stands in the list, so readers for the blind skip it. */
export function subtitles(voice) {
  const desk = h("span"), you = h("span"), mine = h("p", { class: "sub you-say", dir: "auto" }, h("span", { class: "who-says" }, NAME.caller), you), box = h("div", { class: "subs", "aria-hidden": "true" }, mine, h("p", { class: "sub desk-says" }, h("span", { class: "who-says" }, NAME.desk), desk));
  let last = "", key = null, cut = [];
  function tick() { const p = voice()?.telling?.(), text = p?.text ?? last; if (text !== key) { key = text; cut = pieces(text); } say(desk, p ? cut[at(cut, p.at, p.total)] ?? "" : text); } // without sound all of it stands there at once
  const clock = setInterval(tick, 100);
  return {
    box, stop: () => clearInterval(clock),
    draw({ said, partial }) { last = said.findLast((s) => s.who === "desk")?.text ?? ""; const words = [...said.slice(past(said)).filter((s) => s.who === "caller").map((s) => s.text), open(partial)].filter(Boolean).join(" "); mine.hidden = !words; say(you, words); you.scrollTop = you.scrollHeight; tick(); },
  };
}
/** The list during the call. It grows; whoever has scrolled up to read stays there. */
export function log(label) {
  const list = h("ol", { class: "talk", role: "log", "aria-label": label }); let n = 0;
  return { list, draw(said, all = false) { const to = all ? said.length : past(said), more = to !== n; if (to < n) { set(list); n = 0; } list.append(...lines(said.slice(n, to))); n = to; return more; } };
}
/** Shows the end of the list, or `card` from its top, and no line that is cut in half; also after its room has changed, as when the caller's box appears. Whoever scrolls sees everything. -> show(card) */
export function lookAt(middle) {
  let target, follows = false; const items = () => middle.querySelectorAll(".talk li, .brief-list h2, .brief-list li"), free = () => { for (const x of items()) x.classList.remove("cut"); };
  const show = (card = null) => { target = card; follows = true; free(); const top = middle.getBoundingClientRect().top; middle.scrollTop = card ? middle.scrollTop + card.getBoundingClientRect().top - top : middle.scrollHeight; for (const x of items()) x.classList.toggle("cut", x.getBoundingClientRect().top < top - 1); };
  for (const e of ["wheel", "touchmove", "keydown", "pointerdown"]) middle.addEventListener(e, () => { follows = false; free(); }, { passive: true });
  new ResizeObserver(() => { if (follows) show(target?.hidden ? null : target); }).observe(middle);
  return show;
}
