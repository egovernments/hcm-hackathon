// The desk calls: ringing on the open page, picking up, hearing or reading the report, one answer by voice or button. Whose call it is, only the engine decides.
import { alertBox, h, icon, newKey, say, set } from "/engine-ui/js/dom.js";
import { post } from "/engine-ui/js/api.js";
import { connect, mayRing, microphone, ringing, wake } from "./voice.js";
import { follow } from "./follow.js";
import { soundHelp } from "./sound-help.js";
import { conversation, log, lookAt, subtitles } from "./subtitles.js";

const ANSWER = { yes: ["Yes", "check"], no: ["No", "close"], understood: ["Understood", "check"] }, SAID = { yes: "You said yes", no: "You said no", understood: "You said: understood" }, TYPED = { yes: "You typed yes", no: "You typed no", understood: "You typed: understood" }, answered = (r) => (r.by === "typed" ? TYPED : SAID)[r.answer];
/** The replayed campaign has its own clock; everything the desk says goes by it. */
const campaignTime = (at) => (at ? h("p", { class: "small" }, `Campaign time of the first report: ${new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(at))}`) : null);
const KINDS = { shortage: "Medicine running out", refusal: "People refusing", health: "Side effect or illness", data: "Phone or data problem", other: "Something else" };

const HERE = { ready: "Ready: the desk can call you here. Keep this page open; otherwise its report goes to your inbox.", away: "Not connected, trying again. Until then the desk can't call you here.", off: "The desk doesn't call here at the moment. Its reports go to your inbox.", out: "Sign in again so the desk can call you." };
/** Listens for calls to this person as long as the page is open. ui: { root, show, face, demo, placeName, desk, idle(), back(note), inCall(leave) }. -> { stop(), hint } */
export function listenForCalls(ui) {
  const hint = h("div", { class: "ring-hint", role: "status" }); let rings = null, ended = false, drawn = null;
  // Always says whether the desk can ring here: a page that doesn't listen must not look ready.
  const drawHint = (state, again) => { if (state === drawn && !again) return; drawn = state; hint.dataset.state = state; set(hint, h("p", { class: "hint" }, icon(state === "ready" ? "check" : state === "off" ? "info" : "warning"), h("span", null, HERE[state])), state !== "ready" || mayRing() ? null
    : h("button", { class: "dg-btn wide", type: "button", onclick: () => { wake(); const stop = ringing(true); setTimeout(() => { stop(); drawHint("ready", true); }, 900); } }, icon("info"), "Switch on the ringing")); };
  const busyBar = document.createElement("p"); busyBar.className = "calling-you"; busyBar.setAttribute("role", "status");
  const news = ({ state, busy, calls }) => {
    if (ended) return; drawHint(state);
    if (rings && !calls.some((c) => c.id === rings.id)) return rings.gone();
    const c = calls[0]; busyBar.remove(); if (!c || rings) return;
    if (busy || !ui.idle()) { busyBar.textContent = "The desk is calling you, too. It rings again when you have hung up."; ui.root.prepend(busyBar); return; }
    rings = ring(ui, c, () => { rings = null; });
  };
  drawHint("away"); const source = follow("/api/ring/now", { data: news, lost: () => drawHint("away"), gone: (status) => { drawHint(status === 401 ? "out" : "off"); rings?.gone(); } });
  return { hint, stop() { ended = true; source.close(); rings?.stop(); rings = null; busyBar.remove(); } };
}

function ring(ui, c, done) {
  const key = newKey(), quiet = ringing(true), title = document.title; let on = true, over = false;
  const flash = setInterval(() => { on = !on; document.title = on ? "The desk is calling you" : "☎ Incoming call"; if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(400); }, 1000); document.title = "☎ Incoming call";
  const stop = () => { if (over) return; over = true; quiet(); clearInterval(flash); document.title = title; done(); };
  const TOLD = "An AI model reads what you say in this call, unless it may be about somebody's health. Please don't mention names or phone numbers.", reads = h("p", { class: "reads", hidden: !ui.desk.talks }, TOLD);
  const trouble = h("div", { class: "said" }), up = h("button", { class: "round go", type: "button" }, h("span", { class: "ci", "data-i": "call", "aria-hidden": "true" }), h("span", null, "Pick up")), no = h("button", { class: "round stop", type: "button" }, h("span", { class: "ci", "data-i": "hangup", "aria-hidden": "true" }), h("span", null, "Not now"));
  const off = (v) => { up.disabled = no.disabled = v; };
  up.onclick = async () => {
    wake(); off(true); quiet(); let mic = null; try { mic = await microphone(); } catch { /* then by button */ }
    try { const started = await post(`/api/ring/${encodeURIComponent(c.id)}`, { do: "picked_up", key, typing: ui.desk.line !== "voice", told: ui.desk.talks ? "all" : false }); stop(); await brief(ui, c, started, mic); }
    catch (e) { for (const t of mic?.getTracks() ?? []) t.stop(); if (e.code === "over") { stop(); return ui.back(alertBox("info", "This call is over", h("p", null, e.message))); }
      off(false); if (e.code === "told") { ui.desk.talks = true; reads.hidden = false; return set(trouble, alertBox("info", "Please read the line above first", h("p", null, "Then press “Pick up” again."))); } // the model was switched on after this page was opened
      set(trouble, alertBox("error", "That didn't get through", h("p", null, e.message))); }
  };
  no.onclick = async () => { off(true); try { await post(`/api/ring/${encodeURIComponent(c.id)}`, { do: "declined", key }); } catch (e) { if (e.code !== "over") { off(false); return set(trouble, alertBox("error", "That didn't get through", h("p", null, e.message))); } } stop(); ui.back(alertBox("info", "You didn't take the call", h("p", null, "The report goes to your inbox."))); };
  ui.show("ringing", ui.face("ring-face"), h("h1", { tabindex: "-1" }, "The campaign desk is calling you"), h("p", { class: "lead" }, `A report for ${ui.placeName(c.place)}`), campaignTime(c.since), reads, trouble, h("div", { class: "start" }, up, no), ui.demo());
  return { id: c.id, stop, gone() { if (over || up.disabled) return; stop(); ui.back(alertBox("warning", "You missed a call from the desk", h("p", null, "The report goes to your inbox."))); } };
}

async function brief(ui, c, started, mic) {
  const path = `/api/calls/${started.call}`, act = async (what, words) => { const answer = ["yes", "no", "understood", "say"].includes(what); if (answer) tried = true; try { return await post(path, { do: what, ...(words && { text: words }) }); } catch (e) { if (e.status >= 400 && e.status < 500) tried = false; throw e; } }; let voice = null, over = false, speaking = false, last = null, tried = false; // tried: sent, and not seen yet what became of it
  const state = h("p", { class: "state-line", role: "status" }, "Connecting…"), talk = log("What is being said"), subs = subtitles(() => voice), list = h("div", { class: "brief-list" }), trouble = h("div", { class: "said" });
  const answers = h("div", { class: "answers", hidden: true }), help = soundHelp({ voice: () => voice, again: () => act("again").catch(() => {}) });
  const end = h("button", { class: "round stop", type: "button", onclick: () => { end.disabled = true; act("hang_up").catch(() => {}); } }, h("span", { class: "ci", "data-i": "hangup", "aria-hidden": "true" }), h("span", null, "Hang up")), once = h("button", { class: "round small-round", type: "button", onclick: () => act("again").catch(() => {}) }, h("span", { class: "ci", "data-i": "speaker", "aria-hidden": "true" }), h("span", null, "Say it again"));
  // For somebody who can't speak just now, or stands in noise. What is typed counts like what is said.
  const text = h("textarea", { class: "dg-input", id: "typed", rows: "2", dir: "auto", maxlength: "1000" }), send = h("button", { class: "dg-btn dg-btn-primary", type: "submit" }, "Send");
  const early = h("p", { class: "small" }, "You can send it as soon as the desk has asked."); let sending = false;
  const form = h("form", { class: "typed", hidden: true, onsubmit: async (e) => { e.preventDefault(); const words = text.value.trim(); if (!words || send.disabled) return; sending = true; ready(); try { await act("say", words); text.value = ""; set(trouble); } catch (x) { set(trouble, alertBox("error", "Not sent", h("p", null, x.message))); } finally { sending = false; ready(); text.focus(); } } },
    h("label", { class: "dg-label", for: "typed" }, "Your answer, and anything else"), text, h("p", { class: "small" }, "Please leave out names and phone numbers."), early, send);
  const ready = () => { const asking = last?.phase === "asking"; send.disabled = sending || !asking; early.hidden = asking || !["calling", "telling"].includes(last?.phase ?? "calling"); }; ready(); // an answer before the question would count for nothing
  const type = h("button", { class: "round small-round", type: "button", "aria-pressed": "false", onclick: () => { form.hidden = !form.hidden; type.setAttribute("aria-pressed", !form.hidden); if (last) { talk.draw(last.said, !form.hidden); look(); } if (!form.hidden) text.focus(); } }, h("span", { class: "ci", "data-i": "keyboard", "aria-hidden": "true" }), h("span", null, "Type"));
  const middle = h("div", { class: "middle" }, talk.list, list, trouble, answers, form, help.box), look = lookAt(middle);
  document.title = "Connected: campaign desk"; ui.show("call", h("header", { class: "caller" }, h("h1", { tabindex: "-1" }, "Campaign desk"), state, h("p", { class: "small" }, ui.placeName(c.place)), campaignTime(c.since)), middle, subs.box, h("div", { class: "keys three" }, once, type, end), ui.demo()); ui.root.dataset.picked = "true";
  const buttons = (v) => v.choices.map((x) => h("button", { class: "dg-btn answer", type: "button", "data-answer": x, onclick: async () => { for (const b of answers.querySelectorAll("button")) b.disabled = true; try { await act(x); } catch (e) { for (const b of answers.querySelectorAll("button")) b.disabled = false; set(trouble, alertBox("error", "That didn't get through", h("p", null, e.message))); } } }, icon(ANSWER[x][1]), ANSWER[x][0]));
  const status = () => { const v = last; if (!v) return; say(state, v.phase === "answering" ? "Passing on your answer…" : v.phase === "answered" ? (v.result.answer ? answered(v.result) : "This call is over") : v.phase === "ending" ? "Ending the call…" : v.caller_talks ? "Listening to you" : v.thinking ? "One moment…" : speaking || v.phase === "telling" ? "The desk is speaking" : v.phase === "asking" ? "Your turn: please answer" : "Connected"); };
  const leave = () => navigator.sendBeacon(path, new Blob([JSON.stringify({ do: "hang_up" })], { type: "application/json" })); addEventListener("pagehide", leave);
  const finish = () => { if (over) return; over = true; subs.stop(); source.close(); voice?.close(); for (const t of mic?.getTracks() ?? []) t.stop(); removeEventListener("pagehide", leave); delete ui.root.dataset.picked; };
  ui.inCall(finish);
  const news = (v) => {
    const before = last; last = v; const mine = (x) => x?.said?.filter((s) => s.who === "caller").length ?? 0; if (v.phase === "asking" && (before?.phase === "answering" || mine(v) > mine(before))) tried = false; if (v.phase === "signed_out") { finish(); return ui.back(alertBox("error", "You were signed out", h("p", null, "Your sign-in has ended."))); }
    if (v.phase === "over") { finish(); document.title = "Call ended"; return ended(ui, v); }
    if (!before) { set(answers, buttons(v)); if (v.step) set(trouble); const r = v.report?.items ?? v.report?.reports; if (Array.isArray(r)) set(list, h("h2", null, "The reports"), h("ul", null, r.map((x) => h("li", null, `${ui.placeName(x.place)}: ${KINDS[x.kind] ?? KINDS.other}${x.confirmed === false ? " (not confirmed)" : ""}`)))); }
    const more = talk.draw(v.said, !form.hidden); subs.draw(v); answers.hidden = !["asking", "answering"].includes(v.phase); if (v.phase === "asking" && before?.phase === "answering") for (const b of answers.querySelectorAll("button")) b.disabled = false;
    if (v.error !== before?.error) set(trouble, v.error && alertBox("error", "Please press a button", h("p", null, v.error))); if (more || before?.phase !== v.phase) look(); status(); ready();
  };
  const source = follow(`${path}/now`, { data: news, gone(status) { if (over) return; finish(); ui.back(cutOff({ ...last, unknown: last?.unknown || tried }, status === 401)); } });
  try { voice = await connect(started.line, { mic, onLost: () => { if (!over) act("hang_up").catch(() => {}); }, onSound: (s) => { speaking = s.speaking; help.state(s); status(); } }); if (over) voice.close(); } catch { if (!over) set(trouble, alertBox("warning", "The sound doesn't work", h("p", null, "Please read the report here and press a button."))); }
}

/** The desk isn't there any more, for example after a restart. Only what the page knows for sure. away: signing in again is needed. */
export function cutOff(v, away) {
  const a = v?.result?.answer; return alertBox(a ? "info" : "warning", "The call was cut off", h("p", null, a ? `${answered(v.result)}. That is recorded.` : v?.phase === "answering" || v?.unknown ? "We don't know whether your answer was recorded. Please look in Campaign live." : "No answer from you was recorded. The report stays open in Campaign live."), v?.said?.some((s) => s.who === "caller") && h("p", null, "Please write anything else you said in Campaign live."), away && h("p", null, "Please sign in again."));
}
function ended(ui, v) {
  const link = ui.desk.engine.url && !(location.protocol === "https:" && !ui.desk.engine.url.startsWith("https:")) ? `${ui.desk.engine.url.replace(/\/$/, "")}/` : null, a = v.result?.answer;
  const box = v.ended === "fault" ? cutOff(v, false) : a ? alertBox("success", answered(v.result), v.result.say && h("p", null, v.result.say)) : v.unknown ? alertBox("warning", "We don't know whether your answer was recorded", h("p", null, "Please look in Campaign live."), v.said?.some((s) => s.who === "caller") && h("p", null, "Please write anything else you said there, too.")) : v.result?.over ? alertBox("info", "This call is over", h("p", null, v.result.say)) : alertBox("warning", v.unclear ? "The desk couldn't take what you said as an answer" : v.unsure ? "The desk didn't hear a clear answer" : "You didn't answer", v.unclear && h("p", null, v.kept === true ? "Your words stand in Campaign live, with this call." : v.kept === "partly" ? "The first part of your words stands in Campaign live, with this call. Please write the rest there." : "Your words weren't passed on. Please write them in Campaign live, or call the desk and report them."), h("p", null, v.step ? "The question stays open for you in Campaign live." : "The report stays in Campaign live."));
  const unsure = v.unsure && h("div", { class: "unsure" }, h("p", null, "The desk wasn't sure whether you said this or its own voice came back. It isn't passed on:"), h("blockquote", { class: "heard", dir: "auto" }, v.unsure), h("p", null, "If you said it, please write it in Campaign live."));
  ui.show("ended", ui.face(), h("h1", { tabindex: "-1" }, "Call ended"), h("p", { class: "lead" }, ui.placeName(v.place)), box, unsure,
    link && h("p", null, h("a", { class: "dg-link", href: link }, "Open Campaign live")), h("button", { class: "dg-btn dg-btn-primary wide", type: "button", onclick: () => ui.back() }, "Back"), conversation(v.said), ui.demo());
}
