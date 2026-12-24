// A person proposes an action by hand, without the AI. The engine says what may be chosen and what will happen; nothing of that is worked out here.
import { h, set, say, card, alertBox, newKey } from "./dom.js";
import { get, post } from "./api.js";
import { longPlace, Who, verb } from "./words.js";
import { nextStep } from "./sending.js";
import { typedHint } from "./typed.js";
import { entered, offer, GONE } from "./session.js";

/** The way to the form, for whoever may propose something. It stays away for everybody else, and if the engine doesn't answer. */
export function proposeLink(chain) {
  const a = h("a", { class: "dg-btn", href: "#/propose" + (chain ? "/" + encodeURIComponent(chain) : ""), hidden: true }, chain ? "Propose something here" : "Propose an action");
  get(optionsFor(chain)).then((o) => { a.hidden = !o.actions?.length; }).catch(() => { /* without an answer there is nothing to offer */ });
  return a;
}
const optionsFor = (chain) => "/api/proposals/options" + (chain ? "?chain=" + encodeURIComponent(chain) : "");
/** "*" and nothing mean the whole campaign: then the role alone says it. */
export const named = (w) => (w.place && w.place !== "*" ? `${w.role_label}, ${longPlace(w.place)}` : w.role_label);
const toKey = (w) => JSON.stringify([w.role, w.place ?? null]);
/** What the button does, and the sentence above it. */
export function verdict(v) {
  if (v.level === "act") return { kind: "success", icon: "success", title: "This happens at once", lines: [v.reason, nextStep(v.sending)], button: "Do it now" };
  if (v.level === "ask") return { kind: "info", icon: "people", title: v.waits_for ? `${Who(v.waits_for)} ${verb(v.waits_for, "has", "have")} to say yes first` : "Somebody else has to say yes first", lines: ["Until then nothing happens. You can't say yes to it yourself.", nextStep(v.sending)], button: "Ask for a yes" };
  if (v.level === "log") return { kind: "warning", icon: "info", title: "This is only written down", lines: [v.reason], button: "Write it down" };
  return { kind: "warning", icon: "warning", title: "This can't be done", lines: [v.reason], button: null };
}

export function propose(root, { draft }, chain) {
  let alive = true, options = null, first = null, key = draft?.key ?? newKey(), busy = false, timer, asked = 0, now = null;
  const back = chain ? "#/story/" + encodeURIComponent(chain) : "#/live", box = h("div");
  set(root, h("nav", { class: "dg-crumbs", "aria-label": "You are here" }, h("ol", null, h("li", null, h("a", { href: "#/live" }, "Live")), chain && h("li", null, h("a", { href: back }, "One story")), h("li", { "aria-current": "page" }, "Propose an action"))),
    h("div", { class: "page-head" }, h("h1", { class: "dg-title", tabindex: "-1" }, "Propose an action"), h("p", { class: "dg-lead" }, chain ? "It becomes part of this story. You choose what should happen, not the AI." : "You choose what should happen, not the AI. The same rules hold as for the agents.")), box);

  /** What was chosen before the page had to leave, each until it stands in its field again or the person has chosen anew. */
  const kept = { action: draft?.action, place: draft?.place, to: draft?.to };
  const pick = (id, change) => h("select", { class: "dg-input", id, name: id, onchange: (ev) => { delete kept[id]; change(ev); } }), action = pick("action", places), where = pick("place", people), to = pick("to", changed);
  const text = h("textarea", { class: "dg-input", id: "text", name: "text", rows: "5", "aria-describedby": "hint left", oninput: () => { count(); changed(); } }), left = h("span", { id: "left", class: "dg-hint" });
  const hours = h("input", { class: "dg-input hours", id: "hours", name: "hours", type: "number", inputmode: "numeric", oninput: changed }), hoursHint = h("span", { class: "dg-hint", id: "hours-hint" });
  hours.setAttribute("aria-describedby", "hours-hint");
  const field = (label, input, ...more) => h("div", { class: "dg-field" }, h("label", { class: "dg-label", for: input.id }, label), input, more);
  const toField = field("To whom", to), hoursField = field("In how many hours", hours, hoursHint);
  const what = h("div", { class: "verdict", role: "status" }), send = h("button", { class: "dg-btn dg-btn-primary", type: "submit", disabled: true }, "Do it now"), said = h("div", { class: "said", tabindex: "-1" });

  const chosen = () => options.actions.find((a) => a.id === action.value), placeOf = () => chosen()?.places.find((p) => p.place === where.value);
  const fill = (select, list, want) => {
    const value = offer(list.map(([v]) => v), kept[select.id], want), empty = list.length > 0 && !value;
    set(select, empty && h("option", { value: "", disabled: true }, "Please choose"), list.map(([v, label]) => h("option", { value: v }, label))); select.value = value; if (value) delete kept[select.id];
  };
  const gone = () => [action, where, to].find((x) => x.options.length && !x.value);
  const length = () => [...text.value].length, most = () => chosen()?.text?.max ?? 1000;
  function count() { const n = length(), m = most(); say(left, n > m ? `${n - m} characters too many` : `${(m - n).toLocaleString("en-GB")} characters left`); left.classList.toggle("over", n > m); }
  function places(ev, want) {
    const a = chosen(); fill(where, (a?.places ?? []).map((p) => [p.place, longPlace(p.place)]), want?.place ?? where.value);
    hoursField.hidden = !a?.hours; if (a?.hours) { hours.min = a.hours.min; hours.max = a.hours.max; hours.value = want?.hours ?? a.hours.default ?? ""; say(hoursHint, `From ${a.hours.min} to ${a.hours.max}`); }
    count(); people(null, want);
  }
  function people(ev, want) {
    const list = placeOf()?.to ?? [], was = want?.to ?? to.value; toField.hidden = !list.length;
    fill(to, list.map((w) => [toKey(w), named(w)]), was); changed();
  }
  const body = () => { const p = (placeOf()?.to ?? []).find((w) => toKey(w) === to.value); return { action: action.value, place: where.value, ...(p && { to: { role: p.role, place: p.place } }), text: text.value.trim(), ...(chosen()?.hours && hours.value !== "" && { hours: Number(hours.value) }), ...(chain && { chain }) }; };

  /** Every change asks the engine again. The button works only for what the sentence above it speaks about. */
  function changed(ev) {
    if (ev) key = newKey();
    now = null; send.disabled = true; clearTimeout(timer); const n = ++asked;
    if (gone()) return void set(what, alertBox("warning", GONE));
    if (!text.value.trim() || length() > most()) return void set(what, h("p", { class: "dg-hint" }, length() > most() ? "Shorten the text first." : "Write a text. Then it says here what will happen."));
    timer = setTimeout(() => check(n), 350);
  }
  async function check(n) {
    if (!what.querySelector(".dg-alert")) set(what, h("p", { class: "dg-hint" }, "Asking the engine what will happen…"));
    try {
      const v = verdict(await post("/api/proposals/check", body())); if (!alive || n !== asked) return;
      now = v; set(what, alertBox(v.kind, v.title, v.lines.filter(Boolean).map((l) => h("p", null, l)))); if (v.button) say(send, v.button); send.disabled = busy || !v.button;
    } catch (e) {
      if (!alive || n !== asked) return;
      set(what, alertBox("error", "It isn't clear what will happen", h("p", null, e.message), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: () => check(++asked) }, "Ask again"))));
    }
  }
  async function submit(ev) {
    ev.preventDefault(); if (busy || !now?.button) return;
    const button = now.button, sent = body(); busy = true; send.disabled = true; for (const x of [action, where, to, text, hours]) x.disabled = true; say(send, "Sending…"); set(said);
    let again = false;
    try {
      const r = await post("/api/proposals", { ...sent, key }); if (!alive) return; key = newKey();
      if (r.state !== "refused") { text.value = ""; location.hash = "#/story/" + encodeURIComponent(r.chain); return; }
      set(said, alertBox("warning", "This wasn't done", h("p", null, r.reason ?? "The rules don't allow it."), r.chain && h("p", null, h("a", { class: "dg-link", href: "#/story/" + encodeURIComponent(r.chain) }, "See the story"))));
    } catch (e) {
      if (!alive) return; again = true;
      set(said, alertBox("error", "Not confirmed", h("p", null, e.message), h("p", null, `Your text is still here. If you press “${button}” again, it counts only once.`)));
    } finally { busy = false; for (const x of [action, where, to, text, hours]) x.disabled = false; say(send, button); send.disabled = !again; }
    said.focus();
  }
  const form = h("form", { class: "form", onsubmit: submit, novalidate: true }, field("What should happen", action), field("For which place", where), toField, hoursField,
    h("div", { class: "dg-field" }, h("label", { class: "dg-label", for: "text" }, "In your words"), text, h("div", { class: "under" }, typedHint("hint", true), left)),
    what, h("div", { class: "send-row" }, send, h("a", { class: "dg-link", href: back }, "Cancel")), said);

  const state = () => ({ text: text.value, action: kept.action || action.value, place: kept.place || where.value, to: kept.to || to.value, hours: hours.value, key });
  let ready = false;
  async function load() {
    set(box, card(h("p", { class: "dg-empty", role: "status" }, "Loading what you can propose…")));
    try {
      options = await get(optionsFor(chain)); if (!alive) return;
      if (!options.actions?.length) return void set(box, card(h("p", { class: "dg-empty" }, "Your role can read what happens, but not propose anything."), h("div", null, h("a", { class: "dg-btn", href: back }, "Back"))));
      set(box, h("section", { class: "dg-card by-hand" }, form)); fill(action, options.actions.map((a) => [a.id, a.label]), draft?.action); if (draft?.text) text.value = draft.text; places(null, { ...draft, place: draft?.place ?? (chain ? await placeOfStory() : undefined) }); if (!draft) first = state(); ready = true;
    } catch (e) { if (alive) set(box, card(alertBox("error", "The form can't be shown", h("p", null, e.message), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: load }, "Try again"))))); }
  }
  /** From a story its own place is chosen already. */
  const placeOfStory = () => get("/api/chain/" + encodeURIComponent(chain)).then((r) => r.events.find((e) => e.place)?.place, () => undefined);
  load();
  return { end: () => { alive = false; clearTimeout(timer); }, draft: () => (ready ? entered(state(), first) : draft ?? null) };
}
