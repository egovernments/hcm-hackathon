// The layer over the app: a bar, pins, a box to write in and the list. The app stands in the frame, with the person's own sign-in, and doesn't know about any of this.
import { addressOnly } from "./address.js";
import { apart, describe, find, pointOf } from "./find.js";

const $ = (id) => document.getElementById(id), app = $("app"), pins = $("pins"), pick = $("pick"), hint = $("hint"), gone = $("gone"), box = $("box"), list = $("list"), bar = $("bar");
const STATES = { new: "New", work: "In work", done: "Done", no: "Not doing" }, READ_BY = "The whole team can read this. Please don't write figures or names of people.";
/** Text only: a comment never becomes part of the page's own code. */
function h(tag, props = {}, ...kids) { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k in e && k !== "list") e[k] = v; else e.setAttribute(k, v); e.append(...kids.flat().filter((x) => x != null && x !== false)); return e; }
const icon = (b, label) => { b.setAttribute("aria-label", label); return b; };
let all = { comments: [], open: 0, start: "/one/", old: "/", notice: "" }, at = null, version = "", person = {}, wanted = null, shownPage = "", seenAt = 0;

async function call(path = "", body) {
  const r = await fetch(`/feedback/api/comments${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error(j?.error ?? "The comments can't be reached. Please try again."); return j;
}
const refresh = async () => { all = await call(); draw(); };
/** The app's page, or null while it can't be read: another host stands there, such as the sign-in. */
const inside = () => { try { const d = app.contentDocument; return d && app.contentWindow.location.href !== "about:blank" ? d : null; } catch { return null; } };
const here = () => { const l = app.contentWindow.location; return addressOnly(l.pathname + l.search + l.hash) ?? all.start; };

// ---- The app in its frame
/** What may stand in the frame: the app itself, and the old screens once OLD names them. */
const framed = (u) => u.origin === location.origin && (u.pathname.startsWith(all.start) || Boolean(all.old && u.pathname.startsWith(all.old)));
const signIn = () => { location.href = `/auth/login?tenant=HCMDEMO&next=${encodeURIComponent(`/feedback/${location.hash}`)}`; };
/** Who is signed in to the app in the frame. The old and the new app each have a sign-in of their own, so after signing out of one the other still names somebody; only at the start does either count. */
async function who(from = [shownPage.startsWith("/one/") ? "/one/auth/me" : "/auth/me"]) {
  for (const u of from) try { const r = await fetch(u, { redirect: "manual" }), j = r.ok ? await r.json() : null; if (j?.person) return { ...j.person, from: u }; } catch { /* the next one */ }
  return {};
}
async function begin() {
  await refresh(); person = await who(["/one/auth/me", "/auth/me"]);
  let to = null; try { to = addressOnly(decodeURI(location.hash.slice(1))); } catch { /* no address of ours */ } if (!to || !framed(new URL(to, location.origin))) to = all.start;
  // Signed in with the old app only: the new one asks the sign-in once, without showing anything, and goes on.
  app.src = to.startsWith("/one/") && person.from === "/auth/me" && !all.stand_in ? `/one/auth/login?tenant=HCMDEMO&next=${encodeURIComponent(to)}` : to;
}
app.addEventListener("load", async () => {
  const d = inside(); gone.hidden = Boolean(d);
  if (!d) return void gone.replaceChildren(h("h2", {}, "This page can't be shown in here"), h("p", {}, "If the sign-in was next, please sign in here first. You come back to this page."), h("div", { className: "row" }, h("button", { type: "button", className: "main", onclick: signIn }, "Sign in"), h("button", { type: "button", onclick: () => { gone.hidden = true; app.src = all.start; } }, "Back to the reports")));
  app.contentWindow.addEventListener("keydown", keys);
  d.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]"); if (!a || e.defaultPrevented) return; const u = new URL(a.href, d.baseURI);
    if (/\/auth\/login$/.test(u.pathname) && u.origin === location.origin) { e.preventDefault(); signIn(); }                     // the sign-in's form refuses to stand in a frame
    else if (/^https?:$/.test(u.protocol) && !framed(u) && !a.target && !a.hasAttribute("download")) { e.preventDefault(); open(u.href, "_blank", "noopener"); } // so do pages on another host and, for now, the old screens
  });
  shownPage ||= here(); person = await who();
  try { version = /assets\/(index-[\w-]+)\.js/.exec(await (await fetch(shownPage.startsWith("/one/") || all.start === "/one/" ? "/one/index.html" : "/index.html")).text())?.[1] ?? ""; } catch { version = ""; }
});

// ---- Pins
const onPage = () => all.comments.filter((c) => c.spot.page === shownPage), spots = new Map();
/** Every frame of the screen: what scrolls or moves in the app takes its pin along. */
function follow() {
  requestAnimationFrame(follow); const d = inside(); if (!d?.body) return pins.replaceChildren();
  const page = here(); if (page !== shownPage) { shownPage = page; seenAt = Date.now(); history.replaceState(null, "", `#${encodeURI(page)}`); if (!wanted) shut(); draw(); }
  const keep = new Set(), taken = [];
  for (const c of onPage()) {
    const f = find(d, c.spot), p = f && pointOf(f, c.spot), was = spots.get(c.id); spots.set(c.id, Boolean(f)); if (was !== Boolean(f) && !list.hidden) drawList();
    if (wanted === c.id && (f || Date.now() - seenAt > 12000)) { wanted = null; f?.el.scrollIntoView({ block: "center" }); read(c); }
    if (!p?.seen) continue; keep.add(c.id); const to = apart(p, taken); taken.push(to);
    let b = pins.querySelector(`[data-id="${c.id}"]`); if (!b) pins.append(b = icon(h("button", { type: "button", className: "pin", "data-id": c.id, onclick: () => read(all.comments.find((x) => x.id === c.id)) }, c.id.slice(1)), `Comment ${c.id.slice(1)}`));
    b.dataset.state = c.state; b.classList.toggle("at", at === c.id); b.style.transform = `translate(${to.x}px, ${to.y}px)`;
  }
  for (const b of [...pins.children]) if (!keep.has(b.dataset.id)) b.remove();
}

// ---- Setting a pin
const picking = (on) => {
  pick.hidden = hint.hidden = !on; if (!on) return; shut(); list.hidden = true;
  hint.replaceChildren("Click the spot you mean.", h("button", { type: "button", onclick: () => { picking(false); write({ ...around(), at: "" }); } }, "The whole screen"), h("button", { type: "button", onclick: () => picking(false) }, "Cancel"));
};
const around = () => ({ page: here(), width: innerWidth, height: innerHeight, version });
/** Nobody signed in: no name. Only the copy without a sign-in goes by the person chosen there; elsewhere that would be whoever was here before. */
const asWhom = () => ({ person: person.username ?? person.name ?? (all.stand_in ? localStorage.getItem("cr.person")?.replace(/"/g, "") : null) ?? "", role: person.roles?.join(", ") ?? "" });
pick.addEventListener("click", (e) => { const d = inside(); if (!d) return; const s = describe(d, e.clientX, e.clientY); picking(false); write({ ...around(), ...s }, e.clientX, e.clientY); });
pick.addEventListener("wheel", (e) => { // what lies below can still be scrolled to
  const d = inside(); e.preventDefault(); let el = d?.elementFromPoint(e.clientX, e.clientY); while (el && !(el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement; (el ?? d?.scrollingElement)?.scrollBy(0, e.deltaY);
}, { passive: false });
function keys(e) {
  if (e.key === "Escape") { if (!pick.hidden) picking(false); else if (!box.hidden) shut(); else if (!list.hidden) list.hidden = true; return; }
  if (e.key.toLowerCase() !== "c" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.target.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])") || (!box.hidden && box.querySelector("textarea"))) return;
  e.preventDefault(); if (inside()) picking(true);
}
addEventListener("keydown", keys);

// ---- The box
const shut = () => { box.hidden = true; at = null; };
function put(x = innerWidth / 2 - 180, y = 80) { box.hidden = false; const r = box.getBoundingClientRect(); box.style.left = `${Math.max(8, Math.min(x + 16, innerWidth - r.width - 8))}px`; box.style.top = `${Math.max(8, Math.min(y + 8, innerHeight - r.height - 8))}px`; }
/** One field for a new comment and for changing one's own. */
function field(title, text, save, x, y) {
  const area = h("textarea", { value: text, maxLength: 2000, "aria-label": "Your comment" }), said = h("p", { className: "bad", role: "alert" }), go = h("button", { type: "submit", className: "main" }, "Save");
  box.replaceChildren(h("h2", {}, title), area, h("p", { className: "small" }, READ_BY), ...aside().filter(Boolean), said, h("div", { className: "row" }, go, h("button", { type: "button", onclick: shut }, "Cancel")));
  box.onsubmit = async (e) => { e.preventDefault(); go.disabled = true; try { const c = await save(area.value); await refresh(); read(all.comments.find((k) => k.id === c.id) ?? c, x, y); } catch (f) { said.textContent = f.message; go.disabled = false; } };
  put(x, y); area.focus();
}
const write = (spot, x, y) => field("Your comment", "", async (text) => { person = await who(); return call("", { text, spot: { ...spot, ...asWhom() } }); }, x, y);
const when = (t) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const stateOf = (c) => `${STATES[c.state]}${c.note ? `: ${c.note}` : ""}${c.version ? ` (${c.version})` : ""}`;
const moved = (c) => c.spot.at && c.spot.page === shownPage && spots.get(c.id) === false && Date.now() - seenAt > 3000;
function read(c, x, y) {
  at = c.id; const p = pins.querySelector(`[data-id="${c.id}"]`)?.getBoundingClientRect();
  box.onsubmit = (e) => e.preventDefault();
  box.replaceChildren(h("h2", {}, `Comment ${c.id.slice(1)}`), h("p", { className: "words" }, c.text), h("p", { className: "small" }, `${c.by}, ${when(c.at)}${c.changed ? ", changed" : ""}`), h("p", {}, h("b", {}, stateOf(c))), moved(c) ? h("p", { className: "small" }, "The spot has changed.") : "",
    h("div", { className: "row" }, c.mine && h("button", { type: "button", onclick: () => field(`Comment ${c.id.slice(1)}`, c.text, (text) => call(`/${c.id}`, { text }), x, y) }, "Change"), c.mine && h("button", { type: "button", onclick: async () => { try { await call(`/${c.id}`, { back: true }); shut(); await refresh(); } catch (e) { box.append(h("p", { className: "bad", role: "alert" }, e.message)); } } }, "Take back"), h("button", { type: "button", onclick: shut }, "Close")));
  put(x ?? p?.left, y ?? p?.bottom);
}

// ---- The list and the bar
function goTo(c) { if (innerWidth < 900) list.hidden = true; if (c.spot.page === shownPage || !c.spot.at) seenAt = Date.now(); else seenAt = Date.now() + 3000; wanted = c.id; const to = addressOnly(c.spot.page); if (to && to !== shownPage) app.src = to; if (!c.spot.at) { wanted = null; read(c); } }
function drawList() {
  list.replaceChildren(h("div", { className: "row" }, h("h2", {}, "Comments"), h("button", { type: "button", onclick: () => { list.hidden = true; } }, "Close")), h("p", { className: "small" }, "Everybody in the team sees all of them."), ...aside().filter(Boolean), whichApp() ?? "",
    all.comments.length ? h("ol", {}, [...all.comments].reverse().map((c) => h("li", {}, h("button", { type: "button", onclick: () => goTo(c) }, h("b", {}, `${c.id.slice(1)}. ${c.text.length > 160 ? `${c.text.slice(0, 160)}…` : c.text}`), h("br"), h("span", { className: "small" }, `${c.spot.page}${c.spot.name ? `, ${c.spot.name}` : ""}`), h("br"), h("span", { className: "small" }, `${c.by}, ${when(c.at)}. ${stateOf(c)}${moved(c) ? ". The spot has changed" : ""}`))))) : h("p", {}, "No comments yet."));
}
function draw() {
  if (!list.hidden) drawList();
  if (!grip) grip = icon(h("button", { type: "button", className: "grip", onpointerdown: drag, onkeydown: nudge }, "⠿"), "Move this bar, with the arrow keys too");
  bar.replaceChildren(all.notice ? h("p", { className: "warn" }, all.notice) : "", grip, h("button", { type: "button", className: "main", onclick: () => { if (inside()) picking(true); } }, "Comment"), h("button", { type: "button", "aria-label": `List, ${all.open} open`, onclick: () => { list.hidden = !list.hidden; shut(); if (!list.hidden) drawList(); } }, `List ${all.open}`));
}
/** The name stands where somebody writes or reads. The warning stands here and in the bar, so that nobody misses it while just using the app. */
const aside = () => [all.notice && h("p", { className: "notice" }, all.notice), h("p", { className: "small" }, `You write as ${all.me}.`)];
function whichApp() {
  if (!all.old || all.old === all.start) return null;
  const s = h("select", { "aria-label": "Which screens", onchange: (e) => { app.src = e.target.value; } }, h("option", { value: all.start }, "Reports"), h("option", { value: all.old }, "Old screens")); s.value = shownPage.startsWith(all.start) ? all.start : all.old; return s;
}
let grip;
const place = (x, y) => { bar.classList.add("moved"); const r = bar.getBoundingClientRect(); const l = Math.max(0, Math.min(x, innerWidth - r.width)), t = Math.max(0, Math.min(y, innerHeight - r.height)); bar.style.transform = `translate(${l}px, ${t}px)`; localStorage.setItem("feedback.bar", JSON.stringify([l, t])); };
function drag(e) { const r = bar.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top; grip.setPointerCapture(e.pointerId); const go = (m) => place(m.clientX - dx, m.clientY - dy); grip.addEventListener("pointermove", go); grip.addEventListener("pointerup", () => grip.removeEventListener("pointermove", go), { once: true }); }
function nudge(e) { const d = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key]; if (!d) return; e.preventDefault(); const r = bar.getBoundingClientRect(); place(r.left + d[0], r.top + d[1]); }
const again = () => { try { const p = JSON.parse(localStorage.getItem("feedback.bar")); if (p) place(...p); } catch { /* it stands where it always does */ } };
addEventListener("resize", again);
begin().then(again, (e) => { gone.hidden = false; gone.replaceChildren(h("h2", {}, "The comments can't be loaded"), h("p", {}, e.message)); }); follow(); setInterval(() => { if (!document.hidden && box.hidden) refresh().catch(() => {}); }, 20000);
