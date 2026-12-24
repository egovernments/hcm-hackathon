// What a person in the field would send. It goes through the same door a real SMS or WhatsApp provider would use later.
import { h, set, say, card, alertBox, icon, newKey } from "./dom.js";
import { post } from "./api.js";
import { longPlace } from "./words.js";
import { entered, offer, GONE } from "./session.js";
import { typedHint } from "./typed.js";

const MAX = 1000;
const EXAMPLES = [
  ["Medicine ran out", "SPAQ is finished here"],
  ["Possible side effect", "A child vomited half an hour after the medicine and is now very tired. The mother is asking what to do."],
  ["Families refuse", "Four households in our area refused today. They heard that the medicine makes children ill."],
  ["Phones don't send", "Our phones have not sent anything since yesterday afternoon. We are writing everything on paper."],
];
export function capture(root, { me, draft }) {
  let key = draft?.key ?? newKey(), busy = false;
  const text = h("textarea", { class: "dg-input", id: "text", name: "text", rows: "6", "aria-describedby": "hint left", oninput: () => { key = newKey(); length(); } });
  const left = h("span", { id: "left", class: "dg-hint" }), send = h("button", { class: "dg-btn dg-btn-primary", type: "submit" }, "Send"), said = h("div", { class: "said", role: "status", tabindex: "-1" });
  const where = h("select", { class: "dg-input", name: "place", onchange: () => { key = newKey(); } }, me.places.map((p) => h("option", { value: p }, longPlace(p))));
  const ways = [["sms", "SMS"], ["whatsapp", "WhatsApp"], ["call", "Phone call"]].map(([value, label], i) => h("label", { class: "seg-item" }, h("input", { type: "radio", name: "channel", value, checked: draft?.channel ? draft.channel === value : i === 0, onchange: () => { key = newKey(); } }), h("span", null, label)));
  const length = () => { const n = [...text.value].length; say(left, n > MAX ? `${n - MAX} characters too many` : `${(MAX - n).toLocaleString("en-GB")} characters left`); left.classList.toggle("over", n > MAX); return n; };

  async function submit(ev) {
    ev.preventDefault();
    if (busy) return;
    const n = length();
    if (!text.value.trim() || n > MAX) {
      text.setAttribute("aria-invalid", "true");
      set(said, alertBox("error", n > MAX ? "The text is too long" : "There is no text yet", h("p", null, n > MAX ? `Shorten it by ${n - MAX} characters. Nothing was sent.` : "Write what happened, or choose an example.")));
      return text.focus();
    }
    text.removeAttribute("aria-invalid"); if (!where.value) { set(said, alertBox("warning", GONE)); return where.focus(); }
    busy = true; send.disabled = true; say(send, "Sending…");
    try {
      const r = await post("/api/capture", { channel: new FormData(form).get("channel"), place: where.value, text: text.value.trim(), key });
      set(said, alertBox(r.warning ? "warning" : "success", r.warning ? "It was received, but nobody acts on it" : "The engine received it", r.warning && h("p", { class: "caution" }, icon("warning"), r.warning), r.masked && h("p", null, "A phone number or email address was taken out before saving."),
        h("p", null, h("a", { class: "dg-link", href: "#/story/" + encodeURIComponent(r.event.chain) }, "See what happens with it"))));
      text.value = ""; key = newKey(); length(); said.focus();
    } catch (e) {
      set(said, alertBox("error", "Not confirmed", h("p", null, e.message), h("p", null, "Your text is still here. If you press Send again, it counts only once.")));
    } finally { busy = false; send.disabled = false; say(send, "Send"); }
  }
  const form = h("form", { class: "form", onsubmit: submit },
    h("fieldset", { class: "seg" }, h("legend", null, "How it would arrive"), h("div", { class: "seg-row" }, ways)),
    h("label", { class: "dg-field" }, h("span", { class: "dg-label" }, "From where"), where),
    h("div", { class: "dg-field" }, h("label", { class: "dg-label", for: "text" }, "What happened"), text,
      h("div", { class: "under" }, typedHint("hint", true), left)),
    h("div", null, send), said);
  if (draft?.text) text.value = draft.text;
  if (!offer(me.places, draft?.place) && me.places.length) { where.prepend(h("option", { value: "", disabled: true }, "Please choose")); where.value = ""; set(said, alertBox("warning", GONE)); }
  else if (draft?.place) where.value = draft.place;
  length();
  set(root, h("div", { class: "page-head" }, h("h1", { class: "dg-title", tabindex: "-1" }, "Send a message"), h("p", { class: "dg-lead" }, "Write what somebody in the field would report. The engine treats it like a real message.")),
    me.places.length ? h("div", { class: "split" }, card(form),
      card(h("h2", { class: "dg-h3" }, "Or start from an example"), h("div", { class: "examples" }, EXAMPLES.map(([label, words]) => h("button", { class: "dg-btn", type: "button", onclick: () => { text.value = words; key = newKey(); length(); text.focus(); } }, label)))))
      : card(h("p", { class: "dg-empty" }, "Your role can read messages, but not send any.")));
  const state = () => ({ text: text.value, place: where.value || draft?.place, channel: new FormData(form).get("channel"), key }), first = draft ? null : state();
  return { draft: () => entered(state(), first) };
}
