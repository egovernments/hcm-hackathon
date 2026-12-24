// What stands at every field where a person types: whether an AI model reads the text. It never promises that a name or number is kept from the model; the filter for that misses some.
import { h, say } from "./dom.js";

const PLEASE = "Please don't write names or phone numbers.";
/** always: the request stands there with prepared answers too. */
export const typedWords = (byModel, always) => (byModel ? `An AI model reads this text. ${PLEASE}` : always ? PLEASE : "");

let model = false;
const show = (el) => { say(el, typedWords(model, el.hasAttribute("data-always"))); el.hidden = !el.textContent; return el; };
export const typedHint = (id, always = false) => show(h("span", { id, class: "dg-hint", "data-typed": true, "data-always": always }));
/** The status can come after the page, and a model can be switched on while a page is open. A status that doesn't say who answers changes nothing. */
export function setReader(status) {
  if (!status?.answers) return;
  model = status.answers === "model"; for (const el of document.querySelectorAll("[data-typed]")) show(el);
}
