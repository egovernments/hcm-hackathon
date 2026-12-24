// The frame around the five screens: who you are, where you are, which date the replay has, and whether we are connected.
import { h, set, card, alertBox } from "./dom.js";
import { get, post, whenEnded } from "./api.js";
import { inside, signInLink, mayGo, leave, comeBack, forget } from "./session.js";
import { Feed } from "./feed.js";
import { setZone, moment, own, zoneNote, days } from "./time.js";
import { nobodyGets, whoAnswers, setSending } from "./sending.js";
import { setReader } from "./typed.js";
import { longPlace, notForYou, setLabels, setRoles, setViewer } from "./words.js";
import { live } from "./live.js";
import { capture } from "./capture.js";
import { waiting } from "./waiting.js";
import { story } from "./story.js";
import { propose } from "./propose.js";
import { latest, wish } from "./latest.js";
import { agents } from "./agents.js";

const PLACES = [["live", "Live", "report"], ["send", "Send a message", "edit"], ["waiting", "Waiting for you", "check"], ["agents", "Agents and rules", "people"]];
const VIEWS = { live, send: capture, waiting, story, agents, propose }, MORE = { propose: "Propose an action", story: "One story" };
let me = null, feed = null, view = null, here = null, draft = null, over = false, lost = false;
/** Real accounts or the menu of made-up people: the engine says which, never the address. */
const real = () => me?.simulated === false;

const main = h("main", { id: "main", class: "main" }), strip = h("p", { class: "strip" }), offline = h("div", { class: "offline", role: "alert", hidden: true });
const whoButton = h("button", { class: "who", type: "button", "aria-haspopup": "dialog", onclick: choose });
const badges = [];
const nav = (cls) => h("nav", { class: cls, "aria-label": "Pages" }, PLACES.map(([id, label, i]) => {
  const badge = h("span", { class: "badge", hidden: true }); if (id === "waiting") badges.push(badge);
  return h("a", { href: "#/" + id, "data-page": id }, h("span", { class: "dg-i", "data-i": i, "aria-hidden": "true" }), h("span", null, label), badge);
}));
const brand = () => h("a", { class: "brand", href: "#/live" }, h("img", { src: "icon.svg", alt: "", width: "30", height: "30" }), "Campaign live");

function frame() {
  set(document.body, h("a", { class: "skip", href: "#main", onclick: (e) => { e.preventDefault(); focusTitle(); } }, "Skip to the page"),
    h("header", { class: "top" }, brand(), nav("nav-top"), whoButton), strip, main, nav("nav-low"), offline);
  const area = me.person.place ? longPlace(me.person.place) : "All areas", name = real() && me.person.name;
  set(whoButton, h("b", null, name || me.person.role_label), h("small", null, name ? me.person.role_label : area));
}
const focusTitle = () => { const t = main.querySelector("h1"); t?.focus({ preventScroll: true }); };

function route() {
  if (!me || !feed) return;
  const [, page = "live", id] = location.hash.split("/"), name = VIEWS[page] && (page !== "story" || id) ? page : "live";
  let chain; try { chain = id && decodeURIComponent(id); } catch { chain = id; }
  if (here === name + (chain ?? "")) return;
  const first = here === null; here = name + (chain ?? "");
  view?.end?.(); set(main);
  document.title = `${PLACES.find(([p]) => p === name)?.[1] ?? MORE[name]} | Campaign live`;
  for (const a of document.querySelectorAll("[data-page]")) { if (a.dataset.page === (MORE[name] ? "live" : name)) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }
  const want = name === "story" && wish(chain);
  view = (want ? latest(main, { feed, me }, want) : VIEWS[name](main, { feed, me, draft }, chain)) ?? {}; draft = null;
  scrollTo(0, 0); if (!first) focusTitle();
}
function status() {
  const s = feed?.status, c = s?.clock;
  if (!s) return;
  setZone(s.time_zone); setSending(s); setReader(s);
  const pace = c?.ended ? "The replay has reached its end." : c?.waits_for_person ? "It waits for an answer." : c?.speed === 0 ? "It is paused." : "";
  set(strip, h("b", null, "Replay of a past campaign with made-up data. ", [nobodyGets(s), whoAnswers(s)].filter(Boolean).map((x) => `${x} `)), s.campaign?.name ?? "Campaign name not known", s.campaign?.from && h("span", { class: "wide" }, `, ${days(s.campaign.from, s.campaign.to)}`), ". ", h("span", { class: "nowrap" }, c?.at ? `Now ${moment(c.at)}${zoneNote()}. ` : "The date isn't known. "), pace);
  for (const b of badges) { const n = s.waiting_for_me; b.hidden = !n; set(b, n > 99 ? "99+" : n || "", h("span", { class: "visually-hidden" }, " waiting")); }
  view?.status?.();
}
function link() {
  if (!feed) return;
  if (lost || !feed.connected) recheck();
  lost = !feed.connected;
  offline.hidden = feed.connected || !feed.lostAt; document.body.classList.toggle("is-offline", !offline.hidden);
  if (!offline.hidden) set(offline, h("span", null, h("b", null, `Not connected since ${own(new Date(feed.lostAt).toISOString())}. `), feed.loaded ? "You see what was known then. Trying again by itself." : "Trying again by itself."), h("button", { class: "dg-btn", type: "button", onclick: () => feed.nudge() }, "Try now"));
  view?.link?.();
}
/** Nothing of the person before may stay: not on the page, not in its title or address, not in memory. */
function wipe() {
  view?.end?.(); feed?.stop(); feed?.book.clear(); if (feed) feed.status = null;
  view = feed = me = here = draft = null; setViewer(null);
  for (const el of [main, strip, whoButton, offline, ...badges]) set(el);
  offline.hidden = true; document.body.classList.remove("is-offline"); set(document.body); document.title = "Campaign live"; history.replaceState(null, "", location.pathname);
}
/** A 401, wherever it was noticed. What was typed waits in this tab, unseen, for the same person. */
function ended() {
  if (over) return;
  const typed = view?.draft?.() ?? null, accounts = real(); leave({ hash: location.hash, person: me?.person.id, draft: typed }); whenEnded(null); wipe(); over = true;
  if (!accounts) return void begin();
  if (!typed && document.visibilityState === "visible" && mayGo()) return location.replace(signInLink("/auth/login"));
  alone("Your sign-in has ended", h("p", null, typed ? "What you entered is kept. It comes back when you sign in again with the same account." : "Please sign in again to go on."), h("div", null, signIn("/auth/login")));
}
const mark = (m) => JSON.stringify([m.person.id, m.person.role, m.person.place ?? null]);
/** Is it still the same person? Asked when the tab comes back into view and when a lost connection returns. Only a clear answer changes anything: not reachable or 503 is none. */
let asking = false;
async function recheck() {
  if (asking || (!me && !over)) return; asking = true;
  try { const m = await get("/api/me"); if (over || (me && mark(m) !== mark(me))) { wipe(); location.reload(); } }
  catch (e) { if (me && e.status === 401) ended(); else if (me && e.status === 403) { wipe(); begin(); } }
  finally { asking = false; }
}
const away = () => leave({ hash: location.hash, person: me?.person.id, draft: view?.draft?.() });
const signIn = (path) => h("a", { class: "dg-btn dg-btn-primary", href: signInLink(path), onclick: away }, "Sign in");
const signOut = () => h("div", null, h("a", { class: "dg-btn", href: inside(me?.sign_out, "/auth/logout"), onclick: () => forget() }, "Sign out"));
function follow() {
  feed = new Feed();
  feed.addEventListener("stories", (e) => view?.stories?.(e)); feed.addEventListener("status", status); feed.addEventListener("unread", () => view?.unread?.()); feed.addEventListener("link", link);
  feed.addEventListener("signed-out", (e) => { if (!me) return; if (e.detail.status === 401) ended(); else { wipe(); begin(); } });
  frame(); route(); return feed.start();
}

async function people(box, r) {
  r ??= await get("/api/people");
  const said = h("div", { role: "status" });
  set(box, h("p", null, "A real system would ask you to sign in. Here you choose whose view you see."), h("ul", { class: "people" }, r.people.map((p) => h("li", null, h("button", { type: "button", "aria-current": me?.person.id === p.id ? "true" : null, onclick: async () => {
    for (const b of box.querySelectorAll("button")) b.disabled = true;
    try { await post("/api/sign-in", { person: p.id }); location.reload(); } catch (e) { for (const b of box.querySelectorAll("button")) b.disabled = false; set(said, alertBox("error", "Not changed", h("p", null, e.message))); }
  } }, h("b", null, p.role_label), h("span", null, p.place ? longPlace(p.place) : "All areas"))))), said);
}
async function choose() {
  const box = h("div", { class: "stack" }, real() ? [h("dl", { class: "facts" }, [["Name", me.person.name], ["Role", me.person.role_label], ["Area", me.person.place ? longPlace(me.person.place) : "All areas"]].map(([k, v]) => v && h("div", null, h("dt", null, k), h("dd", null, v)))), signOut()] : h("p", null, "Loading…")), dialog = h("dialog", { class: "dg-popup", "aria-labelledby": "who-title", onclose: () => { dialog.remove(); whoButton.focus(); } }, h("div", { class: "head-row fixed" }, h("h2", { class: "dg-h2", id: "who-title" }, real() ? "Your account" : "Whose view"), h("button", { class: "dg-btn", type: "button", onclick: () => dialog.close() }, "Close")), box);
  document.body.append(dialog); dialog.showModal();
  if (real()) return;
  await people(box).catch((e) => set(box, alertBox("error", "This can't be shown", h("p", null, e.message))));
}
/** A page of its own: before sign-in, for roles that have no access, or if nothing answers. */
const alone = (title, ...kids) => set(document.body, h("header", { class: "top" }, brand()), h("p", { class: "strip" }, h("b", null, "Replay of a past campaign with made-up data.")), h("main", { class: "main alone" }, card(h("h1", { class: "dg-title" }, title), kids)));

const noRole = () => { forget(); alone("Your account can't open this page", h("p", null, "It has no role or area for the live engine. Please ask the person who manages access."), signOut()); };
async function begin() {
  view?.end?.(); view = null; here = null; over = false; whenEnded(null);
  try { me = await get("/api/me"); setViewer(me.person); }
  catch (e) {
    me = null;
    const box = h("div", { class: "stack" });
    if (e.status === 503) return alone("Signing in isn't possible right now", h("p", null, "The service that checks accounts doesn't answer. Please try again in a few minutes."), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: begin }, "Try again")));
    if (e.status === 403) return noRole();
    if (e.status !== 401) return alone("The engine can't be reached", h("p", null, e.message), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: begin }, "Try again")));
    const r = await get("/api/people").catch((x) => x);
    if (r instanceof Error) return alone("The engine can't be reached", h("p", null, r.message), h("div", null, h("button", { class: "dg-btn", type: "button", onclick: begin }, "Try again")));
    over = true; // signed in elsewhere in the meantime: recheck() notices it
    if (!r.simulated) return alone("Sign in", h("p", null, "Please sign in with your account for this campaign."), h("div", null, signIn(r.sign_in)));
    alone("Who are you?", box);
    return people(box, r);
  }
  whenEnded(ended);
  if (!me.may.see) {
    if (real() && !["partner", "admin"].includes(me.person.role)) return noRole();
    const box = h("div", { class: "stack" });
    alone("This page isn't for your role", h("p", null, notForYou(me.person)), box);
    if (real()) { forget(); return set(box, me.person.name && h("p", null, `You are signed in as ${me.person.name}.`), signOut()); }
    return people(box);
  }
  const back = comeBack(me.person.id);
  if (back.hash && (!location.hash || location.hash === back.hash)) { if (!location.hash) history.replaceState(null, "", back.hash); draft = back.draft; }
  // The time zone and the names of figures come first, so that no page shows a time in the wrong zone. Without them the pages say "UTC" and "can't name".
  await Promise.all([get("/api/actions").then((l) => { setLabels(l.facts); setRoles(l.roles); }), get("/api/status").then((s) => setZone(s.time_zone))]).catch((e) => console.warn("Not loaded yet:", e.message));
  if (me) return follow();
}
addEventListener("online", () => feed?.nudge()); addEventListener("hashchange", route); document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") recheck(); });
// A page the browser keeps for "Back" is loaded anew then, so it needs nothing of what it showed.
addEventListener("pagehide", (e) => { feed?.stop(); if (e.persisted) set(document.body); }); addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
begin();
