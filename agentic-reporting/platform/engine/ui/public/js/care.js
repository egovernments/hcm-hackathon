// "I'm looking after this": for a report about a child's health. It closes nothing, it only says whose it is.
import { h, add, set, say } from "./dom.js";
import { post } from "./api.js";
import { Who, isYou, verb } from "./words.js";
import { moment } from "./time.js";

export function caring(s, me, done = () => {}) {
  if (!s.healthOpen || (!s.care && !(me.may.care && s.mine))) return null;
  const box = h("div", { class: "care" }), says = h("p", { role: "status" }), words = (c) => `${Who(c.by)} ${verb(c.by, "is", "are")} looking after this, since ${moment(c.at)}.`;
  const button = (label, body) => h("button", { class: "dg-btn", type: "button", onclick: async (ev) => {
    const b = ev.currentTarget; if (b.disabled) return; b.disabled = true;
    try { const r = await post("/api/care/" + encodeURIComponent(s.chain), body); say(says, words(r)); set(box, says); done(); }
    catch (e) {
      b.disabled = false; say(says, e.code === "taken" && e.body?.by ? words(e.body) : e.message);
      if (e.code === "taken") set(box, says, button("Take it over", { instead: true })); else set(box, says, b);
    }
  } }, label);
  if (s.care) return set(box, say(says, words(s.care)), me.may.care && s.mine && !isYou(s.care.by) && button("Take it over", { instead: true })) ?? box;
  add(box, button("I'm looking after this", {}));
  return box;
}
