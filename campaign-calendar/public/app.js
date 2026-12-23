import { addDays, addMonths, busyStretches, inRange, layoutWeek, monthWeeks, nestParts, startOfWeek } from "./layout.js";
import { LEVELS, fitOf } from "./fit.js";
import { enableDrag, isDragging } from "./drag.js";
import { actions, daysIn, el, empty, icon, notice, pageHead, section, sourceMark, stat, statusTag, tag, timeline, typeOf, typeTile } from "./parts.js";

const TABS = [["calendar", "Calendar", "calendar"], ["district", "My district", "pin"], ["overlaps", "Overlaps", "overlap"], ["load", "District load", "heat"]];
const PAGES = [...TABS.map(([id, label]) => [id, label]), ["impact", "Calendar report"]]; // the last one opens from the coordinator's name
const FILTERS = ["district", "category", "org", "source", "status", "from", "to"];
const SOON_DAYS = 14; // in a meeting, settle these first
const MAX_LANES = 6, MIN_LANES = 1; // on a phone: campaigns shown in each week, and the room an empty week keeps
const STATUS_HELP = {
  planned: "Dates may still change. Shown with a dashed border.",
  confirmed: "Dates are fixed. Shown as a solid bar.",
  completed: "The campaign has finished. Shown as a pale bar with a tick.",
  cancelled: "Will not take place. Shown crossed out and left out of overlaps. Followers who were emailed about it are told.",
};
const HEAVY_WEEK = 3; // this many campaigns in one district in one week is worth a look

const narrow = matchMedia("(max-width: 40rem)");
/** Below this width a list is easier to read as cards than as a table. */
const stacked = matchMedia("(max-width: 56rem)"), canHover = matchMedia("(hover: hover)");
let boot, campaigns = [], overlaps = [], rounds = [], replies = [];
const state = { tab: "calendar", month: null, view: "month", kind: "", meet: false };

/* ---------- helpers ---------- */
const $ = (id) => document.getElementById(id);

const api = async (method, path, body) => {
  const res = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "The server could not be reached");
  return data;
};
let toastTimer;
const toastNode = $("toast");
/** A short message. It sits inside an open pop-up, because everything behind that is dimmed. */
/** `action` is [label, what it does], for example Undo. */
const toast = (message, action = null) => { ($("dialog").open ? $("dialog") : document.body).append(toastNode); toastNode.replaceChildren(message, ...(action ? [el("button", { type: "button", onclick: async () => { toastNode.textContent = ""; try { await action[1](); } catch (e) { toast(e.message); } } }, action[0])] : [])); clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastNode.textContent = ""; }, action ? 12000 : 6000); };
const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const date = (day) => fmt.format(new Date(day));
/** "19–25 Dec 2026": what both days share is said once. */
const range = (a, b) => (a === b ? date(a) : fmt.formatRange(new Date(a), new Date(b)).replace(/[\u2009\u202f]/g, " "));
const shortDay = (day) => fmtShort.format(new Date(day));
const later = (x, y) => (x > y ? x : y), earlier = (x, y) => (x < y ? x : y);
const districtName = (code) => boot.districts.find((d) => d.code === code)?.name || code;
const places = (codes) => (codes.length === 0 ? "District not set yet" : codes.length === boot.districts.length ? `All ${codes.length} districts` : codes.length > 4 ? `${codes.slice(0, 3).map(districtName).join(", ")} and ${codes.length - 3} more` : codes.map(districtName).join(", "));
const sourceKind = (c) => (c.source === "HCM" ? "hcm" : "partner");
const fromSource = (c, kind) => sourceKind(c) === kind;
const marks = (c) => [sourceMark(sourceKind(c))];
const byId = (id) => campaigns.find((c) => c.id === id);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const decisionLabel = { clash: "Needs a date change", dismissed: "No problem" };
const decisionText = (d) => decisionLabel[d];
const roundLabel = { proposed: "Waiting for a reply", agreed: "Agreed", review: "Needs another look", done: "Finished", ended: "Not going ahead" };
const sharedLabel = { visit: "Same visit", staff: "Staff", transport: "Transport", training: "Training" };
const refusedLabel = { withdrew: "withdrew its proposal for a joint round", left: "left the joint round", declined: "declined a joint round" };
const notMerged = { withdrew: "took back the request to merge", left: "separated the merged campaigns", declined: "did not agree to merge" };
const typeLabel = { clash: "Clash", combine: "Chance to combine" }, typeIcon = { clash: "alert", combine: "link" };
const typeTag = (type) => tag(type, typeLabel[type], typeIcon[type]);
const clashes = (n) => `${n} ${n === 1 ? "clash" : "clashes"}`;
const number = new Intl.NumberFormat("en-GB");
const beneficiaries = { HOUSEHOLD: "households", INDIVIDUAL: "people" };
/** How many a campaign plans to reach in these districts, by kind. Only campaigns launched in HCM have this. */
const reachIn = (c, districts) => {
  const sum = {};
  districts.forEach((d) => Object.entries(c.targets?.[d] || {}).forEach(([kind, n]) => { sum[kind] = (sum[kind] || 0) + n; }));
  return sum;
};
const reachText = (sum) => Object.entries(sum).map(([kind, n]) => `${number.format(n)} ${beneficiaries[kind] || kind.toLowerCase()}`).join(" and ");
/** The larger campaign's number. The two are never added up, because they may be the same people. */
const sizeOf = (o) => Math.max(0, ...[o.a, o.b].map(byId).filter(Boolean).flatMap((c) => Object.values(reachIn(c, o.districts))));
const progressText = (p) => `${p.percent}% of the target reached in ${districtName(p.district)}, with ${p.daysLeft === 0 ? "no days" : plural(p.daysLeft, "day")} left`;
const isLate = (c) => (c.progress || []).some((p) => p.late);
const repliesOf = (c) => replies.filter((r) => r.campaign === c.id && (!state.district || r.district === state.district));
/** Opens WhatsApp with the message ready. The person chooses who gets it and sends it. */
const whatsApp = (text, tab, district = state.district, what = "") => el("a", { "aria-label": what && `Share on WhatsApp: ${what}`, class: "button share screen-only", target: "_blank", rel: "noopener noreferrer", href: `https://wa.me/?text=${encodeURIComponent(`${text}\n${boot.publicUrl}/#${new URLSearchParams({ tab, ...(district ? { district } : {}) })}`)}` }, icon("chat"), "Share on WhatsApp");
/** Both kinds offer the same three answers. This says which one is usual, and that one comes first. */
const usualAnswer = {
  clash: "They get in each other's way. Usually one of them moves its dates. You can also merge them, for example if you split the villages between you.",
  combine: "They could help each other. Usually you merge them, so one visit does both.",
};

/** Where people come to act, an organisation first sees its own. Choosing "All" is remembered as "*". */
const startsWithMine = () => state.tab === "overlaps" && Boolean(boot.org) && boot.org.role !== "coordinator" && campaigns.some((c) => c.orgId === boot.org.id);
const filterValue = (k) => (k !== "org" ? state[k] : state.org === "*" ? "" : state.org || (startsWithMine() ? boot.org.name : ""));
const isFiltered = (keys = FILTERS) => keys.some((k) => filterValue(k));
/** Campaigns that match the filters. District load leaves out the dates, because its weeks are fixed. Lists also ask for cancelled ones; counts do not. */
const visible = ({ dates = true, cancelled = false, category = true } = {}) => campaigns.filter((c) => (state.status ? c.status === state.status : cancelled || c.status !== "cancelled")
  && (!state.district || c.districts.includes(state.district)) && (!category || !state.category || c.category === state.category)
  && (!filterValue("org") || c.org === filterValue("org")) && (!state.source || fromSource(c, state.source)) && (!dates || ((!state.from || c.end >= state.from) && (!state.to || c.start <= state.to))));
/** With a district chosen, only what happens there counts as an overlap. */
const isHere = (o) => !state.district || o.districts.includes(state.district);
const overlapsOf = (c) => overlaps.filter((o) => o.a === c.id || o.b === c.id);
const settledHere = (o) => (state.district ? o.decision === "dismissed" || o.joint.includes(state.district) : o.settled);
/** Still needs a decision, or was decided but the dates have not changed. Those in a proposed joint round wait there instead. */
const isOpen = (o) => (state.district ? !settledHere(o) && !o.talking.includes(state.district) : o.open || o.waiting);
/** What an overlap is, or how it was settled. The same on cards, in the agenda and in print. */
const overlapTag = (o, type = o.type) => (o.decision === "dismissed" ? tag("", "Settled: no problem", "check") : settledHere(o) ? tag("joint", "Settled: merged", "check") : typeTag(type));
const isActive = (r) => ["proposed", "agreed", "review"].includes(r.status);
const inRound = (r, id) => r.members.some((m) => m.campaign === id && m.answer !== "no");
const roundsOf = (c) => rounds.filter((r) => r.status !== "ended" && inRound(r, c.id) && (!state.district || r.districts.includes(state.district)));
const isJoint = (c) => rounds.some((r) => ["agreed", "done"].includes(r.status) && r.members.some((m) => m.campaign === c.id && m.answer === "yes") && (!state.district || r.districts.includes(state.district)));
/** The same rule as the server: an owner answers for its campaigns, a coordinator for those from HCM. */
const actsFor = (c) => Boolean(boot.org && c && (c.orgId === boot.org.id || (boot.org.role === "coordinator" && c.source === "HCM")));
const visibleOverlaps = () => { const ids = new Set(visible().map((c) => c.id)); return overlaps.filter((o) => (ids.has(o.a) || ids.has(o.b)) && isHere(o)); };

/* The view and filters live in the address, so any view can be shared as a link */
const readHash = () => {
  const p = new URLSearchParams(location.hash.slice(1));
  const isMeeting = p.get("tab") === "meeting"; // the address of the agenda in emails sent before it moved to Overlaps
  state.tab = isMeeting ? "overlaps" : PAGES.some(([id]) => id === p.get("tab")) ? p.get("tab") : p.get("district") && !p.get("tab") ? "district" : "calendar";
  state.month = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.get("month")) ? p.get("month") : boot.today.slice(0, 7);
  state.view = p.get("view") === "list" ? "list" : "month";
  FILTERS.forEach((k) => { state[k] = p.get(k) || ""; });
  state.meet = isMeeting || (state.tab === "overlaps" && p.get("mode") === "meeting");
  state.kind = ["clash", "combine"].includes(p.get("kind")) ? p.get("kind") : "";
  lastPlace = ["tab", "month", "view", "district", "meet"].map((k) => state[k]).join();
  lastHash = location.hash;
};
let lastPlace = "", lastHash = "";
const go = (changes) => {
  Object.assign(state, changes);
  const p = new URLSearchParams({ tab: state.tab });
  if (state.month !== boot.today.slice(0, 7)) p.set("month", state.month);
  if (state.view === "list") p.set("view", "list");
  if (state.tab === "overlaps" && state.meet) p.set("mode", "meeting");
  [...FILTERS, "kind"].forEach((k) => state[k] && p.set(k, state[k]));
  // Back returns to the page, month or district before. Changing only a filter does not add a step
  const place = ["tab", "month", "view", "district", "meet"].map((k) => state[k]).join(), moved = place !== lastPlace;
  lastPlace = place;
  if (moved) history.replaceState({ y: scrollY }, ""); // so that Back returns to the same spot
  history[moved ? "pushState" : "replaceState"](null, "", `#${p}`);
  lastHash = location.hash;
  render();
};
/** Opens another page from its top. */
const visit = (changes) => { go(changes); scrollTo(0, 0); };
const refresh = async () => {
  const [b, c, o, r, p] = await Promise.all([api("GET", "/api/bootstrap"), api("GET", "/api/campaigns"), api("GET", "/api/overlaps"), api("GET", "/api/rounds"), api("GET", "/api/replies")]);
  replies = p.replies; boot = b; campaigns = c.campaigns; overlaps = o.overlaps; rounds = r.rounds;
};

/* ---------- dialog and forms ---------- */
/** A click outside closes a pop-up, unless someone has started to fill it in. */
let touched = false;
/** True while a pop-up was opened from the chat, so it can offer the way back. */
let fromChat = false;
/** Set once someone was asked whether to throw away what they typed. The next try closes the pop-up. */
let warned = false;
/** True where closing loses nothing, because what was typed is kept. */
let keeps = false;
let closeWarning = "";
const mayClose = () => {
  if (!touched || warned || keeps) return true;
  warned = true;
  const d = $("dialog"), y = d.scrollTop, at = document.activeElement;
  const ask = notice("warn leaving", el("strong", {}, closeWarning), el("div", { class: "row" }, el("button", { type: "button", onclick: () => { ask.remove(); warned = false; at?.focus?.({ preventScroll: true }); d.scrollTop = y; } }, "Keep editing"), el("button", { type: "button", class: "quiet", onclick: () => d.close() }, "Close without saving")));
  ask.setAttribute("role", "alert");
  d.querySelector(".dialog-head").after(ask);
  d.scrollTop = 0;
  ask.querySelector("button").focus();
  return false;
};
const tryClose = () => { if (mayClose()) $("dialog").close(); };
/** Every pop-up: head, content, and where there is one, a foot that stays in sight. `title` is text, or {title, size: "small" | "large", category}. */
const openDialog = (title, ...content) => {
  const d = $("dialog"), options = typeof title === "string" ? { title } : title;
  touched = Boolean(options.warn); warned = false; keeps = Boolean(options.keeps);
  closeWarning = options.warn || "Close without saving? Your changes will be lost.";
  hidePeek();
  if (d.contains(toastNode)) document.body.append(toastNode);
  d.className = `${options.size || ""} ${options.category ? `t-${typeOf(options.category)}` : ""}`.trim();
  const heading = el("h2", { id: "dialog-title", tabindex: "-1" }, options.title);
  d.replaceChildren(el("div", { class: "dialog-head" }, el("div", {}, options.category && typeTile(options.category), heading), el("button", { type: "button", class: "close", "aria-label": "Close", onclick: tryClose }, icon("close"))), ...(fromChat ? [el("p", {}, el("button", { type: "button", class: "quiet", onclick: () => askDialog() }, icon("left"), "Back to the conversation"))] : []), ...content.flat(2).filter(Boolean));
  if (!d.open) d.showModal();
  heading.focus();
  d.scrollTop = 0;
};
const field = (label, control, hint) => el("label", { class: "field" }, el("span", {}, label), hint && el("small", { class: "muted" }, hint), control);
const select = (options, value, props = {}) => {
  const s = el("select", props, options.map(([v, text]) => el("option", { value: v }, text)));
  s.value = value ?? "";
  return s;
};
/** Runs a form's action, keeps the button from being pressed twice, and shows errors in place. With `foot`, the button and its error stay in sight. */
const form = (fields, submitText, action, { foot = false, beside = [] } = {}) => {
  const error = el("p", { class: "error", role: "alert" });
  const button = el("button", { class: "primary" }, submitText);
  return el("form", { oninput: () => { error.textContent = ""; }, onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = "";
    button.disabled = true; button.classList.add("busy");
    try { await action(e.target); } catch (x) { error.textContent = x.message; } finally { button.disabled = false; button.classList.remove("busy"); }
  } }, fields, foot ? el("div", { class: "foot" }, error, button, beside) : [error, button]);
};
/** Text to keep, with a button that copies it. */
const copyBox = (text, input = null) => el("div", { class: "code" }, input || el("span", {}, text), el("button", { type: "button", onclick: async (e) => { try { await navigator.clipboard.writeText(text); e.target.closest("button").lastChild.textContent = "Copied"; } catch { toast("Select the text and copy it."); } } }, icon("copy"), "Copy"));
/** Dates in words under two date boxes, because the browser decides how the boxes show them. Also keeps the last day after the first. */
const readable = (start, end) => {
  const line = el("p", { class: "readable", "aria-live": "polite" });
  const draw = () => { const isWrong = start.value && end.value && end.value < start.value; end.setCustomValidity(isWrong ? "The last day must be on or after the first day" : ""); line.textContent = start.value && end.value && !isWrong ? `${range(start.value, end.value)}, ${plural(daysIn(start.value, end.value), "day")}` : isWrong ? "The last day is before the first day." : ""; line.classList.toggle("error", Boolean(isWrong)); };
  [start, end].forEach((x) => x.addEventListener("input", draw));
  draw();
  return Object.assign(line, { draw });
};

/* ---------- a campaign, wherever it is shown ---------- */
/** One line: type, name, dates and who. Used in every card, table, pop-up and answer. In a form, `open: null` keeps the name plain, so that a press on it cannot lose what was typed. */
const campaignLine = (c, { open = () => detailsDialog(c), extra = null, named = true, brief = false } = {}) => el("div", { class: `line ${c.status}` }, typeTile(c.category),
  el("div", {}, named && (open ? el("button", { type: "button", class: "link name", onclick: open }, c.name) : el("strong", { class: "name" }, c.name)), el("div", { class: "facts" }, brief ? c.category : [el("b", { class: "when" }, range(c.start, c.end)), el("span", { class: "source" }, marks(c), c.org)], extra)));
const whenText = (start, end = start) => { const n = daysIn(boot.today, start) - 1; return end < boot.today ? null : n <= 0 ? "Now" : n === 1 ? "Tomorrow" : `In ${n} days`; };
/** Only what is near gets a colour. */
const whenTag = (start, end) => { const text = whenText(start, end); return text && tag(start <= addDays(boot.today, 7) ? "when" : "later", text, "clock"); };
/** What needs a look: the same marks in the list, the cards and the preview. */
const flags = (c) => [c.answer?.state === "change" && tag("proposed", "Change asked", "alert"), hasClash(c) && typeTag("clash"), isJoint(c) && tag("joint", "Merged", "link")];
const campaignCard = (c, { first = false } = {}) => el(first ? "div" : "li", { class: `card opens t-${typeOf(c.category)} ${c.status}${first ? " next-up" : ""}` },
  campaignLine(c, { extra: el("span", {}, c.category) }),
  el("div", { class: "tags" }, flags(c), c.status !== "cancelled" && whenTag(c.start, c.end), statusTag(c.status)),
  ((where) => where && el("p", { class: "muted" }, where))([state.tab === "district" && c.districts.includes(state.district) ? c.districts.length > 1 && `Also in ${places(c.districts.filter((d) => d !== state.district))}` : places(c.districts)].filter(Boolean).join(" · ")),
  isLate(c) && notice("warn", `May run late: ${progressText(c.progress.find((p) => p.late))}.`),
  repliesOf(c).some((r) => !r.answer) && notice("warn", `${state.district ? districtName(state.district) : plural(new Set(repliesOf(c).filter((r) => !r.answer).map((r) => r.district)).size, "district")} said these dates will not work.`));
const cards = (list, wide = false) => el("ul", { class: `cards${wide ? " wide" : ""}` }, list);
/** Two campaigns on one line of time, with the days they share, or how far apart they are. */
const pairLine = (a, b, type) => {
  const from = a.start > b.start ? a.start : b.start, to = a.end < b.end ? a.end : b.end, shared = from <= to;
  return timeline([a, b].map((c) => ({ start: c.start, end: c.end, status: c.status, kind: c.mine ? "mine" : `t-${typeOf(c.category)}` })), shared && type, [el("span", {}, shortDay(a.start < b.start ? a.start : b.start)), el("strong", {}, shared ? `${plural(daysIn(from, to), "day")} shared` : `${plural(daysIn(to, from) - 1, "day")} apart`), el("span", {}, shortDay(a.end > b.end ? a.end : b.end))]);
};
/** `loses` is what closing would throw away, for example a campaign that is filled in but not saved. */
const signInDialog = (then, loses = null) => {
  const done = async (message) => { await refresh(); render(); if (then) then(); else $("dialog").close(); toast(message); };
  openDialog({ title: "Sign in or join", size: "large", warn: loses },
    el("p", {}, "Viewing needs no account. To add campaigns, your organisation needs an access code."),
    el("div", { class: "two panels" },
      form([el("h3", {}, icon("user"), "Sign in"), el("p", { class: "muted" }, "Your organisation already has a code."), field("Organisation", el("input", { name: "name", required: true, autocomplete: "organization" })), field("Access code", el("input", { name: "code", type: "password", required: true, autocomplete: "current-password" }))], "Sign in", async (f) => {
        await api("POST", "/api/login", { name: f.name.value, code: f.code.value });
        await done("Signed in");
      }),
      form([el("h3", {}, icon("plus"), "New here? Join in one step"), el("p", { class: "muted" }, "You get an access code straight away."), field("Organisation name", el("input", { name: "name", required: true, minlength: 2, maxlength: 80 }))], "Get an access code", async (f) => {
        const { code, org } = await api("POST", "/api/join", { name: f.name.value });
        await refresh(); render();
        // Shown only once, so a stray click must not lose it
        openDialog({ title: `Welcome, ${org.name}`, size: "small", warn: "Close without saving the code? It is shown only once." }, el("p", {}, "Save this access code. It is shown only once, and your colleagues need it to sign in."), copyBox(code),
          el("div", { class: "foot" }, el("button", { class: "primary", onclick: () => (boot.emailEnabled ? contactDialog(then) : then ? then() : $("dialog").close()) }, "I have saved it")));
      })));
};
/** Where an organisation hears that its campaigns overlap another, without having to look. */
const contactDialog = (then) => {
  const { contact, name } = boot.org;
  const finish = () => (then ? then() : $("dialog").close());
  const save = async (email) => { await api("POST", "/api/contact", { email }); await refresh(); render(); };
  openDialog({ title: then ? "Get told about overlaps" : `Alert email for ${name}`, size: "small" },
    el("p", {}, "We email this address when one of your campaigns overlaps another, or when someone records a decision about it."),
    contact && notice(contact.confirmed ? "good" : "info", contact.confirmed ? `Alerts go to ${contact.email}.` : `Waiting for ${contact.email} to confirm. Check that inbox.`),
    boot.emailEnabled ? form([field("Contact email", el("input", { name: "email", type: "email", required: true, autocomplete: "email", value: contact?.email }), "Organisations whose campaigns overlap yours see this address in their alert, so they can contact you.")], contact ? "Change address" : "Send me alerts", async (f) => {
      await save(f.email.value);
      finish();
      toast("Check that inbox and confirm. Alerts start after that.");
    }) : el("p", { class: "muted" }, "Email is not set up on this server."),
    el("div", { class: "row" }, contact && el("button", { onclick: async () => { try { await save(""); finish(); toast("Address removed"); } catch (e) { toast(e.message); } } }, "Remove address"), then && el("button", { onclick: finish }, "Skip for now")));
};
/** Initials stand in for a logo, for example CT for Child Health Trust. */
const avatar = (name) => { const words = name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)); return el("i", { class: "avatar", "aria-hidden": "true" }, [words[0], words.length > 1 && words.at(-1)].filter(Boolean).map((w) => [...w][0].toUpperCase()).join("") || "?"); };
/** A partner's own sheet. The calendar reads it every day, so nothing is entered twice. */
const sheetSetting = () => {
  const { sheet } = boot.org;
  const act = (action, message) => async (e) => { e.target.disabled = true; try { await api("POST", "/api/sheet", { action }); await refresh(); render(); profileDialog(); toast(message()); } catch (x) { e.target.disabled = false; toast(x.message); } };
  if (!sheet) return el("div", { class: "setting" }, el("div", {}, el("strong", {}, "Your sheet"), el("div", { class: "muted" }, "Keep planning in your own sheet. We read it every day.")), el("button", { type: "button", onclick: sheetDialog }, "Link a sheet"));
  return el("div", { class: "setting tall" }, el("div", {}, el("strong", {}, "Your sheet"), el("div", { class: "muted" }, "Read every day. Last read ", new Date(sheet.checked).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }), ". ", el("a", { href: sheet.url, target: "_blank", rel: "noopener noreferrer" }, "Open the sheet")), notice(sheet.state === "ok" ? "good" : "warn", sheet.note)),
    el("div", { class: "row" }, sheet.state === "held" && el("button", { type: "button", class: "primary", onclick: act("publish", () => boot.org.sheet?.note || "Published") }, "Publish the changes"), el("button", { type: "button", onclick: act("read", () => boot.org.sheet?.note || "Read") }, "Read it now"), el("button", { type: "button", onclick: sheetDialog }, "Change the link"), el("button", { type: "button", class: "quiet", onclick: act("remove", () => "Unlinked. Your campaigns stay in the calendar.") }, "Unlink")));
};
const sheetDialog = () => {
  const found = el("div", { "aria-live": "polite" });
  const input = el("input", { name: "url", type: "url", required: true, maxlength: 1000, placeholder: "https://docs.google.com/spreadsheets/…", value: boot.org.sheet?.url, oninput: () => found.replaceChildren() });
  openDialog("Link your own sheet",
    el("p", {}, "Keep planning in your sheet. We read it every day and publish what changed, so you enter nothing twice."),
    el("ul", {}, el("li", {}, "Use the columns of our template: name, category, districts, start date and end date. ", el("a", { href: "/api/template.csv" }, "Download the template")), el("li", {}, "Anyone with the link must be able to view the sheet, so keep only the plan in it. Nobody else sees the link here."), el("li", {}, "If many campaigns change at once, we ask you before publishing.")),
    form([field("Link to the sheet", input, "Google Sheets, or a link to an Excel or CSV file")], "Look at the sheet", async (f) => {
      const url = f.url.value, r = await api("POST", "/api/sheet", { url }), good = r.rows.filter((x) => !x.errors.length), count = (type) => good.filter((x) => x.overlaps.some((o) => o.type === type)).length;
      const publish = el("button", { type: "button", class: "primary", disabled: !good.length, onclick: async () => {
        publish.disabled = true;
        try { await api("POST", "/api/sheet", { action: "link", url }); await refresh(); $("dialog").close(); render(); toast(`${boot.org.sheet?.note || "Published."} We read the sheet again every day.`); } catch (x) { publish.disabled = false; toast(x.message); }
      } }, `Publish ${plural(good.length, "campaign")} and read it daily`);
      found.replaceChildren(section("In your sheet"), el("div", { class: "stats" }, stat({ n: r.rows.length, label: r.rows.length === 1 ? "campaign" : "campaigns", name: "calendar" }), ...[["clash", "with a clash", "alert"], ["combine", "could be combined", "link"]].filter(([type]) => count(type)).map(([type, label, name]) => stat({ n: count(type), label, name, kind: type })), ...(good.length < r.rows.length ? [stat({ n: r.rows.length - good.length, label: "cannot be read", name: "alert", kind: "act" })] : [])),
        cards(r.rows.map((x) => el("li", { class: `card${x.over ? " off" : ""}` }, el("div", { class: "line" }, typeTile(x.entry.category, "small"), el("div", {}, el("strong", {}, x.entry.name || "No name"), el("div", { class: "muted" }, [x.entry.start && x.entry.end && range(x.entry.start, x.entry.end), x.entry.districts.length && places(x.entry.districts), x.over && "already over"].filter(Boolean).join(" · ")))),
          x.errors.map((m) => notice("bad", `Row ${x.line}: ${m}`)), x.overlaps.slice(0, 3).map((o) => el("p", {}, typeTag(o.type), ` ${o.other.name} (${o.other.org}), ${range(o.other.start, o.other.end)}`))))),
        el("div", { class: "row" }, publish));
      found.scrollIntoView({ block: "start" });
    }), found);
};
/** What the organisation has here, what waits for it, and its settings. */
const profileDialog = () => {
  const { org } = boot, coordinator = org.role === "coordinator";
  const own = campaigns.filter((c) => c.orgId === org.id && c.status !== "cancelled").length;
  const toDecide = overlaps.filter((o) => o.open && o.end >= boot.today && (coordinator || [o.a, o.b].some((id) => byId(id)?.orgId === org.id))).length;
  const toAnswer = rounds.filter((r) => isActive(r) && r.members.some((m) => m.answer !== "no" && (m.answer === "waiting" || m.look) && actsFor(byId(m.campaign)))).length;
  const none = Object.fromEntries(FILTERS.map((k) => [k, ""]));
  const tile = (n, label, view, look, at) => stat({ n, label, ...look, onclick: () => { $("dialog").close(); visit({ ...none, kind: "", meet: false, ...view }); if (at) $(at)?.scrollIntoView({ block: "start" }); } });
  const plans = campaigns.filter((c) => (coordinator ? c.answer?.state === "waiting" && c.orgId !== org.id : c.answer?.state === "change" && c.orgId === org.id)).length;
  const { contact } = org;
  openDialog("Your organisation",
    el("div", { class: "profile" }, avatar(org.name), el("div", {}, el("h3", {}, org.name), el("span", { class: "muted" }, coordinator ? "Coordinator: can decide any overlap and answers for HCM campaigns" : "Partner organisation"))),
    el("div", { class: "stats" }, tile(own, own === 1 ? "campaign" : "campaigns", { tab: "calendar", org: org.name }, { name: "calendar" }), tile(toDecide, `${toDecide === 1 ? "overlap" : "overlaps"} to decide`, { tab: "overlaps", org: coordinator ? "" : org.name }, { name: "overlap", kind: toDecide ? "act" : "" }), tile(toAnswer, `joint ${toAnswer === 1 ? "round" : "rounds"} to answer`, { tab: "overlaps", org: coordinator ? "" : org.name }, { name: "link", kind: toAnswer ? "act" : "" }, "pending"),
      (coordinator || plans > 0) && tile(plans, coordinator ? `${plans === 1 ? "plan" : "plans"} to answer` : `${plans === 1 ? "plan" : "plans"} to change`, { tab: "overlaps", org: coordinator ? "" : org.name }, { name: "calendar", kind: plans ? "act" : "" }, "plans")),
    coordinator && el("div", { class: "setting" }, el("div", {}, el("strong", {}, "Calendar report"), el("div", { class: "muted" }, "Partners taking part, plans kept up to date and overlaps settled in time.")), el("button", { type: "button", onclick: () => { $("dialog").close(); visit({ tab: "impact" }); } }, "Open")),
    !coordinator && sheetSetting(),
    !coordinator && el("div", { class: "setting" }, el("div", {}, el("strong", {}, "In your own calendar"), el("div", { class: "muted" }, "Your campaigns, and the ones near them.")), el("button", { type: "button", onclick: () => shareDialog(org.name) }, "Follow")),
    el("div", { class: "setting" }, el("div", {}, el("strong", {}, "Alert email"), el("div", { class: "muted" }, contact ? (contact.confirmed ? contact.email : `${contact.email}, waiting to be confirmed`) : boot.emailEnabled ? "Not set. Add one to hear about overlaps." : "Email is not set up on this server.")),
      (boot.emailEnabled || contact) && el("button", { type: "button", onclick: () => contactDialog() }, contact ? "Change" : "Add email")),
    el("div", { class: "setting" }, el("div", {}, el("strong", {}, "Sign out"), el("div", { class: "muted" }, "You need your access code to sign in again.")),
      el("button", { type: "button", onclick: async () => { try { await api("POST", "/api/logout", {}); await refresh(); $("dialog").close(); render(); toast("Signed out"); } catch (e) { toast(e.message); } } }, "Sign out")));
};
const needOrg = (action) => (boot.org ? action() : signInDialog(action));

/** Choosing districts: what is chosen as chips, a search, and boxes to tick. */
const districtPicker = (chosen, changed) => {
  const search = el("input", { type: "search", placeholder: "Find a district", "aria-label": "Find a district" });
  const boxes = boot.districts.map((d) => el("label", { class: "tick" }, el("input", { type: "checkbox", name: "districts", value: d.code, checked: chosen.includes(d.code) }), d.name));
  const chips = el("div", { class: "chips" }), none = el("p", { class: "muted", hidden: true }, "No district found."), count = el("span", { class: "count" });
  const inputs = boxes.map((b) => b.firstChild), ticked = () => inputs.filter((x) => x.checked), SHOWN = 6;
  const draw = () => {
    const on = ticked();
    count.textContent = `${on.length} chosen`;
    chips.replaceChildren(...on.slice(0, SHOWN).map((x) => el("span", { class: "chip" }, districtName(x.value), el("button", { type: "button", "aria-label": `Remove ${districtName(x.value)}`, onclick: () => { x.checked = false; draw(); changed(); search.focus(); } }, icon("close")))), on.length > SHOWN ? el("span", { class: "muted" }, `and ${on.length - SHOWN} more`) : "");
  };
  const setAll = (list, on) => () => { list().forEach((x) => { x.checked = on; }); draw(); changed(); };
  search.addEventListener("input", (e) => { e.stopPropagation(); const words = search.value.trim().toLowerCase(); boxes.forEach((b) => { b.hidden = !b.textContent.toLowerCase().includes(words); }); none.hidden = boxes.some((b) => !b.hidden); });
  search.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });
  const node = el("fieldset", { class: "picker" }, el("legend", {}, "Districts ", count), chips, search, el("div", { class: "ticks" }, boxes, none),
    el("div", { class: "row" }, el("button", { type: "button", class: "quiet", onclick: setAll(() => boxes.filter((b) => !b.hidden).map((b) => b.firstChild), true) }, "Select all shown"), el("button", { type: "button", class: "quiet", onclick: setAll(ticked, false) }, "Clear")));
  node.addEventListener("change", draw);
  draw();
  return node;
};
/** Campaigns just saved here. They glow for a moment, so that people see where they landed. */
const landed = new Set();
const showLanded = (test) => { campaigns.filter(test).forEach((c) => landed.add(c.id)); setTimeout(() => landed.clear(), 4000); };
const showNew = () => document.querySelector("#view .new")?.scrollIntoView({ block: "center" });

const campaignDialog = (existing = null, preset = {}) => {
  const c = existing ? { ...existing, ...preset } : { status: "planned", start: addDays(boot.today, 30), end: addDays(boot.today, 34), districts: state.district ? [state.district] : [], ...preset };
  const result = el("div", { class: "check", "aria-live": "polite" });
  const statusHelp = el("span", { "aria-live": "polite" }, STATUS_HELP[c.status]);
  const read = (f) => ({ name: f.name.value, category: f.category.value, start: f.start.value, end: f.end.value, status: f.status.value, source: f.source.value, microplan: f.microplan.value, districts: [...f.querySelectorAll("[name=districts]:checked")].map((x) => x.value) });

  const start = el("input", { name: "start", type: "date", value: c.start, required: true }), end = el("input", { name: "end", type: "date", value: c.end, required: true }), dates = readable(start, end);
  const useDates = (to) => { touched = true; start.value = to.start; end.value = to.end; dates.draw(); check(); };
  /** A chance to combine should bring campaigns together, not only offer dates that move them apart. */
  const joinDates = (o, input) => o.type === "combine" && o.other.start > boot.today && (o.other.start !== input.start || o.other.end !== input.end)
    && el("button", { type: "button", class: "move", onclick: () => useDates(o.other) }, `Join these dates: ${range(o.other.start, o.other.end)}`);
  const say = (look, ...content) => { result.className = `check ${look}`; result.replaceChildren(...content.flat().filter(Boolean)); };
  const SHOWN = 5;
  let checkNumber = 0, timer;
  const check = async () => {
    const mine = ++checkNumber, input = read(node);
    if (!input.districts.length || !input.start || !input.end) return say("", notice("info", "Choose districts and dates to see what else is planned."));
    if (input.end < input.start) return say("", notice("info", "Choose a last day after the first day to see what else is planned."));
    let answer;
    try { answer = await api("POST", "/api/check", { ...input, id: existing?.id }); } catch {
      // "No overlap" would be a guess here, so it says that it does not know
      if (mine === checkNumber) say("", notice("warn", "Could not check for overlaps. ", el("button", { type: "button", onclick: check }, "Try again")));
      return;
    }
    if (mine !== checkNumber) return; // a newer answer is on its way
    const { overlaps: found, suggestion } = answer, known = Boolean(input.category.trim());
    if (!found.length) return say("good", notice("good", el("strong", {}, "No overlap on these dates"), el("p", {}, `Nothing else within ${boot.windowDays} days in ${input.districts.length === 1 ? districtName(input.districts[0]) : "these districts"}.`)));
    say(!known ? "" : found.some((o) => o.type === "clash") ? "bad" : "good",
      el("strong", {}, `${plural(found.length, "campaign")} within ${boot.windowDays} days in these districts`),
      !known && el("p", { class: "muted" }, "Choose a category to see which are clashes and which are chances to combine."),
      suggestion && el("button", { type: "button", class: "move free", onclick: () => useDates(suggestion) }, icon("calendar"), `Avoid overlaps: use ${range(suggestion.start, suggestion.end)}`),
      el("ul", {}, found.slice(0, SHOWN).map((o) => el("li", {}, known ? typeTag(o.type) : tag("", "Overlap", "overlap"), el("p", {}, el("strong", {}, o.other.name), ` (${o.other.org}), ${range(o.other.start, o.other.end)}`),
        pairLine({ ...input, category: "", mine: true }, o.other, known ? o.type : "settled"), known && el("p", { class: "muted" }, o.reason), known && joinDates(o, input)))),
      found.length > SHOWN && el("p", { class: "muted" }, `And ${found.length - SHOWN} more.`));
  };
  const guest = !boot.org;
  const node = form([guest && el("p", {}, "See what else is planned on your dates. You need no account to check."), el("div", { class: "compose" },
    el("div", {},
      field("Campaign name", el("input", { name: "name", value: c.name, required: true, maxlength: 120 })),
      field("Category", el("input", { name: "category", value: c.category, required: true, list: "categories", maxlength: 80 }), "Pick one or type your own"),
      el("datalist", { id: "categories" }, boot.categories.map((x) => el("option", { value: x }))),
      el("div", { class: "two" }, field("Start date", start), field("End date", end)), dates,
      districtPicker(c.districts, () => { touched = true; check(); })),
    el("div", { class: "side" }, result),
    el("div", {},
      field("Status", select(boot.statuses.filter((s) => c.id || s !== "cancelled").map((s) => [s, s === "cancelled" ? "Cancelled (tells followers)" : capital(s)]), c.status, { name: "status", onchange: (e) => { statusHelp.textContent = STATUS_HELP[e.target.value]; } }), statusHelp),
      field("Planned in (tool)", el("input", { name: "source", value: c.source || "Manual entry", maxlength: 60 }), "For example DHIS2 or a spreadsheet"),
      field("Microplan link (optional)", el("input", { name: "microplan", type: "url", value: c.microplan, maxlength: 500, placeholder: "https://" }), "Only you, the organisations you merged with and coordinators see it. We save the link, never the file."),
      existing && roundsOf(c).length > 0 && notice("info", "This campaign is merged or in a joint round. If you move it far away, it becomes separate again and the others are told.")))],
  existing ? "Save changes" : guest ? "Join and add it" : "Add campaign", async (f) => {
    if (!boot.org) { const draft = read(f); return signInDialog(() => campaignDialog(null, draft), "Close without saving? Your campaign will be lost."); }
    const saved = await api(existing ? "PUT" : "POST", `/api/campaigns${existing ? `/${existing.id}` : ""}`, read(f));
    const before = new Set(campaigns.map((x) => x.id));
    await refresh();
    if (saved.result !== "unchanged") showLanded((x) => (existing ? x.id === existing.id : !before.has(x.id)));
    $("dialog").close();
    go({ month: f.start.value.slice(0, 7) });
    showNew();
    toast(saved.result === "unchanged" ? "Nothing had changed" : existing ? "Changes saved" : "Campaign added. Everyone can see it now.");
  }, { foot: true, beside: guest ? [el("span", { class: "muted" }, "You sign in or join next. What you filled in is kept.")] : [] });
  node.addEventListener("input", (e) => { if (e.target.type !== "search") { clearTimeout(timer); timer = setTimeout(check, 250); } });
  openDialog({ title: existing ? "Edit campaign" : "Add a campaign", size: "large" }, node);
  check();
  // A new campaign starts with its name. On a touch screen the keyboard would cover the form
  if (!existing && canHover.matches) node.name.focus();
};
/* ---------- import: a pasted plan, any file, or our template ---------- */
/** The plan being checked. It outlives the pop-up, so signing in or closing it by mistake loses nothing. */
let plan = null;
const fileText = (file) => new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result).split(",")[1] ?? ""); r.onerror = () => fail(new Error("This file could not be opened")); r.readAsDataURL(file); });
const MAX_FILE_MB = 4;
const importDialog = () => {
  if (plan) return reviewDialog();
  const kinds = boot.planEnabled ? ".xlsx,.docx,.pdf,.csv,.txt" : ".xlsx,.csv";
  const area = el("textarea", { name: "text", rows: 6, maxlength: 60000, placeholder: "For example: Vitamin A in Bellary 11-15 March, deworming the week after." });
  const status = el("div", { "aria-live": "polite" });
  let file = null, busy = false;
  const read = el("button", { class: "primary", onclick: async () => {
    if (busy) return;
    if (!file && !area.value.trim()) { status.replaceChildren(notice("bad", boot.planEnabled ? "Paste your plan, or choose a file." : "Choose a file.")); return; }
    busy = true; read.disabled = true; keeps = true;
    status.replaceChildren(notice("info", el("span", { class: "reading" }, "Reading your plan…")));
    const mine = status;
    try {
      const r = await api("POST", "/api/import/read", file ? { file: await fileText(file) } : { text: area.value });
      if (!r.rows.length) throw new Error("No campaigns were found. Check that the plan names places and dates.");
      plan = { by: r.by, more: r.more, rows: r.rows.map((x) => ({ ...x, on: !x.over })) };
      if (mine.isConnected && $("dialog").open) reviewDialog();
      else toast("Your plan is ready to check. Open Import.");
    } catch (e) { if (mine.isConnected) keeps = false; status.replaceChildren(notice("bad", e.message)); } finally { busy = false; read.disabled = false; }
  } }, "Read my plan");
  const chosen = el("span", { class: "muted" }, "or drop it here");
  const clear = el("button", { type: "button", class: "link", hidden: true, onclick: () => take(null) }, "Remove");
  const input = el("input", { type: "file", accept: kinds, onchange: () => input.files[0] && take(input.files[0]) });
  const take = (f) => {
    status.replaceChildren();
    if (f && f.size > MAX_FILE_MB * 1024 * 1024) { status.replaceChildren(notice("bad", `Choose a file under ${MAX_FILE_MB} MB.`)); f = null; }
    file = f; input.value = "";
    chosen.textContent = f ? f.name : "or drop it here"; clear.hidden = !f; area.disabled = Boolean(f);
    touched = Boolean(f) || Boolean(area.value);
    if (f) read.focus();
  };
  const drop = el("div", { class: "drop" }, icon("file"), el("label", { class: "button" }, input, "Choose a file"), chosen, clear);
  const box = el("div", { class: "plan" }, boot.planEnabled && field("Your plan", area), drop);
  ["dragover", "dragleave", "drop"].forEach((type) => box.addEventListener(type, (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    box.classList.toggle("over", type === "dragover");
    if (type === "drop" && e.dataTransfer.files[0]) take(e.dataTransfer.files[0]);
  }));
  openDialog("Add your campaigns from a plan",
    el("p", {}, boot.planEnabled ? "Paste an email or a plan, or choose a file: Excel, Word, PDF or CSV. You check every campaign before it is published." : "Choose an Excel or CSV file made from our template. You check every campaign before it is published."),
    box, el("p", { class: "muted" }, "Is your plan a sheet that you keep up to date? ", el("button", { type: "button", class: "link", onclick: () => needOrg(sheetDialog) }, "Link it once"), ", and we read it every day."), status, el("div", { class: "foot" }, read, el("a", { class: "button quiet", href: "/api/template.csv" }, icon("download"), "Download our template")));
};

const fieldLabel = { start: "start date", end: "end date", districts: "districts" };
/** Every campaign found, to correct and publish. Rows keep their own controls, so checking again never interrupts typing. */
const reviewDialog = () => {
  const mine = plan, head = el("div", { "aria-live": "polite" }), problem = el("p", { class: "error", role: "alert" });
  const publish = el("button", { class: "primary" });
  let number = 0, timer;
  const send = () => mine.rows.map((r) => ({ ...r.entry, line: r.line, districts: [...r.entry.districts, ...r.unknown], asNew: r.asNew, skip: !r.on, quote: r.quote, organiser: r.organiser, worked: r.worked }));
  const check = async () => {
    const turn = ++number;
    publish.disabled = true;
    try {
      const r = await api("POST", "/api/import", { rows: send() });
      if (turn !== number) return;
      r.rows.forEach((x, i) => Object.assign(mine.rows[i], { errors: x.errors, over: x.over, action: x.action, was: x.was, overlaps: x.overlaps }));
      problem.textContent = "";
    } catch (e) { if (turn === number) problem.textContent = e.message; }
    if (turn === number) draw();
  };
  const later = () => { clearTimeout(timer); publish.disabled = true; timer = setTimeout(check, 300); };
  const ready = () => mine.rows.filter((r) => r.on && !r.errors.length);

  const found = mine.rows.map((r) => {
    const e = r.entry, state = el("div", { class: "cards", "aria-live": "polite" }), title = el("strong", {}), line = el("div", { class: "muted" }), tile = el("span", {});
    const set = (key) => (ev) => { e[key] = ev.target.value; r.worked = r.worked.filter((w) => w !== key); paint(); later(); };
    const chips = el("div", { class: "chips" });
    const drawChips = () => chips.replaceChildren(
      ...e.districts.map((d) => el("span", { class: "chip" }, districtName(d), el("button", { type: "button", "aria-label": `Remove ${districtName(d)}`, onclick: () => { e.districts = e.districts.filter((x) => x !== d); changed(); } }, icon("close")))),
      ...r.unknown.map((d) => el("span", { class: "chip bad" }, `${d}?`, el("button", { type: "button", "aria-label": `Remove ${d}`, onclick: () => { r.unknown = r.unknown.filter((x) => x !== d); changed(); } }, icon("close")))));
    const changed = () => { r.worked = r.worked.filter((w) => w !== "districts"); drawChips(); paint(); later(); };
    const add = select([["", "Add a district"], ...boot.districts.map((d) => [d.code, d.name])], "", { "aria-label": "Add a district", onchange: () => { if (add.value && !e.districts.includes(add.value)) { e.districts = [...e.districts, add.value]; r.unknown = r.unknown.slice(1); changed(); } add.value = ""; } });
    const tick = el("input", { type: "checkbox", checked: r.on, "aria-label": `Include ${e.name}`, onchange: () => { r.on = tick.checked; paint(); later(); } });
    const edit = el("details", { open: r.errors.length > 0 && r.on }, el("summary", {}, "Edit"),
      field("Campaign name", el("input", { value: e.name, maxlength: 120, oninput: set("name") })),
      field("Category", el("input", { value: e.category, maxlength: 80, list: "plan-categories", oninput: set("category") })),
      el("div", { class: "two" }, field("Start date", el("input", { type: "date", value: e.start, oninput: set("start") })), field("End date", el("input", { type: "date", value: e.end, oninput: set("end") }))),
      el("div", { class: "field" }, el("span", {}, "Districts"), chips, add),
      field("Status", select(boot.statuses.map((s) => [s, capital(s)]), e.status, { onchange: set("status") })));
    const paint = () => {
      title.textContent = e.name || "No name yet";
      tile.replaceChildren(typeTile(e.category, "small"));
      line.textContent = [e.category || "type?", e.start && e.end ? range(e.start, e.end) : e.start ? `from ${date(e.start)}, end date?` : "dates?", e.districts.length || r.unknown.length ? [e.districts.length && places(e.districts), ...r.unknown.map((d) => `${d}?`)].filter(Boolean).join(", ") : "district?"].join(" · ");
      card.classList.toggle("off", !r.on);
      const worked = r.worked.filter((w) => fieldLabel[w]);
      const moved = r.was && (r.was.start !== e.start || r.was.end !== e.end);
      state.replaceChildren(...[
        r.on && r.errors.map((x) => notice("bad", x)),
        r.over && el("p", { class: "muted" }, "Already over."),
        r.on && r.organiser && r.organiser.toLowerCase() !== boot.org?.name.toLowerCase() && el("p", { class: "muted" }, `The plan says ${r.organiser} runs this. Untick it if it is not yours.`),
        r.on && worked.length > 0 && notice("warn", `Please check the ${new Intl.ListFormat("en").format(worked.map((w) => fieldLabel[w]))}: worked out from the plan.`),
        r.on && r.action === "update" && notice("info", moved ? `Updates your campaign. It was ${range(r.was.start, r.was.end)}. ` : "Updates your campaign. ", !e.reference && el("button", { type: "button", class: "link", onclick: () => { r.asNew = true; check(); } }, "It is a new one instead")),
        r.on && r.asNew && notice("info", "Will be added as a new campaign. ", el("button", { type: "button", class: "link", onclick: () => { r.asNew = false; check(); } }, "Undo")),
        r.on && r.action === "same" && el("p", { class: "muted" }, "Already in the calendar. Publishing says it is still correct."),
        r.on && r.overlaps.slice(0, 3).map((o) => el("p", {}, typeTag(o.type), ` ${o.other.name} (${o.other.org}), ${range(o.other.start, o.other.end)}. ${o.reason}`)),
        r.on && r.overlaps.length > 3 && el("p", { class: "muted" }, `And ${r.overlaps.length - 3} more.`),
        r.on && !r.errors.length && !r.over && !r.overlaps.length && e.status !== "cancelled" && !["same", "hcm"].includes(r.action) && notice("good", "No overlap on these dates"),
      ].flat().filter(Boolean));
    };
    const card = el("li", { class: "card" }, el("label", { class: "tick" }, tick, tile, title), line, state, r.quote && el("p", { class: "quote" }, `“${r.quote}”`), edit);
    drawChips();
    return { card, paint };
  });

  const draw = () => {
    found.forEach((c) => c.paint());
    const on = mine.rows.filter((r) => r.on), count = (test) => on.filter(test).length;
    const clash = count((r) => r.overlaps.some((o) => o.type === "clash")), combine = count((r) => r.overlaps.some((o) => o.type === "combine")), ask = count((r) => r.errors.length);
    head.replaceChildren(el("div", { class: "stats" }, stat({ n: mine.rows.length, label: `${mine.rows.length === 1 ? "campaign" : "campaigns"} found`, name: "calendar" }), clash > 0 && stat({ n: clash, label: clash === 1 ? "clashes with another campaign" : "clash with another campaign", name: "alert", kind: "clash" }), combine > 0 && stat({ n: combine, label: "could be combined", name: "link", kind: "combine" }), ask > 0 && stat({ n: ask, label: `${ask === 1 ? "needs" : "need"} your answer`, name: "chat", kind: "act" })),
      mine.more ? notice("warn", "The plan has more campaigns than can be read at once. Publish these, then send the rest.") : "");
    const n = ready().length;
    publish.textContent = n ? `Publish ${plural(n, "campaign")}` : "Nothing to publish yet";
    publish.disabled = !n;
  };
  const save = async () => {
    publish.disabled = true;
    const chosen = ready();
    try {
      const r = await api("POST", "/api/import", { rows: send().filter((_, i) => chosen.includes(mine.rows[i])), save: true });
      const left = mine.rows.filter((x) => x.on && !chosen.includes(x));
      plan = left.length ? { ...mine, rows: left, more: false } : null;
      const before = new Map(campaigns.map((c) => [c.id, c.updated]));
      await refresh();
      if (r.created || r.updated) showLanded((c) => before.get(c.id) !== c.updated);
      const first = chosen.map((x) => x.entry.start).sort().find((d) => d >= boot.today) || chosen[0].entry.start;
      $("dialog").close();
      go({ month: first.slice(0, 7) });
      showNew();
      toast([r.created && `${r.created} added`, r.updated && `${r.updated} updated`, r.unchanged && `${r.unchanged} unchanged`].filter(Boolean).join(", ") + (left.length ? `. ${left.length} still ${left.length === 1 ? "needs" : "need"} your answer: open Import.` : ". Everyone can see your plan now."));
    } catch (e) { problem.textContent = e.message; publish.disabled = false; }
  };
  // After signing in, some rows may turn out to be campaigns the organisation already has, so they are shown once more
  publish.addEventListener("click", () => (boot.org ? save() : signInDialog(reviewDialog)));
  openDialog({ title: "Check your campaigns", keeps: true }, head, el("datalist", { id: "plan-categories" }, boot.categories.map((x) => el("option", { value: x }))), cards(found.map((c) => c.card)),
    el("div", { class: "foot" }, problem, publish, el("button", { onclick: () => { plan = null; importDialog(); } }, "Start again"), !boot.org && el("span", { class: "muted" }, "You sign in or join when you publish. It takes one step.")));
  touched = true;
  draw();
  check();
};

const feedUrl = (org) => { const p = new URLSearchParams(); if (org) p.set("org", org); else if (state.district) p.set("district", state.district); if (state.category && !org) p.set("category", state.category); return `${boot.publicUrl}/calendar.ics${p.size ? `?${p}` : ""}`; };
/** With `org`, that organisation's campaigns and those near them. */
const shareDialog = (org = null) => {
  const url = feedUrl(org);
  const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(url);
  const what = org ? "Your campaigns, and those near them," : state.district ? `Campaigns and overlaps in ${districtName(state.district)}` : "All campaigns";
  const choose = org || state.district ? "" : " Choose a district first to follow only that one, with its overlaps.";
  // Other people's calendar apps cannot reach a server that runs only on this computer
  openDialog({ title: org ? "Follow your campaigns" : "Follow without logging in", size: boot.emailEnabled ? "large" : "" }, el("div", { class: boot.emailEnabled ? "two panels" : "panels" },
    el("section", {}, el("h3", {}, icon("calendar"), "In your own calendar"),
      ...(local ? [
        el("p", {}, `${what.replace(/,$/, "")}, as a file for your own calendar. It is a copy of today's plan.${choose}`),
        el("p", { class: "muted" }, "Download the file again to get the latest dates."),
        el("a", { class: "button", href: "/calendar.ics" + new URL(url).search }, icon("download"), "Download calendar file"),
      ] : [
        el("p", {}, `${what} appear in your own calendar and stay up to date.${choose}`),
        el("div", { class: "row" }, el("a", { class: "button", href: url.replace(/^https?:/, "webcal:") }, "Open in Outlook or Apple Calendar"), el("a", { class: "button", href: url }, icon("download"), "Download a copy")),
        el("p", {}, el("strong", {}, "Google Calendar: "), "Other calendars, From URL, then paste this address."), copyBox(url, el("input", { readonly: true, value: url, "aria-label": "Feed address", onfocus: (e) => e.target.select() })),
        el("p", { class: "muted" }, "Your calendar app decides how often it checks for changes. This can take a day."),
      ])),
    boot.emailEnabled ? form([el("h3", {}, icon("bell"), "By email"), el("p", { class: "muted" }, "We write when something changes in the district you choose."), field("Email", el("input", { name: "email", type: "email", required: true, autocomplete: "email" })), field("District", select([["", "Choose a district"], ...boot.districts.map((d) => [d.code, d.name])], state.district, { name: "district", required: true }))], "Send me alerts", async (f) => {
      await api("POST", "/api/subscriptions", { email: f.email.value, district: f.district.value });
      f.replaceChildren(el("h3", {}, icon("bell"), "By email"), notice("good", "Check your inbox and confirm. Alerts start after that."));
      touched = false;
    }) : el("p", { class: "muted" }, "Email alerts are not set up on this server.")));
};
/** Whether anything about a campaign is still undecided, for whoever answers about it. */
const openNote = (c) => {
  const undecided = overlapsOf(c).filter((o) => (o.open || o.waiting) && o.end >= boot.today).length;
  return notice(undecided ? "warn" : "good", undecided ? `${plural(undecided, "overlap")} still open. Settle ${undecided === 1 ? "it" : "them"} first if the dates may change.` : "No overlap is still open.");
};
/** The same two ways to answer everywhere: one button for yes, and a no that needs a reason. */
const sayNoForm = (label, placeholder, act, send = "Send") => { const reason = el("input", { name: "reason", required: true, maxlength: 300, "aria-label": placeholder, placeholder }); return el("details", {}, el("summary", {}, label), form([reason], send, () => act(reason.value))); };
const answerPlan = async (c, answer, reason = "") => {
  await api("POST", `/api/campaigns/${c.id}/answer`, { answer, reason, start: c.start, end: c.end });
  await refresh(); $("dialog").close(); render(); toast(answer === "accepted" ? `${c.name} is accepted. ${c.org} can see it.` : `Sent. ${c.org} can see what to change.`);
};
/** A partner's plan, for a coordinator to accept or send back. */
const planCard = (c) => el("li", { class: "card partner" },
  el("div", { class: "card-head" }, tag("when", c.answer.again ? "Changed since the last answer" : c.answer.state === "waiting" ? "Waiting for an answer" : "Answered", "clock"), whenTag(c.start, c.end)),
  campaignLine(c, { extra: el("span", {}, `${c.category} · ${places(c.districts)}`) }), openNote(c),
  actions(el("button", { class: "primary", onclick: async (e) => { e.target.disabled = true; try { await answerPlan(c, "accepted"); } catch (x) { e.target.disabled = false; toast(x.message); } } }, icon("check"), "Accept this plan")),
  sayNoForm("Ask for a change", "What should change, and why", (reason) => answerPlan(c, "change", reason)));
/** What a coordinator said about a plan. Everyone sees that it was accepted. */
const answerPanel = (c) => {
  if (!c.answer) return null;
  const { state: answer, by, at, reason } = c.answer, own = boot.org?.id === c.orgId, day = at && date(new Date(at).toISOString().slice(0, 10));
  const said = answer === "accepted" ? notice("good", `Accepted by ${by}, ${day}.`) : answer === "change" ? notice("warn", el("strong", {}, `${by} asks for a change`), el("p", {}, `“${reason}”`), own && el("p", {}, "Use Edit to change the plan. It then goes back for an answer.")) : own && notice("info", c.answer.again ? "You changed this plan since the last answer. A coordinator will look at it again." : "Waiting for a coordinator to answer this plan.");
  return [said, boot.org?.role === "coordinator" && !own && (answer === "waiting" ? [section("Your answer"), cards([planCard(c)])] : el("details", {}, el("summary", {}, "Change the answer"), cards([planCard(c)])))];
};

const detailsDialog = (c) => {
  const related = overlapsOf(c);
  const here = related.filter(isHere), elsewhere = related.filter((o) => !isHere(o));
  const own = boot.org?.id === c.orgId, fact = (k, v, full = false) => v && el("div", { class: full ? "full" : "" }, el("dt", {}, k), el("dd", {}, v));
  const confirm = async () => { try { await api("POST", `/api/campaigns/${c.id}/confirm`, {}); await refresh(); $("dialog").close(); render(); toast("Thank you. Others can see these dates were checked today."); } catch (e) { toast(e.message); } };
  const listed = (list) => cards(list.map((o) => overlapCard(o)));
  openDialog({ title: c.name, category: c.category },
    el("div", { class: "row tags" }, statusTag(c.status), c.status !== "cancelled" && whenTag(c.start, c.end), flags(c)),
    el("dl", { class: "facts-grid" },
      fact("Dates", `${range(c.start, c.end)}, ${plural(daysIn(c.start, c.end), "day")}`), fact("Organisation", el("span", { class: "source" }, marks(c), c.org)), fact("Category", c.category),
      fact("Districts", c.districts.length > 4 ? c.districts.map(districtName).join(", ") : c.districts.length ? places(c.districts) : "Not set yet, so overlaps cannot be checked.", c.districts.length > 4 || !c.districts.length),
      fact("To reach", c.targets && reachText(reachIn(c, Object.keys(c.targets)))),
      fact("Different dates", c.districtDates && Object.entries(c.districtDates).map(([d, [s, e]]) => `${districtName(d)}: ${range(s, e)}`).join("; "), true),
      fact("Planned in", c.source), fact("Microplan", c.microplan && el("a", { href: c.microplan, target: "_blank", rel: "noopener noreferrer" }, "Open the microplan")),
      fact("Last changed or checked", date(new Date(c.updated).toISOString().slice(0, 10)))),
    answerPanel(c),
    c.progress && notice(isLate(c) ? "warn" : "info", c.progress.map(progressText).join("; "), ". Phones that have not sent their data yet are not counted."),
    c.tell && toldText(c.tell) && notice(c.tell.outdated ? "warn" : "good", toldText(c.tell)),
    repliesOf(c).length > 0 && [section("From the districts"), cards(repliesOf(c).map((r) => replyCard(r)))],
    roundsOf(c).length > 0 && [section(roundsOf(c).every((r) => r.merge) ? "Merge" : "Joint round"), cards(roundsOf(c).map(roundCard))],
    related.length > 0 && section(state.district ? `${plural(here.length, "overlap")} in ${districtName(state.district)}` : plural(related.length, "overlap")),
    here.length > 0 && listed(here),
    elsewhere.length > 0 && el("details", {}, el("summary", {}, `${plural(elsewhere.length, "overlap")} in other districts`), listed(elsewhere)),
    el("div", { class: "foot" },
      own && el("button", { class: "primary", onclick: () => campaignDialog(c) }, "Edit"),
      own && c.status !== "cancelled" && c.end >= boot.today && el("button", { title: "Tells everyone you checked these dates today", onclick: confirm }, icon("check"), "Still correct"),
      boot.org && c.status !== "cancelled" && c.end >= boot.today && !activeRound(c) && joined(campaigns).some((x) => x.id !== c.id && canMerge(c, x).ok) && el("button", { onclick: () => mergePicker(c) }, icon("link"), "Merge with…"),
      c.tell && el("button", { onclick: () => whoToTellDialog(c) }, icon("people"), "Who to tell"),
      boot.org && !own && c.status !== "cancelled" && c.start > boot.today && c.districts.length > 0 && el("button", { onclick: () => wontWorkDialog(c) }, "Dates will not work"),
      el("button", { onclick: () => campaignDialog(null, { start: c.start, end: c.end, districts: c.districts }) }, icon("plus"), "Add another on these dates"),
      c.source === "HCM" && el("span", { class: "muted" }, "Read from HCM. Change it there.")));
};

/* ---------- ask the calendar ---------- */
const CHAT_KEY = "ask", CHAT_MAX = 20, ROWS_SHOWN = 8;
/** The conversation stays in this browser tab, and belongs to whoever is signed in: another account starts empty. */
let chat = { org: null, entries: [] };
const saveChat = () => {
  chat.entries = chat.entries.slice(-CHAT_MAX);
  try { sessionStorage.setItem(CHAT_KEY, JSON.stringify({ org: chat.org, entries: chat.entries.map(({ question, form }) => ({ question, form })) })); } catch { /* storage is off: it lasts until the page is reloaded */ }
};
const loadChat = () => {
  const org = boot.org?.id ?? null;
  if (!chat.entries.length) { try { const saved = JSON.parse(sessionStorage.getItem(CHAT_KEY)); if (Array.isArray(saved?.entries)) chat = saved; } catch { /* start empty */ } }
  if (chat.org !== org) { chat = { org, entries: [] }; saveChat(); }
};
const rowsOf = (entry) => (entry?.reply?.answers || []).flatMap((a) => (a.table ? a.table.rows.filter((r) => r.id).map((r) => ({ ids: [r.id] })) : a.rows));

const askDialog = async (createNow = false) => {
  loadChat();
  fromChat = false;
  const mine = chat; // an answer that arrives after someone signs in or starts again is dropped
  let busy = false;
  const log = el("div", { class: "chat", role: "log" }), next = el("div", { class: "row next" });
  const hint = narrow.matches ? "Ask about a district or date…" : "Ask about a district, date or campaign…";
  const input = el("input", { name: "question", required: true, minlength: 2, maxlength: 300, autocomplete: "off", "aria-label": "Your question or answer", placeholder: hint });
  const leave = (open) => { fromChat = true; open(); };
  const link = (c) => el("button", { type: "button", class: "link", onclick: () => leave(() => detailsDialog(c)) }, c.name);
  const line = (row, i, from) => {
    const found = row.ids.map(byId).filter(Boolean);
    return el("li", { "data-n": from + i }, row.type && el("div", {}, typeTag(row.type)),
      found.map((c) => campaignLine(c, { open: () => leave(() => detailsDialog(c)), extra: [el("span", {}, c.category), c.status !== "confirmed" && statusTag(c.status)] })),
      el("div", { class: "muted" }, row.note || (found[0] && places(found[0].districts))));
  };
  /** One line for each place, month and so on. The bar only repeats the number, so screen readers skip it. */
  const counted = (groups) => {
    const most = Math.max(...groups.map((g) => g.count), 1), bar = (n) => { const b = el("i", { "aria-hidden": "true" }); b.style.width = `${(100 * n) / most}%`; return b; };
    const table = (list) => el("ul", { class: "counts" }, list.map((g) => el("li", {}, el("span", {}, g.label, g.text?.includes(", ") && el("small", { class: "muted" }, g.text.slice(g.text.indexOf(", ") + 2))), el("span", { class: "meter" }, bar(g.count)), el("strong", {}, g.count))));
    return [table(groups.slice(0, ROWS_SHOWN)), groups.length > ROWS_SHOWN && el("details", {}, el("summary", {}, `Show ${groups.length - ROWS_SHOWN} more`), table(groups.slice(ROWS_SHOWN)))];
  };
  /** What a special search found: a table, or a short list when it is one line. Days are written as everywhere else. */
  const found = ({ columns, rows }) => {
    const show = (v) => (v === null || v === undefined ? "–" : /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? monthLabel(v) : String(v).replace(/\b\d{4}-\d\d-\d\d\b/g, (day) => (Number.isNaN(Date.parse(day)) ? day : date(day))));
    const cell = (r, i) => { const c = r.id && byId(r.id), at = c ? Math.max(r.cells.indexOf(c.name), 0) : -1; return i === at ? link(c) : show(r.cells[i]); };
    if (rows.length === 1) return el("dl", {}, columns.flatMap((c, i) => [el("dt", {}, capital(c)), el("dd", {}, cell(rows[0], i))]));
    const body = (list) => list.map((r) => el("tr", {}, columns.map((_, i) => el("td", {}, cell(r, i)))));
    const lines = el("tbody", {}, body(rows.slice(0, ROWS_SHOWN))), more = rows.length > ROWS_SHOWN && el("button", { type: "button", class: "link", onclick: () => { lines.append(...body(rows.slice(ROWS_SHOWN))); more.remove(); } }, `Show ${rows.length - ROWS_SHOWN} more`);
    return [el("div", { class: "found", tabindex: "0", role: "region", "aria-label": "Search result" }, el("table", {}, el("thead", {}, el("tr", {}, columns.map((c) => el("th", { scope: "col" }, capital(c))))), lines)), more];
  };
  const results = (rows, from) => el("ol", { class: "results", start: from }, rows.map((row, i) => line(row, i, from)));
  /** Numbered through the whole reply, so that "the second one" means what people see. */
  const answer = (a, from) => el("div", {}, el("strong", {}, a.title), a.text && el("p", {}, a.text), a.groups?.length > 0 && counted(a.groups), a.table && found(a.table),
    a.rows.length > 0 && results(a.rows.slice(0, ROWS_SHOWN), from),
    a.rows.length > ROWS_SHOWN && el("details", {}, el("summary", {}, `Show ${a.rows.length - ROWS_SHOWN} more`), results(a.rows.slice(ROWS_SHOWN), from + ROWS_SHOWN)));
  const bubble = ({ question, reply }) => {
    let from = 1;
    return [el("p", { class: "you" }, question), el("div", { class: "said" }, !reply ? el("span", { class: "thinking muted" }, "Checking the calendar") : [reply.note && notice("warn", reply.note), reply.steps && el("ol", { class: "steps" }, reply.steps.map((s) => el("li", { value: s.n }, el("strong", {}, s.title), " ", s.text))), reply.text && el("p", {}, reply.text), reply.card && el("dl", {}, reply.card.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])), ...reply.answers.map((a) => { const node = answer(a, from); from += a.rows.length; return node; }), reply.special && reply.answers.length > 0 && notice("info", "This needed a special search. Check it in the calendar before you rely on it.")])];
  };
  const examples = () => {
    const busiest = boot.districts.map((d) => [d.code, campaigns.filter((c) => c.status !== "cancelled" && c.end >= boot.today && c.districts.includes(d.code)).length]).sort((a, b) => b[1] - a[1])[0]?.[0];
    const district = state.district || busiest;
    const form = (check) => ({ kind: "checks", checks: [check] });
    return [...(district ? [{ label: `What is coming to ${districtName(district)}?`, form: form({ check: "coming", district }) }, { label: `When is ${districtName(district)} free next?`, form: form({ check: "free", district, days: 5 }) }] : []), { label: "Which campaigns could be combined?", form: form({ check: "overlaps", only: "combine" }) }, { label: "Which districts are busiest?", form: form({ check: "count", measure: "campaigns", for_each: "district", order: "most" }) }, { label: "Add a campaign", form: { kind: "add", draft: {} } }];
  };
  /** The Create button. Whoever is not signed in does that first, and the conversation goes with them. */
  const create = () => (boot.org ? say("Create campaign", null, true) : leave(() => signInDialog(() => { chat = mine; mine.org = boot.org?.id ?? null; saveChat(); return askDialog(true); })));
  const draw = () => {
    log.replaceChildren(...mine.entries.flatMap(bubble));
    const last = mine.entries.at(-1);
    next.replaceChildren(...(busy ? [] : (last ? last.reply?.next || [] : examples()).map((s) => el("button", { type: "button", class: s.create ? "primary" : null, onclick: () => (s.create ? create() : s.add ? leave(() => campaignDialog(null, s.add)) : say(s.label, s.form)) }, s.label))));
    input.placeholder = last?.reply?.asks ? "Type your answer…" : hint;
    again.hidden = !mine.entries.length;
    again.disabled = busy;
    if (last) log.children[log.children.length - 2].scrollIntoView({ block: "start" });
  };
  /** Campaigns added since this page last looked must be fetched before they can be named. */
  const known = async (replies) => { if (replies.some((r) => r.answers.some((a) => a.rows.some((row) => row.ids.some((id) => !byId(id)))))) await refresh(); };
  const say = (question, form = null, isCreate = false) => (busy ? null : (mine.pending = send(question, form, isCreate)));
  const send = async (question, form, isCreate) => {
    const before = [...mine.entries], entry = { question };
    busy = true;
    mine.entries.push(entry);
    error.textContent = "";
    draw();
    try {
      const shown = rowsOf(before.at(-1)).map((r) => r.ids), here = state.district;
      const reply = isCreate ? await api("POST", "/api/ask/create", { form: before.at(-1).form, here }) : form ? (await api("POST", "/api/ask/run", { forms: [form], asked: before.map((e) => e.form), here })).replies[0]
        : await api("POST", "/api/ask", { question, history: before.map((e) => ({ question: e.question, form: e.form })), shown, here });
      if (reply.form.kind === "created") { await refresh(); render(); } else await known([reply]);
      Object.assign(entry, { form: reply.form, reply });
      if (chat === mine) saveChat();
    } catch (e) {
      mine.entries = before;
      error.textContent = e.message;
      if (!form && !isCreate) input.value = question;
    } finally { busy = false; if (log.isConnected) { draw(); input.focus({ preventScroll: true }); } }
  };
  const node = form([input], "Ask", (f) => { const question = input.value.trim(); if (question.length < 2 || busy) return; f.reset(); return say(question); });
  const error = node.querySelector(".error");
  node.classList.add("ask", "foot");
  node.addEventListener("input", (e) => e.stopPropagation()); // the conversation is kept, so a click outside may close this
  const again = el("button", { type: "button", class: "quiet", onclick: () => { chat = { org: mine.org, entries: [] }; saveChat(); askDialog(); } }, "Start again");
  openDialog("Ask the calendar",
    el("p", { class: "muted" }, "Ask about campaigns, dates and overlaps, or add a campaign. Claude, an AI service, reads your question; the calendar finds the answer. Do not type personal details."), log, next, node);
  $("dialog").querySelector(".close").before(again);
  if (mine.entries.length) {
    busy = true;
    draw();
    await mine.pending; // closed while a question was still on its way
    if (mine.entries.length) try {
      const { replies } = await api("POST", "/api/ask/run", { forms: mine.entries.map((e) => e.form), here: state.district }); // asked again, so that answers are current
      await known(replies);
      mine.entries.forEach((e, i) => { e.reply = replies[i]; });
    } catch (e) { error.textContent = e.message; }
    busy = false;
  }
  if (log.isConnected) { draw(); input.focus({ preventScroll: true }); if (createNow && mine.entries.at(-1)?.reply?.next.some((s) => s.create)) say("Create campaign", null, true); }
};

/* ---------- views ---------- */
/** One colour or symbol with its meaning. They stay together when the line wraps. */
const keyItem = (kind, text) => el("span", {}, el("i", { class: `swatch ${kind}` }), text);
const overlapGuide = () => el("details", { class: "guide" }, el("summary", {}, "What do clash and chance to combine mean?"), notice("info", el("p", {}, el("strong", {}, "Clash: "), "they get in each other's way, because the same people could be reached twice or the same health workers are needed. Usually one moves its dates."), el("p", {}, el("strong", {}, "Chance to combine: "), "one visit could do both. Usually you merge them into one bar."), el("p", {}, "These are suggestions, and you decide.", boot.org && " Everyone can see your answer. It does not change either campaign's dates.")));
const whoDecides = (a, b) => [...new Set([a, b].filter((c) => c.source !== "HCM").map((c) => c.org))];
const pairRounds = (o) => rounds.filter((r) => [o.a, o.b].every((id) => r.members.some((m) => m.campaign === id)));

const roundCard = (r) => {
  if (r.merge) return mergeCard(r);
  const live = r.members.filter((m) => m.answer !== "no" && byId(m.campaign));
  const mine = live.filter((m) => actsFor(byId(m.campaign)));
  const asked = isActive(r) && mine.some((m) => m.answer === "waiting" || m.look);
  const waiting = live.filter((m) => m.answer === "waiting").map((m) => byId(m.campaign));
  const reason = el("input", { maxlength: 300, placeholder: "Reason, if you say no. Everyone can see it.", "aria-label": "Reason, if you say no" });
  const error = el("p", { class: "error", role: "alert" });
  const send = (path, body, message) => async (e) => {
    e.target.disabled = true; error.textContent = "";
    try { await api("POST", `/api/rounds/${r.id}/${path}`, body()); await refresh(); $("dialog").close(); render(); toast(message); } catch (x) { error.textContent = x.message; e.target.disabled = false; }
  };
  const pending = r.status === "proposed" && r.createdBy === boot.org?.name;
  const sayNo = el("button", { onclick: send("answer", () => ({ answer: "no", reason: reason.value }), "Saved. Your campaign carries on by itself.") }, mine.some((m) => m.answer === "waiting") ? "Decline" : pending ? "Withdraw the proposal" : "Leave the joint round");
  const invited = select([["", "Choose a campaign"], ...campaigns.filter((c) => c.status !== "cancelled" && c.end >= boot.today && !live.some((m) => m.campaign === c.id) && r.districts.every((d) => c.districts.includes(d)) && overlaps.some((o) => [o.a, o.b].includes(c.id) && live.some((m) => [o.a, o.b].includes(m.campaign)))).map((c) => [c.id, `${c.name} (${c.org})`])], "", { "aria-label": "Campaign to invite" });
  const canInvite = isActive(r) && !r.started && boot.org && (boot.org.role === "coordinator" || mine.some((m) => m.answer === "yes")) && invited.options.length > 1;
  const roundTag = tag(r.status, `Joint round: ${roundLabel[r.status].toLowerCase()}`, "link");
  const answerText = (m) => (m.answer === "no" ? `${m.how === "withdrew" ? "withdrew the proposal" : m.how}: “${m.reason}”` : byId(m.campaign).status === "cancelled" ? "campaign cancelled" : m.answer === "waiting" ? "has not replied" : m.look ? "asked to look again" : "accepted");
  return el("li", { class: `card round ${r.status}` },
    el("div", { class: "card-head" }, roundTag, el("h3", {}, places(r.districts)), isActive(r) && whenTag(r.start, r.end)),
    el("p", {}, el("strong", {}, range(r.start, r.end)), ` · Led by ${r.lead} · Sharing: ${r.shared.map((k) => sharedLabel[k].toLowerCase()).join(", ")}`),
    r.members.filter((m) => byId(m.campaign)).map((m) => { const c = byId(m.campaign); return [campaignLine(c, { extra: tag(m.answer === "no" ? "" : m.answer === "waiting" || m.look ? "when" : "joint", answerText(m)) }),
      m.answer !== "no" && c.status !== "cancelled" && isActive(r) && (c.start > r.start || c.end < r.end) && notice(r.status === "proposed" ? "info" : "warn", r.status === "proposed" ? `Proposed ${range(r.start, r.end)}. ${c.source === "HCM" ? "HCM says" : "This campaign says"} ${range(c.start, c.end)}.` : `Agreed ${range(r.start, r.end)}, but ${c.source === "HCM" ? "HCM still says" : "this campaign says"} ${range(c.start, c.end)}.${actsFor(c) ? c.source === "HCM" ? " Change it in HCM." : " Use Edit to change it." : ""}`)]; }),
    r.note && el("p", { class: "quote" }, `${r.createdBy}: “${r.note}”`),
    r.status === "review" && notice("warn", `${r.changes.join(" ")}${r.blocked ? " Leave this round and plan a new one." : " Does the plan still work?"}`),
    waiting.length > 0 && isActive(r) && notice(r.late ? "bad" : "info", `${r.late ? "Late: the reply was due" : "Reply by"} ${date(r.replyBy)}. Waiting for ${[...new Set(waiting.map((c) => (c.source === "HCM" ? "a coordinator, who answers for HCM" : c.org)))].join(", ")}.`),
    isActive(r) && mine.length > 0 && !asked && !r.blocked && !r.started && el("details", {}, el("summary", {}, "Can no longer take part?"), el("div", { class: "decide" }, reason, error, el("div", { class: "row" }, sayNo))),
    isActive(r) && mine.length > 0 && (asked || r.blocked) && el("div", { class: "decide" }, el("strong", {}, "Your answer"), reason, error,
      el("div", { class: "row" },
        asked && !r.blocked && el("button", { class: "primary", onclick: send("answer", () => ({ answer: "yes" }), "You accepted the joint round") }, mine.some((m) => m.answer === "waiting") ? "Accept" : "Still works for us"), sayNo)),
    canInvite && el("details", {}, el("summary", {}, "Invite another campaign"), el("div", { class: "decide" }, invited, el("div", { class: "row" }, el("button", { onclick: (e) => { if (invited.value) send("invite", () => ({ campaign: invited.value }), "Invitation saved")(e); } }, "Invite")))));
};

/* ---------- merging: two campaigns, one bar ---------- */
const mergedRound = (id) => rounds.find((r) => ["agreed", "done"].includes(r.status) && r.members.some((m) => m.campaign === id && m.answer === "yes") && (!state.district || r.districts.includes(state.district)));
const partsOf = (r) => r.members.filter((m) => m.answer === "yes" && byId(m.campaign) && byId(m.campaign).status !== "cancelled").map((m) => byId(m.campaign));
/** "Polio + Vitamin A". Campaigns of the same type go by their own names. */
const mergeName = (parts) => { const types = [...new Set(parts.map((c) => c.category))]; return (types.length === parts.length ? types : parts.map((c) => c.name)).join(" + "); };
/** What the month draws: campaigns, with merged ones as one item from the first start to the last end. */
const joined = (list) => {
  const seen = new Set();
  return list.flatMap((c) => {
    const r = c.status === "cancelled" ? null : mergedRound(c.id), parts = r ? partsOf(r) : [];
    if (parts.length < 2) return [c];
    if (seen.has(r.id)) return [];
    seen.add(r.id);
    const all = (status) => parts.every((x) => x.status === status);
    return [{ id: `merge-${r.id}`, merge: r, parts, name: mergeName(parts), category: parts[0].category, start: parts.reduce((x, y) => earlier(x, y.start), parts[0].start), end: parts.reduce((x, y) => later(x, y.end), parts[0].end), status: all("completed") ? "completed" : parts.some((x) => x.status === "planned") ? "planned" : "confirmed" }];
  });
};
const partsOfItem = (x) => x.parts || [x];
/** The item that a bar stands for, from the campaign or merge that it shows. */
const itemOf = (id) => (id.startsWith("merge-") ? joined(campaigns).find((x) => x.id === id) : byId(id));
const activeRound = (c) => rounds.find((r) => isActive(r) && inRound(r, c.id));
/** Whether two items may become one bar, and if not, why. The server checks the same again. */
const canMerge = (x, y) => {
  const [a, b] = [x, y].map(partsOfItem), all = [...a, ...b], no = (text) => ({ ok: false, text });
  if (all.some((c) => c.status === "cancelled" || c.end < boot.today)) return no("Over or cancelled, so it cannot be merged");
  if (all.some((c) => !c.districts.length)) return no("Add a district first");
  if (!a.some((c) => b.some((d) => c.districts.some((p) => d.districts.includes(p))))) return no("They do not share a district");
  const pair = overlaps.find((o) => (a.some((c) => c.id === o.a) && b.some((c) => c.id === o.b)) || (a.some((c) => c.id === o.b) && b.some((c) => c.id === o.a)));
  if (!pair) return no(`More than ${boot.windowDays} days apart`);
  if (!boot.org) return no("Sign in to merge campaigns");
  if (boot.org.role !== "coordinator" && !all.some(actsFor)) return no("One of the two must be yours");
  if (a.length > 1 && b.length > 1) return no("Both are already merged. Separate one first");
  if (a.length + b.length > 2) { if (!all.every(actsFor)) return no("The others would have to agree too. Separate the bar first"); } else if (all.some(activeRound)) return no(activeRound(a[0]) && activeRound(a[0]) === activeRound(b[0]) ? "Already waiting for approval" : "One of them is already waiting for approval");
  return { ok: true, kind: pair.type, pair, text: `Merge with ${y.name}` };
};
const actorFor = (c) => (c.source === "HCM" ? "a coordinator, who answers for HCM" : c.org);
/** The advice. It never stops anyone. */
const adviceSeen = new Map(); // what the AI said, by campaigns, dates and places, for as long as the page is open
const adviceKey = (a, b) => [a, b].map((c) => [c.id, c.start, c.end, c.category, c.districts.join()].join()).sort().join("|") + (boot.org?.id || "");
const isUnsure = (level) => ["apart", "check"].includes(level);
/** The fixed rules show at once. With `ask`, the AI then says what matters for these two campaigns; without it there is a button. `onLevel` hears the outcome. */
const fitPanel = (a, b, { ask = true, onLevel = () => {} } = {}) => {
  const fit = fitOf(a, b), key = adviceKey(a, b), box = el("section", { "aria-label": "Suggestion", "aria-live": "polite" });
  const sources = fit.from.length > 0 && ["Published campaigns and guides: ", fit.from.flatMap(([name, url], i) => [i ? ", " : "", el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, name)]), ". "];
  const draw = ({ tone, label, points, tip, title = "Suggestion", state = null, basis }) => {
    box.className = `fit ${tone}`;
    box.replaceChildren(el("div", { class: "fit-head" }, icon({ good: "check", info: "info", warn: "alert" }[tone]), el("div", {}, el("small", {}, title), el("strong", {}, label))),
      el("ul", {}, points.map((p) => el("li", { class: p.tone }, el("b", {}, `${p.topic}: `), p.text))), ...(tip ? [el("p", {}, el("b", {}, "Tip: "), tip)] : []), ...(state ? [state] : []), basis);
  };
  const rules = (state) => draw({ ...fit, points: fit.points.map(([tone, topic, text]) => ({ tone, topic, text })), state, basis: el("details", {}, el("summary", {}, "Where does this come from?"),
    el("p", { class: "muted" }, sources || "General rules about how each type of campaign is delivered. ", "Your area may be different. Ask a health expert about giving medicines or vaccines together.")) });
  const show = (r) => {
    const [tone, label] = LEVELS[r.level];
    draw({ tone, label, points: r.points, tip: r.tip, title: "AI suggestion for these two campaigns", state: r.sample ? el("p", { class: "muted" }, "Past results are sample data.") : null, basis: el("details", {}, el("summary", {}, "What is this based on?"),
      el("ul", { class: "muted" }, r.basis.map((f) => el("li", {}, f.text))), el("p", { class: "muted" }, sources || null, "AI wrote this from what the calendar knows, and it can be wrong. You decide. Ask a health expert about giving medicines or vaccines together.")) });
    onLevel(r.level);
  };
  const load = async () => {
    rules(el("p", { class: "fit-wait" }, "Looking at these two campaigns…"));
    try { const r = await api("POST", "/api/merge/advice", { campaigns: [a.id, b.id] }); adviceSeen.set(key, r); show(r); } catch { rules(null); }
  };
  if (adviceSeen.has(key)) show(adviceSeen.get(key));
  else if (!boot.adviceEnabled || !boot.org) rules(null);
  else if (ask) load();
  else rules(el("button", { type: "button", onclick: load }, icon("chat"), "Ask AI about these two"));
  return box;
};
const mergeDialog = (x, y) => {
  const { ok, text, pair } = canMerge(x, y);
  if (!ok) return toast(`${text}.`);
  const parts = [...partsOfItem(x), ...partsOfItem(y)].sort((p, q) => p.start.localeCompare(q.start)), a = byId(pair.a), b = byId(pair.b);
  const asked = parts.filter((c) => !actsFor(c)), who = [...new Set(asked.map(actorFor))], sendLabel = (level) => (who.length ? (isUnsure(level) ? "Ask anyway" : "Send for approval") : isUnsure(level) ? "Merge anyway" : "Merge");
  const shared = boot.districts.map((d) => d.code).filter((d) => parts.every((c) => c.districts.includes(d))), alone = parts.filter((c) => c.districts.length > shared.length);
  if (!shared.length) return toast("All campaigns in one bar must share a district.");
  openDialog({ title: "Merge into one bar?", size: "" },
    el("div", { class: "card" }, parts.map((c) => campaignLine(c, { open: null })), parts.length === 2 && pairLine(parts[0], parts[1], pair.type)),
    el("dl", { class: "facts-grid" }, [["One bar", mergeName(parts)], ["Dates", range(parts[0].start, parts.reduce((e, c) => later(e, c.end), parts[0].end))], ["Together in", places(shared)]].map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))),
    alone.length > 0 && el("p", { class: "muted" }, `Elsewhere, ${new Intl.ListFormat("en-GB").format(alone.map((c) => c.name))} ${alone.length === 1 ? "stays" : "stay"} as before.`),
    fitPanel(a, b, { onLevel: (level) => { const send = $("dialog").querySelector("form button.primary"); if (send) send.textContent = sendLabel(level); } }), pair.shared?.staff > 0 && notice("warn", `${plural(pair.shared.staff, "health worker")} ${pair.shared.staff === 1 ? "is" : "are"} assigned to both campaigns.`),
    form([asked.length > 0 && field("Note (optional)", el("input", { name: "note", maxlength: 300 }), "For the other organisation. Everyone can see it."),
      el("p", {}, who.length ? `${capital(new Intl.ListFormat("en-GB").format(who))} will be asked to agree. Until then, the bars stay separate.` : "You answer for both, so this happens at once. You can separate them again at any time.")],
    sendLabel(fitOf(a, b).level), async (f) => {
      const r = await api("POST", "/api/merge", { campaigns: [pair.a, pair.b], note: f.note?.value });
      parts.forEach((c) => landed.add(c.id)); setTimeout(() => landed.clear(), 4000);
      await refresh(); $("dialog").close(); render(); if (state.tab === "calendar") showNew();
      if (r.status === "agreed") toast("Merged into one bar.", ["Undo", () => separate(r.id)]); else toast(`Sent. Waiting for ${new Intl.ListFormat("en-GB").format(who)}.`);
    }, { foot: true }));
};
const separate = async (id, reason = "") => { await api("POST", `/api/rounds/${id}/answer`, { answer: "no", reason }); await refresh(); if ($("dialog").open) $("dialog").close(); render(); toast("They are separate again."); };
/** The way to merge without dragging: on a phone, with the keyboard, or when the other bar is in another month. */
const mergePicker = (c) => {
  const found = joined(campaigns).filter((x) => x.id !== c.id && canMerge(c, x).ok).sort((x, y) => x.start.localeCompare(y.start));
  openDialog(`Merge ${c.name} with…`, found.length ? [el("p", { class: "muted" }, `Campaigns that share a district and are at most ${boot.windowDays} days apart.`), cards(found.map((x) => { const p = canMerge(c, x).pair, other = byId(p.a === c.id ? p.b : p.a), fit = fitOf(c, other); return el("li", { class: "card" }, partsOfItem(x).map((o) => campaignLine(o, { open: null })), el("div", { class: "tags" }, tag(`fit-${fit.tone}`, fit.label, fit.tone === "good" ? "check" : fit.tone === "warn" ? "alert" : "info")), el("div", { class: "row" }, el("button", { type: "button", onclick: () => mergeDialog(c, x) }, icon("link"), "Choose"))); }))]
    : empty("link", "Nothing to merge with", `No other campaign shares a district within ${boot.windowDays} days, or they are already merged.`));
};
/** A merge, wherever it is shown: what is in it, who still has to agree, and how to take it apart. */
const mergeCard = (r) => {
  const live = r.members.filter((m) => m.answer !== "no" && byId(m.campaign)), parts = live.map((m) => byId(m.campaign)).sort((x, y) => x.start.localeCompare(y.start)), mine = live.filter((m) => actsFor(byId(m.campaign))), asked = r.status === "proposed" && mine.some((m) => m.answer === "waiting");
  const reason = el("input", { required: true, maxlength: 300, "aria-label": "Why not", placeholder: "Why not, for the other side" });
  const act = (fn) => async (e) => { e.target.disabled = true; try { await fn(); } catch (x) { e.target.disabled = false; toast(x.message); } };
  const answer = async (body, message) => { await api("POST", `/api/rounds/${r.id}/answer`, body); await refresh(); $("dialog").close(); render(); toast(message); };
  const no = r.members.find((m) => m.answer === "no"), alone = parts.filter((c) => c.districts.length > r.districts.length), waiting = [...new Set(live.filter((m) => m.answer === "waiting").map((m) => actorFor(byId(m.campaign))))];
  return el("li", { class: `card round ${r.status}` },
    el("div", { class: "card-head" }, tag(r.status === "ended" ? "" : r.status, r.status === "proposed" ? "Merge: waiting for approval" : r.status === "ended" ? "Separate again" : "Merged", "link"), el("h3", {}, mergeName(parts)), isActive(r) && whenTag(r.start, r.end)),
    parts.map((c) => campaignLine(c, { extra: r.status === "proposed" && tag(live.find((m) => m.campaign === c.id).answer === "yes" ? "joint" : "when", live.find((m) => m.campaign === c.id).answer === "yes" ? "agreed" : "has not answered") })), parts.length === 2 && pairLine(parts[0], parts[1], "combine"),
    el("p", {}, el("strong", {}, `Together in ${places(r.districts)}`), alone.length > 0 && `. Elsewhere, ${new Intl.ListFormat("en-GB").format(alone.map((c) => c.name))} ${alone.length === 1 ? "runs" : "run"} alone`, "."),
    r.note && el("p", { class: "quote" }, `${r.createdBy}: “${r.note}”`), r.split && notice("info", r.split), no?.reason && el("p", { class: "muted" }, `${no.by}: “${no.reason}”`),
    asked && parts.length === 2 && fitPanel(parts[0], parts[1], { ask: false }),
    waiting.length > 0 && isActive(r) && !asked && notice(r.late ? "bad" : "info", `Waiting for ${new Intl.ListFormat("en-GB").format(waiting)}. ${r.late ? "The answer was due" : "Answer by"} ${date(r.replyBy)}.`),
    asked && [actions(el("button", { class: "primary", onclick: act(() => answer({ answer: "yes" }, "Merged into one bar.")) }, icon("check"), "Agree and merge")), sayNoForm("Do not merge", "Why not, for the other side", (why) => answer({ answer: "no", reason: why }, "Saved. The campaigns stay separate."))],
    !asked && isActive(r) && mine.length > 0 && actions(el("button", { onclick: act(() => separate(r.id)) }, r.status === "proposed" ? "Take back the request" : "Separate")));
};
const mergeDetails = (item) => {
  const others = [...new Set(item.parts.flatMap((c) => overlapsOf(c).filter((o) => isHere(o) && isOpen(o)).map((o) => o.key)))].map((k) => overlaps.find((o) => o.key === k));
  openDialog(item.name, cards([item.merge.merge ? mergeCard(item.merge) : roundCard(item.merge)]), others.length > 0 && [section("Overlaps with other campaigns", { count: others.length }), cards(others.map((o) => overlapCard(o)))]);
};
const openItem = (x) => (x.merge ? mergeDetails(x) : detailsDialog(x));

const itemWith = (c) => joined(campaigns).find((x) => partsOfItem(x).some((p) => p.id === c.id)) || c;
/** An overlap. `after` runs once a decision is saved; without it, the pop-up closes. */
const overlapCard = (o, after = () => $("dialog").close()) => {
  const a = byId(o.a), b = byId(o.b);
  if (!a || !b) return null;
  const type = o.decision === "clash" ? "clash" : o.type;
  const linked = pairRounds(o), refused = linked.findLast((r) => r.status === "ended" && r.members.some((m) => m.answer === "no"));
  const no = refused?.members.find((m) => m.answer === "no");
  const canDecide = boot.org && (boot.org.role === "coordinator" || [a.orgId, b.orgId].includes(boot.org.id));
  const decide = (decision) => async (e) => {
    e.target.disabled = true;
    try { await api("POST", "/api/overlaps/decision", { key: o.key, decision, note: e.target.closest("li").querySelector("input").value }); e.target.closest("li").querySelector("input").value = ""; await refresh(); await after(); render(); toast(decision === "clash" ? "Saved. It stays open until the dates change." : "Settled: no problem. It is now under Already settled."); } catch (x) { e.target.disabled = false; toast(x.message); }
  };
  const deciders = whoDecides(a, b), may = canMerge(itemWith(a), itemWith(b)).ok;
  // One side could once record "run together" on its own. That is a wish until the other side agrees to a joint round
  const wish = o.decision === "combine", decided = Boolean(o.decision) && !wish;
  const others = [...new Set([a, b].map((c) => (c.org === "HCM" ? "The HCM campaign team" : c.org)))].filter((name) => name !== o.decidedBy);
  const done = settledHere(o), order = [...o.districts].sort((x, y) => (y === state.district) - (x === state.district));
  return el("li", { class: `card ${done ? "quiet" : type}` },
    el("div", { class: "card-head" }, overlapTag(o, type), el("h3", {}, places(order)), whenTag(o.start, o.end)),
    campaignLine(a), campaignLine(b), pairLine(a, b, done ? "settled" : type),
    !done && el("p", {}, o.reason),
    sizeOf(o) > 0 && el("p", { class: "muted" }, `To reach here: ${[a, b].map((c) => [c, reachText(reachIn(c, o.districts))]).filter(([, x]) => x).map(([c, x]) => `${c.name}, ${x}`).join("; ")}.`),
    o.shared?.staff > 0 && notice("warn", `${plural(o.shared.staff, "health worker")} ${o.shared.staff === 1 ? "is" : "are"} assigned to both campaigns.`),
    o.shared?.storeCount > 0 && notice("warn", o.shared.stores.length ? `Both use ${listNames(o.shared.stores, o.shared.storeCount)}.` : `Both use the same ${o.shared.storeCount === 1 ? "store" : `${o.shared.storeCount} stores`}.`),
    [a, b].filter(isLate).map((c) => notice("warn", `${c.name} may run late: ${progressText(c.progress.find((p) => p.late))}.`)),
    wish && o.open && notice("info", `${o.decidedBy} would like to run these together.${others.length ? ` ${new Intl.ListFormat("en-GB").format(others)} ${others.length === 1 ? "has" : "have"} not agreed yet.` : ""}${o.note ? ` “${o.note}”` : ""}`),
    decided && notice(o.decision === "dismissed" ? "good" : "info", `${o.decidedBy} decided: ${decisionText(o.decision).toLowerCase()}${o.note ? `. “${o.note}”` : ""}`),
    o.waiting && notice("warn", "The dates have not changed yet. This closes when they no longer meet."),
    linked.filter((r) => r.status !== "ended").map((r) => el("p", {}, el("button", { class: "link", onclick: () => openDialog(r.merge ? "Merge" : "Joint round", cards([roundCard(r)])) }, `${r.merge ? "Merge" : "Joint round"} in ${places(r.districts)}: ${(r.merge && r.status === "agreed" ? "done" : roundLabel[r.status]).toLowerCase()}`))),
    no && !linked.some(isActive) && el("p", { class: "muted" }, `${no.by} ${(refused.merge ? notMerged : refusedLabel)[no.how]}${no.reason ? `: “${no.reason}”` : "."}`),
    boot.org && !canDecide && el("p", { class: "muted" }, deciders.length ? `Only ${deciders.join(", ")} or a coordinator can answer this.` : "Only a coordinator can answer this."),
    canDecide && (o.open || o.decision) && el(decided ? "details" : "div", { class: decided ? "" : "decide" }, el(decided ? "summary" : "strong", {}, decided ? "Change decision" : "What next?"),
      el("div", { class: "row" }, (type === "clash" ? ["clash", "merge", "dismissed"] : ["merge", "clash", "dismissed"]).filter((key) => key !== "merge" || may)
        .map((key, i) => el("button", { class: i === 0 ? "primary" : "", title: key === "clash" ? "Records that one of them should move. The dates stay until the owner changes them." : null, onclick: key === "merge" ? () => mergeDialog(itemWith(a), itemWith(b)) : decide(key) }, key === "merge" ? "Merge" : decisionLabel[key]))),
      el("details", {}, el("summary", {}, "Help me choose, or add a note"), el("p", { class: "muted" }, usualAnswer[type]),
        field("Note for the other organisation (optional)", el("input", { maxlength: 300 }), "Saved with a date change or no problem."))),
    !settledHere(o) && actions(whatsApp(`${typeLabel[type]} in ${places(o.districts)}:\n• ${a.name} (${a.org}), ${range(a.start, a.end)}\n• ${b.name} (${b.org}), ${range(b.start, b.end)}\n${o.reason}`, "overlaps", state.district || (o.districts.length === 1 ? o.districts[0] : ""), `${a.name} and ${b.name}, ${places(o.districts)}`)));
};
/* ---------- a district says that dates will not work ---------- */
const listNames = (names, total) => new Intl.ListFormat("en-GB").format([...names.slice(0, 3), ...(total > Math.min(3, names.length) ? [`${total - Math.min(3, names.length)} more`] : [])]);
const saveAnd = (path, body, message) => async () => { await api("POST", path, body()); await refresh(); $("dialog").close(); render(); toast(message); };
const replyCard = (r, named = false) => {
  const c = byId(r.campaign);
  if (!c) return null;
  const answer = el("input", { required: true, maxlength: 300, placeholder: "Why the dates stay", "aria-label": "Why the dates stay" });
  return el("li", { class: "card says" }, named && campaignLine(c),
    el("p", {}, el("strong", {}, `These dates will not work in ${districtName(r.district)}: `), boot.reasons[r.reason].toLowerCase(), r.note && `. “${r.note}”`),
    el("p", { class: "muted" }, r.by ? `Said by ${r.by}` : `Said by someone who follows ${districtName(r.district)}`),
    r.answer && notice("info", `${r.answeredBy} keeps the dates: “${r.answer}”`),
    actsFor(c) && !r.answer && el("div", { class: "decide" }, c.source !== "HCM" ? el("div", { class: "row" }, el("button", { class: "primary", onclick: () => campaignDialog(c) }, "Change the dates")) : el("p", { class: "muted" }, "To change the dates, change them in HCM."),
      el("details", {}, el("summary", {}, "The dates stay"), form([answer], "Send answer", saveAnd("/api/replies/answer", () => ({ id: r.id, answer: answer.value }), "Answer saved. The district is told.")))),
    r.by && r.by === boot.org?.name && el("button", { class: "link", onclick: () => saveAnd("/api/replies/remove", () => ({ id: r.id }), "Taken back")().catch((e) => toast(e.message)) }, "Take it back"));
};
const wontWorkDialog = (c) => {
  const district = select([["", "Choose a district"], ...c.districts.map((d) => [d, districtName(d)])], c.districts.includes(state.district) ? state.district : c.districts.length === 1 ? c.districts[0] : "", { required: true });
  const reason = select([["", "Choose a reason"], ...Object.entries(boot.reasons)], "", { required: true }), note = el("input", { maxlength: 300 });
  openDialog({ title: "These dates will not work", size: "small" }, el("div", { class: "card" }, campaignLine(c, { open: null })),
    form([field("Where?", district), field("Why?", reason), field("Note (optional)", note, "Everyone can see it. Leave out names and health details.")], "Tell the planners", saveAnd("/api/replies", () => ({ campaign: c.id, district: district.value, reason: reason.value, note: note.value }), "Saved. The planners are told."), { foot: true }));
};

/* ---------- who to tell ---------- */
/** A straight line between two approximate points, so never more exact than ten kilometres. */
const kmText = (km) => (km === null ? "distance not known" : km < 10 ? "less than 10 km away" : `about ${Math.round(km / 10) * 10} km away`);
const TASKS = { oral: "give medicine by mouth", injection: "give injections", items: "hand out items", screening: "check children" };
/** Workers by the campaigns they were assigned to before. A person checks the list, and nothing is saved until they press the button. */
const whoToTellDialog = async (c) => {
  let found, thinking = false;
  const find = async (within) => { found = await api("POST", "/api/workers/find", { campaign: c.id, within }); };
  try { await find(); } catch (e) { toast(e.message); return; }
  const picked = new Map(); // what the person ticked or unticked, kept while the list changes
  const results = el("div", { "aria-live": "polite" }), send = el("button", { class: "primary" });
  const everyone = () => [...found.match, ...found.nearby, ...found.further, ...found.others];
  const isPicked = (w) => picked.get(w.id) ?? (found.match.includes(w) && (!w.told || w.told.outdated));
  const count = () => { const n = everyone().filter(isPicked).length; send.textContent = n ? `Send to ${plural(n, "worker")}` : "Choose who to tell"; send.disabled = !n; };
  const change = (work) => async (e) => { touched = true; try { await work(e.target.value); draw(); } catch (x) { toast(x.message); } };
  const month = (d) => new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(d));
  const FIT = { same: "Same type of campaign", similar: "Similar work", supplies: "Managed supplies", other: "Different work" };
  const why = (w) => (w.because ? `${w.fit === "other" && !found.kind ? "Past work" : FIT[w.fit]}: assigned to ${w.because.name}, ${month(w.because.start)}, as ${w.because.role.toLowerCase()}${w.past > 1 ? `, and to ${w.past - 1} more` : ""}` : "No past campaign on record");
  const row = (w) => el("li", {}, el("label", { class: "tick" }, el("input", { type: "checkbox", checked: isPicked(w), onchange: (e) => { touched = true; picked.set(w.id, e.target.checked); count(); } }),
    el("span", {}, el("strong", {}, w.name), ` · ${districtName(w.district)}${w.km === undefined ? "" : ` · ${kmText(w.km)}`}`, el("br"), `${why(w)}.`, w.told && el("span", { class: w.told.outdated ? "warn" : "clear" }, w.told.outdated ? " Has the old dates." : ` ${w.told.emailed ? "Emailed" : "Message saved"} on ${date(new Date(w.told.at).toISOString().slice(0, 10))}.`))));
  const group = (list, title) => list.length > 0 && el("details", {}, el("summary", {}, title), el("ul", { class: "people" }, list.map(row)));
  const area = c.districts.length === 1 ? districtName(c.districts[0]) : `these ${c.districts.length} districts`;
  const listOf = (list) => [list.length > 0 && el("ul", { class: "people" }, list.slice(0, 5).map(row)), group(list.slice(5), `Show ${list.length - 5} more`)];
  /** Every distance at once, each with the number of workers it finds. */
  const distanceBar = ({ ranges, within, nearby, further }) => {
    const reached = (km) => [...nearby, ...further].filter((w) => w.km !== null && w.km <= km).length;
    return el("fieldset", { class: "distance", "aria-label": "How far away" }, ranges.map((km) => el("label", {},
      el("input", { type: "radio", name: "within", value: km, checked: km === within, onchange: async (e) => { await change((v) => find(Number(v)))(e); results.querySelector(".distance :checked")?.focus(); } }),
      el("strong", {}, `${km} km`), el("span", {}, plural(reached(km), "worker")))));
  };
  const draw = () => {
    const { match, nearby, further, others, ranges, kind } = found, task = kind ? TASKS[kind] : "this type of campaign", away = nearby.length + further.length;
    const title = match.length ? `${plural(match.length, "worker")} in ${area} ${match.length === 1 ? "was" : "were"} assigned to ${task} before` : kind ? `No one in ${area} was assigned to ${task} before` : `Choose who to tell in ${area}`;
    results.replaceChildren(...[
      el("h3", { class: thinking ? "reading" : "" }, thinking ? "Looking for people with similar past work…" : title),
      ...listOf(match),
      ...(match.length || kind || thinking ? [group(others, `${others.length} more in ${area}, with other work or none yet`)] : listOf(others)),
      ...(away ? [el("h3", { class: "apart" }, ranges.length ? "Nearby workers" : "Workers in other areas"), ranges.length > 0 && distanceBar(found), ranges.length > 0 && !nearby.length && el("p", { class: "muted" }, "No one this close. Choose a longer distance."), ...listOf(nearby), group(further, `${further.length} ${ranges.length ? "further away" : "in other areas"}`)] : []),
      notice("info", "Assigned does not always mean they took part. Check their training before they start."),
    ].flat().filter(Boolean));
    count();
  };
  const where = c.districts.length > 4 ? `${c.districts.length} districts` : new Intl.ListFormat("en-GB").format(c.districts.map(districtName));
  const message = el("textarea", { rows: 3, maxlength: 300, required: true }, c.start > boot.today ? `${c.name} starts in ${where} on ${date(c.start)}. You may be needed.` : `${c.name} is running in ${where} until ${date(c.end)}. You may be needed.`);
  const error = el("p", { class: "error", role: "alert" });
  send.addEventListener("click", async () => {
    error.textContent = ""; send.disabled = true;
    try {
      const r = await api("POST", "/api/workers/tell", { campaign: c.id, workers: everyone().filter(isPicked).map((w) => w.id), message: message.value });
      await refresh(); render(); detailsDialog(byId(c.id)); toast([`Message saved for ${plural(r.count, "worker")}`, r.emailed && `${r.emailed} emailed`, r.failed && `${r.failed} could not be emailed`].filter(Boolean).join(", "));
    } catch (e) { error.textContent = e.message; count(); }
  });
  thinking = found.canSuggest;
  draw();
  if (thinking) (async () => {
    try { await api("POST", "/api/workers/suggest", { campaign: c.id }); if (thinking) await find(found.within); } catch { /* everyone in the area is listed instead */ }
    if (thinking) { thinking = false; draw(); }
  })();
  // The message is long before the list ends, so its first words stay beside the button
  const words = el("span", {}), preview = () => { words.textContent = message.value; };
  message.addEventListener("input", preview);
  preview();
  openDialog("Who to tell", el("div", { class: "card" }, campaignLine(c, { open: null })), results, field("Message", message, "Saved for everyone you choose, and emailed where an address is known."),
    el("div", { class: "foot" }, error, el("p", { class: "preview" }, icon("chat"), words, el("button", { type: "button", class: "link", onclick: () => { message.scrollIntoView({ block: "center" }); message.focus({ preventScroll: true }); } }, "Edit")), send, el("button", { type: "button", onclick: () => detailsDialog(byId(c.id) || c) }, "Back")));
};
const toldText = ({ count, at, outdated }) => [count && `Message saved for ${plural(count, "worker")} on ${date(new Date(at).toISOString().slice(0, 10))}`, outdated && `${plural(outdated, "worker")} ${outdated === 1 ? "has" : "have"} the old dates`].filter(Boolean).join(". ");

/* ---------- untangle a month ---------- */
const monthLabel = (month) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01`));
/** Suggests which campaigns to move. Nothing changes until the owner of a campaign saves its new dates. */
const untangleDialog = async (month = "") => {
  let r;
  try { r = await api("GET", `/api/untangle?${new URLSearchParams({ ...(month ? { month } : {}), ...(state.district ? { district: state.district } : {}) })}`); } catch (e) { toast(e.message); return; }
  if (r.moves.some((m) => !byId(m.id))) await refresh();
  const days = (n) => `${plural(Math.abs(n), "day")} ${n > 0 ? "later" : "earlier"}`;
  /** One move can also settle clashes in other months. Says so, because the total above is for this month only. */
  const split = (m) => {
    const months = new Map();
    m.settles.forEach((id) => { const o = overlaps.find((x) => [x.a, x.b].includes(id) && [x.a, x.b].includes(m.id)); if (o) { const month = later(o.start, boot.today).slice(0, 7); months.set(month, (months.get(month) || 0) + 1); } });
    return months.size > 1 || (months.size === 1 && !months.has(r.month)) ? ` (${[...months].sort().map(([month, n]) => `${n} in ${monthLabel(month)}`).join(", ")})` : "";
  };
  const row = (m) => {
    const c = byId(m.id), to = range(m.start, m.end), inHcm = c.source === "HCM";
    const pairs = overlaps.filter((o) => m.settles.some((id) => [o.a, o.b].includes(id) && [o.a, o.b].includes(m.id)) && !settledHere(o) && o.decision !== "clash" && o.open);
    const may = pairs.filter((o) => boot.org && (boot.org.role === "coordinator" || [o.a, o.b].some((id) => byId(id)?.orgId === boot.org.id)));
    const mine = boot.org?.id === c.orgId;
    const settled = m.settles.map(byId).filter(Boolean);
    return el("li", { class: "card combine" }, campaignLine(c),
      el("p", { class: "moved" }, icon("arrow"), "New dates:", el("strong", {}, to), tag("when", days(m.days))),
      timeline([{ start: c.start, end: c.end, kind: `ghost t-${typeOf(c.category)}` }, { start: m.start, end: m.end, kind: `t-${typeOf(c.category)}` }], null, [el("span", {}, "Pale: now"), el("span", {}, "Solid: after")]),
      el("p", { class: "muted" }, `Would settle ${clashes(m.settles.length)}${split(m)}: ${settled.map((x) => x.name).join(", ")}`),
      c.status === "confirmed" && notice("warn", "Its dates are confirmed, so talk to its team first."),
      actions(
        mine && !inHcm && el("button", { class: "primary", onclick: () => campaignDialog(c, { start: m.start, end: m.end }) }, "Use these dates"),
        inHcm && el("span", { class: "muted" }, "Its dates are changed in HCM."),
        !mine && may.length > 0 && el("button", { onclick: async (e) => {
          e.target.disabled = true;
          try { for (const o of may) await api("POST", "/api/overlaps/decision", { key: o.key, decision: "clash", note: `Suggestion: ${c.name} moves to ${to}.` }); await refresh(); render(); e.target.replaceWith(el("span", { class: "clear" }, inHcm ? "Recorded. It is on the Overlaps page until the dates change in HCM." : "Suggested. The other side is told, and the clash stays open until the dates change.")); } catch (x) { e.target.disabled = false; toast(x.message); }
        } }, inHcm ? "Record this date change" : "Suggest this to its owner"),
        whatsApp(`${c.name} (${c.org}) could move from ${range(c.start, c.end)} to ${to}. That would settle ${m.settles.length === 1 ? "a clash" : `${m.settles.length} clashes`} with ${m.settles.map((id) => byId(id)?.name).filter(Boolean).join(", ")}.`, "overlaps")));
  };
  const again = () => untangleDialog(r.month);
  const left = r.left.map((key) => overlaps.find((o) => o.key === key)).filter(Boolean);
  openDialog(`Untangle ${monthLabel(r.month)}`,
    r.months.length > 1 && field("Month", select([...new Set([...r.months, r.month])].sort().map((m) => [m, monthLabel(m)]), r.month, { onchange: (e) => untangleDialog(e.target.value) })),
    !r.before ? notice("good", "No clash is open in this month.")
      : [el("p", {}, el("strong", {}, r.moves.length ? `Moving ${plural(r.moves.length, "campaign")} would bring the open clashes in ${monthLabel(r.month)}${state.district ? ` in ${districtName(state.district)}` : ""} from ${r.before} to ${r.after}.` : `${r.before === 1 ? "The open clash" : `None of the ${r.before} open clashes`} can${r.before === 1 ? "not" : ""} be settled by moving a campaign.`)),
        r.moves.length > 0 && el("div", { class: "blocks", "aria-hidden": "true" }, Array.from({ length: Math.min(r.before, 40) }, (_, i) => el("i", { class: i < r.before - r.after ? "gone" : "" })), el("span", {}, `${r.before - r.after} would be settled, ${r.after} would stay open`))],
    r.moves.length > 0 && el("p", { class: "muted" }, "These are suggestions. Each new date is the nearest one that clashes with nothing. Campaigns that have started or are merged stay where they are."),
    r.moves.length > 0 && cards(r.moves.map(row)),
    left.length > 0 && [section("Still open after that"), cards(left.map((o) => overlapCard(o, again)))]);
};
const untangleButton = () => overlaps.some((o) => o.type === "clash" && !settledHere(o) && o.end >= boot.today && isHere(o)) && el("button", { class: "screen-only", onclick: () => untangleDialog() }, icon("wand"), "Untangle clashes");

/* ---------- districts without a free week ---------- */
const busyIn = (district) => busyStretches(campaigns.filter((c) => c.districts.includes(district) && c.end >= boot.today), { rest: 7 });
const busyText = (r) => `${r.campaigns.length} campaigns from ${date(r.start)} to ${date(r.end)}, with no free week in between`;
const hasClash = (c) => overlapsOf(c).some((o) => isHere(o) && o.type === "clash" && !settledHere(o));
const viewSwitch = () => el("div", { class: "switch screen-only", role: "group", "aria-label": "Show as" }, [["month", "Month", "calendar"], ["list", "List", "list"]].map(([id, label, name]) => el("button", { "aria-pressed": String(state.view === id), onclick: () => go({ view: id }) }, icon(name), label)));

/** The guide to the marks. It stays open while the page refreshes itself. */
let marksOpen = false;
let filtersOpen = false;
/** Where the filters wait behind a button: on the calendar, and everywhere on a phone. */
const panelCloses = () => state.tab === "calendar" || narrow.matches;
/** District load always shows the next weeks, so dates do not apply there. */
const filtersHere = () => (state.tab === "load" ? FILTERS.filter((k) => !["from", "to"].includes(k)) : FILTERS);
const filterButton = () => {
  if (!panelCloses()) return null;
  const on = filtersHere().filter(filterValue).length;
  return el("button", { class: `screen-only${on ? " on" : ""}`, "aria-expanded": String(filtersOpen), "aria-controls": "filters", "aria-label": on ? `Filters, ${on} in use` : "Filters", onclick: () => { filtersOpen = !filtersOpen; render(); } }, icon("filter"), "Filters", on > 0 && el("span", { class: "badge" }, String(on)));
};
/** One round button for each campaign type, with how many there are. Pressing one shows only that type. */
const typeChips = (list) => {
  const counts = new Map(state.category ? [[state.category, 0]] : []);
  list.forEach((c) => counts.set(c.category, (counts.get(c.category) || 0) + 1));
  if (counts.size < 2 && !state.category) return null;
  return el("div", { class: "types screen-only", role: "group", "aria-label": "Show one type of campaign" }, [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([category, n]) => el("button", { class: `t-${typeOf(category)}`, "aria-pressed": String(state.category === category), "aria-label": `${category}, ${plural(n, "campaign")}`, onclick: () => go({ category: state.category === category ? "" : category }) }, typeTile(category), category, " ", el("b", {}, String(n)))), el("span", { class: "whose" }, boot.org && state.view !== "list" && el("span", { class: "drag-hint" }, "Drag one bar onto another to merge"), sourceMark("hcm", true), sourceMark("partner", true)));
};
const noneMatch = (text) => empty("search", text, isFiltered() ? "Try fewer filters." : null, isFiltered() && el("button", { onclick: clearFilters }, "Clear filters"));

/** Every campaign in one list, whatever its month. */
const listView = () => {
  const list = visible({ cancelled: true }).sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
  const ahead = list.filter((c) => c.end >= boot.today), over = list.filter((c) => c.end < boot.today);
  const row = (c) => el("tr", { class: c.status }, el("th", { scope: "row" }, range(c.start, c.end), el("div", {}, c.status !== "cancelled" && whenTag(c.start, c.end))),
    el("td", {}, campaignLine(c, { brief: true })),
    el("td", {}, el("span", { class: "source" }, marks(c), c.org)), el("td", {}, places(c.districts)), el("td", {}, el("div", { class: "tags" }, flags(c), statusTag(c.status))));
  const show = (rows, label) => (stacked.matches ? cards(rows.map((c) => campaignCard(c)), true)
    : el("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": label }, el("table", { class: "agenda all" }, el("thead", {}, el("tr", {}, ["Dates", "Campaign", "Organisation", "Districts", "Status"].map((h) => el("th", { scope: "col" }, h)))), el("tbody", {}, rows.map(row)))));
  const cancelled = ahead.filter((c) => c.status === "cancelled").length;
  return [
    el("div", { class: "row month" }, el("h2", {}, isFiltered() ? "Matching campaigns" : "All campaigns"), el("div", { class: "row right" }, filterButton(), viewSwitch())),
    typeChips(visible({ cancelled: true, category: false }).filter((c) => c.end >= boot.today)),
    el("p", { class: "muted" }, `${plural(ahead.length - (state.status === "cancelled" ? 0 : cancelled), "campaign")} running or ahead, soonest first${cancelled && state.status !== "cancelled" ? `, and ${cancelled} cancelled` : ""}.`),
    ahead.length > 0 ? show(ahead, "Campaigns running or ahead") : noneMatch(isFiltered() ? "No campaign ahead matches the filters" : "No campaign is planned yet"),
    over.length > 0 && el("details", { class: "over" }, el("summary", {}, `Show ${plural(over.length, "campaign")} that ${over.length === 1 ? "is" : "are"} over`), show([...over].reverse(), "Campaigns that are over")),
  ];
};

/* ---------- the month ---------- */
/** Draws the weeks of the month on screen, to fit the window. Null on other views. */
let drawMonth = null;
let lastMonth = null; // so that the month slides in when it changes, and not when the page refreshes itself
const LANE = 1.375, LEAST_LANES = 2, MOST_LANES = 5; // a busy month may grow past the window, up to five campaigns a week
/** Height of each week, and how many campaigns it shows, when the month fills the rest of the window. Busy weeks get the room that quiet ones do not need. */
const roomForWeeks = (grid, needs) => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), row = LANE * rem + 2, dates = 1.6 * rem + 5, n = needs.length;
  const top = grid.getBoundingClientRect().top + scrollY + grid.firstChild.offsetHeight + 2;
  const all = Math.max(innerHeight - top - 1.25 * rem, needs.reduce((sum, need) => sum + dates + Math.min(Math.max(need, LEAST_LANES), MOST_LANES) * row, 0)), lanes = needs.map(() => LEAST_LANES);
  let left = Math.floor((all - n * dates) / row) - n * LEAST_LANES;
  while (left > 0) {
    const short = needs.map((need, i) => i).filter((i) => needs[i] > lanes[i]).sort((a, b) => lanes[a] - lanes[b])[0];
    if (short === undefined) break;
    lanes[short] += 1; left -= 1;
  }
  const spare = (all - n * dates - lanes.reduce((a, b) => a + b, 0) * row) / n;
  return lanes.map((count) => ({ lanes: count, height: Math.floor(dates + count * row + spare) }));
};

/**
 * The open clashes of a campaign, soonest first: the days it shares with the other one, and the day to mark.
 * Two that only come close share no day, so the side that faces the other one is marked.
 */
const clashDays = (c) => overlapsOf(c).filter((o) => isHere(o) && o.type === "clash" && !settledHere(o)).map((o) => {
  const other = byId(o.a === c.id ? o.b : o.a);
  if (!other) return null;
  const from = later(c.start, other.start), to = earlier(c.end, other.end);
  return from <= to ? { from, to, mark: from } : { from: null, to: null, mark: other.start > c.end ? c.end : c.start };
}).filter(Boolean).sort((a, b) => a.mark.localeCompare(b.mark));

/** A small preview beside a bar, for a mouse or the keyboard. Its button already says the same to a screen reader. */
let peeking = null, peekTimer;
const hidePeek = () => {
  clearTimeout(peekTimer);
  $("peek")?.remove();
  peeking = null;
  document.querySelectorAll(".tracing").forEach((g) => { g.classList.remove("tracing"); g.querySelectorAll(".traced, .versus").forEach((b) => b.classList.remove("traced", "versus")); });
};
const showPeek = (bar, c) => {
  hidePeek();
  peeking = c.id;
  const parts = partsOfItem(c), own = new Set(parts.map((x) => x.id)), against = new Set(parts.flatMap(overlapsOf).filter((o) => isHere(o) && o.type === "clash" && !settledHere(o)).flatMap((o) => [o.a, o.b]).filter((id) => !own.has(id))), bars = new Set([...against].map((id) => { const r = mergedRound(id); return r && partsOf(r).length > 1 ? `merge-${r.id}` : id; })), grid = bar.closest(".grid");
  grid.classList.add("tracing");
  grid.querySelectorAll(".bar").forEach((b) => { b.classList.toggle("traced", b.dataset.id === c.id); b.classList.toggle("versus", bars.has(b.dataset.id)); });
  const node = el("div", { id: "peek", class: `t-${typeOf(c.category)}`, "aria-hidden": "true" }, parts.map((x) => campaignLine(x, { open: null })),
    el("div", { class: "tags" }, c.merge ? [tag("joint", "Merged", "link"), whenTag(c.start, c.end)] : [statusTag(c.status), c.status !== "cancelled" && whenTag(c.start, c.end), flags(c)]), el("p", {}, c.merge ? `Together in ${places(c.merge.districts)}` : places(c.districts)),
    against.size > 0 && el("p", { class: "error" }, `Clashes with ${listNames([...against].map((id) => byId(id)?.name).filter(Boolean), against.size)}`));
  document.body.append(node);
  const r = bar.getBoundingClientRect(), w = node.offsetWidth, h = node.offsetHeight;
  node.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  node.style.top = `${r.bottom + h + 12 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)}px`;
};

/** What is going on, in four numbers. Each opens what it counts. */
const monthStats = () => {
  const list = visible(), soon = addDays(boot.today, 7), open = visibleOverlaps().filter((o) => o.end >= boot.today && isOpen(o));
  const now = list.filter((c) => c.start <= boot.today && c.end >= boot.today), next = list.filter((c) => c.start > boot.today && c.start <= soon);
  const show = (title, found) => () => openDialog(title, found.length ? cards([...found].sort((a, b) => a.start.localeCompare(b.start)).map((c) => campaignCard(c))) : empty("calendar", "No campaigns"));
  const meet = (kind) => () => { visit({ tab: "overlaps", kind, org: state.org || (boot.org?.role === "partner" ? "*" : "") }); };
  const clash = open.filter((o) => o.type === "clash").length, combine = open.length - clash;
  return el("div", { class: "stats screen-only", role: "group", "aria-label": "From today, in every month" }, stat({ n: now.length, label: "running now", name: "clock", onclick: show("Running now", now) }), stat({ n: next.length, label: "start within 7 days", name: "calendar", kind: "act", onclick: show("Starting within 7 days", next) }),
    stat({ n: clash, label: `${clash === 1 ? "clash" : "clashes"} ahead`, name: "alert", kind: "clash", onclick: meet("clash") }), stat({ n: combine, label: "to combine", name: "link", kind: "combine", onclick: meet("combine") }));
};
const monthKey = () => el("div", { id: "marks", class: "legend", hidden: !marksOpen }, keyItem("", "Confirmed"), keyItem("planned", "Planned, not confirmed yet"), el("span", {}, icon("check"), "Completed"), el("span", {}, el("s", {}, "Crossed out"), " Cancelled"),
  sourceMark("hcm", true), sourceMark("partner", true), el("span", { class: "error" }, icon("alert"), "Clash, still open"), el("span", {}, el("i", { class: "swatch hit" }), "The days that clash"), el("span", { class: "clear" }, icon("link"), "Merged: one bar, each campaign in its own colour on its own days"), el("span", {}, icon("clock"), "Waiting for approval to merge"), el("span", { class: "muted" }, "The colour is the type of campaign."));

/** The next weeks: how many campaigns each district has at the same time, from none to very many. */
const heatStep = (n) => Math.min(n, 4);
const HEAT_LABEL = ["None", "1 campaign", "2 campaigns", "3 campaigns", "4 or more"];

let districtSearch = "", districtsShown = 24;
let metrics = null; // the last numbers, shown at once while newer ones are fetched

/** The campaigns inside a merged bar, each in its own colour on its own days, for the part of the bar that one week shows. */
const nested = (item, first, last) => {
  const days = daysIn(first, last), at = (node, from, span) => { node.style.left = `${(100 * from) / days}%`; node.style.width = `${(100 * span) / days}%`; return node; };
  const inset = (node, p) => { node.style.top = node.style.bottom = `${p.inset}%`; return at(node, p.from, p.span); };
  const parts = nestParts(item.parts, first, last), hidden = parts.filter((p) => !p.label);
  const name = (p) => { // a name that a slimmer bar covers is read on that bar
    const covered = hidden.filter((q) => q.depth < p.depth && q.from <= p.from && q.from + q.span >= p.from + p.span);
    return [...covered, p].map((q) => (covered.length ? q.campaign.category : q.campaign.name)).join(" + ");
  };
  return [el("i", { class: "join" }), parts.map((p) => inset(el("i", { class: `part t-${typeOf(p.campaign.category)} ${p.campaign.status}${p.depth ? " inner" : ""}${p.depth && parts.some((q) => q !== p && typeOf(q.campaign.category) === typeOf(p.campaign.category)) ? " alike" : ""}${p.campaign.start < first ? " before" : ""}${p.campaign.end > last ? " after" : ""}` }), p)),
    parts.filter((p) => p.label).map((p) => at(el("span", { class: `part-name t-${typeOf(p.campaign.category)} ${p.campaign.status}${p.inset > 18 ? " slim" : ""}${p.label.from + p.label.span === days ? " last" : ""}${p.label.span === 1 ? " tight" : ""}` }, icon(typeOf(p.campaign.category)), el("b", {}, name(p))), p.label.from, p.label.span))];
};

const views = {
  calendar: () => {
    if (state.view === "list") return listView();
    const list = visible({ cancelled: true }), shown = joined(list), anyClash = (x) => partsOfItem(x).some(hasClash), weeks = monthWeeks(state.month), first = `${state.month}-01`, last = addDays(`${addMonths(state.month, 1)}-01`, -1);
    const thisMonth = boot.today.slice(0, 7), inMonth = inRange(list, first, last);
    const grid = el("div", { class: "grid" }, el("div", { class: "weekdays", "aria-hidden": "true" }, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => el("span", {}, d))));
    if (lastMonth && lastMonth !== state.month) { grid.classList.add("turn"); grid.style.setProperty("--from", state.month > lastMonth ? "1.5rem" : "-1.5rem"); }
    lastMonth = state.month;
    grid.addEventListener("animationend", () => grid.classList.remove("turn"));
    // The days are one stop for the Tab key, then the arrows go from day to day
    let stop = boot.today.startsWith(state.month) ? boot.today : first;
    grid.addEventListener("keydown", (e) => {
      const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], from = e.target.dataset.day;
      if (!by || !from) return;
      e.preventDefault();
      const next = grid.querySelector(`[data-day="${addDays(from, by)}"]`);
      if (!next) return;
      e.target.tabIndex = -1; next.tabIndex = 0; stop = next.dataset.day; next.focus();
    });
    drawMonth = () => {
      const rowsOfWeek = (bars) => new Map(bars.map((b) => [b.campaign.id, b.lane]));
      let above = new Map();
      const needs = weeks.map((week) => { const { bars } = layoutWeek(shown, week, Infinity, anyClash, above); above = rowsOfWeek(bars); return Math.max(0, ...bars.map((b) => b.lane + 1)); });
      const rooms = narrow.matches ? null : roomForWeeks(grid, needs);
      above = new Map();
      grid.replaceChildren(grid.firstChild, ...weeks.map((week, w) => {
        const room = rooms?.[w];
        const { bars, hidden } = layoutWeek(shown, week, room ? room.lanes : MAX_LANES, anyClash, above);
        above = rowsOfWeek(bars);
        const row = el("div", { class: "week" });
        // On a phone a week is as tall as its campaigns need. Elsewhere all weeks share the window.
        const more = hidden.some(Boolean), lanes = room ? room.lanes : more ? MAX_LANES : Math.max(MIN_LANES, ...bars.map((b) => b.lane + 1));
        row.style.gridTemplateRows = room ? `1.6rem repeat(${lanes}, ${LANE}rem) 1fr` : `1.9rem repeat(${lanes + (more ? 1 : 0)}, 2rem) .3rem`;
        if (room) row.style.height = `${room.height}px`;
        week.forEach((day, i) => {
          const n = inRange(list, day, day).length;
          const b = el("button", { class: `day${i > 4 ? " weekend" : ""}${day.startsWith(state.month) ? "" : " outside"}${day === boot.today ? " today" : ""}${n ? "" : " free"}`, "data-day": day, tabindex: day === stop ? "0" : "-1", "aria-current": day === boot.today ? "date" : null, "aria-label": `${day === boot.today ? "Today, " : ""}${date(day)}, ${plural(n, "campaign")}`, onclick: () => dayDialog(day) }, el("span", {}, String(Number(day.slice(8)))), !n && day > boot.today && icon("plus"));
          b.style.gridColumn = i + 1; row.append(b);
        });
        bars.forEach(({ campaign: c, lane, from, span }) => {
          const parts = partsOfItem(c), days = parts.flatMap(clashDays), flagged = days.length > 0, pending = !c.merge && rounds.some((r) => r.status === "proposed" && inRound(r, c.id)), segment = [week[from], week[from + span - 1]], before = c.start < week[0] && from === 0, after = c.end > week[6] && from + span === 7;
          const b = el("button", { class: `bar ${c.merge ? "merged" : `t-${typeOf(c.category)}`} ${c.status}${before ? " before" : ""}${after ? " after" : ""}${parts.some((x) => landed.has(x.id)) ? " new" : ""}${span < 3 ? " short" : ""}`, "data-id": c.id, "data-name": c.name, "aria-label": c.merge ? `Merged: ${parts.map((x) => `${x.name}, ${x.org}, ${range(x.start, x.end)}`).join(" and ")}, ${range(c.start, c.end)}${flagged ? ", has a clash" : ""}` : `${c.name}, ${c.org}, ${range(c.start, c.end)}, ${c.category}, ${c.status}${pending ? ", waiting for approval to merge" : ""}${flagged ? ", has a clash" : ""}`, onclick: () => openItem(c) },
            c.merge ? nested(c, ...segment) : [icon(typeOf(c.category)), el("span", {}, c.name), c.status === "completed" && icon("check")], c.merge && el("i", { class: "linked" }, icon("link")), pending && icon("clock"), [...new Set(parts.map(sourceKind))].map((k) => sourceMark(k)), days.some((d) => (d.from ? d.from <= segment[1] && d.to >= segment[0] : d.mark >= segment[0] && d.mark <= segment[1])) && el("i", { class: "flag" }, icon("alert")),
            days.map(({ from: a, to: b }) => { const x = later(a, segment[0]), y = earlier(b, segment[1]); if (!a || x > y) return null; const i = el("i", { class: "hit" }); i.style.left = `${(100 * (daysIn(segment[0], x) - 1)) / span}%`; i.style.width = `${(100 * daysIn(x, y)) / span}%`; return i; }));
          b.style.gridColumn = `${from + 1} / span ${span}`; b.style.gridRow = lane + 2; row.append(b);
        });
        hidden.forEach((all, i) => { if (all) { const drawn = new Set(bars.map((b) => b.campaign.id)), live = inRange(shown, week[i], week[i]).filter((c) => !drawn.has(c.id) && c.status !== "cancelled").length, n = live || all, what = live ? "more" : "cancelled"; if (!live && stacked.matches) return; const b = el("button", { class: "more", "aria-label": `${n} ${what} on ${date(week[i])}`, onclick: () => dayDialog(week[i]) }, narrow.matches ? `+${n}` : `+${n} ${what}`); b.style.gridColumn = i + 1; b.style.gridRow = room ? 1 : MAX_LANES + 2; row.append(b); } });
        return row;
      }));
    };
    const barOf = (e) => e.target.closest?.(".bar"), peekAt = (bar, wait) => { const c = itemOf(bar.dataset.id); clearTimeout(peekTimer); if (c && !isDragging() && peeking !== c.id) peekTimer = setTimeout(() => bar.isConnected && !isDragging() && !$("dialog").open && showPeek(bar, c), wait); };
    grid.addEventListener("pointerover", (e) => { if (e.pointerType !== "mouse") return; const bar = barOf(e); if (bar) peekAt(bar, 180); else hidePeek(); });
    grid.addEventListener("pointerleave", hidePeek);
    enableDrag(grid, {
      canDrag: (id) => { const x = itemOf(id); return Boolean(boot.org && x) && partsOfItem(x).every((c) => c.status !== "cancelled" && c.end >= boot.today); },
      check: (from, to) => canMerge(itemOf(from), itemOf(to)), start: hidePeek,
      drop: (from, to) => mergeDialog(itemOf(from), itemOf(to)), refuse: (text) => toast(`${text}.`),
    });
    grid.addEventListener("focusin", (e) => { const bar = barOf(e); if (bar?.matches(":focus-visible")) peekAt(bar, 0); else hidePeek(); });
    grid.addEventListener("focusout", hidePeek);
    const dayDialog = (day) => {
      const here = inRange(shown, day, day), add = day > boot.today && el("button", { class: "primary", onclick: () => campaignDialog(null, { start: day, end: addDays(day, 4) }) }, icon("plus"), "Add a campaign from this day");
      openDialog(date(day), here.length ? [el("p", { class: "muted" }, plural(here.flatMap(partsOfItem).length, "campaign")), cards(here.map((c) => (c.merge ? roundCard(c.merge) : campaignCard(c)))), add && el("div", { class: "foot" }, add)] : empty("calendar", "No campaigns on this day", null, add));
    };
    const following = list.filter((c) => c.start > last && c.status !== "cancelled").sort((a, b) => a.start.localeCompare(b.start))[0];
    const jump = (label, name, by) => el("button", { class: "square", "aria-label": label, onclick: () => go({ month: addMonths(state.month, by) }) }, icon(name));
    return [
      el("div", { class: "row month" }, el("button", { class: state.month === thisMonth ? "on" : "", onclick: () => go({ month: thisMonth }) }, "Today"), jump("Previous month", "left", -1), jump("Next month", "right", 1), el("h2", { "aria-live": "polite" }, monthLabel(state.month)),
        monthStats(), el("div", { class: "row right" }, el("button", { "aria-label": "Key to the marks", class: `key-button screen-only${marksOpen ? " on" : ""}`, "aria-expanded": String(marksOpen), "aria-controls": "marks", onclick: (e) => { marksOpen = !marksOpen; $("marks").hidden = !marksOpen; e.currentTarget.classList.toggle("on", marksOpen); e.currentTarget.setAttribute("aria-expanded", String(marksOpen)); drawMonth?.(); } }, icon("info"), el("span", {}, "Key")), filterButton(), viewSwitch())),
      typeChips(inRange(visible({ cancelled: true, category: false }), first, last)), monthKey(),
      !inMonth.length && el("div", { class: "notice info slim" }, icon("info"), el("div", { class: "row" }, el("strong", {}, isFiltered() ? "No campaigns this month match the filters." : "No campaigns this month."), following && el("span", {}, `The next one is ${following.name}, ${range(following.start, following.end)}.`),
        following && el("button", { onclick: () => go({ month: following.start.slice(0, 7) }) }, `Go to ${monthLabel(following.start.slice(0, 7))}`), isFiltered() && el("button", { onclick: clearFilters }, "Clear filters"))),
      grid,
    ];
  },
  district: () => {
    const code = state.district;
    if (!code) {
      const tiles = boot.districts.map((d) => {
        const ahead = campaigns.filter((c) => c.status !== "cancelled" && c.end >= boot.today && c.districts.includes(d.code)).sort((a, b) => a.start.localeCompare(b.start));
        return { d, ahead, clash: overlaps.filter((o) => o.type === "clash" && o.end >= boot.today && o.districts.includes(d.code) && o.decision !== "dismissed" && !o.joint.includes(d.code)).length };
      }).sort((x, y) => (y.ahead.length > 0) - (x.ahead.length > 0) || (x.ahead[0]?.start || "").localeCompare(y.ahead[0]?.start || "") || x.d.name.localeCompare(y.d.name));
      const box = el("div", { "aria-live": "polite" });
      const draw = () => {
        const words = districtSearch.trim().toLowerCase(), found = tiles.filter(({ d }) => d.name.toLowerCase().includes(words));
        box.replaceChildren(found.length ? el("ul", { class: "places" }, found.slice(0, districtsShown).map(({ d, ahead, clash }) => el("li", {}, el("button", { class: `place${ahead.length ? "" : " none"}`, onclick: () => { visit({ district: d.code }); } }, el("h3", {}, d.name, icon("right")),
          ahead.length ? [el("span", { class: "line" }, typeTile(ahead[0].category, "small"), el("span", {}, ahead[0].name)), el("span", { class: "row" }, whenTag(ahead[0].start, ahead[0].end), clash > 0 && tag("clash", clashes(clash), "alert"), ahead.length > 1 && el("span", { class: "muted" }, `+${plural(ahead.length - 1, "more campaign")}`))] : el("span", { class: "muted" }, "Nothing planned")))))
          : empty("search", "No district matches", `Nothing is called “${districtSearch.trim()}”.`), found.length > districtsShown ? el("button", { onclick: () => { districtsShown = Infinity; draw(); } }, `Show ${found.length - districtsShown} more`) : "");
      };
      const search = el("input", { type: "search", "aria-label": "Find a district", placeholder: "Find a district", value: districtSearch, oninput: () => { districtSearch = search.value; draw(); } });
      draw();
      return [pageHead("What is coming to my district?", `Choose your district to see its campaigns and overlaps, and to get alerts ${boot.emailEnabled ? "by email or " : ""}in your own calendar. No login needed.`), el("div", { class: "search" }, icon("search"), search), box];
    }
    const name = districtName(code), ahead = visible().filter((c) => c.end >= boot.today).length;
    const upcoming = visible({ cancelled: true }).filter((c) => c.end >= boot.today).sort((a, b) => (a.status === "cancelled") - (b.status === "cancelled") || a.start.localeCompare(b.start));
    const flagged = visibleOverlaps().filter((o) => o.end >= boot.today && o.decision !== "dismissed" && !o.joint.includes(code)).sort((x, y) => (y.type === "clash") - (x.type === "clash") || x.start.localeCompare(y.start));
    const together = rounds.filter((r) => isActive(r) && r.districts.includes(code)), clash = flagged.filter((o) => o.type === "clash").length, FIRST = 5;
    const [next, ...others] = upcoming, to = (id) => () => $(id).scrollIntoView({ block: "start" });
    return [pageHead(`What is coming to ${name}`, null, el("button", { onclick: () => go({ district: "" }) }, icon("left"), "All districts"), filterButton(), el("button", { class: "primary", onclick: () => shareDialog() }, icon("bell"), `Follow ${name}`)),
      el("div", { class: "stats" }, stat({ n: ahead, label: `${ahead === 1 ? "campaign" : "campaigns"} ahead`, name: "calendar", onclick: to("coming") }), stat({ n: clash, label: clash === 1 ? "clash" : "clashes", name: "alert", kind: clash ? "clash" : "", onclick: to("meeting") }), stat({ n: flagged.length - clash, label: flagged.length - clash === 1 ? "chance to combine" : "chances to combine", name: "link", kind: "combine", onclick: to("meeting") })),
      ...busyIn(code).map((r) => notice("warn", `No time to recover: ${busyText(r)}.`)),
      !boot.org && boot.emailEnabled && ahead > 0 && el("p", { class: "muted" }, "Will some dates not work here? Follow this district by email, and tell the planners from there."),
      el("div", { class: "columns" }, ...(([first, after, meet]) => (stacked.matches ? [first, meet, after] : [el("div", {}, first, after), meet]))([
        el("section", {}, next && next.status !== "cancelled" && [section(next.start <= boot.today ? "Running now" : "Next up"), campaignCard(next, { first: true })]), el("section", {}, section(next && next.status !== "cancelled" ? "After that" : "Campaigns", { id: "coming" }),
          (next && next.status !== "cancelled" ? others : upcoming).length ? cards((next && next.status !== "cancelled" ? others : upcoming).map((c) => campaignCard(c)), stacked.matches) : empty("calendar", next ? "Nothing else is planned" : "No upcoming campaigns match")),
        el("section", {}, together.length > 0 && [section("Merged here"), cards(together.map(roundCard))], section("Overlaps to look at", { count: flagged.length, id: "meeting" }), flagged.length > 0 && overlapGuide(),
          flagged.length ? cards(flagged.slice(0, FIRST).map((o) => overlapCard(o)), stacked.matches) : empty("check", "No overlaps", "Nothing here meets another campaign."), flagged.length > FIRST && el("details", {}, el("summary", {}, `Show ${plural(flagged.length - FIRST, "more overlap")}`), cards(flagged.slice(FIRST).map((o) => overlapCard(o)), stacked.matches)))]))];
  },
  load: () => {
    const start = startOfWeek(boot.today), weeks = Array.from({ length: 12 }, (_, i) => addDays(start, i * 7)), list = visible({ dates: false });
    const rows = boot.districts.filter((d) => !state.district || d.code === state.district).map((d) => ({ d, found: weeks.map((w) => inRange(list, w, addDays(w, 6)).filter((c) => c.districts.includes(d.code))) })).sort((a, b) => Math.max(...b.found.map((f) => f.length)) - Math.max(...a.found.map((f) => f.length)) || b.found.flat().length - a.found.flat().length || a.d.name.localeCompare(b.d.name));
    const some = rows.filter((r) => r.found.some((f) => f.length)), quiet = rows.filter((r) => !some.includes(r)), narrowed = isFiltered(["category", "org", "source", "status"]);
    const busy = rows.flatMap(({ d }) => busyIn(d.code).map((r) => ({ d, r }))).sort((x, y) => y.r.campaigns.length - x.r.campaigns.length);
    const name = (d) => el("button", { class: "link", onclick: () => { visit({ tab: "district", district: d.code }); } }, d.name);
    const open = (d, w, found) => () => openDialog(`${d.name}, ${range(w, addDays(w, 6))}`, found.length >= HEAVY_WEEK && notice("warn", `${plural(found.length, "campaign")} in one week. Routine care can suffer.`), cards(found.map((c) => campaignCard(c))), el("div", { class: "foot" }, el("button", { class: "primary", onclick: () => { $("dialog").close(); visit({ tab: "district", district: d.code }); } }, `Open ${d.name}`)));
    const table = el("table", { class: "heat" }, el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "District"), weeks.map((w, i) => el("th", { scope: "col" }, i ? shortDay(w) : "This week")))),
      el("tbody", {}, some.map(({ d, found }) => el("tr", {}, el("th", { scope: "row" }, name(d), ((most) => el("small", {}, `Busiest: ${most}, ${shortDay(weeks[found.findIndex((f) => f.length === most)])}`))(Math.max(...found.map((f) => f.length)))),
        found.map((f, i) => el("td", {}, f.length ? el("button", { class: `cell h${heatStep(f.length)}`, tabindex: "-1", "aria-label": `${d.name}, week of ${shortDay(weeks[i])}, ${plural(f.length, "campaign")}`, onclick: open(d, weeks[i], f) }, String(f.length)) : el("span", {}, "·")))))));
    // One stop for the Tab key, then the arrows go from cell to cell
    const cells = [...table.querySelectorAll(".cell")];
    if (cells[0]) cells[0].tabIndex = 0;
    table.addEventListener("focusin", (e) => { if (e.target.matches(".cell")) cells.forEach((c) => { c.tabIndex = c === e.target ? 0 : -1; }); });
    table.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
      if (!step || !e.target.matches(".cell")) return;
      e.preventDefault();
      let row = e.target.closest("tr").sectionRowIndex, col = e.target.closest("td").cellIndex;
      const body = table.tBodies[0];
      do { row += step[0]; col += step[1]; } while (body.rows[row]?.cells[col] && col > 0 && !body.rows[row].cells[col].querySelector(".cell"));
      body.rows[row]?.cells[col]?.querySelector(".cell")?.focus();
    });
    return [pageHead("How much is happening at once", `Campaigns per district in each week. Weeks with ${HEAVY_WEEK} or more stand out, because routine care can suffer when campaigns pile up. Press a number to see them.${state.status === "cancelled" ? "" : " Cancelled campaigns are not counted."}`, filterButton()),
      busy.length > 0 && notice("warn", el("strong", {}, `Districts with no time to recover${narrowed ? ", counting all campaigns" : ""}`), el("ul", {}, busy.slice(0, 5).map(({ d, r }) => el("li", {}, el("button", { class: "link", onclick: () => go({ tab: "district", district: d.code }) }, d.name), `: ${busyText(r)}`))), busy.length > 5 && el("p", {}, `And ${busy.length - 5} more.`)),
      some.length > 0 && el("div", { class: "legend key" }, HEAT_LABEL.map((label, n) => keyItem(`h${n}`, label))),
      narrowed && el("p", { class: "muted" }, "Counting only campaigns that match the filters."),
      some.length ? el("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": "Campaigns per district and week" }, table) : noneMatch("Nothing is planned in the next 12 weeks"),
      quiet.length > 0 && el("details", { class: "over" }, el("summary", {}, `${plural(quiet.length, "district")} with nothing planned`), el("div", { class: "chips" }, quiet.map(({ d }) => name(d))))];
  },
  /** Every overlap once, in the order to settle them. As cards to act on, or as an agenda to go through together and print. */
  overlaps: () => {
    const meet = state.meet, isNow = (o) => o.start <= boot.today, MOST = 100;
    const every = visibleOverlaps().filter((o) => o.end >= boot.today && byId(o.a) && byId(o.b)).sort((x, y) => isNow(y) - isNow(x) || sizeOf(y) - sizeOf(x) || x.start.localeCompare(y.start)), list = state.kind ? every.filter((o) => o.type === state.kind) : every;
    const order = list.some(sizeOf) ? " Those happening now come first, then those that reach most people." : " Soonest first.";
    // A proposal waits under its own heading, so it is not listed twice
    const here = (o) => isOpen(o) && !o.waiting;
    const open = list.filter(here), moving = list.filter((o) => o.waiting && !settledHere(o)), decided = list.filter((o) => o.decision === "dismissed");
    const shownIds = new Set(visible().map((c) => c.id));
    const together = rounds.filter((r) => r.members.some((m) => m.answer !== "no" && shownIds.has(m.campaign)) && (!state.district || r.districts.includes(state.district)));
    const pending = together.filter((r) => isActive(r) && (r.status !== "agreed" || r.members.some((m) => m.answer === "waiting"))).sort((x, y) => y.late - x.late || x.replyBy.localeCompare(y.replyBy));
    const agreed = together.filter((r) => r.status === "agreed" && !pending.includes(r));
    const soon = open.filter((o) => o.start <= addDays(boot.today, SOON_DAYS)), later = open.filter((o) => o.start > addDays(boot.today, SOON_DAYS));
    const told = replies.filter((r) => !r.answer && shownIds.has(r.campaign) && (!state.district || r.district === state.district));
    const plans = visible().filter((c) => (boot.org?.role === "coordinator" ? c.answer?.state === "waiting" && c.orgId !== boot.org.id : c.answer?.state === "change" && c.orgId === boot.org?.id)).sort((x, y) => x.start.localeCompare(y.start));
    let step = 0;
    const heading = (title, count, lead, id) => section(title, { n: meet ? ++step : null, count, lead, id });
    const unchecked = visible().filter((c) => !c.districts.length && c.end >= boot.today);
    const filters = FILTERS.filter(filterValue).map(filterText);
    const openCard = (o, a, b) => el("button", { "aria-label": `Open the overlap of ${a.name} and ${b.name}`, onclick: () => openDialog("Record a decision", cards([overlapCard(o)])) }, "Open");
    const table = (rows, last, cell, when = "Decide by") => !meet ? [cards(rows.slice(0, MOST).map((o) => overlapCard(o)), true), rows.length > MOST && el("p", {}, `Showing the first ${MOST} of ${rows.length}. Filter by district to see fewer.`)] : el("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": last }, el("table", { class: "agenda stack" }, el("thead", {}, el("tr", {}, [when, "District", "Campaigns", "Why", last].map((h) => el("th", { scope: "col" }, h)), el("th", { scope: "col", class: "screen-only" }, "Details"))),
      el("tbody", {}, rows.map((o) => {
        const a = byId(o.a), b = byId(o.b), last2 = cell(o, a, b);
        return el("tr", {}, el("th", { scope: "row", "data-label": when }, o.start > boot.today && el("span", { class: "nowrap" }, date(o.start)), el("div", {}, whenTag(o.start, o.end))), el("td", { "data-label": "District" }, places(o.districts)), el("td", {}, el("div", { class: "cards" }, campaignLine(a), campaignLine(b))),
          el("td", {}, overlapTag(o), pairLine(a, b, settledHere(o) ? "settled" : o.type), !settledHere(o) && el("div", {}, o.reason), sizeOf(o) > 0 && el("div", { class: "muted" }, `To reach: ${[a, b].map((c) => reachText(reachIn(c, o.districts))).filter(Boolean).join("; ")}`), o.shared?.staff > 0 && el("div", { class: "muted" }, `${plural(o.shared.staff, "worker")} in both`)), el("td", { "data-label": last }, last2, last === "Who decides" && el("div", { class: "print-only write" }, "Agreed:")), el("td", { class: "screen-only" }, openCard(o, a, b)));
      }))));
    const undecided = (rows) => table(rows, "Who decides", (o, a, b) => whoDecides(a, b).join(", ") || "Coordinator");
    const said = (o) => `${decisionText(o.decision)} (${o.decidedBy})${o.note ? `: “${o.note}”` : ""}`, nothing = (text) => el("p", { class: "clear row" }, icon("check"), text);
    const clash = every.filter((o) => isOpen(o) && o.type === "clash").length, combine = every.filter((o) => isOpen(o) && o.type === "combine").length;
    const toggle = (kind, n, label, name) => stat({ n, label, kind, name, pressed: state.kind === kind, onclick: () => go({ kind: state.kind === kind ? "" : kind }) });
    const mode = el("div", { class: "switch screen-only", role: "group", "aria-label": "Show as" }, [[false, "Cards", "list"], [true, "Meeting", "people"]].map(([on, label, name]) => el("button", { "aria-pressed": String(meet === on), onclick: () => go({ meet: on, kind: "" }) }, icon(name), label)));
    // With one kind chosen, only the overlaps of that kind are listed
    const only = Boolean(state.kind), settled = decided.length + agreed.length, all = open.length + moving.length + pending.length + settled, ahead = visible().filter((c) => c.end >= boot.today).length;
    const to = (id) => () => $(id).scrollIntoView({ block: "start" }), meter = el("i", {});
    meter.style.width = `${all ? (100 * settled) / all : 0}%`;
    const jump = (n, one, many, id, name) => n > 0 && stat({ n, label: n === 1 ? one : many, name, kind: "act", onclick: to(id) });
    const none = isFiltered() && !every.length && !together.length && !plans.length && !told.length;
    return [
      meet ? pageHead("Coordination meeting", "An agenda to go through together. Agree what to do about each overlap, then press Open to record it.", mode, filterButton(), untangleButton(), el("button", { class: "screen-only", onclick: () => print() }, icon("print"), "Print or save as PDF"))
        : pageHead("Campaigns that meet in the same district", `Within ${boot.windowDays} days of each other. Settle the first ones first, or switch to Meeting to go through them together.`, mode, filterButton(), untangleButton()),
      startsWithMine() && !state.org && el("p", { class: "muted" }, "Showing only what concerns your campaigns. ", el("button", { class: "link", onclick: () => go({ org: "*" }) }, "Show everyone's")),
      meet && el("p", { class: "muted" }, `As of ${date(boot.today)}. ${filters.length ? `Showing: ${filters.join(", ")}.` : "All districts and organisations."} ${plural(ahead, "campaign")} running or ahead.`),
      !meet && el("div", { class: "stats" }, toggle("clash", clash, clash === 1 ? "open clash" : "open clashes", "alert"), toggle("combine", combine, combine === 1 ? "open chance to combine" : "open chances to combine", "link"),
        !only && jump(plans.length, boot.org?.role === "coordinator" ? "plan to answer" : "plan to change", boot.org?.role === "coordinator" ? "plans to answer" : "plans to change", "plans", "calendar"), !only && jump(pending.length, "merge to approve", "merges to approve", "pending", "people")),
      !meet && overlapGuide(), !meet && !boot.org && el("p", { class: "muted" }, "Sign in to record a decision on your own campaigns."),
      meet && el("div", { class: "stats" }, stat({ n: soon.length, label: "to decide now", name: "alert", kind: soon.length ? "clash" : "", onclick: to("now") }), stat({ n: later.length, label: "to decide next", name: "clock", kind: "act", onclick: to("next") }), moving.length > 0 && stat({ n: moving.length, label: moving.length === 1 ? "date to change" : "dates to change", name: "calendar", onclick: to("moving") }), stat({ n: pending.length, label: pending.length === 1 ? "merge to approve" : "merges to approve", name: "link", onclick: to("pending") }), stat({ n: settled, label: "settled", name: "check", kind: "good", onclick: to("settled") })),
      ...(none ? [noneMatch("No overlaps match these filters.")] : [
      all > 0 && !only && el("div", { class: "progress good" }, el("strong", {}, `${settled} of ${all} settled`), el("div", { class: "meter", "aria-hidden": "true" }, meter)),
      heading("Decide now", soon.length, `These campaigns meet within ${SOON_DAYS} days, or already do.${order}`, "now"), soon.length ? undecided(soon) : nothing(isFiltered() ? "Nothing urgent matches the filters." : "Nothing urgent."),
      heading("Decide next", later.length, `These meet more than ${SOON_DAYS} days from now, so there is still time to move dates.${order}`, "next"), later.length ? undecided(later) : nothing("Nothing else is waiting."),
      ...(moving.length ? [heading("Dates still to change", moving.length, "It was agreed that one of them moves, but they still meet. Each closes by itself when the dates change.", "moving"), table(moving, "Agreed", said)] : []),
      ...(plans.length && !only ? [boot.org.role === "coordinator" ? heading("Plans waiting for your answer", plans.length, "A partner planned these. Accept the plan, or say what should change. The partner is told.", "plans") : heading("Your plans to change", plans.length, "A coordinator asked for a change. Open the campaign to see why, and edit it.", "plans"), cards(plans.map((c) => (boot.org.role === "coordinator" ? planCard(c) : campaignCard(c))), true)] : []),
      ...(told.length && !only ? [heading("Dates that will not work in a district", told.length, "People in the district said so. The owner changes the dates, or says why they stay."), cards(told.map((r) => replyCard(r, true)), true)] : []),
      ...(only || (!meet && !pending.length) ? [] : [heading("Merges waiting for approval", pending.length, "Someone still has to agree. Late answers come first.", "pending"), pending.length ? cards(pending.map(roundCard), true) : nothing("None waiting.")]),
      heading("Already settled", only ? decided.length : settled, "Check that what was agreed is happening.", "settled"), agreed.length > 0 && !only && cards(agreed.map(roundCard), true), decided.length ? table(decided, "Decision", said, "Meets on") : (only || !agreed.length) && el("p", { class: "muted" }, "Nothing settled yet."),
      ...(unchecked.length && !only ? [heading("Could not be checked: no district", unchecked.length, "Overlaps are found by district, so these campaigns cannot be compared with others. Ask the owner to add districts where the campaign was created."), cards(unchecked.map((c) => campaignCard(c)), true)] : []),
      ]),
    ];
  },
  impact: () => {
    const box = el("div", { class: "metrics", "aria-live": "polite" });
    const lead = (kind, n, share, label, why) => { const bar = el("i", {}); bar.style.width = `${Math.min(100, share)}%`; return el("div", { class: kind }, el("dt", {}, label), el("dd", { class: "n" }, n), el("dd", { class: "meter", "aria-hidden": "true" }, bar), el("dd", { class: "why" }, why)); };
    const group = (title, name, rows) => el("section", { class: "panel" }, el("h3", {}, icon(name), title), el("dl", {}, rows.filter(Boolean).map(([n, one, many]) => el("div", {}, el("dt", {}, n === 1 ? one : many), el("dd", {}, number.format(n))))));
    const draw = (m) => box.replaceChildren(
      el("dl", { class: "leads" },
        lead("partner", `${m.outsideHcmPercent}%`, m.outsideHcmPercent, "come from outside HCM", `Of ${m.campaigns} campaigns here. Without this calendar they would not be seen side by side.`),
        lead("brand-k", `${m.freshPercent}%`, m.freshPercent, "of partner campaigns are kept up to date", `Added, changed or checked in the last ${m.freshDays} days.`),
        lead("combine", `${m.overlapsActedBeforeStart} of ${m.overlapsFlagged}`, m.overlapsFlagged ? (100 * m.overlapsActedBeforeStart) / m.overlapsFlagged : 0, "overlaps settled in time", "Before the campaigns met: marked as no problem, merged, or a campaign moved or cancelled.")),
      el("div", { class: "groups" },
        group("Partners taking part", "people", [[m.partnersActive, "partner organisation with campaigns", "partner organisations with campaigns"], [m.imports, "plan or file imported", "plans and files imported"], [m.emailUpdates, "plan confirmed or changed from an email", "plans confirmed or changed from an email"]]),
        group("Working together", "link", [[m.jointRounds, "merge agreed", "merges agreed"], [m.districtReplies, "time a district said that dates will not work", "times a district said that dates will not work"], boot.askEnabled && [m.questions, "question typed to the calendar", "questions typed to the calendar"]]),
        group("Reaching people", "bell", [[m.emailSubscribers, "email subscriber", "email subscribers"], [m.alertsSent, "alert email sent", "alert emails sent"], [m.icsDownloads, "calendar feed download or refresh", "calendar feed downloads and refreshes"]])));
    const load = () => api("GET", "/api/metrics").then((m) => { metrics = m; draw(m); }).catch((e) => { if (!metrics) box.replaceChildren(notice("bad", `${e.message} `, el("button", { onclick: () => { load(); } }, "Try again"))); });
    if (metrics) draw(metrics); else box.replaceChildren(el("p", { class: "muted reading" }, "Counting…"));
    load();
    return [pageHead("Calendar report", "Who takes part, whether plans are kept up to date, and whether overlaps are settled in time."), box];
  },
};

/* ---------- page ---------- */
/** The buttons at the top. A phone keeps the main one and puts the rest in a menu, so that the calendar starts higher. */
const accountButtons = () => {
  const add = el("button", { class: "primary", "aria-label": "Add campaign", onclick: () => campaignDialog() }, icon("plus"), narrow.matches ? "Add" : "Add campaign");
  const who = boot.org && el("button", { class: "who", title: "Your organisation", "aria-label": narrow.matches ? boot.org.name : null, onclick: profileDialog }, avatar(boot.org.name), !narrow.matches && el("span", {}, boot.org.name));
  const others = [!boot.org && ["Sign in or join", () => signInDialog(), "user"], ["Import", () => importDialog(), "upload"], ["Follow", () => shareDialog(), "bell"]].filter(Boolean);
  if (!narrow.matches) return [who, ...others.map(([label, onclick, name]) => el("button", { onclick, "aria-label": label }, icon(name), el("span", {}, label))), add];
  const menu = el("div", { id: "menu", popover: "auto" }, others.map(([label, act, name]) => el("button", { onclick: () => { menu.hidePopover(); act(); } }, icon(name), label)));
  const open = el("button", { class: "dots square", "aria-label": "More actions", popovertarget: "menu" }, icon("dots"));
  menu.addEventListener("beforetoggle", () => { const r = open.getBoundingClientRect(); menu.style.top = `${r.bottom + scrollY + 4}px`; menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 210))}px`; });
  return [add, who, open, menu];
};
/** The tabs are one row. Where they do not fit, they slide, and fade at the side that has more. */
const fadeTabs = () => {
  const t = $("tabs");
  t.classList.toggle("more-left", t.scrollLeft > 4);
  t.classList.toggle("more-right", t.scrollWidth - t.clientWidth - t.scrollLeft > 4);
};
const drawTabs = () => {
  const t = $("tabs"), at = t.scrollLeft;
  t.replaceChildren(...TABS.map(([id, label, name]) => el("button", { "aria-current": state.tab === id ? "page" : null, onclick: () => go({ tab: id, meet: false }) }, icon(name), label)));
  t.scrollLeft = at;
  const box = t.getBoundingClientRect(), r = t.querySelector("[aria-current]")?.getBoundingClientRect();
  if (r && r.right > box.right - 32) t.scrollLeft += r.right - box.right + 48;
  else if (r && r.left < box.left + 32) t.scrollLeft += r.left - box.left - 48;
  fadeTabs();
};
/** Redrawing replaces every control. Finds the new copy of the focused one, so keyboard users keep their place. */
const rememberFocus = () => {
  const active = document.activeElement;
  const area = active?.closest?.("#account, #tabs, #filters, #view");
  if (!area || active === area) return () => {};
  const nameOf = (e) => e.getAttribute("aria-label") || (e.closest("label")?.firstChild || e).textContent;
  const name = nameOf(active);
  const alike = () => [...area.querySelectorAll(active.tagName)].filter((e) => nameOf(e) === name);
  const position = alike().indexOf(active);
  return () => (alike()[position] || $("view")).focus({ preventScroll: true });
};
const filtersNode = $("filters");
/** What is drawn now, and how to tell one folded part from another, so that a redraw leaves them open. */
let drawn = "";
const cardOf = (node) => { const card = node.closest(".card"), names = [...(card?.querySelectorAll(".line .name") || [])]; return `${names[0]?.textContent || ""} ${names.at(-1)?.textContent || ""} ${card?.querySelector("h3")?.textContent || ""}`; };
const labelOf = (d) => `${cardOf(d)} ${d.querySelector("summary").textContent.replace(/\d+/g, "")}`;
const typedIn = () => [...document.querySelectorAll("#view .card input:not([type])")];
const inputOf = (x) => `${cardOf(x)} ${x.getAttribute("aria-label") || x.closest("label")?.textContent || ""}`;
const clearFilters = () => go({ ...Object.fromEntries(FILTERS.map((k) => [k, ""])), kind: "", org: startsWithMine() ? "*" : "" });
const filterText = (k) => (k === "district" ? districtName(state[k]) : k === "from" ? `From ${date(state[k])}` : k === "to" ? `To ${date(state[k])}` : k === "source" ? (state[k] === "hcm" ? "HCM" : "Partners") : k === "status" ? capital(state[k]) : filterValue(k));
const without = (k) => go({ [k]: k === "org" && startsWithMine() ? "*" : "" });
const render = () => {
  const restoreFocus = rememberFocus(), same = drawn === `${state.tab} ${state.district}`, opened = same ? new Set([...document.querySelectorAll("#view details[open]")].map(labelOf)) : new Set(), typed = same ? new Map(typedIn().filter((x) => x.value).map((x) => [inputOf(x), x.value])) : new Map();
  drawn = `${state.tab} ${state.district}`;
  hidePeek();
  const { hcm } = boot, source = $("source");
  source.textContent = hcm.live ? (hcm.error ? `${hcm.error}. Showing the last good copy.` : hcm.lastSync ? `HCM campaigns are live. Last read ${new Date(hcm.lastSync).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "Reading campaigns from HCM…") : "Not connected to HCM.";
  source.className = hcm.live ? (hcm.error ? "bad" : hcm.lastSync ? "live" : "") : "";
  $("account").replaceChildren(...accountButtons().filter(Boolean));
  $("ask").hidden = !boot.askEnabled;
  drawTabs();
  const pick = (key, label, options) => field(label, select([["", "All"], ...options], filterValue(key), { onchange: (e) => go({ [key]: e.target.value || (key === "org" && startsWithMine() ? "*" : "") }) }));
  const day = (key, label) => field(label, el("input", { type: "date", value: state[key], onchange: (e) => go({ [key]: e.target.value, ...(key === "from" && e.target.value ? { month: e.target.value.slice(0, 7) } : {}) }) }));
  const none = state.tab === "impact" || (state.tab === "district" && !state.district);
  filtersNode.hidden = none || (panelCloses() && !filtersOpen);
  const shown = filtersHere();
  const controls = {
    district: () => pick("district", "District", boot.districts.map((d) => [d.code, d.name])),
    category: () => pick("category", "Category", [...new Set([...campaigns.map((c) => c.category), state.category].filter(Boolean))].sort().map((c) => [c, c])),
    org: () => pick("org", "Organisation", [...new Set([...campaigns.map((c) => c.org), boot.org?.role === "partner" && boot.org.name, filterValue("org")].filter(Boolean))].sort((a, b) => (b === boot.org?.name) - (a === boot.org?.name) || a.localeCompare(b)).map((o) => [o, o === boot.org?.name ? `${o} (you)` : o])),
    source: () => pick("source", "Source", [["hcm", "HCM"], ["partner", "Partners"]]),
    status: () => pick("status", "Status", boot.statuses.map((s) => [s, capital(s)])),
    from: () => day("from", "From"), to: () => day("to", "To"),
  };
  filtersNode.replaceChildren(...shown.map((k) => controls[k]()), isFiltered(shown) ? el("button", { onclick: clearFilters }, "Clear filters") : "");
  drawMonth = null;
  const view = $("view"), content = views[state.tab]().flat(3).filter(Boolean);
  view.replaceChildren(...content);
  // The filters open under the row that holds their button. Closed, the ones in use stay in sight and can be taken off
  const head = view.querySelector(".month, .page-head");
  if (head) head.after(filtersNode); else view.prepend(filtersNode);
  const on = none || !filtersNode.hidden ? [] : shown.filter(filterValue);
  if (on.length) filtersNode.after(el("div", { class: "chips active-filters", role: "group", "aria-label": "Filters in use" }, on.map((k) => el("span", { class: "chip" }, filterText(k), el("button", { type: "button", "aria-label": `Remove filter ${filterText(k)}`, onclick: () => without(k) }, icon("close")))), el("button", { class: "link", onclick: clearFilters }, "Clear all")));
  if (opened.size) view.querySelectorAll("details").forEach((d) => { if (opened.has(labelOf(d))) d.open = true; });
  if (typed.size) typedIn().forEach((x) => { if (typed.has(inputOf(x))) x.value = typed.get(inputOf(x)); });
  drawMonth?.();
  restoreFocus();
  document.title = `${state.tab === "district" && state.district ? districtName(state.district) : PAGES.find(([id]) => id === state.tab)[1]} - Shared campaign calendar`;
  const news = state.tab === "calendar" ? `${state.view === "list" ? "All campaigns" : monthLabel(state.month)}, ${plural((state.view === "list" ? visible({ cancelled: true }) : inRange(visible({ cancelled: true }), `${state.month}-01`, addDays(`${addMonths(state.month, 1)}-01`, -1))).length, "campaign")}` : state.tab === "overlaps" ? plural(visibleOverlaps().filter((o) => o.end >= boot.today).length, "overlap") : "";
  if ($("news").textContent !== news) $("news").textContent = news;
};

try {
  await refresh();
  readHash();
  render();
  narrow.addEventListener("change", render);
  $("tabs").addEventListener("scroll", fadeTabs, { passive: true });
  stacked.addEventListener("change", render);
  addEventListener("resize", fadeTabs);
  addEventListener("scroll", hidePeek, { passive: true, capture: true });
  addEventListener("keydown", (e) => { if (e.key === "Escape") hidePeek(); });
  let frame = 0;
  addEventListener("resize", () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (!drawMonth || narrow.matches) return; const restoreFocus = rememberFocus(); drawMonth(); restoreFocus(); }); });
  $("ask").addEventListener("click", () => askDialog());
  // The address holds the view, so this link cannot use it to jump
  document.querySelector(".skip").addEventListener("click", (e) => { e.preventDefault(); $("view").focus(); });
  const outside = (e) => { const r = $("dialog").getBoundingClientRect(); return e.target === $("dialog") && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  let pressedOutside = false; // selecting text and letting go outside is not a click outside
  $("dialog").addEventListener("pointerdown", (e) => { pressedOutside = outside(e); });
  $("dialog").addEventListener("click", (e) => { if (!pressedOutside || !outside(e)) return; if (!touched) $("dialog").close(); else if (!warned && !keeps) mayClose(); });
  $("dialog").addEventListener("cancel", (e) => { if (e.target === $("dialog") && !mayClose()) e.preventDefault(); });
  $("dialog").addEventListener("input", () => { touched = true; if (warned) { warned = false; $("dialog").querySelector(".leaving")?.remove(); } });
  $("dialog").addEventListener("close", () => { fromChat = false; document.body.append(toastNode); if (document.activeElement === document.body) $("view").focus({ preventScroll: true }); });
  addEventListener("hashchange", () => {
    // Back asks before it closes a half-filled form or a code that is shown once, like the close button
    if ($("dialog").open && !mayClose()) { history.pushState(null, "", lastHash || "#"); return; }
    if ($("dialog").open) { touched = false; $("dialog").close(); }
    const y = history.state?.y;
    readHash(); render();
    if (y !== undefined) scrollTo(0, y);
  });
  addEventListener("beforeunload", (e) => { if ($("dialog").open && touched && !keeps) e.preventDefault(); });
  $("tabs").addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) e.target.scrollIntoView({ block: "nearest", inline: "center" }); });
  // Others add campaigns while this page is open. Do not redraw under someone who is typing.
  setInterval(async () => { if (document.hidden || isDragging() || peeking || $("dialog").open || [...document.querySelectorAll("#view .card details[open], #view .card input")].some((x) => (x.matches("input") ? x.value : true)) || $("menu")?.matches(":popover-open") || /INPUT|SELECT/.test(document.activeElement?.tagName)) return; try { await refresh(); render(); } catch { /* next time */ } }, 60000);
} catch (e) {
  $("view").replaceChildren(el("p", { class: "error" }, `The calendar could not be loaded: ${e.message}`));
}
