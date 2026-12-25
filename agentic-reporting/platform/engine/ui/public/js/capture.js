// What a person in the field would send. It goes through the same door a real SMS or WhatsApp provider would use later.
import { h, set, say, card, alertBox, icon, newKey } from "./dom.js";
import { post } from "./api.js";
import { longPlace } from "./words.js";
import { entered, offer, GONE } from "./session.js";
import { spare, typedHint } from "./typed.js";

const MAX = 1000;
/** What a person can say it is about: [the engine's kind, the words]. Whoever says so doesn't depend on anybody guessing it from the text; the health check reads the text all the same. */
export const ABOUT = [["side_effect.reported", "A child felt ill after the medicine"], ["stock.reported_out", "Medicine ran out"], ["report.received", "Something else"]];
/** Of the first kind no word goes to a model (CONTRACT.md 12.65). */
export const sparedOf = (type) => type === "side_effect.reported";
/** What is still missing before it can be sent, or null: { field, title, text }. */
export function missingIn({ type, text }) {
  const n = [...text].length;
  if (!ABOUT.some(([k]) => k === type)) return { field: "type", title: "It isn't said what it is about", text: "Please choose what the message is about. Nothing was sent." };
  if (n > MAX) return { field: "text", title: "The text is too long", text: `Shorten it by ${n - MAX} characters. Nothing was sent.` };
  return text.trim() ? null : { field: "text", title: "There is no text yet", text: "Write what happened, or choose an example." };
}
export const EXAMPLES = [
  ["Medicine ran out", "SPAQ is finished here", "stock.reported_out"],
  ["Possible side effect", "A child vomited half an hour after the medicine and is now very tired. The mother is asking what to do.", "side_effect.reported"],
  ["Families refuse", "Four households in our area refused today. They heard that the medicine makes children ill.", "report.received"],
  ["Phones don't send", "Our phones have not sent anything since yesterday afternoon. We are writing everything on paper.", "report.received"],
];
export function capture(root, { me, draft }) {
  let key = draft?.key ?? newKey(), busy = false;
  const text = h("textarea", { class: "dg-input", id: "text", name: "text", rows: "6", "aria-describedby": "hint left", oninput: () => { key = newKey(); length(); } });
  const left = h("span", { id: "left", class: "dg-hint" }), send = h("button", { class: "dg-btn dg-btn-primary", type: "submit" }, "Send"), said = h("div", { class: "said", role: "status", tabindex: "-1" });
  const where = h("select", { class: "dg-input", name: "place", onchange: () => { key = newKey(); } }, me.places.map((p) => h("option", { value: p }, longPlace(p))));
  const ways = [["sms", "SMS"], ["whatsapp", "WhatsApp"], ["call", "Phone call"]].map(([value, label], i) => h("label", { class: "seg-item" }, h("input", { type: "radio", name: "channel", value, checked: draft?.channel ? draft.channel === value : i === 0, onchange: () => { key = newKey(); } }), h("span", null, label)));
  const typeNow = () => new FormData(form).get("type"), picked = () => { key = newKey(); about.removeAttribute("aria-invalid"); spare(hint, sparedOf(typeNow())); };
  const about = h("fieldset", { class: "picks", role: "radiogroup", "aria-required": "true" }, h("legend", null, "What is it about?"), ABOUT.map(([value, label]) => h("label", { class: "pick" }, h("input", { type: "radio", name: "type", value, checked: draft?.type === value, onchange: picked }), h("span", null, h("b", null, label)))));
  const hint = typedHint("hint", true);
  const length = () => { const n = [...text.value].length; say(left, n > MAX ? `${n - MAX} characters too many` : `${(MAX - n).toLocaleString("en-GB")} characters left`); left.classList.toggle("over", n > MAX); return n; };

  async function submit(ev) {
    ev.preventDefault();
    if (busy) return;
    length(); const type = typeNow(), missing = missingIn({ type, text: text.value });
    text.removeAttribute("aria-invalid"); about.removeAttribute("aria-invalid");
    if (missing) {
      const at = missing.field === "type" ? about : text; at.setAttribute("aria-invalid", "true");
      set(said, alertBox("error", missing.title, h("p", null, missing.text)));
      return (at === about ? about.querySelector("input") : text).focus();
    }
    if (!where.value) { set(said, alertBox("warning", GONE)); return where.focus(); }
    busy = true; send.disabled = true; say(send, "Sending…");
    try {
      const r = await post("/api/capture", { channel: new FormData(form).get("channel"), place: where.value, type, text: text.value.trim(), key });
      set(said, alertBox(r.warning ? "warning" : "success", r.warning ? "It was received, but nobody acts on it" : "The engine received it", r.warning && h("p", { class: "caution" }, icon("warning"), r.warning), r.masked && h("p", null, "A phone number or email address was taken out before saving."),
        h("p", null, h("a", { class: "dg-link", href: "#/story/" + encodeURIComponent(r.event.chain) }, "See what happens with it"))));
      text.value = ""; for (const x of about.querySelectorAll("input")) x.checked = false; picked(); // the next message is about something of its own
      length(); said.focus();
    } catch (e) {
      set(said, alertBox("error", "Not confirmed", h("p", null, e.message), h("p", null, "Your text is still here. If you press Send again, it counts only once.")));
    } finally { busy = false; send.disabled = false; say(send, "Send"); }
  }
  const form = h("form", { class: "form", onsubmit: submit },
    h("fieldset", { class: "seg" }, h("legend", null, "How it would arrive"), h("div", { class: "seg-row" }, ways)),
    h("label", { class: "dg-field" }, h("span", { class: "dg-label" }, "From where"), where),
    about,
    h("div", { class: "dg-field" }, h("label", { class: "dg-label", for: "text" }, "What happened"), text,
      h("div", { class: "under" }, hint, left)),
    h("div", null, send), said);
  if (draft?.text) text.value = draft.text;
  if (!offer(me.places, draft?.place) && me.places.length) { where.prepend(h("option", { value: "", disabled: true }, "Please choose")); where.value = ""; set(said, alertBox("warning", GONE)); }
  else if (draft?.place) where.value = draft.place;
  length(); spare(hint, sparedOf(draft?.type));
  set(root, h("div", { class: "page-head" }, h("h1", { class: "dg-title", tabindex: "-1" }, "Send a message"), h("p", { class: "dg-lead" }, "Write what somebody in the field would report. The engine treats it like a real message.")),
    me.places.length ? h("div", { class: "split" }, card(form),
      card(h("h2", { class: "dg-h3" }, "Or start from an example"), h("div", { class: "examples" }, EXAMPLES.map(([label, words, type]) => h("button", { class: "dg-btn", type: "button", onclick: () => { text.value = words; for (const x of about.querySelectorAll("input")) x.checked = x.value === type; picked(); length(); text.focus(); } }, label)))))
      : card(h("p", { class: "dg-empty" }, "Your role can read messages, but not send any.")));
  const state = () => ({ text: text.value, type: typeNow() ?? undefined, place: where.value || draft?.place, channel: new FormData(form).get("channel"), key }), first = draft ? null : state();
  return { draft: () => entered(state(), first) };
}
