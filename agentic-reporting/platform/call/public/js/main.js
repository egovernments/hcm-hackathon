// The call page: before the call, during it, after it. What is said and decided comes from the server; this only shows it and hands presses on.
import { alertBox, h, icon, say, set } from "/engine-ui/js/dom.js";
import { ApiError, get, post } from "/engine-ui/js/api.js";
import { depotBox, depotCard } from "./depot.js";
import { follow } from "./follow.js";
import { connect, MicError, microphone, ringing, wake } from "./voice.js";
import { endScreen } from "./end.js";
import { listenForCalls } from "./incoming.js";
import { soundHelp } from "./sound-help.js";
import { log, lookAt, open, subtitles } from "./subtitles.js";

const root = document.getElementById("phone"), DESK = "Campaign desk";
export const placeName = (p) => p ? p.split("/").reverse().join(", ") : "Whole country";
let you = null; // stands on every screen: whose page this is, above all with several windows side by side
const demo = () => h("p", { class: "demo" }, you && h("span", { class: "you" }, `You: ${you}`), "Demo: nobody real is called");
const face = (more) => h("div", { class: `face ${more ?? ""}`, "aria-hidden": "true" }, h("span", { class: "ci", "data-i": "desk" }));
const show = (name, ...kids) => { root.dataset.view = name; set(root, kids); root.querySelector("h1")?.focus({ preventScroll: true }); scrollTo(0, 0); }; // every screen begins at its top
/** Said before anybody speaks or types, only while the engine works with a real model. "unknown": the engine didn't tell. */
const readsLine = ({ reads, talks }, what = "what you say or type", please = "mention") => reads ? `An AI model ${reads === "model" ? "reads" : "may read"} ${talks ? what : "a report once it is passed on"}, unless it may be about somebody's health. Please don't ${please} names or phone numbers.` : null;
/** What this page has said: "all" (every word), true (a report once it is passed on) or false. */
const told = (desk) => (desk.reads && desk.talks ? "all" : Boolean(desk.reads));
const nowReads = () => alertBox("info", "Please read this first", h("p", null, "An AI model may read your words now. That wasn't so when you opened this page. Nothing was passed on yet."));
const problem = (title, ...kids) => alertBox("error", title, kids);

/** An open tab must not show one person's words to the next: when the sign-in ended or changed, for example in another tool, everything goes. */
let session = null;
const OUT = () => problem("You were signed out", h("p", null, "Your sign-in has ended. If words weren't passed on yet, they are kept and only you can send them: sign in again."));
const stillMe = async () => { if (!session) return; const was = session; let r; try { r = await get("/api/still"); } catch { return; } if (session === was && r.session !== was) { session = null; listening?.stop(); listening = null; leaveCall?.(); before(OUT()); } };
setInterval(stillMe, 3000); document.addEventListener("visibilitychange", () => { if (!document.hidden) void stillMe(); });
let leaveCall = null, listening = null;
async function before(note) {
  document.title = "Call the campaign desk"; let desk, people = [];
  try { desk = await get("/api/desk"); if (desk.sign_in === "demo") people = (await get("/api/people").catch(() => ({ people: [] }))).people; }
  catch (e) { const away = e.code === "sign_in_away"; return show("before", face(), h("h1", { tabindex: "-1" }, DESK), h("div", { class: "said" }, note), problem(away ? "Try again shortly" : "No connection", h("p", null, away ? "Sign-in isn't available right now. Words that weren't passed on yet are kept." : "This page can't reach its server. Check your connection, then try again.")), h("button", { class: "dg-btn dg-btn-primary wide", type: "button", onclick: () => before() }, "Try again"), demo()); }
  session = desk.sign_in === "token" ? desk.session : null; leaveCall = null; delete root.dataset.picked; you = desk.me ? [desk.me.person.role_label, desk.me.places.length === 1 ? placeName(desk.me.places[0]) : null].filter(Boolean).join(", ") : null;
  listening?.stop(); listening = desk.me ? listenForCalls({ root, show, face, demo, placeName, desk, idle: () => ["before", "ended"].includes(root.dataset.view), back: (n) => before(n), inCall: (f) => { leaveCall = f; } }) : null;
  const { me, engine } = desk, ready = me?.may.capture && me.places.length > 0;
  const who = h("select", { class: "dg-input", id: "who", onchange: async () => { try { await post("/api/sign-in", { person: who.value }); before(); } catch (e) { before(problem("That didn't work", h("p", null, e.message))); } } },
    !me && h("option", { value: "" }, "Please choose"), people.map((p) => h("option", { value: p.id }, `${p.role_label}, ${placeName(p.place)}`)));
  if (me) who.value = me.person.id;
  const where = h("select", { class: "dg-input", id: "where", disabled: !ready }, ready ? [me.places.length > 1 && h("option", { value: "" }, "I’ll say the place"), ...me.places.map((p) => h("option", { value: p }, placeName(p)))] : h("option", null, me ? "No place" : "Choose who you are first"));
  const own = desk.sign_in === "token";
  if (own && !me && engine.mode !== null) return show("before", face(), h("h1", { tabindex: "-1" }, DESK), h("p", { class: "lead" }, "Tell us what has happened in your area."), h("div", { class: "said" }, note), h("a", { class: "dg-btn dg-btn-primary wide", href: "/auth/login?next=/" }, "Sign in"), h("p", { class: "language" }, "With your own account."), demo());
  const said = h("div", { class: "said" }, note);
  const noVoice = desk.free < 1 ? "All four lines are busy. Try again in a few minutes, or type your message." : desk.minutes_left < 1 ? "Today's call minutes are used up. You can type your message instead." : !desk.ready ? "The voice line isn't ready. Wait a moment, or type your message." : null;
  const go = async (typing, about) => {
    if (!typing && desk.line === "voice") wake(); // phones let a page make sound only from inside a tap
    for (const b of root.querySelectorAll(".start button")) b.disabled = true;
    try { await call({ place: where.value, typing, desk, about }); }
    catch (e) { before(e.code === "told" ? nowReads() : e instanceof MicError ? noMic(e.kind) : problem("The call didn't start", h("p", null, e instanceof ApiError ? e.message : "The voice line can't be reached. You can type your message instead."))); }
  };
  const earlier = desk.waiting > 0 && alertBox("warning", "Words from an earlier call were not passed on", h("p", null, "The campaign system doesn't have them yet."), h("button", { class: "dg-btn", type: "button", onclick: async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await post("/api/waiting", { told: told(desk) }); before(r.left ? problem("Not passed on", h("p", null, r.reason), h("p", null, "Your words are still kept here.")) : alertBox("success", "Passed on", h("p", null, "The campaign system has them now, marked as not confirmed where you hadn't said yes."))); } catch (x) { before(x.code === "told" ? nowReads() : problem("Not passed on", h("p", null, x.message))); }
  } }, "Pass on now"));
  show("before", face(), h("h1", { tabindex: "-1" }, DESK), h("p", { class: "lead" }, desk.talks ? "Tell us what has happened, or ask about your reports." : "Tell us what has happened in your area."), said,
    engine.mode === null ? problem("The campaign system can't be reached", h("p", null, "You can't report anything here until it is back. Try again in a few minutes. If it is urgent, tell your supervisor yourself."))
      : engine.mode === "stopped" ? alertBox("warning", "The campaign system is stopped", h("p", null, "Your words are stored, but nobody acts on them until it is started again. If it is urgent, tell your supervisor yourself.")) : null,
    earlier,
    h("div", { class: "fields" }, own ? h("p", { class: "signed" }, "You are signed in", me ? ` as ${me.person.role_label}. ` : ". ", h("a", { class: "dg-link", href: "/auth/logout" }, "Sign out")) : h("label", { class: "dg-field", for: "who" }, h("span", { class: "dg-label" }, "Who are you?"), who), h("label", { class: "dg-field", for: "where" }, h("span", { class: "dg-label" }, own && me?.places.length > 1 ? "Which place is it about?" : "Where are you calling from?"), where)),
    me && !ready && h("p", { class: "hint" }, own ? "Your account can't send reports from here. Sign out, then sign in with another one." : "Your role can't send reports. Choose somebody else."),
    noVoice && ready && h("p", { class: "hint", role: "status" }, icon("warning"), h("span", null, noVoice)),
    desk.reads && h("p", { class: "reads" }, readsLine(desk)),
    h("div", { class: "start" },
      h("button", { class: "round go", type: "button", disabled: !ready || Boolean(noVoice), onclick: () => go(false) }, h("span", { class: "ci", "data-i": "call", "aria-hidden": "true" }), h("span", null, "Call")),
      h("button", { class: "round", type: "button", disabled: !ready, onclick: () => go(true) }, h("span", { class: "ci", "data-i": "keyboard", "aria-hidden": "true" }), h("span", null, "Type instead"))),
    me && depotBox({ placeName, begin: () => go(Boolean(noVoice), "warehouse") }),
    listening?.hint,
    h("p", { class: "language" }, h("strong", null, "Calls work in English only. "), "For any other language, choose “Type instead”."),
    desk.listening && h("p", { class: "hint" }, `Speech is recognised by ${desk.listening}, an outside company. While you are in a call, your voice is sent to them. We don't store the sound.`),
    desk.first_version && h("p", { class: "hint" }, h("strong", null, "First version for trying out.")), demo());
}
const NO_MIC = {
  refused: ["The microphone isn't allowed", "Allow it for this page in your browser's settings, then call again. Or type your message."],
  none: ["No microphone found", "Connect one, or close other apps that use it, then call again. Or type your message."],
  insecure: ["This address can't use the microphone", "Browsers only allow it on a secure address (https). You can type your message instead."],
};
const noMic = (kind) => problem(NO_MIC[kind][0], h("p", null, NO_MIC[kind][1]));

async function call({ place, typing, desk, about }) {
  const spoken = !typing && desk.line === "voice"; let mic = null, voice = null, over = false, quietRing = () => {}, from = null, clock = null, muted = false, loud = true;
  if (spoken) mic = await microphone();
  let started; try { started = await post("/api/calls", { place, typing, told: told(desk), ...(about && { about }) }); } catch (e) { mic?.getTracks().forEach((t) => t.stop()); throw e; }
  const path = `/api/calls/${started.call}`, act = (what, text) => post(path, { do: what, ...(text !== undefined && { text }) });

  const state = h("p", { class: "state-line", role: "status" }, "Ringing…"), time = h("p", { class: "time", "aria-hidden": "true" }), talk = log("What is being said"), subs = subtitles(() => voice), now = h("p", { class: "now", "aria-hidden": "true" });
  const quote = h("blockquote", { class: "heard", dir: "auto" }), yes = h("button", { class: "dg-btn answer", type: "button" }, icon("check"), "Yes, pass it on"), no = h("button", { class: "dg-btn answer", type: "button" }, icon("close"), "No, say it again");
  const confirm = h("section", { class: "confirm", hidden: true, "aria-label": "Is that right?" }, h("p", { class: "small" }, "I heard:"), quote, h("div", { class: "answers" }, yes, no)), trouble = h("div", { class: "said" });
  const which = h("section", { class: "confirm", hidden: true, "aria-label": "The place" }); // "Did you mean Belozu?" or "Which place?"
  const text = h("textarea", { class: "dg-input", id: "typed", rows: "3", dir: "auto", maxlength: "8000" }), sendIt = h("button", { class: "dg-btn dg-btn-primary", type: "submit" }, "Send");
  const form = h("form", { class: "typed", hidden: true, onsubmit: async (e) => { e.preventDefault(); if (!text.value.trim() || sendIt.disabled) return; sendIt.disabled = true; try { const words = text.value.trim(); for (let i = 0; ; i++) try { await act("say", words); break; } catch (x) { if (x.code !== "not_yet" || i > 20) throw x; await new Promise((r) => setTimeout(r, 300)); } text.value = ""; set(trouble); } catch (x) { set(trouble, problem("Not sent", h("p", null, x.message))); } finally { sendIt.disabled = false; } } },
    h("label", { class: "dg-label", for: "typed" }, spoken || typing ? "Type what has happened" : "Voice isn't connected yet. Type what you would say."), text, h("p", { class: "small" }, readsLine(desk, "this text", "write") ?? "Please leave out names and phone numbers."), sendIt);
  const key = (name, label, press, off) => { const b = h("button", { class: "round small-round", type: "button", "aria-pressed": "false", disabled: off, onclick: press }, h("span", { class: "ci", "data-i": name, "aria-hidden": "true" }), h("span", null, label)); return b; };
  const mute = key("mic", "Mute", () => { muted = !muted; mute.setAttribute("aria-pressed", muted); voice?.mute(muted); }, !spoken);
  const speaker = key("speaker", "Sound", () => { loud = !loud; speaker.setAttribute("aria-pressed", loud); voice?.speaker(loud); if (!loud) quietRing(); }); speaker.setAttribute("aria-pressed", "true");
  const depot = depotCard({ act, placeName, trouble }), help = soundHelp({ voice: () => voice, again: () => act("again").catch(() => {}) });
  const middle = h("div", { class: "middle" }, talk.list, now, confirm, which, depot.card, trouble, form, spoken && help.box), look = lookAt(middle);
  const board = key("keyboard", "Type", () => { form.hidden = !form.hidden; board.setAttribute("aria-pressed", !form.hidden); if (view) { talk.draw(view.said, !form.hidden); look(card()); } if (!form.hidden) text.focus(); });
  const ware = h("button", { class: "dg-btn", type: "button", hidden: true, onclick: async () => { ware.disabled = true; try { await act("warehouse"); } catch (e) { ware.disabled = false; set(trouble, problem("Not now", h("p", null, e.message))); } } }, "Contact the warehouse");
  const end = h("button", { class: "round stop", type: "button", onclick: () => { end.disabled = true; quietRing(); voice?.close(); say(state, "Ending the call…"); act("hang_up").catch(() => {}); } }, h("span", { class: "ci", "data-i": "hangup", "aria-hidden": "true" }), h("span", null, "Hang up"));
  const press = (what) => async () => { yes.disabled = no.disabled = true; try { await act(what); } catch (e) { yes.disabled = no.disabled = false; set(trouble, problem("That didn't get through", h("p", null, `${e.message} Please press again.`))); } };
  yes.addEventListener("click", press("yes")); no.addEventListener("click", press("no"));
  document.title = `Calling the ${DESK.toLowerCase()}`;
  show("call", h("header", { class: "caller" }, face("small-face"), h("h1", { tabindex: "-1" }, DESK), state, time, h("p", { class: "small" }, place ? placeName(place) : "You say the place")), middle, subs.box, ware, h("div", { class: "keys" }, mute, speaker, board, end), demo());
  quietRing = ringing(); const rung = new Promise((r) => setTimeout(r, spoken ? 2200 : 0)); // the sound needs a moment after the microphone opens, above all with Bluetooth

  let source = null; const leave = () => navigator.sendBeacon(path, new Blob([JSON.stringify({ do: "hang_up" })], { type: "application/json" }));
  addEventListener("pagehide", leave);
  const finish = (view) => { over = true; subs.stop(); delete root.dataset.picked; quietRing(); clearInterval(clock); source?.close(); voice?.close(); mic?.getTracks().forEach((t) => t.stop()); removeEventListener("pagehide", leave); return view; };
  let was = "", seen = "", lostAt = null, speaking = false, view = null;
  const word = () => { const v = view; if (!v || lostAt) return; say(state, end.disabled || v.phase === "ending" ? "Ending the call…" : v.phase === "calling" ? "Ringing…" : v.phase === "passing" ? "Passing it on…" : v.thinking && !v.caller_talks ? "One moment…" : v.caller_talks ? "Listening to you" : speaking ? "The desk is speaking" : v.ask || v.phase === "confirming" ? "Your turn: please answer" : spoken ? `${v.sent.length || v.said.length > 1 ? "" : "Picked up. "}Your turn: please speak` : "Picked up. Your turn: please type"); };
  const card = () => (!confirm.hidden ? confirm : !which.hidden ? which : !depot.card.hidden ? depot.card : null);
  function draw(v) {
    view = v; if (v.phase !== "calling" && !from) { from = Date.now(); quietRing(); root.dataset.picked = "true"; document.title = `Connected: ${DESK.toLowerCase()}`; }
    word();
    const more = talk.draw(v.said, !form.hidden); subs.draw(v); say(now, open(v.partial));
    const asks = v.phase === "confirming"; confirm.hidden = !asks; drawPlace(v.ask); depot.draw(v.warehouse); ware.hidden = !v.may_ask || Boolean(v.warehouse && v.warehouse.step !== "over"); ware.disabled = !["listening", "passed"].includes(v.phase); say(quote, v.draft);
    const turn = `${v.phase}${JSON.stringify([v.ask ?? null, v.warehouse?.step ?? null])}${v.said.length}`; if (more || turn !== seen) { seen = turn; look(card()); } // what the desk asks or says last is never out of view
    if (`${v.phase}${v.draft}` !== was) { was = `${v.phase}${v.draft}`; yes.disabled = no.disabled = false; if (asks) set(trouble); }
    if (v.typing && form.hidden) board.click();
  }
  let asked = "null";
  function drawPlace(ask) {
    if (JSON.stringify(ask ?? null) === asked) return; asked = JSON.stringify(ask ?? null); which.hidden = !ask; if (!ask) return set(which);
    const answer = (label, what, words, sign) => { const b = h("button", { class: "dg-btn answer", type: "button", onclick: async () => { for (const x of which.querySelectorAll("button")) x.disabled = true; try { await act(what, words); } catch (e) { for (const x of which.querySelectorAll("button")) x.disabled = false; set(trouble, problem("That didn't get through", h("p", null, `${e.message} Please press again.`))); } } }, sign && icon(sign), label); return b; };
    set(which, ask.place ? [h("p", { class: "small" }, "I heard:"), h("blockquote", { class: "heard", dir: "auto" }, ask.heard), h("p", { class: "ask" }, `Did you mean ${ask.place}?`), h("div", { class: "answers" }, answer(`Yes, ${ask.place}`, "yes", undefined, "check"), answer("No", "no", undefined, "close"))]
      : [h("p", { class: "ask" }, "Which place?"), !ask.places.length && h("p", { class: "small" }, "Say its name, or press “Type” and write it."), h("div", { class: "answers places" }, ask.places.toReversed().map((p) => answer(p, "say", p)))]);
  }
  leaveCall = finish;
  const news = (v) => { if (v.phase === "signed_out") { session = null; finish(); return before(OUT()); } if (lostAt) { lostAt = null; set(trouble); } if (v.phase === "over") { source.close(); subs.stop(); document.title = "Call ended"; clearInterval(clock); quietRing(); voice?.close(); delete root.dataset.picked; if (!over) { over = true; mic?.getTracks().forEach((t) => t.stop()); removeEventListener("pagehide", leave); } return endScreen(v, { root, show, face, demo, place: placeName(v.place), engine: desk.engine, again: () => { finish(); before(); } }); } draw(v); };
  clock = setInterval(() => {
    if (from) { const s = Math.floor((Date.now() - from) / 1000); say(time, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`); }
    if (lostAt && Date.now() - lostAt > 25_000) { finish(); show("ended", face(), h("h1", { tabindex: "-1" }, "Connection lost"), problem("We don't know whether your words were passed on", h("p", null, "What our server heard is passed on, marked as not confirmed. This page can't check that now."), h("p", null, "If it is urgent, tell your supervisor yourself.")), h("button", { class: "dg-btn dg-btn-primary wide", type: "button", onclick: () => before() }, "Back"), demo()); }
  }, 1000);
  source = follow(`${path}/now`, { data: news, lost() { if (over) return; lostAt ??= Date.now(); say(state, "No connection. Trying again…"); },
    gone(status) { if (over) return; const sent = view?.sent?.flatMap((s) => s.parts) ?? [], sure = sent.length > 0 && sent.every((p) => p.chain); finish(); if (status === 401) { session = null; return before(alertBox("warning", "The call was cut off", h("p", null, sure ? "What you confirmed was passed on. Anything you said after that may be missing." : "We don't know whether your words were passed on."), h("p", null, "Please sign in again. If words are still kept here, you can pass them on then. If it is urgent, tell your supervisor yourself."))); } show("ended", face(), h("h1", { tabindex: "-1" }, "Call over"), problem("We don't know whether your words were passed on", h("p", null, "Look in Campaign live, or call again. If it is urgent, tell your supervisor yourself.")), h("button", { class: "dg-btn dg-btn-primary wide", type: "button", onclick: () => before() }, "Back"), demo()); } });
  if (typing || !spoken) board.click();
  try { voice = await connect(started.line, { mic, from: rung, onSound: (s) => { speaking = s.speaking; if (speaking) quietRing(); help.state(s); word(); }, onLost: () => { if (!over) act("hang_up").catch(() => {}); } }); if (muted) voice.mute(true); if (!loud) voice.speaker(false); if (over) voice.close(); }
  catch { finish(); leave(); before(problem("The voice line can't be reached", h("p", null, "Check your connection and call again, or type your message."))); }
}
before();
