import { addDays, addMonths, busyStretches, inRange, layoutWeek, monthWeeks, startOfWeek } from "./layout.js";

const TABS = [["calendar", "Calendar"], ["district", "My district"], ["overlaps", "Overlaps"], ["load", "District load"], ["meeting", "Meeting"], ["impact", "Impact"]];
const FILTERS = ["district", "category", "org", "source", "status", "from", "to"];
const SOON_DAYS = 14; // in a meeting, settle these first
const MAX_LANES = 6, MIN_LANES = 2; // on a phone: campaigns shown in each week, and the room an empty week keeps
const STATUS_HELP = {
  planned: "Dates may still change. Shown with a dashed border.",
  confirmed: "Dates are fixed. Shown as a solid bar.",
  completed: "The campaign has finished. Shown as a light bar with a ✓.",
  cancelled: "Will not take place. Shown crossed out and left out of overlaps. Followers who were emailed about it are told.",
};
const HEAVY_WEEK = 3; // this many campaigns in one district in one week is worth a look

const narrow = matchMedia("(max-width: 40rem)");
/** On smaller screens the Ask button floats over the corner, so the month has to end above it. */
const floating = matchMedia("(max-width: 56rem)");

let boot, campaigns = [], overlaps = [], rounds = [], replies = [];
const state = { tab: "calendar", month: null, view: "month" };

/* ---------- helpers ---------- */
const $ = (id) => document.getElementById(id);
/** Builds an element. Text always goes in as text, never as HTML, because partners write it. */
const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([k, v]) => {
    if (v === undefined || v === null || v === false) return;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (k === "value") node.value = v;
    else node.setAttribute(k, v === true ? "" : v);
  });
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};
const api = async (method, path, body) => {
  const res = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "The server could not be reached");
  return data;
};
let toastTimer;
const toast = (message) => { $("toast").textContent = message; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").textContent = ""; }, 6000); };
const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const date = (day) => fmt.format(new Date(day));
const range = (a, b) => (a === b ? date(a) : `${date(a)} – ${date(b)}`);
const districtName = (code) => boot.districts.find((d) => d.code === code)?.name || code;
const places = (codes) => (codes.length === 0 ? "District not set yet" : codes.length === boot.districts.length ? `All ${codes.length} districts` : codes.length > 4 ? `${codes.slice(0, 3).map(districtName).join(", ")} and ${codes.length - 3} more` : codes.map(districtName).join(", "));
const sourceKind = (c) => (c.source === "HCM" ? "hcm" : "partner");
/** A partner campaign that is now in HCM belongs under both: its owner is a partner, and HCM runs it. */
const fromSource = (c, kind) => sourceKind(c) === kind || (kind === "hcm" && Boolean(c.inHcm));
const hcmMark = () => el("b", { class: "mark" }, "HCM");
const byId = (id) => campaigns.find((c) => c.id === id);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const decisionLabel = { clash: "Needs a date change", dismissed: "No problem" };
const decisionText = (d) => decisionLabel[d];
const roundLabel = { proposed: "Waiting for a reply", agreed: "Agreed", review: "Needs another look", done: "Finished", ended: "Not going ahead" };
const sharedLabel = { visit: "Same visit", staff: "Staff", transport: "Transport", training: "Training" };
const refusedLabel = { withdrew: "withdrew its proposal for a joint round", left: "left the joint round", declined: "declined a joint round" };
const typeLabel = { clash: "Clash", combine: "Chance to combine" };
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
const whatsApp = (text, tab, district = state.district) => el("a", { class: "button screen-only", target: "_blank", rel: "noopener noreferrer", href: `https://wa.me/?text=${encodeURIComponent(`${text}\n${boot.publicUrl}/#${new URLSearchParams({ tab, ...(district ? { district } : {}) })}`)}` }, "Share on WhatsApp");
/** Both kinds offer the same three answers. This says which one is usual, and that one comes first. */
const usualAnswer = {
  clash: "They get in each other's way. Usually one of them moves its dates. You can also plan a joint round, for example to split the villages between you.",
  combine: "They could help each other. Usually you plan a joint round, so one visit does both.",
};

/** Where people come to act, an organisation first sees its own. Choosing "All" is remembered as "*". */
const startsWithMine = () => ["overlaps", "meeting"].includes(state.tab) && Boolean(boot.org) && boot.org.role !== "coordinator" && campaigns.some((c) => c.orgId === boot.org.id);
const filterValue = (k) => (k !== "org" ? state[k] : state.org === "*" ? "" : state.org || (startsWithMine() ? boot.org.name : ""));
const isFiltered = (keys = FILTERS) => keys.some((k) => filterValue(k));
/** Campaigns that match the filters. District load leaves out the dates, because its weeks are fixed. Lists also ask for cancelled ones; counts do not. */
const visible = ({ dates = true, cancelled = false } = {}) => campaigns.filter((c) => (state.status ? c.status === state.status : cancelled || c.status !== "cancelled")
  && (!state.district || c.districts.includes(state.district)) && (!state.category || c.category === state.category)
  && (!filterValue("org") || c.org === filterValue("org")) && (!state.source || fromSource(c, state.source)) && (!dates || ((!state.from || c.end >= state.from) && (!state.to || c.start <= state.to))));
/** With a district chosen, only what happens there counts as an overlap. */
const isHere = (o) => !state.district || o.districts.includes(state.district);
const overlapsOf = (c) => overlaps.filter((o) => o.a === c.id || o.b === c.id);
const settledHere = (o) => (state.district ? o.decision === "dismissed" || o.joint.includes(state.district) : o.settled);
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
  state.tab = TABS.some(([id]) => id === p.get("tab")) ? p.get("tab") : p.get("district") && !p.get("tab") ? "district" : "calendar";
  state.month = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.get("month")) ? p.get("month") : boot.today.slice(0, 7);
  state.view = p.get("view") === "list" ? "list" : "month";
  FILTERS.forEach((k) => { state[k] = p.get(k) || ""; });
};
const go = (changes) => {
  Object.assign(state, changes);
  const p = new URLSearchParams({ tab: state.tab });
  if (state.month !== boot.today.slice(0, 7)) p.set("month", state.month);
  if (state.view === "list") p.set("view", "list");
  FILTERS.forEach((k) => state[k] && p.set(k, state[k]));
  history.replaceState(null, "", `#${p}`);
  render();
};
const refresh = async () => {
  const [b, c, o, r, p] = await Promise.all([api("GET", "/api/bootstrap"), api("GET", "/api/campaigns"), api("GET", "/api/overlaps"), api("GET", "/api/rounds"), api("GET", "/api/replies")]);
  replies = p.replies; boot = b; campaigns = c.campaigns; overlaps = o.overlaps; rounds = r.rounds;
};

/* ---------- dialog and forms ---------- */
/** A click outside closes a pop-up, unless someone has started to fill it in. */
let touched = false;
/** True while a pop-up was opened from the chat, so it can offer the way back. */
let fromChat = false;
const openDialog = (title, ...content) => {
  const d = $("dialog");
  touched = false;
  d.replaceChildren(el("div", { class: "dialog-head" }, el("h2", { id: "dialog-title" }, title), el("button", { type: "button", class: "icon", "aria-label": "Close", onclick: () => d.close() }, "×")), ...(fromChat ? [el("p", {}, el("button", { type: "button", class: "link", onclick: () => askDialog() }, "‹ Back to the conversation"))] : []), ...content.filter(Boolean));
  if (d.open) d.querySelector(".icon").focus();
  else d.showModal();
  d.scrollTop = 0;
};
const field = (label, control, hint) => el("label", { class: "field" }, el("span", {}, label), control, hint && el("small", { class: "muted" }, hint));
const select = (options, value, props = {}) => {
  const s = el("select", props, options.map(([v, text]) => el("option", { value: v }, text)));
  s.value = value ?? "";
  return s;
};
/** Runs a form's action, keeps the button from being pressed twice, and shows errors in place. */
const form = (fields, submitText, action) => {
  const error = el("p", { class: "error", role: "alert" });
  const button = el("button", { class: "primary" }, submitText);
  return el("form", { onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = "";
    button.disabled = true;
    try { await action(e.target); } catch (x) { error.textContent = x.message; } finally { button.disabled = false; }
  } }, fields, error, button);
};

const signInDialog = (then) => {
  const done = async (message) => { await refresh(); render(); toast(message); if (then) then(); else $("dialog").close(); };
  openDialog("Sign in or join",
    el("p", {}, "Viewing needs no account. To add campaigns, your organisation needs an access code."),
    el("div", { class: "two panels" },
      form([el("h3", {}, "Sign in"), el("p", { class: "muted" }, "Your organisation already has a code."), field("Organisation", el("input", { name: "name", required: true, autocomplete: "organization" })), field("Access code", el("input", { name: "code", type: "password", required: true, autocomplete: "current-password" }))], "Sign in", async (f) => {
        await api("POST", "/api/login", { name: f.name.value, code: f.code.value });
        await done("Signed in");
      }),
      form([el("h3", {}, "New here? Join in one step"), el("p", { class: "muted" }, "You get an access code straight away."), field("Organisation name", el("input", { name: "name", required: true, minlength: 2, maxlength: 80 }))], "Get an access code", async (f) => {
        const { code, org } = await api("POST", "/api/join", { name: f.name.value });
        await refresh(); render();
        openDialog(`Welcome, ${org.name}`, el("p", {}, "Save this access code. It is shown only once, and your colleagues need it to sign in."), el("p", { class: "code" }, code), el("button", { class: "primary", onclick: () => (boot.emailEnabled ? contactDialog(then) : then ? then() : $("dialog").close()) }, "I have saved it"));
        touched = true; // shown only once, so a stray click must not lose it
      })));
};
/** Where an organisation hears that its campaigns overlap another, without having to look. */
const contactDialog = (then) => {
  const { contact, name } = boot.org;
  const finish = () => (then ? then() : $("dialog").close());
  const save = async (email) => { await api("POST", "/api/contact", { email }); await refresh(); render(); };
  openDialog(then ? "Get told about overlaps" : `Alert email for ${name}`,
    el("p", {}, "We email this address when one of your campaigns overlaps another, or when someone records a decision about it."),
    contact && el("p", { class: contact.confirmed ? "clear" : "muted" }, contact.confirmed ? `Alerts go to ${contact.email}.` : `Waiting for ${contact.email} to confirm. Check that inbox.`),
    boot.emailEnabled ? form([field("Contact email", el("input", { name: "email", type: "email", required: true, autocomplete: "email", value: contact?.email }), "Organisations whose campaigns overlap yours see this address in their alert, so they can contact you.")], contact ? "Change address" : "Send me alerts", async (f) => {
      await save(f.email.value);
      toast("Check that inbox and confirm. Alerts start after that.");
      finish();
    }) : el("p", { class: "muted" }, "Email is not set up on this server."),
    el("div", { class: "row" }, contact && el("button", { onclick: async () => { try { await save(""); toast("Address removed"); finish(); } catch (e) { toast(e.message); } } }, "Remove address"), then && el("button", { onclick: finish }, "Skip for now")));
};
/** Initials stand in for a logo, for example CT for Child Health Trust. */
const avatar = (name) => { const words = name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)); return el("i", { class: "avatar", "aria-hidden": "true" }, [words[0], words.length > 1 && words.at(-1)].filter(Boolean).map((w) => [...w][0].toUpperCase()).join("") || "?"); };
/** What the organisation has here, what waits for it, and its settings. */
const profileDialog = () => {
  const { org } = boot, coordinator = org.role === "coordinator";
  const own = campaigns.filter((c) => c.orgId === org.id && c.status !== "cancelled").length;
  const toDecide = overlaps.filter((o) => o.open && o.end >= boot.today && (coordinator || [o.a, o.b].some((id) => byId(id)?.orgId === org.id))).length;
  const toAnswer = rounds.filter((r) => isActive(r) && r.members.some((m) => m.answer !== "no" && (m.answer === "waiting" || m.look) && actsFor(byId(m.campaign)))).length;
  const none = Object.fromEntries(FILTERS.map((k) => [k, ""]));
  const tile = (n, label, view) => el("button", { type: "button", onclick: () => { $("dialog").close(); go({ ...none, ...view }); } }, el("strong", {}, String(n)), el("span", {}, label));
  const { contact } = org;
  openDialog("Your organisation",
    el("div", { class: "profile" }, avatar(org.name), el("div", {}, el("h3", {}, org.name), el("span", { class: "muted" }, coordinator ? "Coordinator: can decide any overlap and answers for HCM campaigns" : "Partner organisation"))),
    el("div", { class: "tiles" }, tile(own, own === 1 ? "campaign" : "campaigns", { tab: "calendar", org: org.name }), tile(toDecide, `${toDecide === 1 ? "overlap" : "overlaps"} to decide`, { tab: "overlaps", org: coordinator ? "" : org.name }), tile(toAnswer, `joint ${toAnswer === 1 ? "round" : "rounds"} to answer`, { tab: "meeting", org: coordinator ? "" : org.name })),
    el("div", { class: "setting" }, el("div", {}, el("strong", {}, "Alert email"), el("div", { class: contact?.confirmed ? "clear" : "muted" }, contact ? (contact.confirmed ? contact.email : `${contact.email}, waiting to be confirmed`) : boot.emailEnabled ? "Not set. Add one to hear about overlaps." : "Email is not set up on this server.")),
      (boot.emailEnabled || contact) && el("button", { type: "button", onclick: () => contactDialog() }, contact ? "Change" : "Add email")),
    el("div", { class: "setting" }, el("div", {}, el("strong", {}, "Sign out"), el("div", { class: "muted" }, "You need your access code to sign in again.")),
      el("button", { type: "button", onclick: async () => { try { await api("POST", "/api/logout", {}); await refresh(); $("dialog").close(); render(); toast("Signed out"); } catch (e) { toast(e.message); } } }, "Sign out")));
};
const needOrg = (action) => (boot.org ? action() : signInDialog(action));

const campaignDialog = (existing = null, preset = {}) => {
  const c = existing ? { ...existing, ...preset } : { status: "planned", start: addDays(boot.today, 30), end: addDays(boot.today, 34), districts: state.district ? [state.district] : [], ...preset };
  const result = el("div", { class: "check", "aria-live": "polite" });
  const search = el("input", { type: "search", placeholder: "Find a district", "aria-label": "Find a district" });
  const boxes = boot.districts.map((d) => el("label", { class: "tick" }, el("input", { type: "checkbox", name: "districts", value: d.code, checked: c.districts.includes(d.code) }), d.name));
  search.addEventListener("input", () => boxes.forEach((b) => { b.hidden = !b.textContent.toLowerCase().includes(search.value.trim().toLowerCase()); }));
  const statusHelp = el("span", { "aria-live": "polite" }, STATUS_HELP[c.status]);
  const read = (f) => ({ name: f.name.value, category: f.category.value, start: f.start.value, end: f.end.value, status: f.status.value, source: f.source.value, microplan: f.microplan.value, districts: [...f.querySelectorAll("[name=districts]:checked")].map((x) => x.value) });

  const useDates = ({ start, end }) => { node.start.value = start; node.end.value = end; check(); };
  /** A chance to combine should bring campaigns together, not only offer dates that move them apart. */
  const joinDates = (o, input) => (o.type === "combine" && o.other.start > boot.today && (o.other.start !== input.start || o.other.end !== input.end)
    ? el("div", {}, el("button", { type: "button", onclick: () => useDates(o.other) }, `Join these dates: ${range(o.other.start, o.other.end)}`)) : null);
  let checkNumber = 0, timer;
  const check = async () => {
    const mine = ++checkNumber, input = read(node);
    if (!input.districts.length || !input.start || !input.end) return result.replaceChildren(el("p", { class: "muted" }, "Choose districts and dates to see what else is planned."));
    const { overlaps: found, suggestion } = await api("POST", "/api/check", { ...input, id: existing?.id }).catch(() => ({ overlaps: [], suggestion: null }));
    if (mine !== checkNumber) return; // a newer answer is on its way
    result.replaceChildren(
      found.length ? el("strong", {}, `${plural(found.length, "campaign")} within ${boot.windowDays} days in these districts`) : el("strong", { class: "clear" }, "No overlap on these dates"),
      el("ul", {}, found.slice(0, 5).map((o) => el("li", {}, el("span", { class: `tag ${o.type}` }, typeLabel[o.type]), ` ${o.other.name} (${o.other.org}), ${range(o.other.start, o.other.end)}. ${o.reason}`, joinDates(o, input)))),
      suggestion ? el("button", { type: "button", onclick: () => useDates(suggestion) }, `Avoid overlaps: ${range(suggestion.start, suggestion.end)}`) : "");
  };
  const node = form([
    field("Campaign name", el("input", { name: "name", value: c.name, required: true, maxlength: 120 })),
    field("Category", el("input", { name: "category", value: c.category, required: true, list: "categories", maxlength: 80 }), "Pick one or type your own"),
    el("datalist", { id: "categories" }, boot.categories.map((x) => el("option", { value: x }))),
    el("div", { class: "two" }, field("Start date", el("input", { name: "start", type: "date", value: c.start, required: true })), field("End date", el("input", { name: "end", type: "date", value: c.end, required: true }))),
    el("fieldset", {}, el("legend", {}, "Districts"), search, el("div", { class: "ticks" }, boxes)),
    result,
    el("div", { class: "two" }, field("Status", select(boot.statuses.filter((s) => c.id || s !== "cancelled").map((s) => [s, s === "cancelled" ? "Cancelled (tells followers)" : s[0].toUpperCase() + s.slice(1)]), c.status, { name: "status", onchange: (e) => { statusHelp.textContent = STATUS_HELP[e.target.value]; } }), statusHelp), field("Planned in (tool)", el("input", { name: "source", value: c.source || "Manual entry", maxlength: 60 }), "For example DHIS2 or a spreadsheet")),
    field("Microplan link (optional)", el("input", { name: "microplan", type: "url", value: c.microplan, maxlength: 500, placeholder: "https://" }), "Only you, your joint round partners and coordinators see it. We save the link, never the file."),
    existing && roundsOf(c).length > 0 && el("p", { class: "muted" }, "This campaign is in a joint round. If you move it away from the agreed dates, the others are asked to look again."),
  ].filter(Boolean), existing ? "Save changes" : "Add campaign", async (f) => {
    const saved = await api(existing ? "PUT" : "POST", `/api/campaigns${existing ? `/${existing.id}` : ""}`, read(f));
    await refresh();
    $("dialog").close();
    go({ month: f.start.value.slice(0, 7) });
    toast(saved.result === "unchanged" ? "Nothing had changed" : existing ? "Changes saved" : "Campaign added. Everyone can see it now.");
  });
  node.addEventListener("input", (e) => { if (e.target !== search) { clearTimeout(timer); timer = setTimeout(check, 250); } });
  openDialog(existing ? "Edit campaign" : "Add a campaign", node);
  check();
};

/* ---------- import: a pasted plan, any file, or our template ---------- */
/** The plan being checked. It outlives the pop-up, so signing in or closing it by mistake loses nothing. */
let plan = null;
const fileText = (file) => new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result).split(",")[1] ?? ""); r.onerror = () => fail(new Error("This file could not be opened")); r.readAsDataURL(file); });
const MAX_FILE_MB = 4;
const importDialog = () => {
  if (plan) return reviewDialog();
  const kinds = boot.planEnabled ? ".xlsx,.docx,.pdf,.csv,.txt" : ".xlsx,.csv";
  const area = el("textarea", { name: "text", rows: 6, maxlength: 60000, "aria-label": "Your plan", placeholder: "For example: Vitamin A in Bellary 11-15 March, deworming the week after." });
  const status = el("div", { "aria-live": "polite" });
  let file = null, busy = false;
  const read = el("button", { class: "primary", onclick: async () => {
    if (busy) return;
    if (!file && !area.value.trim()) { status.replaceChildren(el("p", { class: "error" }, boot.planEnabled ? "Paste your plan, or choose a file." : "Choose a file.")); return; }
    busy = true; read.disabled = true;
    status.replaceChildren(el("p", { class: "muted reading" }, "Reading your plan…"));
    const mine = status;
    try {
      const r = await api("POST", "/api/import/read", file ? { file: await fileText(file) } : { text: area.value });
      if (!r.rows.length) throw new Error("No campaigns were found. Check that the plan names places and dates.");
      plan = { by: r.by, more: r.more, rows: r.rows.map((x) => ({ ...x, on: !x.over })) };
      if (mine.isConnected && $("dialog").open) reviewDialog();
      else toast("Your plan is ready to check. Open Import.");
    } catch (e) { status.replaceChildren(el("p", { class: "error", role: "alert" }, e.message)); } finally { busy = false; read.disabled = false; }
  } }, "Read my plan");
  const chosen = el("span", { class: "muted" }, "or drop it here");
  const clear = el("button", { type: "button", class: "link", hidden: true, onclick: () => take(null) }, "Remove");
  const input = el("input", { type: "file", accept: kinds, onchange: () => input.files[0] && take(input.files[0]) });
  const take = (f) => {
    status.replaceChildren();
    if (f && f.size > MAX_FILE_MB * 1024 * 1024) { status.replaceChildren(el("p", { class: "error" }, `Choose a file under ${MAX_FILE_MB} MB.`)); f = null; }
    file = f; input.value = "";
    chosen.textContent = f ? f.name : "or drop it here"; clear.hidden = !f; area.disabled = Boolean(f);
    touched = Boolean(f) || Boolean(area.value);
    if (f) read.focus();
  };
  const drop = el("div", { class: "drop" }, el("label", { class: "button" }, input, "Choose a file"), chosen, clear);
  const box = el("div", { class: "plan" }, boot.planEnabled && area, drop);
  ["dragover", "dragleave", "drop"].forEach((type) => box.addEventListener(type, (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    box.classList.toggle("over", type === "dragover");
    if (type === "drop" && e.dataTransfer.files[0]) take(e.dataTransfer.files[0]);
  }));
  openDialog("Add your campaigns from a plan",
    el("p", {}, boot.planEnabled ? "Paste an email or a plan, or choose a file: Excel, Word, PDF or CSV. You check every campaign before it is published." : "Choose an Excel or CSV file made from our template. You check every campaign before it is published."),
    box, status, el("div", { class: "row" }, read, el("a", { href: "/api/template.csv" }, boot.planEnabled ? "Or use our template" : "Download the template")));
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

  const cards = mine.rows.map((r) => {
    const e = r.entry, state = el("div", { "aria-live": "polite" }), title = el("strong", {}), line = el("div", {});
    const set = (key) => (ev) => { e[key] = ev.target.value; r.worked = r.worked.filter((w) => w !== key); paint(); later(); };
    const chips = el("div", { class: "chips" });
    const drawChips = () => chips.replaceChildren(
      ...e.districts.map((d) => el("span", { class: "chip" }, districtName(d), el("button", { type: "button", "aria-label": `Remove ${districtName(d)}`, onclick: () => { e.districts = e.districts.filter((x) => x !== d); changed(); } }, "×"))),
      ...r.unknown.map((d) => el("span", { class: "chip bad" }, `${d}?`, el("button", { type: "button", "aria-label": `Remove ${d}`, onclick: () => { r.unknown = r.unknown.filter((x) => x !== d); changed(); } }, "×"))));
    const changed = () => { r.worked = r.worked.filter((w) => w !== "districts"); drawChips(); paint(); later(); };
    const add = select([["", "Add a district"], ...boot.districts.map((d) => [d.code, d.name])], "", { "aria-label": "Add a district", onchange: () => { if (add.value && !e.districts.includes(add.value)) { e.districts = [...e.districts, add.value]; r.unknown = r.unknown.slice(1); changed(); } add.value = ""; } });
    const tick = el("input", { type: "checkbox", checked: r.on, "aria-label": `Include ${e.name}`, onchange: () => { r.on = tick.checked; paint(); later(); } });
    const edit = el("details", { open: r.errors.length > 0 && r.on }, el("summary", {}, "Edit"),
      field("Campaign name", el("input", { value: e.name, maxlength: 120, oninput: set("name") })),
      field("Category", el("input", { value: e.category, maxlength: 80, list: "plan-categories", oninput: set("category") })),
      el("div", { class: "two" }, field("Start date", el("input", { type: "date", value: e.start, oninput: set("start") })), field("End date", el("input", { type: "date", value: e.end, oninput: set("end") }))),
      el("div", { class: "field" }, el("span", {}, "Districts"), chips, add),
      field("Status", select(boot.statuses.map((s) => [s, s[0].toUpperCase() + s.slice(1)]), e.status, { onchange: set("status") })));
    const paint = () => {
      title.textContent = e.name || "No name yet";
      line.textContent = [e.category || "type?", e.start && e.end ? range(e.start, e.end) : e.start ? `from ${date(e.start)}, end date?` : "dates?", e.districts.length || r.unknown.length ? [e.districts.length && places(e.districts), ...r.unknown.map((d) => `${d}?`)].filter(Boolean).join(", ") : "district?"].join(" · ");
      card.classList.toggle("off", !r.on);
      const worked = r.worked.filter((w) => fieldLabel[w]);
      const moved = r.was && (r.was.start !== e.start || r.was.end !== e.end);
      state.replaceChildren(...[
        r.on && r.errors.map((x) => el("p", { class: "error" }, x)),
        r.over && el("p", { class: "muted" }, "Already over."),
        r.on && r.organiser && r.organiser.toLowerCase() !== boot.org?.name.toLowerCase() && el("p", { class: "muted" }, `The plan says ${r.organiser} runs this. Untick it if it is not yours.`),
        r.on && worked.length > 0 && el("p", { class: "warn" }, `Please check the ${new Intl.ListFormat("en").format(worked.map((w) => fieldLabel[w]))}: worked out from the plan.`),
        r.on && r.action === "update" && el("p", {}, moved ? `Updates your campaign. It was ${range(r.was.start, r.was.end)}. ` : "Updates your campaign. ", !e.reference && el("button", { type: "button", class: "link", onclick: () => { r.asNew = true; check(); } }, "It is a new one instead")),
        r.on && r.asNew && el("p", {}, "Will be added as a new campaign. ", el("button", { type: "button", class: "link", onclick: () => { r.asNew = false; check(); } }, "Undo")),
        r.on && r.action === "same" && el("p", { class: "muted" }, "Already in the calendar. Publishing says it is still correct."),
        r.on && r.action === "hcm" && el("p", { class: "muted" }, "Already in HCM, which decides its dates. Nothing changes."),
        r.on && r.overlaps.slice(0, 3).map((o) => el("p", {}, el("span", { class: `tag ${o.type}` }, typeLabel[o.type]), ` ${o.other.name} (${o.other.org}), ${range(o.other.start, o.other.end)}. ${o.reason}`)),
        r.on && r.overlaps.length > 3 && el("p", { class: "muted" }, `And ${r.overlaps.length - 3} more.`),
        r.on && !r.errors.length && !r.over && !r.overlaps.length && e.status !== "cancelled" && !["same", "hcm"].includes(r.action) && el("p", { class: "clear" }, "No overlap on these dates"),
      ].flat().filter(Boolean));
    };
    const card = el("li", { class: "card found" }, el("label", { class: "tick" }, tick, title), line, state, r.quote && el("p", { class: "quote" }, `“${r.quote}”`), edit);
    drawChips();
    return { card, paint };
  });

  const draw = () => {
    cards.forEach((c) => c.paint());
    const on = mine.rows.filter((r) => r.on), count = (test) => on.filter(test).length;
    const clash = count((r) => r.overlaps.some((o) => o.type === "clash")), combine = count((r) => r.overlaps.some((o) => o.type === "combine")), ask = count((r) => r.errors.length);
    head.replaceChildren(el("p", {}, el("strong", {}, `${plural(mine.rows.length, "campaign")} found.`), ...[
      clash && ` ${clash} ${clash === 1 ? "clashes" : "clash"} with another campaign.`, combine && ` ${combine} could be combined.`, ask && ` ${ask} ${ask === 1 ? "needs" : "need"} your answer.`].filter(Boolean)),
    mine.more ? el("p", { class: "warn" }, "The plan has more campaigns than can be read at once. Publish these, then send the rest.") : "");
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
      await refresh();
      const first = chosen.map((x) => x.entry.start).sort().find((d) => d >= boot.today) || chosen[0].entry.start;
      $("dialog").close();
      go({ month: first.slice(0, 7) });
      toast([r.created && `${r.created} added`, r.updated && `${r.updated} updated`, r.unchanged && `${r.unchanged} unchanged`].filter(Boolean).join(", ") + (left.length ? `. ${left.length} still ${left.length === 1 ? "needs" : "need"} your answer: open Import.` : ". Everyone can see your plan now."));
    } catch (e) { problem.textContent = e.message; publish.disabled = false; }
  };
  // After signing in, some rows may turn out to be campaigns the organisation already has, so they are shown once more
  publish.addEventListener("click", () => (boot.org ? save() : signInDialog(reviewDialog)));
  openDialog("Check your campaigns", head, el("datalist", { id: "plan-categories" }, boot.categories.map((x) => el("option", { value: x }))), el("ul", { class: "cards" }, cards.map((c) => c.card)), problem,
    el("div", { class: "row publish" }, publish, el("button", { onclick: () => { plan = null; importDialog(); } }, "Start again")), !boot.org && el("p", { class: "muted" }, "You sign in or join when you publish. It takes one step."));
  touched = true;
  draw();
  check();
};

const feedUrl = () => { const p = new URLSearchParams(); if (state.district) p.set("district", state.district); if (state.category) p.set("category", state.category); return `${boot.publicUrl}/calendar.ics${p.size ? `?${p}` : ""}`; };
const shareDialog = () => {
  const url = feedUrl();
  const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(url);
  const what = state.district ? `Campaigns and overlaps in ${districtName(state.district)}` : "All campaigns";
  const choose = state.district ? "" : " Choose a district first to follow only that one, with its overlaps.";
  // Other people's calendar apps cannot reach a server that runs only on this computer
  openDialog("Follow without logging in",
    ...(local ? [
      el("p", {}, `${what}, as a file for your own calendar. It is a copy of today's plan.${choose}`),
      el("div", { class: "row" }, el("a", { class: "button", href: "/calendar.ics" + new URL(url).search }, "Download calendar file")),
      el("p", { class: "muted" }, "Download the file again to get the latest dates."),
    ] : [
      el("p", {}, `${what} appear in your own calendar and stay up to date.${choose}`),
      el("div", { class: "row" }, el("a", { class: "button", href: url.replace(/^https?:/, "webcal:") }, "Open in Outlook or Apple Calendar"), el("a", { class: "button", href: url }, "Download a copy")),
      field("Feed address, for Google Calendar: Other calendars, From URL", el("input", { readonly: true, value: url, onfocus: (e) => e.target.select() }), "Your calendar app decides how often it checks for changes. This can take a day."),
    ]),
    boot.emailEnabled ? form([el("h3", {}, "Or get email alerts"), field("Email", el("input", { name: "email", type: "email", required: true, autocomplete: "email" })), field("District", select([["", "Choose a district"], ...boot.districts.map((d) => [d.code, d.name])], state.district, { name: "district", required: true }))], "Send me alerts", async (f) => {
      await api("POST", "/api/subscriptions", { email: f.email.value, district: f.district.value });
      f.replaceChildren(el("p", { class: "clear" }, "Check your inbox and confirm. Alerts start after that."));
      touched = false;
    }) : el("p", { class: "muted" }, "Email alerts are not set up on this server."));
};

/* ---------- drafts in HCM ---------- */
const askedFor = (c) => c.hcm?.status === "asked";
const onHcm = async (c, body, message) => { const r = await api("POST", `/api/campaigns/${c.id}/hcm`, body); await refresh(); $("dialog").close(); render(); toast(r.reference ? `Draft created in HCM: ${r.reference}` : message); };
const createDraftDialog = (c) => openDialog("Create a draft in HCM?",
  el("p", {}, el("strong", {}, c.name), ` (${c.org})`, el("br"), `${c.category}, ${range(c.start, c.end)}`, el("br"), c.districts.map(districtName).join(", ")),
  el("p", {}, "It will not start until someone completes the setup in HCM. Once the draft exists, this calendar takes its name, dates and districts from HCM."),
  form([], "Create draft", () => onHcm(c, { action: "create" })));
/** A partner's request, for a coordinator to answer. The owner sees it too, and can take it back. */
const requestCard = (c) => {
  const undecided = overlapsOf(c).filter((o) => (o.open || o.waiting) && o.end >= boot.today).length;
  const reason = el("input", { name: "reason", required: true, maxlength: 300, "aria-label": "Reason", placeholder: "Reason, for the campaign's owner" });
  return el("li", { class: "card partner" },
    el("p", {}, nameLink(c), ` (${c.org})`), el("p", {}, `${range(c.start, c.end)} · ${c.category} · ${places(c.districts)}`),
    el("p", { class: undecided ? "warn" : "muted" }, undecided ? `${plural(undecided, "overlap")} still open. Settle ${undecided === 1 ? "it" : "them"} first if the dates may change.` : "No overlap is still open."),
    c.hcm.problem && el("p", { class: "error" }, `${c.hcm.problem} Ask ${c.org} to change it first.`),
    boot.org.role === "coordinator" ? [el("div", { class: "row" }, el("button", { class: "primary", disabled: Boolean(c.hcm.problem), onclick: () => createDraftDialog(c) }, "Create draft in HCM")),
      el("details", {}, el("summary", {}, "Decline"), form([reason], "Decline", () => onHcm(c, { action: "decline", reason: reason.value }, "Declined. The owner can see your reason.")))]
      : el("p", { class: "muted" }, "Waiting for a coordinator."));
};
/** For the owner: how to get this campaign into HCM, and what became of the request. */
const hcmPanel = (c) => {
  if (!c.hcm || boot.org?.id !== c.orgId) return null;
  const { status, by, reason, problem } = c.hcm;
  const said = { asked: "You asked for a draft. A coordinator will answer.", declined: `${by} declined: “${reason}”`, returned: "The draft was removed in HCM. This is your own entry again." }[status];
  const press = (action, message) => async (e) => { e.target.disabled = true; try { await onHcm(c, { action }, message); } catch (x) { e.target.disabled = false; toast(x.message); } };
  return el("div", { class: "setting" }, el("div", {}, el("strong", {}, "Run it in HCM"), el("div", { class: "muted" }, said || "A coordinator can create a draft there from what you entered."), status !== "asked" && problem && el("div", { class: "muted" }, problem)),
    status === "asked" ? el("button", { onclick: press("withdraw", "Request withdrawn") }, "Withdraw") : !problem && el("button", { onclick: press("ask", "Request sent. A coordinator will see it on the Meeting page.") }, status ? "Ask again" : "Ask to run this in HCM"));
};

/** HCM does not hold this link, so its owner can change it even when the rest comes from HCM. */
const microplanDialog = (c) => openDialog("Microplan link", el("p", {}, c.name), form([
  field("Link (leave empty to remove it)", el("input", { name: "microplan", type: "url", value: c.microplan, maxlength: 500, placeholder: "https://" }), "Only you, your joint round partners and coordinators see it. We save the link, never the file."),
], "Save link", async (f) => {
  await api("PUT", `/api/campaigns/${c.id}`, { microplan: f.microplan.value });
  await refresh(); $("dialog").close(); render(); toast("Microplan link saved");
}));

const detailsDialog = (c) => {
  const related = overlapsOf(c);
  const here = related.filter(isHere), elsewhere = related.filter((o) => !isHere(o));
  openDialog(c.name,
    el("dl", {}, [["Organisation", c.org], ["Category", c.category], ["Dates", range(c.start, c.end)], ["Districts", c.districts.length > 4 ? c.districts.map(districtName).join(", ") : c.districts.length ? places(c.districts) : "Not set yet, so overlaps cannot be checked."], ["Status", c.status], ...(c.targets ? [["To reach", reachText(reachIn(c, Object.keys(c.targets)))]] : []), ...(c.progress ? [["Progress", el("span", { class: isLate(c) ? "warn" : "" }, c.progress.map(progressText).join("; "), ". Phones that have not sent their data yet are not counted.")]] : []), ...(c.districtDates ? [["Different dates", Object.entries(c.districtDates).map(([d, [s, e]]) => `${districtName(d)}: ${range(s, e)}`).join("; ")]] : []), ["Planned in", c.source], ...(c.inHcm ? [["Now in HCM", c.inHcm]] : []), ...(c.microplan ? [["Microplan", el("a", { href: c.microplan, target: "_blank", rel: "noopener noreferrer" }, "Open the microplan")]] : []), ...(c.tell && toldText(c.tell) ? [["Workers", el("span", { class: c.tell.outdated ? "warn" : "clear" }, toldText(c.tell))]] : []), ["Last changed or checked", date(new Date(c.updated).toISOString().slice(0, 10))]].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    repliesOf(c).length > 0 && el("h3", {}, "From the districts"), repliesOf(c).length > 0 && el("ul", { class: "cards" }, repliesOf(c).map((r) => replyCard(r))),
    roundsOf(c).length > 0 && el("h3", {}, "Joint round"), roundsOf(c).length > 0 && el("ul", { class: "cards" }, roundsOf(c).map(roundCard)),
    related.length > 0 && el("h3", {}, state.district ? `${plural(here.length, "overlap")} in ${districtName(state.district)}` : plural(related.length, "overlap")),
    el("ul", { class: "cards" }, here.map(overlapCard)),
    elsewhere.length > 0 && el("details", {}, el("summary", {}, `${plural(elsewhere.length, "overlap")} in other districts`), el("ul", { class: "cards" }, elsewhere.map(overlapCard))),
    hcmPanel(c), boot.org?.role === "coordinator" && boot.org.id !== c.orgId && askedFor(c) && el("h3", {}, "Asked to run this in HCM"), boot.org?.role === "coordinator" && askedFor(c) && el("ul", { class: "cards" }, requestCard(c)),
    el("div", { class: "row" },
      el("button", { class: "primary", onclick: () => needOrg(() => campaignDialog(null, { start: c.start, end: c.end, districts: c.districts })) }, "Add another on these dates"),
      boot.org?.id === c.orgId && !c.inHcm && el("button", { onclick: () => campaignDialog(c) }, "Edit"),
      boot.org?.id === c.orgId && !c.inHcm && c.status !== "cancelled" && c.end >= boot.today && el("button", { title: "Tells everyone you checked these dates today", onclick: async () => { try { await api("POST", `/api/campaigns/${c.id}/confirm`, {}); await refresh(); $("dialog").close(); render(); toast("Thank you. Others can see these dates were checked today."); } catch (e) { toast(e.message); } } }, "Still correct"),
      boot.org?.id === c.orgId && c.inHcm && el("button", { onclick: () => microplanDialog(c) }, c.microplan ? "Change microplan link" : "Add microplan link"),
      c.tell && el("button", { onclick: () => whoToTellDialog(c) }, "Who to tell"),
      boot.org && boot.org.id !== c.orgId && c.status !== "cancelled" && c.start > boot.today && c.districts.length > 0 && el("button", { onclick: () => wontWorkDialog(c) }, "Dates will not work"),
      (c.source === "HCM" || c.inHcm) && el("span", { class: "muted" }, c.inHcm ? "Its dates come from HCM. Change them there." : "Read from HCM. Change it there.")));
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
  const line = (row) => {
    const found = row.ids.map(byId).filter(Boolean);
    return el("li", {}, row.type && el("span", { class: `tag ${row.type}` }, typeLabel[row.type]), row.type && " ",
      found.map((c, i) => [i > 0 && el("br"), link(c), ` (${c.org}), ${range(c.start, c.end)}, ${c.category}${c.status === "planned" ? ", not confirmed yet" : c.status === "cancelled" ? ", cancelled" : ""}`]).flat(),
      el("div", { class: "muted" }, row.note || (found[0] && places(found[0].districts))));
  };
  /** One line for each place, month and so on. The bar only repeats the number, so screen readers skip it. */
  const counted = (groups) => {
    const most = Math.max(...groups.map((g) => g.count), 1), bar = (n) => { const b = el("i", { "aria-hidden": "true" }); b.style.width = `${(100 * n) / most}%`; return b; };
    const table = (list) => el("ul", { class: "counts" }, list.map((g) => el("li", {}, el("span", {}, g.label, g.text?.includes(", ") && el("small", { class: "muted" }, g.text.slice(g.text.indexOf(", ") + 2))), el("span", { class: "track" }, bar(g.count)), el("strong", {}, g.count))));
    return [table(groups.slice(0, ROWS_SHOWN)), groups.length > ROWS_SHOWN && el("details", {}, el("summary", {}, `Show ${groups.length - ROWS_SHOWN} more`), table(groups.slice(ROWS_SHOWN)))];
  };
  /** What a special search found: a table, or a short list when it is one line. Days are written as everywhere else. */
  const found = ({ columns, rows }) => {
    const show = (v) => (v === null || v === undefined ? "–" : /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? monthLabel(v) : String(v).replace(/\b\d{4}-\d\d-\d\d\b/g, (day) => (Number.isNaN(Date.parse(day)) ? day : date(day))));
    const cell = (r, i) => { const c = r.id && byId(r.id), at = c ? Math.max(r.cells.indexOf(c.name), 0) : -1; return i === at ? link(c) : show(r.cells[i]); };
    const name = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    if (rows.length === 1) return el("dl", {}, columns.flatMap((c, i) => [el("dt", {}, name(c)), el("dd", {}, cell(rows[0], i))]));
    const body = (list) => list.map((r) => el("tr", {}, columns.map((_, i) => el("td", {}, cell(r, i)))));
    const lines = el("tbody", {}, body(rows.slice(0, ROWS_SHOWN))), more = rows.length > ROWS_SHOWN && el("button", { type: "button", class: "link", onclick: () => { lines.append(...body(rows.slice(ROWS_SHOWN))); more.remove(); } }, `Show ${rows.length - ROWS_SHOWN} more`);
    return [el("div", { class: "found", tabindex: "0", role: "region", "aria-label": "Search result" }, el("table", {}, el("thead", {}, el("tr", {}, columns.map((c) => el("th", { scope: "col" }, name(c))))), lines)), more];
  };
  /** Numbered through the whole reply, so that "the second one" means what people see. */
  const answer = (a, from) => el("div", {}, el("strong", {}, a.title), a.text && el("p", {}, a.text), a.groups?.length > 0 && counted(a.groups), a.table && found(a.table),
    a.rows.length > 0 && el("ol", { start: from }, a.rows.slice(0, ROWS_SHOWN).map(line)),
    a.rows.length > ROWS_SHOWN && el("details", {}, el("summary", {}, `Show ${a.rows.length - ROWS_SHOWN} more`), el("ol", { start: from + ROWS_SHOWN }, a.rows.slice(ROWS_SHOWN).map(line))));
  const bubble = ({ question, reply }) => {
    let from = 1;
    return [el("p", { class: "you" }, question), el("div", { class: "said" }, !reply ? el("p", { class: "muted" }, "Checking the calendar…") : [reply.note && el("p", { class: "warn" }, reply.note), reply.steps && el("ol", { class: "steps" }, reply.steps.map((s) => el("li", { value: s.n }, el("strong", {}, s.title), " ", s.text))), reply.text && el("p", {}, reply.text), reply.card && el("dl", {}, reply.card.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])), ...reply.answers.map((a) => { const node = answer(a, from); from += a.rows.length; return node; }), reply.special && reply.answers.length > 0 && el("p", { class: "muted" }, "This needed a special search. Check it in the calendar before you rely on it.")])];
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
    next.replaceChildren(...(busy ? [] : (last ? last.reply?.next || [] : examples()).map((s) => el("button", { type: "button", class: s.create ? "primary" : null, onclick: () => (s.create ? create() : s.add ? leave(() => needOrg(() => campaignDialog(null, s.add))) : say(s.label, s.form)) }, s.label))));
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
  node.classList.add("ask");
  node.addEventListener("input", (e) => e.stopPropagation()); // the conversation is kept, so a click outside may close this
  const again = el("button", { type: "button", class: "link", onclick: () => { chat = { org: mine.org, entries: [] }; saveChat(); askDialog(); } }, "Start again");
  openDialog("Ask the calendar",
    el("p", { class: "muted" }, "Ask about campaigns, dates and overlaps, or add a campaign. Claude, an AI service, reads your question; the calendar finds the answer. Do not type personal details. ", again), log, next, node);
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
const keyItem = (kind, text) => el("span", {}, el("i", { class: kind }), text);
const nameLink = (c) => el("button", { class: "link", onclick: () => detailsDialog(c) }, c.name);
const overlapGuide = () => el("p", { class: "muted" }, "Clash: they get in each other's way, because the same people could be reached twice or the same health workers are needed. Usually one moves its dates. Chance to combine: one visit could do both. Usually you plan a joint round. These are suggestions, and you decide.",
  boot.org && " Everyone can see your answer. It does not change either campaign's dates.");
const whoDecides = (a, b) => [...new Set([a, b].filter((c) => c.source !== "HCM").map((c) => c.org))];
const pairRounds = (o) => rounds.filter((r) => [o.a, o.b].every((id) => r.members.some((m) => m.campaign === id)));

const roundCard = (r) => {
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
  const answerText = (m) => (m.answer === "no" ? `${m.how === "withdrew" ? "withdrew the proposal" : m.how}: “${m.reason}”` : byId(m.campaign).status === "cancelled" ? "campaign cancelled" : m.answer === "waiting" ? "has not replied" : m.look ? "asked to look again" : "accepted");
  return el("li", { class: `card round ${r.status}` },
    el("div", { class: "row" }, el("span", { class: `tag ${r.status}` }, `🔗 Joint round: ${roundLabel[r.status]}`), el("strong", {}, places(r.districts))),
    el("p", {}, `${range(r.start, r.end)} · Led by ${r.lead} · Sharing: ${r.shared.map((k) => sharedLabel[k].toLowerCase()).join(", ")}`),
    el("ul", { class: "sides" }, r.members.filter((m) => byId(m.campaign)).map((m) => { const c = byId(m.campaign); return el("li", {}, nameLink(c), ` (${c.org}), ${answerText(m)}`,
      m.answer !== "no" && c.status !== "cancelled" && isActive(r) && (c.start > r.start || c.end < r.end) && el("div", { class: "warn" }, `Agreed ${range(r.start, r.end)}, but ${c.source === "HCM" || c.inHcm ? "HCM still says" : "this campaign says"} ${range(c.start, c.end)}.${actsFor(c) ? c.source === "HCM" || c.inHcm ? " Change it in HCM." : " Use Edit to change it." : ""}`)); })),
    r.note && el("p", { class: "muted" }, `${r.createdBy}: “${r.note}”`),
    r.status === "review" && el("p", { class: "warn" }, `${r.changes.join(" ")}${r.blocked ? " Leave this round and plan a new one." : " Does the plan still work?"}`),
    waiting.length > 0 && isActive(r) && el("p", { class: r.late ? "error" : "muted" }, `${r.late ? "Late: the reply was due" : "Reply by"} ${date(r.replyBy)}. Waiting for ${[...new Set(waiting.map((c) => (c.source === "HCM" ? "a coordinator, who answers for HCM" : c.org)))].join(", ")}.`),
    isActive(r) && mine.length > 0 && !asked && !r.blocked && !r.started && el("details", {}, el("summary", {}, "Can no longer take part?"), reason, error, el("div", { class: "row" }, sayNo)),
    isActive(r) && mine.length > 0 && (asked || r.blocked) && el("div", { class: "decide" }, el("strong", {}, "Your answer"), reason, error,
      el("div", { class: "row" },
        asked && !r.blocked && el("button", { class: "primary", onclick: send("answer", () => ({ answer: "yes" }), "You accepted the joint round") }, mine.some((m) => m.answer === "waiting") ? "Accept" : "Still works for us"), sayNo)),
    canInvite && el("details", {}, el("summary", {}, "Invite another campaign"), el("div", { class: "row" }, invited, el("button", { onclick: (e) => { if (invited.value) send("invite", () => ({ campaign: invited.value }), "Invitation saved")(e); } }, "Invite"))));
};

/** Proposes working together. Links the campaigns; never changes either one. */
const planDialog = (o, note = "") => {
  const a = byId(o.a), b = byId(o.b);
  const free = o.districts.filter((d) => !o.joint.includes(d) && !o.talking.includes(d));
  const later = (x, y) => (x > y ? x : y), earlier = (x, y) => (x < y ? x : y);
  const both = [later(a.start, b.start), earlier(a.end, b.end)]; // the days they share, or else the first campaign's dates
  const [start, end] = both[0] <= both[1] ? both : [a.start, a.end];
  const leads = [...new Map([a, b].map((c) => [c.orgId, c.org === "HCM" ? "HCM campaign team" : c.org])), ...(boot.org.role === "coordinator" ? [[boot.org.id, boot.org.name]] : [])];
  const parts = el("div", { class: "ticks", hidden: true }, ["staff", "transport", "training"].map((k) => el("label", { class: "tick" }, el("input", { type: "checkbox", name: "part", value: k }), sharedLabel[k])));
  const how = (value, label, checked) => el("label", { class: "tick" }, el("input", { type: "radio", name: "how", value, checked, onchange: () => { parts.hidden = value === "visit"; } }), label);
  openDialog("Plan a joint round",
    el("p", {}, `${a.name} (${a.org}), ${range(a.start, a.end)}`, el("br"), `${b.name} (${b.org}), ${range(b.start, b.end)}`),
    el("p", { class: "muted" }, "This links the two campaigns. Each keeps its own dates, owner and results, and nothing is sent to HCM."),
    form([
      el("fieldset", {}, el("legend", {}, "Where?"), el("div", { class: "ticks" }, free.map((d) => el("label", { class: "tick" }, el("input", { type: "checkbox", name: "place", value: d, checked: d === state.district || free.length === 1 }), districtName(d))))),
      el("fieldset", {}, el("legend", {}, "What is shared?"), how("visit", "Same visit: one team delivers both", true), how("parts", "Only some things"), parts),
      el("div", { class: "two" }, field("Joint dates, from", el("input", { name: "start", type: "date", value: start, required: true })), field("To", el("input", { name: "end", type: "date", value: end, required: true })),
        field("Who leads?", select(leads, boot.org.id === a.orgId || boot.org.id === b.orgId ? boot.org.id : leads[0][0], { name: "lead" })), field("Reply by", el("input", { name: "replyBy", type: "date", min: boot.today, value: later(boot.today, earlier(addDays(boot.today, 7), addDays(o.start, -1))), required: true }))),
      field("Note (optional)", el("input", { name: "note", value: note, maxlength: 300 }), "Everyone can see it."),
    ], actsFor(a) && actsFor(b) ? "Save joint round" : "Send proposal", async (f) => {
      const ticked = (name) => [...f.querySelectorAll(`[name=${name}]:checked`)].map((x) => x.value);
      const r = await api("POST", "/api/rounds", { key: o.key, districts: ticked("place"), shared: f.how.value === "visit" ? ["visit"] : ticked("part"), start: f.start.value, end: f.end.value, lead: f.lead.value, replyBy: f.replyBy.value, note: f.note.value });
      await refresh(); $("dialog").close(); render();
      toast(r.status === "agreed" ? "Joint round saved" : "Proposal saved. The other side can now accept or decline.");
    }));
};

const overlapCard = (o) => {
  const a = byId(o.a), b = byId(o.b);
  if (!a || !b) return null;
  const type = o.decision === "clash" ? "clash" : o.type;
  const linked = pairRounds(o), refused = linked.findLast((r) => r.status === "ended" && r.members.some((m) => m.answer === "no"));
  const no = refused?.members.find((m) => m.answer === "no");
  const canDecide = boot.org && (boot.org.role === "coordinator" || [a.orgId, b.orgId].includes(boot.org.id));
  const decide = (decision) => async (e) => {
    e.target.disabled = true;
    try { await api("POST", "/api/overlaps/decision", { key: o.key, decision, note: e.target.closest("li").querySelector("input").value }); await refresh(); $("dialog").close(); render(); toast(decision === "clash" ? "Saved. It stays open until the dates change." : "Decision saved"); } catch (x) { e.target.disabled = false; toast(x.message); }
  };
  const deciders = whoDecides(a, b);
  // One side could once record "run together" on its own. That is a wish until the other side agrees to a joint round
  const wish = o.decision === "combine", decided = Boolean(o.decision) && !wish;
  const others = [...new Set([a, b].map((c) => (c.org === "HCM" ? "The HCM campaign team" : c.org)))].filter((name) => name !== o.decidedBy);
  return el("li", { class: `card ${o.decision === "dismissed" ? "quiet" : type}` },
    el("div", { class: "row" }, el("span", { class: `tag ${type}` }, typeLabel[type]), el("strong", {}, places([...o.districts].sort((x, y) => (y === state.district) - (x === state.district))))),
    el("p", {}, nameLink(a), ` (${a.org}), ${range(a.start, a.end)}`, el("br"), nameLink(b), ` (${b.org}), ${range(b.start, b.end)}`),
    el("p", { class: "muted" }, o.reason),
    sizeOf(o) > 0 && el("p", {}, `To reach here: ${[a, b].map((c) => [c, reachText(reachIn(c, o.districts))]).filter(([, t]) => t).map(([c, t]) => `${c.name}, ${t}`).join("; ")}.`),
    o.shared?.staff > 0 && el("p", { class: "warn" }, `${plural(o.shared.staff, "health worker")} ${o.shared.staff === 1 ? "is" : "are"} assigned to both campaigns.`),
    o.shared?.storeCount > 0 && el("p", { class: "warn" }, o.shared.stores.length ? `Both use ${listNames(o.shared.stores, o.shared.storeCount)}.` : `Both use the same ${o.shared.storeCount === 1 ? "store" : `${o.shared.storeCount} stores`}.`),
    [a, b].filter(isLate).map((c) => el("p", { class: "warn" }, `${c.name} may run late: ${progressText(c.progress.find((p) => p.late))}.`)),
    wish && o.open && el("p", { class: "warn" }, `${o.decidedBy} would like to run these together.${others.length ? ` ${new Intl.ListFormat("en-GB").format(others)} ${others.length === 1 ? "has" : "have"} not agreed yet.` : ""}${o.note ? ` “${o.note}”` : ""}`),
    decided && el("p", {}, `${o.decidedBy} decided: ${decisionText(o.decision).toLowerCase()}${o.note ? `. “${o.note}”` : ""}`),
    o.waiting && el("p", { class: "warn" }, "The dates have not changed yet. This closes when they no longer meet."),
    boot.org && !canDecide && el("p", { class: "muted" }, deciders.length ? `Only ${deciders.join(", ")} or a coordinator can answer this.` : "Only a coordinator can answer this."),
    linked.filter((r) => r.status !== "ended").map((r) => el("p", {}, "🔗 ", el("button", { class: "link", onclick: () => openDialog("Joint round", el("ul", { class: "cards" }, roundCard(r))) }, `Joint round in ${places(r.districts)}: ${roundLabel[r.status].toLowerCase()}`))),
    no && !linked.some(isActive) && el("p", { class: "muted" }, `${no.by} ${refusedLabel[no.how]}: “${no.reason}”`),
    canDecide && (o.open || o.decision) && el(decided ? "details" : "div", { class: decided ? "" : "decide" }, el(decided ? "summary" : "strong", {}, decided ? "Change" : "What next?"),
      el("p", { class: "muted" }, usualAnswer[type]),
      el("input", { placeholder: "Note for the other organisation (optional)", "aria-label": "Note for the other organisation, saved with a date change or no problem", maxlength: 300 }),
      el("div", { class: "row" }, (type === "clash" ? ["clash", "round", "dismissed"] : ["round", "clash", "dismissed"]).filter((key) => key !== "round" || o.end >= boot.today)
        .map((key, i) => el("button", { class: i === 0 ? "primary" : "", onclick: key === "round" ? (e) => planDialog(o, e.target.closest("li").querySelector("input").value) : decide(key) }, key === "round" ? "Plan a joint round" : decisionLabel[key])))),
    !settledHere(o) && el("div", { class: "row share" }, whatsApp(`${typeLabel[type]} in ${places(o.districts)}:\n• ${a.name} (${a.org}), ${range(a.start, a.end)}\n• ${b.name} (${b.org}), ${range(b.start, b.end)}\n${o.reason}`, "overlaps", state.district || (o.districts.length === 1 ? o.districts[0] : ""))));
};
/* ---------- a district says that dates will not work ---------- */
const listNames = (names, total) => new Intl.ListFormat("en-GB").format([...names.slice(0, 3), ...(total > Math.min(3, names.length) ? [`${total - Math.min(3, names.length)} more`] : [])]);
const saveAnd = (path, body, message) => async () => { await api("POST", path, body()); await refresh(); $("dialog").close(); render(); toast(message); };
const replyCard = (r, named = false) => {
  const c = byId(r.campaign);
  if (!c) return null;
  const answer = el("input", { required: true, maxlength: 300, placeholder: "Why the dates stay", "aria-label": "Why the dates stay" });
  return el("li", { class: "card says" }, named && el("div", {}, nameLink(c), ` (${c.org}), ${range(c.start, c.end)}`),
    el("p", {}, el("strong", {}, `These dates will not work in ${districtName(r.district)}: `), boot.reasons[r.reason].toLowerCase(), r.note && `. “${r.note}”`),
    el("p", { class: "muted" }, r.by ? `Said by ${r.by}` : `Said by someone who follows ${districtName(r.district)}`),
    r.answer && el("p", {}, `${r.answeredBy} keeps the dates: “${r.answer}”`),
    actsFor(c) && !r.answer && el("div", { class: "decide" }, c.source !== "HCM" && !c.inHcm ? el("div", { class: "row" }, el("button", { class: "primary", onclick: () => campaignDialog(c) }, "Change the dates")) : el("p", { class: "muted" }, "To change the dates, change them in HCM."),
      el("details", {}, el("summary", {}, "The dates stay"), form([answer], "Send answer", saveAnd("/api/replies/answer", () => ({ id: r.id, answer: answer.value }), "Answer saved. The district is told.")))),
    r.by && r.by === boot.org?.name && el("button", { class: "link", onclick: () => saveAnd("/api/replies/remove", () => ({ id: r.id }), "Taken back")().catch((e) => toast(e.message)) }, "Take it back"));
};
const wontWorkDialog = (c) => {
  const district = select([["", "Choose a district"], ...c.districts.map((d) => [d, districtName(d)])], c.districts.includes(state.district) ? state.district : c.districts.length === 1 ? c.districts[0] : "", { required: true });
  const reason = select([["", "Choose a reason"], ...Object.entries(boot.reasons)], "", { required: true }), note = el("input", { maxlength: 300 });
  openDialog("These dates will not work", el("p", {}, `${c.name} (${c.org}), ${range(c.start, c.end)}`),
    form([field("Where?", district), field("Why?", reason), field("Note (optional)", note, "Everyone can see it. Leave out names and health details.")], "Tell the planners", saveAnd("/api/replies", () => ({ campaign: c.id, district: district.value, reason: reason.value, note: note.value }), "Saved. The planners are told.")));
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
  const count = () => { const n = everyone().filter(isPicked).length; send.textContent = n ? `Tell ${plural(n, "worker")}` : "Tell workers"; send.disabled = !n; };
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
      el("h3", {}, thinking ? "Looking for people with similar past work…" : title),
      ...listOf(match),
      ...(match.length || kind || thinking ? [group(others, `${others.length} more in ${area}, with other work or none yet`)] : listOf(others)),
      ...(away ? [el("h3", { class: "apart" }, ranges.length ? "Nearby workers" : "Workers in other areas"), ranges.length > 0 && distanceBar(found), ranges.length > 0 && !nearby.length && el("p", { class: "muted" }, "No one this close. Choose a longer distance."), ...listOf(nearby), group(further, `${further.length} ${ranges.length ? "further away" : "in other areas"}`)] : []),
      el("p", { class: "muted" }, "Assigned does not always mean they took part. Check their training before they start."),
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
  openDialog("Who to tell", el("p", {}, `${c.name} · ${range(c.start, c.end)}`), results, field("Message", message), error,
    el("div", { class: "row publish" }, send, el("button", { type: "button", onclick: () => detailsDialog(byId(c.id) || c) }, "Back")));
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
  const row = (m) => {
    const c = byId(m.id), to = range(m.start, m.end), inHcm = c.source === "HCM" || c.inHcm;
    const pairs = overlaps.filter((o) => m.settles.some((id) => [o.a, o.b].includes(id) && [o.a, o.b].includes(m.id)) && !settledHere(o) && o.decision !== "clash" && o.open);
    const may = pairs.filter((o) => boot.org && (boot.org.role === "coordinator" || [o.a, o.b].some((id) => byId(id)?.orgId === boot.org.id)));
    const mine = boot.org?.id === c.orgId;
    return el("li", { class: `card ${sourceKind(c)}` }, el("div", {}, nameLink(c), ` (${c.org})`),
      el("p", {}, el("s", { class: "muted" }, range(c.start, c.end)), " → ", el("strong", {}, to), ` (${days(m.days)})`),
      el("p", { class: "muted" }, `Settles ${plural(m.settles.length, "clash").replace(/clashs$/, "clashes")}: ${m.settles.map((id) => byId(id)?.name).filter(Boolean).join(", ")}`),
      c.status === "confirmed" && el("p", { class: "warn" }, "Its dates are confirmed, so talk to its team first."),
      el("div", { class: "row" },
        mine && !inHcm && el("button", { class: "primary", onclick: () => campaignDialog(c, { start: m.start, end: m.end }) }, "Use these dates"),
        inHcm && el("span", { class: "muted" }, "Its dates are changed in HCM."),
        !mine && may.length > 0 && el("button", { onclick: async (e) => {
          e.target.disabled = true;
          try { for (const o of may) await api("POST", "/api/overlaps/decision", { key: o.key, decision: "clash", note: `Suggestion: ${c.name} moves to ${to}.` }); await refresh(); render(); e.target.replaceWith(el("span", { class: "clear" }, inHcm ? "Recorded. It is on the Meeting page until the dates change in HCM." : "Suggested. The other side is told, and the clash stays open until the dates change.")); } catch (x) { e.target.disabled = false; toast(x.message); }
        } }, inHcm ? "Record this date change" : "Suggest this to its owner"),
        whatsApp(`${c.name} (${c.org}) could move from ${range(c.start, c.end)} to ${to}. That would settle ${m.settles.length === 1 ? "a clash" : `${m.settles.length} clashes`} with ${m.settles.map((id) => byId(id)?.name).filter(Boolean).join(", ")}.`, "overlaps")));
  };
  const left = r.left.map((key) => overlaps.find((o) => o.key === key)).filter(Boolean);
  openDialog(`Untangle ${monthLabel(r.month)}`,
    r.months.length > 1 && field("Month", select([...new Set([...r.months, r.month])].sort().map((m) => [m, monthLabel(m)]), r.month, { onchange: (e) => untangleDialog(e.target.value) })),
    !r.before ? el("p", { class: "clear" }, "No clash is open in this month.")
      : el("p", {}, r.moves.length ? `Moving ${plural(r.moves.length, "campaign")} would bring the open clashes${state.district ? ` in ${districtName(state.district)}` : ""} from ${r.before} to ${r.after}.` : `${r.before === 1 ? "The open clash" : `None of the ${r.before} open clashes`} can${r.before === 1 ? "not" : ""} be settled by moving a campaign.`),
    r.moves.length > 0 && el("p", { class: "muted" }, "These are suggestions. Each new date is the nearest one that clashes with nothing. Campaigns that have started or are in a joint round stay where they are."),
    r.moves.length > 0 && el("ul", { class: "cards" }, r.moves.map(row)),
    left.length > 0 && el("h3", {}, "Still open after that"), left.length > 0 && el("ul", { class: "cards" }, left.map(overlapCard)));
};
const untangleButton = () => overlaps.some((o) => o.type === "clash" && !settledHere(o) && o.end >= boot.today && isHere(o)) && el("button", { class: "screen-only", onclick: () => untangleDialog() }, "Untangle clashes");

/* ---------- districts without a free week ---------- */
const busyIn = (district) => busyStretches(campaigns.filter((c) => c.districts.includes(district) && c.end >= boot.today), { rest: 7 });
const busyText = (r) => `${r.campaigns.length} campaigns from ${date(r.start)} to ${date(r.end)}, with no free week in between`;
const campaignCard = (c) => el("li", { class: `card ${sourceKind(c)} ${c.status}` }, nameLink(c), el("p", {}, `${range(c.start, c.end)} · ${c.category}`), el("p", { class: "muted" }, `${c.org} · ${c.status} · ${places(c.districts)}${c.inHcm ? " · Now in HCM" : ""}`), isLate(c) && el("p", { class: "warn" }, `May run late: ${progressText(c.progress.find((p) => p.late))}.`), repliesOf(c).some((r) => !r.answer) && el("p", { class: "warn" }, `${state.district ? districtName(state.district) : plural(new Set(repliesOf(c).filter((r) => !r.answer).map((r) => r.district)).size, "district")} said these dates will not work.`));

const hasClash = (c) => overlapsOf(c).some((o) => isHere(o) && o.type === "clash" && !settledHere(o));
const viewSwitch = () => el("div", { class: "switch screen-only", role: "group", "aria-label": "Show as" }, [["month", "Month"], ["list", "List"]].map(([id, label]) => el("button", { "aria-pressed": String(state.view === id), onclick: () => go({ view: id }) }, label)));
/** Every campaign in one list, whatever its month. */
const listView = () => {
  const list = visible({ cancelled: true }).sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
  const ahead = list.filter((c) => c.end >= boot.today), over = list.filter((c) => c.end < boot.today);
  const row = (c) => el("tr", { class: c.status }, el("th", { scope: "row" }, range(c.start, c.end)), el("td", {}, c.inHcm && hcmMark(), nameLink(c)), el("td", {}, c.org), el("td", {}, c.category), el("td", {}, places(c.districts)),
    el("td", {}, c.status, isJoint(c) && el("div", { class: "muted" }, "🔗 Joint round"), hasClash(c) && el("div", { class: "muted" }, "⚠ Clash, still open")));
  const show = (rows, label) => (narrow.matches ? el("ul", { class: "cards" }, rows.map(campaignCard))
    : el("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": label }, el("table", { class: "agenda all" }, el("thead", {}, el("tr", {}, ["Dates", "Campaign", "Organisation", "Category", "Districts", "Status"].map((h) => el("th", { scope: "col" }, h)))), el("tbody", {}, rows.map(row)))));
  const cancelled = ahead.filter((c) => c.status === "cancelled").length;
  return [
    el("div", { class: "row month" }, el("h2", {}, isFiltered() ? "Matching campaigns" : "All campaigns"), filterButton(), viewSwitch()),
    el("p", {}, `${plural(ahead.length - (state.status === "cancelled" ? 0 : cancelled), "campaign")} running or ahead, soonest first${cancelled && state.status !== "cancelled" ? `, and ${cancelled} cancelled` : ""}.`),
    ahead.length > 0 && show(ahead, "Campaigns running or ahead"),
    over.length > 0 && el("details", { class: "over" }, el("summary", {}, `Show ${plural(over.length, "campaign")} that ${over.length === 1 ? "is" : "are"} over`), show([...over].reverse(), "Campaigns that are over")),
  ];
};

/** The rest of the colour guide. It stays open while the page refreshes itself. */
let marksOpen = false;
let filtersOpen = false;
/** Draws the weeks of the month on screen, to fit the window. Null on other views. */
let drawMonth = null;
/** Height of one week, and how many campaigns it can show, when the month fills the rest of the window. */
const roomForWeek = (grid, weeks) => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), row = 1.25 * rem + 2, dates = 1.5 * rem + 3;
  const top = grid.getBoundingClientRect().top + scrollY + grid.firstChild.offsetHeight + 2;
  const height = Math.max(Math.floor((innerHeight - top - (floating.matches && boot.askEnabled ? 5.5 : 1.25) * rem) / weeks), Math.ceil(dates + row));
  return { height, lanes: Math.floor((height - dates) / row) };
};
const filterButton = () => {
  const on = FILTERS.filter(filterValue).length;
  return el("button", { class: `screen-only${on ? " on" : ""}`, "aria-expanded": String(filtersOpen), "aria-controls": "filters", onclick: () => { filtersOpen = !filtersOpen; render(); } }, "Filters", on > 0 && ` (${on})`);
};

const views = {
  calendar: () => {
    if (state.view === "list") return listView();
    const list = visible({ cancelled: true });
    const weeks = monthWeeks(state.month);
    const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${state.month}-01`));
    const grid = el("div", { class: "grid" }, el("div", { class: "weekdays", "aria-hidden": "true" }, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => el("span", {}, d))));
    drawMonth = () => {
      const room = narrow.matches ? null : roomForWeek(grid, weeks.length);
      grid.classList.toggle("fits", Boolean(room));
      grid.replaceChildren(grid.firstChild, ...weeks.map((week) => {
        const { bars, hidden } = layoutWeek(list, week, room ? room.lanes : MAX_LANES, hasClash);
        const row = el("div", { class: "week" });
        // On a phone a week is as tall as its campaigns need. Elsewhere all weeks share the window.
        const more = hidden.some(Boolean), lanes = room ? room.lanes : more ? MAX_LANES : Math.max(MIN_LANES, ...bars.map((b) => b.lane + 1));
        row.style.gridTemplateRows = room ? `1.5rem repeat(${lanes}, 1.25rem) 1fr` : `1.9rem repeat(${lanes + (more ? 1 : 0)}, 1.5rem) .3rem`;
        if (room) row.style.height = `${room.height}px`;
        week.forEach((day, i) => {
          const b = el("button", { class: `day${day.startsWith(state.month) ? "" : " outside"}${day === boot.today ? " today" : ""}`, "aria-label": `${date(day)}, ${plural(inRange(list, day, day).length, "campaign")}`, onclick: () => dayDialog(day) }, el("span", {}, String(Number(day.slice(8)))));
          b.style.gridColumn = i + 1; row.append(b);
        });
        bars.forEach(({ campaign, lane, from, span }) => {
          const flagged = hasClash(campaign);
          const joint = isJoint(campaign);
          const b = el("button", { class: `bar ${sourceKind(campaign)} ${campaign.status}`, title: `${campaign.name} (${campaign.org})`, "aria-label": `${campaign.name}, ${campaign.org}, ${range(campaign.start, campaign.end)}, ${campaign.status}${campaign.inHcm ? ", now in HCM" : ""}${joint ? ", in a joint round" : ""}${flagged ? ", has a clash" : ""}`, onclick: () => detailsDialog(campaign) }, campaign.inHcm && hcmMark(), `${campaign.status === "completed" ? "✓ " : ""}${joint ? "🔗 " : ""}${flagged ? "⚠ " : ""}${campaign.name}`);
          b.style.gridColumn = `${from + 1} / span ${span}`; b.style.gridRow = lane + 2; row.append(b);
        });
        hidden.forEach((n, i) => { if (n) { const b = el("button", { class: "more", "aria-label": `${n} more on ${date(week[i])}`, onclick: () => dayDialog(week[i]) }, narrow.matches ? `+${n}` : `+${n} more`); b.style.gridColumn = i + 1; b.style.gridRow = room ? 1 : MAX_LANES + 2; row.append(b); } });
        return row;
      }));
    };
    const dayDialog = (day) => {
      const here = inRange(list, day, day);
      openDialog(date(day), here.length ? el("ul", { class: "cards" }, here.map(campaignCard)) : el("p", {}, "No campaigns on this day."), day > boot.today && el("button", { class: "primary", onclick: () => needOrg(() => campaignDialog(null, { start: day, end: addDays(day, 4) })) }, "Add a campaign from this day"));
    };
    return [
      el("div", { class: "row month" }, el("button", { onclick: () => go({ month: boot.today.slice(0, 7) }) }, "Today"), el("button", { "aria-label": "Previous month", onclick: () => go({ month: addMonths(state.month, -1) }) }, "‹"), el("button", { "aria-label": "Next month", onclick: () => go({ month: addMonths(state.month, 1) }) }, "›"), el("h2", { "aria-live": "polite" }, monthName),
        el("span", { class: "legend" }, keyItem("hcm", "HCM"), keyItem("partner", "Partner"), el("span", { title: "Still open" }, "⚠ Clash"),
          el("button", { class: "help", "aria-label": "What the other marks mean", title: "What the other marks mean", "aria-expanded": String(marksOpen), "aria-controls": "marks", onclick: (e) => { marksOpen = !marksOpen; $("marks").hidden = !marksOpen; e.currentTarget.setAttribute("aria-expanded", String(marksOpen)); drawMonth?.(); } }, "?")), filterButton(), viewSwitch()),
      el("p", { id: "marks", class: "legend", hidden: !marksOpen }, keyItem("planned", "Dashed: not confirmed yet"), el("span", {}, "✓ Completed"), el("span", {}, el("s", {}, "Crossed out"), ": cancelled"), el("span", {}, "🔗 Joint round"), campaigns.some((c) => c.inHcm) && el("span", {}, hcmMark(), "Partner campaign, now in HCM")),
      !inRange(list, `${state.month}-01`, addDays(`${addMonths(state.month, 1)}-01`, -1)).length && el("p", {}, isFiltered() ? "No campaigns this month match the filters." : "No campaigns this month."),
      grid,
    ];
  },
  district: () => {
    if (!state.district) return [el("h2", {}, "What is coming to my district?"), el("p", {}, `Choose your district to see its campaigns and overlaps, and to get alerts ${boot.emailEnabled ? "by email or " : ""}in your own calendar. No login needed.`), field("District", select([["", "Choose a district"], ...boot.districts.map((d) => [d.code, d.name])], "", { onchange: (e) => go({ district: e.target.value }) }))];
    const ahead = visible().filter((c) => c.end >= boot.today).length;
    const upcoming = visible({ cancelled: true }).filter((c) => c.end >= boot.today).sort((a, b) => (a.status === "cancelled") - (b.status === "cancelled") || a.start.localeCompare(b.start));
    const flagged = visibleOverlaps().filter((o) => o.end >= boot.today && o.decision !== "dismissed" && !o.joint.includes(state.district));
    const together = rounds.filter((r) => isActive(r) && r.districts.includes(state.district));
    return [el("h2", {}, `What is coming to ${districtName(state.district)}`), el("p", {}, `${plural(ahead, "campaign")} and ${plural(flagged.length, "overlap")} ahead.`), el("button", { class: "primary", onclick: shareDialog }, "Tell me about changes"),
      ...busyIn(state.district).map((r) => el("p", { class: "note" }, `No time to recover: ${busyText(r)}.`)),
      !boot.org && boot.emailEnabled && ahead > 0 && el("p", { class: "muted" }, "Will some dates not work here? Follow this district by email, and tell the planners from there."),
      el("div", { class: "columns" }, el("section", {}, el("h3", {}, "Campaigns"), upcoming.length ? el("ul", { class: "cards" }, upcoming.map(campaignCard)) : el("p", {}, "No upcoming campaigns match.")), el("section", {}, together.length > 0 && el("h3", {}, "Joint rounds"), together.length > 0 && el("ul", { class: "cards" }, together.map(roundCard)), el("h3", {}, "Overlaps to look at"), flagged.length > 0 && overlapGuide(), flagged.length ? el("ul", { class: "cards" }, flagged.map(overlapCard)) : el("p", {}, "None.")))];
  },
  overlaps: () => {
    const list = visibleOverlaps().filter((o) => o.end >= boot.today).sort((x, y) => settledHere(x) - settledHere(y) || x.start.localeCompare(y.start));
    const open = list.filter((o) => !settledHere(o));
    return [el("div", { class: "row" }, el("h2", {}, "Campaigns that meet in the same district"), untangleButton()), el("p", {}, `Within ${boot.windowDays} days of each other. ${plural(open.filter((o) => o.type === "clash").length, "open clash").replace("clashs", "clashes")}, ${plural(open.filter((o) => o.type === "combine").length, "open chance")} to combine.`), overlapGuide(), !boot.org && el("p", { class: "muted" }, "Sign in to record a decision on your own campaigns."), list.length ? el("ul", { class: "cards wide" }, list.slice(0, 100).map(overlapCard)) : el("p", {}, "No overlaps match these filters."), list.length > 100 && el("p", {}, `Showing the first 100 of ${list.length}. Filter by district to see fewer.`)];
  },
  load: () => {
    const first = startOfWeek(boot.today);
    const weeks = Array.from({ length: 12 }, (_, i) => addDays(first, i * 7));
    const list = visible({ dates: false });
    const rows = boot.districts.filter((d) => !state.district || d.code === state.district).map((d) => ({ d, counts: weeks.map((w) => inRange(list, w, addDays(w, 6)).filter((c) => c.districts.includes(d.code)).length) })).sort((a, b) => Math.max(...b.counts) - Math.max(...a.counts) || a.d.name.localeCompare(b.d.name));
    return [el("h2", {}, "How much is happening at once"), el("p", {}, `Campaigns per district in each week. Weeks with ${HEAVY_WEEK} or more are marked, because routine care can suffer when campaigns pile up. ${state.status === "cancelled" ? "" : "Cancelled campaigns are not counted."}`),
      ...((busy) => (busy.length ? [el("div", { class: "note" }, el("strong", {}, "Districts with no time to recover"), el("ul", {}, busy.slice(0, 5).map(({ d, r }) => el("li", {}, el("button", { class: "link", onclick: () => go({ tab: "district", district: d.code }) }, d.name), `: ${busyText(r)}`))), busy.length > 5 && el("p", { class: "muted" }, `And ${busy.length - 5} more.`))] : []))(rows.flatMap(({ d }) => busyIn(d.code).map((r) => ({ d, r }))).sort((x, y) => y.r.campaigns.length - x.r.campaigns.length)),
      el("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": "Campaigns per district and week" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "District"), weeks.map((w) => el("th", { scope: "col" }, fmtShort.format(new Date(w)))))), el("tbody", {}, rows.map(({ d, counts }) => el("tr", {}, el("th", { scope: "row" }, el("button", { class: "link", onclick: () => go({ tab: "district", district: d.code }) }, d.name)), counts.map((n) => el("td", { class: n >= HEAVY_WEEK ? "heavy" : n ? "some" : "" }, n ? String(n) : "·"))))))),
      el("p", { class: "legend key" }, keyItem("heavy", `Red: ${HEAVY_WEEK} or more campaigns that week`), keyItem("some", "Light blue: fewer than that"), keyItem("none", "White: none")),
      isFiltered(["category", "org", "source", "status"]) && el("p", { class: "muted" }, "Counting only campaigns that match the filters.")];
  },
  meeting: () => {
    const list = visibleOverlaps().filter((o) => o.end >= boot.today && byId(o.a) && byId(o.b)).sort((x, y) => sizeOf(y) - sizeOf(x) || x.start.localeCompare(y.start));
    const sized = list.some(sizeOf), order = sized ? " Those that reach most people come first, where HCM has the numbers." : "";
    // A proposal waits under its own heading, so it is not listed twice
    const here = (o) => (state.district ? !settledHere(o) && !o.waiting && !o.talking.includes(state.district) : o.open);
    const open = list.filter(here), moving = list.filter((o) => o.waiting && !settledHere(o)), decided = list.filter((o) => o.decision === "dismissed");
    const shownIds = new Set(visible().map((c) => c.id));
    const together = rounds.filter((r) => r.members.some((m) => m.answer !== "no" && shownIds.has(m.campaign)) && (!state.district || r.districts.includes(state.district)));
    const pending = together.filter((r) => isActive(r) && (r.status !== "agreed" || r.members.some((m) => m.answer === "waiting"))).sort((x, y) => y.late - x.late || x.replyBy.localeCompare(y.replyBy));
    const agreed = together.filter((r) => r.status === "agreed" && !pending.includes(r));
    const soon = open.filter((o) => o.start <= addDays(boot.today, SOON_DAYS)), later = open.filter((o) => o.start > addDays(boot.today, SOON_DAYS));
    const requests = visible().filter((c) => askedFor(c) && c.end >= boot.today).sort((x, y) => x.start.localeCompare(y.start));
    const told = replies.filter((r) => !r.answer && shownIds.has(r.campaign) && (!state.district || r.district === state.district));
    let step = 0;
    const heading = (title) => el("h3", {}, `${++step}. ${title}`);
    const unchecked = visible().filter((c) => !c.districts.length && c.end >= boot.today);
    const filters = FILTERS.filter(filterValue).map((k) => (k === "district" ? districtName(state[k]) : k === "from" ? `from ${date(state[k])}` : k === "to" ? `to ${date(state[k])}` : k === "source" ? (state[k] === "hcm" ? "HCM" : "partners") : filterValue(k)));
    const table = (rows, last, cell) => el("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": last }, el("table", { class: "agenda" }, el("thead", {}, el("tr", {}, ["Decide by", "District", "Campaigns", "Why", last].map((h) => el("th", { scope: "col" }, h)), el("th", { scope: "col", class: "screen-only" }, "Details"))),
      el("tbody", {}, rows.map((o) => {
        const a = byId(o.a), b = byId(o.b);
        return el("tr", {}, el("th", { scope: "row" }, o.start <= boot.today ? "Now" : date(o.start)), el("td", {}, places(o.districts)), el("td", {}, `${a.name} (${a.org})`, el("br"), `${b.name} (${b.org})`), el("td", {}, el("span", { class: `tag ${o.type}` }, typeLabel[o.type]), ` ${o.reason}`, sizeOf(o) > 0 && el("div", { class: "muted" }, `To reach: ${[a, b].map((c) => reachText(reachIn(c, o.districts))).filter(Boolean).join("; ")}`), o.shared?.staff > 0 && el("div", { class: "muted" }, `${plural(o.shared.staff, "worker")} in both`)), el("td", {}, cell(o, a, b)), el("td", { class: "screen-only" }, openCard(o, a, b)));
      }))));
    const openCard = (o, a, b) => el("button", { "aria-label": `Open the overlap of ${a.name} and ${b.name}`, onclick: () => openDialog("Record a decision", el("ul", { class: "cards" }, overlapCard(o))) }, "Open");
    const undecided = (rows) => table(rows, "Who decides", (o, a, b) => whoDecides(a, b).join(", ") || "Coordinator");
    return [
      el("div", { class: "row" }, el("h2", {}, "Coordination meeting"), untangleButton(), el("button", { class: "screen-only", onclick: () => print() }, "Print or save as PDF")),
      el("p", {}, "A ready-made agenda for planners from different organisations. Go down the list, agree what to do about each overlap, and press Open to plan a joint round or record a decision."),
      el("p", {}, `As of ${date(boot.today)}. ${filters.length ? `Showing: ${filters.join(", ")}.` : "All districts and organisations."} ${plural(visible().filter((c) => c.end >= boot.today).length, "campaign")} running or ahead, ${plural(open.length, "overlap")} without a decision, ${plural(moving.length, "date change")} to make, ${plural(pending.length, "joint round")} waiting, ${decided.length + agreed.length} settled.`),
      heading("Decide now"), el("p", { class: "muted" }, `These campaigns meet within ${SOON_DAYS} days, or already do.${order}`), soon.length ? undecided(soon) : el("p", {}, "Nothing urgent."),
      heading("Decide next"), el("p", { class: "muted" }, `These meet more than ${SOON_DAYS} days from now, so there is still time to move dates.${order}`), later.length ? undecided(later) : el("p", {}, "Nothing else is waiting."),
      ...(moving.length ? [heading("Dates still to change"), el("p", { class: "muted" }, "It was agreed that one of them moves, but they still meet. Each closes by itself when the dates change."), table(moving, "Agreed", (o) => `${decisionText(o.decision)} (${o.decidedBy})${o.note ? `: “${o.note}”` : ""}`)] : []),
      ...(told.length ? [heading("Dates that will not work in a district"), el("p", { class: "muted" }, "People in the district said so. The owner changes the dates, or says why they stay."), el("ul", { class: "cards wide" }, told.map((r) => replyCard(r, true)))] : []),
      heading("Joint rounds waiting"), el("p", { class: "muted" }, "Someone still has to reply, or a campaign changed after it was agreed. Late replies come first."), pending.length ? el("ul", { class: "cards wide" }, pending.map(roundCard)) : el("p", {}, "None waiting."),
      ...(requests.length ? [heading("Asked to run in HCM"), el("p", { class: "muted" }, "A partner wants to run its campaign in HCM. A coordinator creates a draft, and the setup is completed there."), el("ul", { class: "cards wide" }, requests.map(requestCard))] : []),
      heading("Already settled"), el("p", { class: "muted" }, "Check that what was agreed is happening."), agreed.length > 0 && el("ul", { class: "cards wide" }, agreed.map(roundCard)), decided.length ? table(decided, "Decision", (o) => `${decisionText(o.decision)} (${o.decidedBy})${o.note ? `: “${o.note}”` : ""}`) : !agreed.length && el("p", {}, "Nothing settled yet."),
      unchecked.length > 0 && heading("Could not be checked: no district"), unchecked.length > 0 && el("p", { class: "muted" }, "Overlaps are found by district, so these campaigns cannot be compared with others. Ask the owner to add districts where the campaign was created."),
      unchecked.length > 0 && el("ul", {}, unchecked.map((c) => el("li", {}, el("button", { class: "link", onclick: () => detailsDialog(c) }, c.name), ` ${c.org}, ${range(c.start, c.end)}`))),
    ];
  },
  impact: () => {
    const box = el("dl", { class: "metrics" }, "Loading…");
    api("GET", "/api/metrics").then((m) => box.replaceChildren(...[
      [m.partnersActive, "partner organisations with campaigns"], [`${m.outsideHcmPercent}%`, `of ${m.campaigns} campaigns come from outside HCM`], [`${m.freshPercent}%`, `of partner campaigns added, changed or checked in the last ${m.freshDays} days`],
      [`${m.overlapsActedBeforeStart} of ${m.overlapsFlagged}`, "overlaps acted on before the campaigns met: marked as no problem, a joint round agreed, or a campaign moved or cancelled"], [m.jointRounds, "joint rounds agreed"], [m.districtReplies, "times a district said that dates will not work"], [m.emailUpdates, "plans confirmed or changed from an email"], [m.icsDownloads, "calendar feed downloads and refreshes"], [m.emailSubscribers, "email subscribers"], [m.alertsSent, "alert emails sent"], [m.imports, "plans and files imported"], ...(boot.askEnabled ? [[m.questions, "questions typed to the calendar"]] : []),
    ].map(([n, label]) => el("div", {}, el("dt", {}, label), el("dd", {}, String(n)))))).catch((e) => box.replaceChildren(e.message));
    return [el("h2", {}, "Is the calendar being used?"), el("p", {}, "Partners will keep their campaigns here only if it helps them straight away. These numbers test that."), box];
  },
};

/* ---------- page ---------- */
/** The buttons at the top. A phone keeps the main one and puts the rest in a menu, so that the calendar starts higher. */
const accountButtons = () => {
  const add = el("button", { class: "primary", onclick: () => needOrg(() => campaignDialog()) }, "Add campaign");
  const who = boot.org && el("button", { class: "who", title: "Your organisation", "aria-label": narrow.matches ? boot.org.name : null, onclick: profileDialog }, avatar(boot.org.name), !narrow.matches && el("span", {}, boot.org.name));
  const others = [!boot.org && ["Sign in or join", () => signInDialog()], ["Import", () => importDialog()], ["Follow", shareDialog]].filter(Boolean);
  if (!narrow.matches) return [who, ...others.map(([label, onclick]) => el("button", { onclick }, label)), add];
  const menu = el("div", { id: "menu", popover: "auto" }, others.map(([label, act]) => el("button", { onclick: () => { menu.hidePopover(); act(); } }, label)));
  const open = el("button", { class: "dots", "aria-label": "More actions", popovertarget: "menu" }, "⋯");
  menu.addEventListener("beforetoggle", () => { const r = open.getBoundingClientRect(); menu.style.top = `${r.bottom + scrollY + 4}px`; menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 200))}px`; });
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
  t.replaceChildren(...TABS.map(([id, label]) => el("button", { "aria-current": state.tab === id ? "page" : null, onclick: () => go({ tab: id }) }, label)));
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
  const nameOf = (e) => e.getAttribute("aria-label") || (e.closest("label") || e).firstChild?.textContent;
  const name = nameOf(active);
  const alike = () => [...area.querySelectorAll(active.tagName)].filter((e) => nameOf(e) === name);
  const position = alike().indexOf(active);
  return () => (alike()[position] || $("view")).focus({ preventScroll: true });
};
const render = () => {
  const restoreFocus = rememberFocus();
  const wasOpen = $("filters").querySelector("details")?.open;
  const { hcm } = boot;
  $("source").textContent = hcm.live ? (hcm.error ? `${hcm.error}. Showing the last good copy.` : hcm.lastSync ? `HCM campaigns are live. Last read ${new Date(hcm.lastSync).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "Reading campaigns from HCM…") : "Not connected to HCM.";
  $("account").replaceChildren(...accountButtons().filter(Boolean));
  $("ask").hidden = !boot.askEnabled;
  document.body.classList.toggle("asks", boot.askEnabled);
  drawTabs();
  const pick = (key, label, options) => field(label, select([["", "All"], ...options], filterValue(key), { onchange: (e) => go({ [key]: e.target.value || (key === "org" && startsWithMine() ? "*" : "") }) }));
  const day = (key, label) => field(label, el("input", { type: "date", value: state[key], onchange: (e) => go({ [key]: e.target.value, ...(key === "from" && e.target.value ? { month: e.target.value.slice(0, 7) } : {}) }) }));
  $("filters").hidden = state.tab === "impact" || (state.tab === "district" && !state.district) || (state.tab === "calendar" && !filtersOpen);
  const shown = state.tab === "load" ? FILTERS.filter((k) => !["from", "to"].includes(k)) : FILTERS;
  const controls = {
    district: () => pick("district", "District", boot.districts.map((d) => [d.code, d.name])),
    category: () => pick("category", "Category", [...new Set([...campaigns.map((c) => c.category), state.category].filter(Boolean))].sort().map((c) => [c, c])),
    org: () => pick("org", "Organisation", [...new Set([...campaigns.map((c) => c.org), boot.org?.role === "partner" && boot.org.name, filterValue("org")].filter(Boolean))].sort((a, b) => (b === boot.org?.name) - (a === boot.org?.name) || a.localeCompare(b)).map((o) => [o, o === boot.org?.name ? `${o} (you)` : o])),
    source: () => pick("source", "Source", [["hcm", "HCM"], ["partner", "Partners"]]),
    status: () => pick("status", "Status", boot.statuses.map((s) => [s, s[0].toUpperCase() + s.slice(1)])),
    from: () => day("from", "From"), to: () => day("to", "To"),
  };
  const [first, ...others] = shown.map((k) => controls[k]());
  $("filters").replaceChildren(first, ...(narrow.matches && state.tab !== "calendar" ? [el("details", { open: wasOpen ?? isFiltered(shown.slice(1)) }, el("summary", {}, "More filters"), el("div", { class: "row" }, others))] : others),
    isFiltered(shown) ? el("button", { onclick: () => go({ ...Object.fromEntries(FILTERS.map((k) => [k, ""])), org: startsWithMine() ? "*" : "" }) }, "Clear filters") : "");
  drawMonth = null;
  $("view").before($("filters"));
  $("view").replaceChildren(...views[state.tab]().filter(Boolean));
  // On the calendar the filters open under the button that opens them
  if (state.tab === "calendar") $("view").querySelector(".month").after($("filters"));
  $("view").classList.toggle("month-view", Boolean(drawMonth));
  drawMonth?.();
  restoreFocus();
};

try {
  await refresh();
  readHash();
  render();
  narrow.addEventListener("change", render);
  $("tabs").addEventListener("scroll", fadeTabs, { passive: true });
  addEventListener("resize", fadeTabs);
  let frame = 0;
  addEventListener("resize", () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (!drawMonth || narrow.matches) return; const restoreFocus = rememberFocus(); drawMonth(); restoreFocus(); }); });
  $("ask").addEventListener("click", () => askDialog());
  // The address holds the view, so this link cannot use it to jump
  document.querySelector(".skip").addEventListener("click", (e) => { e.preventDefault(); $("view").focus(); });
  const outside = (e) => { const r = $("dialog").getBoundingClientRect(); return e.target === $("dialog") && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  let pressedOutside = false; // selecting text and letting go outside is not a click outside
  $("dialog").addEventListener("pointerdown", (e) => { pressedOutside = outside(e); });
  $("dialog").addEventListener("click", (e) => { if (pressedOutside && outside(e) && !touched) $("dialog").close(); });
  $("dialog").addEventListener("input", () => { touched = true; });
  $("dialog").addEventListener("close", () => { fromChat = false; if (document.activeElement === document.body) $("view").focus({ preventScroll: true }); });
  addEventListener("hashchange", () => { readHash(); render(); });
  // Others add campaigns while this page is open. Do not redraw under someone who is typing.
  setInterval(async () => { if (document.hidden || $("dialog").open || $("menu")?.matches(":popover-open") || /INPUT|SELECT/.test(document.activeElement?.tagName)) return; try { await refresh(); render(); } catch { /* next time */ } }, 60000);
} catch (e) {
  $("view").replaceChildren(el("p", { class: "error" }, `The calendar could not be loaded: ${e.message}`));
}
