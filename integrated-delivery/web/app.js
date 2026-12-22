"use strict";
/* Integrated delivery: four screens over the API served from this same address. No build step. */

const $ = (sel, root = document) => root.querySelector(sel);
const view = $("#view");
const SLOTS = ["var(--p1)", "var(--p2)", "var(--p3)"];
const NOT_DONE = {
  BENEFICIARY_ABSENT: "Not at home",
  BENEFICIARY_REFUSED: "Refused",
  CLOSED_HOUSEHOLD: "House closed",
  INELIGIBLE: "Not eligible",
  BENEFICIARY_REFERRED: "Referred to facility",
  ADMINISTRATION_FAILED: "Could not be given",
};
const VERDICT = {
  DELIVERABLE: ["good", "Can be delivered"],
  PARTLY_DELIVERABLE: ["warn", "Partly deliverable"],
  NOT_DELIVERABLE: ["bad", "Cannot be delivered"],
  NO_ELIGIBLE_HOUSEHOLDS: ["plain", "Nothing new to deliver"],
};
const TITLES = { "#/programme": "Programme desk", "#/supervisor": "Supervisor", "#/worker": "My visits", "#/supply": "Supply" };
const AUTO_REFRESH = { "#/supervisor": 20000, "#/supply": 20000 };       // screens that are read, not typed into
const SUPERVISOR_ID = "SUP-DEMO";
const REMEMBERED = ["actingAs", "supervisorView", "worker", "day"];

const store = { programmes: [], colour: {}, name: {}, byIntervention: {}, actingAs: null, supervisorView: "combined",
  worker: null, day: null, form: {}, cell: null };
for (const k of REMEMBERED) { const v = sessionStorage.getItem("id." + k); if (v) store[k] = v; }
function remember() { for (const k of REMEMBERED) store[k] ? sessionStorage.setItem("id." + k, store[k]) : sessionStorage.removeItem("id." + k); }

/* ---------- helpers ---------- */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "style") node.style.cssText = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c.nodeType ? c : String(c));
  return node;
}
const pct = (v) => (v === null || v === undefined ? "–" : Math.round(v * 100) + "%");
const short = (id) => (id.length > 14 ? id.slice(0, 6) + "…" + id.slice(-4) : id);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const niceDay = (iso) => new Date(iso + "T00:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const words = (code) => { const s = String(code).replace(/_/g, " ").toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
const interventionName = (code) => store.byIntervention[code] || code;

/* HCM's own rule text, said in plain words. Anything unrecognised is shown as written. */
function ruleText(rule) {
  const c = String(rule.condition || "").replace(/\s+/g, "");
  let who = c || "Everyone", m;
  if ((m = c.match(/^(\d+)<=age<(\d+)$/))) who = `Age ${m[1]} to ${m[2] - 1} months`;
  else if ((m = c.match(/^(\d+)<=ageandage<=(\d+)$/))) who = `Age ${m[1]} to ${m[2]} months`;
  else if ((m = c.match(/^memberCount>=(\d+)andmaxCount<=(\d+)$/))) who = `Households of ${m[1]} to ${m[2]} people`;
  else if ((m = c.match(/^memberCount>=(\d+)$/))) who = `Households of ${m[1]} or more people`;
  const amount = typeof rule.quantity === "number" ? `× ${rule.quantity}` : `, quantity by formula ${rule.quantity}`;
  return `${who}: ${rule.product || ""} ${amount}`;
}

let inFlight = 0;
async function api(path, { method = "GET", body, programme, wait = 20000 } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (programme) headers["X-Programme-Id"] = programme;
  const key = sessionStorage.getItem("accessKey");
  if (key) headers["X-Access-Key"] = key;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), wait);
  inFlight++;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: stop.signal });
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "The service took too long to answer. Try again in a moment."
      : "Cannot reach the service. Check the connection and try again.");
  } finally { clearTimeout(timer); inFlight--; }
  if (res.status === 401) {
    const had = !!key;
    sessionStorage.removeItem("accessKey");
    $("#keybar").hidden = false;
    $("#keynote").textContent = had ? "That key was not accepted. Check it and try again." : "";
    const err = new Error("Enter the access key to continue."); err.needsKey = true; throw err;
  }
  if (!res.ok) {
    let detail = "The request was not accepted.";
    try { const j = await res.json(); if (typeof j.detail === "string") detail = j.detail; } catch (e) { /* keep the default */ }
    throw new Error(detail);
  }
  return res.json();
}
function showError(err) {
  const box = $("#error");
  box.replaceChildren();
  if (err && !err.needsKey) box.append(err.message || String(err), " ", el("button", { type: "button", onclick: () => render() }, "Try again"));
  box.hidden = !err || !!err.needsKey;
}
let toastTimer = null;
function toast(message) {
  const box = $("#status");
  box.textContent = message; box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 6000);
}
/* Run one action from a button: no double sends, the button says it is working, errors are shown. */
async function act(button, working, job) {
  if (button.disabled) return;
  const label = button.textContent;
  button.disabled = true; button.textContent = working; button.setAttribute("aria-busy", "true");
  try { await job(); }
  catch (err) { showError(err); button.disabled = false; button.textContent = label; button.removeAttribute("aria-busy"); }
}
/* A button that must be pressed twice, for actions that cannot be undone. */
function twoStep(label, confirm, working, job, cls) {
  let armed = null;
  const b = el("button", { type: "button", class: cls || null }, label);
  b.addEventListener("click", () => {
    if (!armed) { b.textContent = confirm; armed = setTimeout(() => { b.textContent = label; armed = null; }, 4000); return; }
    clearTimeout(armed); armed = null;
    act(b, working, job);
  });
  return b;
}
const chip = (pid) => el("span", { class: "chip" }, el("span", { class: "dot", style: `background:${store.colour[pid] || "var(--muted)"}` }), store.name[pid] || pid);
const card = (title, ...children) => el("section", { class: "card" }, title && el("h2", {}, title), ...children);
function table(heads, rows, empty = "Nothing yet.", caption) {
  if (!rows.length) return el("p", { class: "muted" }, empty);
  return el("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": caption || "Table" }, el("table", {},
    caption && el("caption", { class: "sr" }, caption),
    el("thead", {}, el("tr", {}, heads.map((h) => el("th", { class: h.num ? "num" : null, scope: "col" }, h.label || h)))),
    el("tbody", {}, rows.map((r) => el("tr", {}, r.map((c, i) => el("td", { class: heads[i].num ? "num" : heads[i].nowrap ? "nowrap" : null }, c)))))));
}
function verdictBadge(f) { const [cls, label] = VERDICT[f.verdict] || ["plain", f.verdict]; return el("span", { class: "badge " + cls }, label); }
const emptyState = (text, href, link) => el("div", { class: "empty" }, el("p", {}, text), href && el("a", { class: "button primary", href }, link));
const meter = (share, cls) => el("div", { class: "meter" }, el("span", { class: cls || null, style: `width:${Math.round(Math.max(0, Math.min(1, share || 0)) * 100)}%` }));

/* ---------- Programme desk ---------- */
async function programmeDesk() {
  const requests = await api("/requests");
  const me = store.programmes.find((p) => p.id === store.actingAs) || store.programmes[0];
  store.actingAs = me.id; remember();
  const today = new Date(), tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  const codes = Object.keys(me.boundaries);
  const kept = store.form;                                       // what was typed survives a redraw

  const form = el("form", { novalidate: true, onsubmit: (e) => {
    e.preventDefault();
    const chosen = [...form.querySelectorAll("input[name=code]:checked")].map((i) => i.value);
    const days = Number(form.days.value);
    const problem = !form.start.value ? "Choose the first day." : !(days >= 1 && days <= 31) ? "Days must be between 1 and 31."
      : !chosen.length ? "Choose at least one area." : "";
    $("#formnote").textContent = problem;
    if (problem) return;
    act(form.querySelector("button[type=submit]"), "Posting…", async () => {
      const made = await api("/requests", { method: "POST", programme: me.id, body: {
        programme_id: me.id, start_date: form.start.value, days, boundary_codes: chosen, note: form.note.value } });
      const f = made.feasibility;
      toast(f.tasks ? `Request posted. ${f.placed} of ${plural(f.tasks, "task")} placed${f.not_placed ? `; ${f.not_placed} could not be placed, see the reasons in the table` : ""}.`
        : "Request posted, but it adds nothing new: these households are already covered by another request.");
      store.form = {};
      await render();
    });
  }, oninput: () => { store.form = { start: form.start.value, days: form.days.value, note: form.note.value }; } },
    el("div", { class: "field" }, el("label", { for: "acting" }, "Acting as"),
      el("select", { id: "acting", onchange: (e) => { store.actingAs = e.target.value; render(); } },
        store.programmes.map((p) => el("option", { value: p.id, selected: p.id === me.id }, p.name)))),
    el("div", { class: "row" },
      el("div", { class: "field" }, el("label", { for: "start" }, "First day"),
        el("input", { id: "start", name: "start", type: "date", required: true, min: isoDay(today), value: kept.start || isoDay(tomorrow) })),
      el("div", { class: "field" }, el("label", { for: "days" }, "Number of days"),
        el("input", { id: "days", name: "days", type: "number", inputmode: "numeric", min: 1, max: 31, value: kept.days || 3, style: "width:6rem" }))),
    el("fieldset", { class: "field areas" },
      el("legend", {}, `Areas, in this programme's own boundary codes (${me.hierarchy_type})`),
      codes.map((c) => el("label", { class: "check" }, el("input", { type: "checkbox", name: "code", value: c, checked: true }), `${c} · ${plural(me.boundaries[c], "cell")}`))),
    el("div", { class: "field" }, el("label", { for: "note" }, "Note (optional)"), el("input", { id: "note", name: "note", maxlength: 120, value: kept.note || "", style: "width:100%" })),
    el("p", { id: "formnote", class: "fieldnote", role: "alert" }),
    el("button", { class: "primary", type: "submit" }, "Post delivery request"));

  const rules = el("ul", { class: "plain" }, (me.rules || []).map((r) => el("li", {}, ruleText(r))));

  const rows = requests.map((r) => {
    const f = r.feasibility;
    const mine = r.programme_id === me.id;
    return [
      el("div", {}, chip(r.programme_id), r.note && el("div", { class: "small muted" }, r.note)),
      `${niceDay(r.start_date)}, ${plural(r.days, "day")}`,
      r.status === "OPEN" ? verdictBadge(f) : el("span", { class: "badge plain" }, "Cancelled"),
      `${f.placed} of ${f.tasks}`,
      f.reasons.length ? el("ul", { class: "plain" }, f.reasons.map((x) => el("li", {}, `${plural(x.tasks, "task")}: ${x.meaning}`))) : el("span", { class: "muted" }, "–"),
      mine && r.status === "OPEN"
        ? twoStep("Cancel", "Press again to cancel", "Cancelling…", async () => {
          await api(`/requests/${r.id}`, { method: "PUT", programme: me.id, body: { status: "CANCELLED" } });
          toast("Request cancelled. Its visits that were not yet done have been removed.");
          await render();
        })
        : el("span", { class: "muted small" }, mine ? "" : "Another programme's"),
    ];
  });

  view.replaceChildren(
    el("h1", { tabindex: "-1" }, "Programme desk"),
    el("p", { class: "muted" }, "Each programme posts its own delivery requests. Everyone can see every request and whether it can be delivered; only the owner can change it."),
    el("div", { class: "grid2" },
      el("div", {}, card("New request", form), card("Who is eligible", el("p", { class: "small muted" }, me.name), rules,
        el("p", { class: "small muted", style: "margin-top:.5rem" }, `${me.beneficiary_type === "HOUSEHOLD" ? "Delivered once per household" : "Delivered to each eligible person"}${me.needs_cold_chain ? ". Must be kept cold, so only workers with cold chain can deliver it." : "."}`))),
      card("All requests", table(
        ["Programme", { label: "Window", nowrap: true }, "Answer", { label: "Tasks placed", num: true }, "Why not", ""], rows,
        "No requests yet. Post one for each programme to see them planned together.", "All delivery requests"))));
}

/* ---------- Supervisor ---------- */
function cellLines(c) {
  return [
    `Cell ${c.cell}`,
    ...c.boundaries.map((b) => `${store.name[b.programme_id] || b.programme_id}: ${b.code}`),
    `${plural(c.households, "household")} in the demo set`,
    `Tasks: ${c.tasks.planned} planned, ${c.tasks.delivered} delivered, ${c.tasks.not_placed} not placed`,
  ];
}
function hexMap(cells, single, onPick) {
  if (!cells.length) return el("p", { class: "muted" }, "No cells to show.");
  const lat0 = cells[0].outline[0][1] * Math.PI / 180, kx = Math.cos(lat0);
  const pts = cells.flatMap((c) => c.outline.map(([lon, lat]) => [lon * kx, -lat]));
  const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1])), maxY = Math.max(...pts.map((p) => p[1]));
  const W = 640, s = (W - 16) / (maxX - minX || 1), H = Math.max(120, (maxY - minY) * s + 16);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", "Grid cells in the area, shaded by how many programmes cover each one. Choose a cell for its details. The table beside the map gives the same figures.");
  const tip = $("#tip");
  for (const c of cells) {
    const poly = document.createElementNS(NS, "polygon");
    poly.setAttribute("points", c.outline.map(([lon, lat]) => `${((lon * kx - minX) * s + 8).toFixed(1)},${((-lat - minY) * s + 8).toFixed(1)}`).join(" "));
    poly.setAttribute("fill", single ? "var(--seq2)" : `var(--seq${Math.min(c.programmes.length, 3)})`);
    poly.setAttribute("tabindex", "0");
    poly.setAttribute("role", "button");
    if (c.cell === store.cell) poly.setAttribute("class", "picked");
    const lines = cellLines(c);
    poly.setAttribute("aria-label", lines.join(". "));
    const show = (x, y) => {
      tip.replaceChildren(...lines.map((l, i) => el("div", { style: i ? "" : "font-weight:700" }, l)));
      tip.hidden = false;
      tip.style.left = Math.max(8, Math.min(x + 14, window.innerWidth - 300)) + "px";
      tip.style.top = Math.min(y + 14, window.innerHeight - 120) + "px";
    };
    const pick = () => { svg.querySelectorAll(".picked").forEach((p) => p.removeAttribute("class")); poly.setAttribute("class", "picked"); onPick(c); };
    poly.addEventListener("mousemove", (e) => show(e.clientX, e.clientY));
    poly.addEventListener("mouseleave", () => { tip.hidden = true; });
    poly.addEventListener("click", pick);
    poly.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
    svg.append(poly);
  }
  return svg;
}

async function supervisor() {
  if (store.supervisorView !== "combined" && !store.name[store.supervisorView]) store.supervisorView = "combined";
  const pid = store.supervisorView === "combined" ? null : store.supervisorView;
  const q = pid ? `?programme_id=${encodeURIComponent(pid)}` : "";
  const [cov, area, tasks, workers, same, tel, requests] = await Promise.all([
    api("/coverage"), api("/area" + q), api("/tasks" + q), api("/workers"), api("/possible-same-household"), api("/telemetry"), api("/requests")]);

  const tell = async (v) => {
    try { await api("/events/view", { method: "POST", body: { supervisor_id: SUPERVISOR_ID, view: v === "combined" ? "combined" : "single", programmes: store.programmes.length } }); } catch (e) { /* counting only */ }
  };
  if (!store.viewTold) { store.viewTold = true; tell(store.supervisorView); }
  const choose = (v) => async () => { store.supervisorView = v; store.cell = null; remember(); await tell(v); render(); };
  const seg = el("div", { class: "seg", role: "group", "aria-label": "Which programmes to show" },
    el("button", { type: "button", "aria-pressed": String(!pid), onclick: choose("combined") }, "All programmes"),
    store.programmes.map((p) => el("button", { type: "button", "aria-pressed": String(pid === p.id), onclick: choose(p.id) },
      el("span", { class: "dot", style: `background:${store.colour[p.id]}` }), p.name)));

  const tile = (name, value, sub, share, dot) => el("div", { class: "tile" },
    el("div", { class: "name" }, dot && el("span", { class: "dot", style: `background:${dot}` }), name),
    el("div", { class: "value" }, value), el("div", { class: "sub" }, sub), meter(share));
  const tiles = el("div", { class: "tiles" },
    cov.programmes.filter((p) => !pid || p.programme_id === pid).map((p) =>
      tile(p.name, pct(p.coverage), p.eligible ? `${p.delivered} of ${p.eligible} eligible delivered` : "No request yet", p.coverage, store.colour[p.programme_id])),
    !pid && tile("All needs met", pct(cov.combined.needs_met.value), cov.combined.needs_met.note, cov.combined.needs_met.value),
    !pid && tile("Households fully served", pct(cov.combined.households_fully_served.value), cov.combined.households_fully_served.note, cov.combined.households_fully_served.value));

  // map, the picked cell and the table view of the same figures
  const byCount = {};
  for (const c of area.cells) {
    const k = c.programmes.length;
    byCount[k] = byCount[k] || { cells: 0, households: 0, planned: 0, delivered: 0, not_placed: 0 };
    byCount[k].cells++; byCount[k].households += c.households;
    for (const f of ["planned", "delivered", "not_placed"]) byCount[k][f] += c.tasks[f];
  }
  const legend = pid
    ? el("div", { class: "legend" }, el("span", {}, el("span", { class: "swatch", style: "background:var(--seq2)" }), `Cells in ${store.name[pid]}'s area`))
    : el("div", { class: "legend" }, [1, 2, 3].filter((n) => n <= store.programmes.length).map((n) =>
      el("span", {}, el("span", { class: "swatch", style: `background:var(--seq${n})` }), plural(n, "programme"))));
  const picked = el("div", { class: "picked-cell", "aria-live": "polite" });
  const showPicked = (c) => {
    store.cell = c ? c.cell : null;
    picked.replaceChildren(...(c ? cellLines(c).map((l, i) => el("div", { class: i ? null : "strong" }, l))
      : [el("span", { class: "muted" }, "Choose a cell to see which programmes cover it and under which codes.")]));
  };
  showPicked(area.cells.find((c) => c.cell === store.cell));
  const mapCard = card("The shared grid",
    el("p", { class: "muted small" }, "Each programme keeps its own boundary codes. They are lined up on one grid of cells about 350 m across, so the same ground is recognised under different codes. Counts only; no household positions are shown."),
    el("div", { class: "map" }, hexMap(area.cells, !!pid, showPicked)), legend, picked);
  const gridTable = card("Cells by programmes covering them", table(
    ["Covered by", { label: "Cells", num: true }, { label: "Households", num: true }, { label: "Planned", num: true }, { label: "Delivered", num: true }, { label: "Not placed", num: true }],
    Object.keys(byCount).sort().map((k) => [plural(Number(k), "programme"), byCount[k].cells, byCount[k].households, byCount[k].planned, byCount[k].delivered, byCount[k].not_placed]),
    "Nothing yet.", "Cells grouped by how many programmes cover them"),
    el("p", { class: "small muted", style: "margin-top:.6rem" }, same.length
      ? `${plural(same.length, "place")} where records from different programmes sit within about 20 m. These may be the same household and need a person to confirm; nothing is merged automatically.`
      : "No records from different programmes sit within about 20 m of each other."));

  // tasks by programme and state
  const per = {};
  for (const t of tasks) {
    const p = per[t.programme_id] = per[t.programme_id] || { total: 0, ASSIGNED: 0, DONE: 0, UNASSIGNED: 0, OPEN: 0, reasons: {} };
    p.total++; p[t.state] = (p[t.state] || 0) + 1;
    if (t.state === "UNASSIGNED" && t.reason) p.reasons[t.reason_meaning || t.reason] = (p.reasons[t.reason_meaning || t.reason] || 0) + 1;
  }
  const taskTable = card("Tasks", table(
    ["Programme", { label: "Tasks", num: true }, { label: "Planned", num: true }, { label: "Done", num: true }, { label: "Not placed", num: true }, "Why not"],
    Object.entries(per).map(([id, p]) => [chip(id), p.total, p.ASSIGNED, p.DONE, p.UNASSIGNED,
      Object.keys(p.reasons).length ? el("ul", { class: "plain" }, Object.entries(p.reasons).map(([m, n]) => el("li", {}, `${n}: ${m}`))) : el("span", { class: "muted" }, "–")]),
    "No tasks yet.", "Tasks by programme"));

  const days = [...new Set(workers.flatMap((w) => Object.keys(w.visits_by_day)))].sort();
  const workerTable = card("Workers", table(
    ["Worker", "Role", "Can deliver", "Travel", "Cold chain", ...days.map((d) => ({ label: niceDay(d), num: true }))],
    workers.map((w) => [short(w.id), words(w.role), el("span", {}, w.interventions.map((i) => el("span", { class: "chip", style: "margin:0 .25rem .15rem 0" }, interventionName(i)))),
      `${words(w.transport)}, up to ${w.range_km} km`, w.cold_chain ? "Yes" : "No",
      ...days.map((d) => { const n = w.visits_by_day[d] || 0; return el("span", { class: n >= w.max_visits_per_day ? "strong" : null }, `${n} of ${w.max_visits_per_day}${n >= w.max_visits_per_day ? " (full)" : ""}`); })]),
    "No workers in this area.", "Workers and their planned visits"),
    days.length ? el("p", { class: "small muted", style: "margin-top:.5rem" }, "Visits planned out of each worker's daily limit.") : null);

  const wait = tel.request_to_assignment_seconds;
  const telemetry = card("Measures", table(["Measure", { label: "Value", num: true }], [
    ["Time from request to tasks assigned", wait.count ? `${wait.average} s average over ${plural(wait.count, "request")}` : "–"],
    ["Requests that can be fully delivered", `${tel.requests.deliverable} of ${tel.requests.deliverable + tel.requests.not_fully_deliverable}`],
    ["Visits delivering more than one intervention", tel.visits.total ? `${tel.visits.more_than_one_intervention} of ${tel.visits.total} (${pct(tel.visits.share)})` : "–"],
    ["Tasks completed on the planned day", `${tel.tasks.on_planned_date} of ${tel.tasks.completed}`],
    ["Tasks moved to another worker or day by re-planning", tel.tasks.reassigned],
    ["Supervisors with several programmes who used the combined view", `${tel.combined_view.of_which_used_combined_view} of ${tel.combined_view.supervisors_with_more_than_one_programme}`],
  ], "Nothing yet.", "Measures"));

  const none = !requests.some((r) => r.status === "OPEN");
  view.replaceChildren(...[el("h1", { tabindex: "-1" }, "Supervisor"), seg,
    none ? emptyState("No delivery requests yet, so there is nothing planned. The grid below already shows where the programmes overlap.", "#/programme", "Go to the Programme desk") : null,
    tiles, el("div", { class: "grid-map" }, mapCard, el("div", {}, gridTable, taskTable)), workerTable, telemetry].filter(Boolean));
}

/* ---------- Worker ---------- */
async function workerScreen() {
  const workers = await api("/workers");
  if (!workers.length) { view.replaceChildren(el("div", { class: "phone" }, el("h1", { tabindex: "-1" }, "My visits"), emptyState("No workers in this area."))); return; }
  const withWork = workers.filter((w) => Object.keys(w.visits_by_day).length);
  const me = workers.find((w) => w.id === store.worker) || withWork[0] || workers[0];
  store.worker = me.id;
  const days = Object.keys(me.visits_by_day).sort();
  if (!days.includes(store.day)) store.day = days.find((d) => d >= isoDay(new Date())) || days[0] || null;
  remember();
  const list = store.day ? (await api(`/workers/${encodeURIComponent(me.id)}/tasks?on=${store.day}`)).visits : [];
  const benType = Object.fromEntries(store.programmes.map((p) => [p.id, p.beneficiary_type]));
  const delivered = (t) => t.hcm_status === "DELIVERED" || t.hcm_status === "ADMINISTRATION_SUCCESS";

  const record = async (task, status, label) => {
    await api(`/tasks/${encodeURIComponent(task.id)}/outcome`, { method: "POST", body: { status, date: store.day }, wait: 90000 });   // saving to HCM is read back, which takes a while
    toast(`Recorded: ${task.product} × ${task.quantity}, ${label}.`);
    await render();
  };
  const taskBlock = (t) => {
    const forWhom = t.member_id ? "For one person in the household" : "For the household";
    let actions;
    if (t.state === "DONE") {
      actions = el("div", { class: "actions" }, el("span", { class: "badge " + (delivered(t) ? "good" : "warn") }, delivered(t) ? "✓ Delivered" : "Not delivered: " + (NOT_DONE[t.hcm_status] || words(t.hcm_status))),
        t.hcm_stored === true && el("span", { class: "badge plain" }, "Saved in HCM"),
        t.hcm_stored === false && el("span", { class: "badge plain" }, "Not saved in HCM"));
    } else {
      const ok = el("button", { class: "primary", type: "button" }, "Delivered");
      const why = el("select", { "aria-label": `Reason ${t.product} was not delivered` }, el("option", { value: "" }, "Not delivered…"),
        Object.entries(NOT_DONE).map(([v, l]) => el("option", { value: v }, l)));
      ok.addEventListener("click", () => { why.disabled = true; act(ok, "Saving…", () => record(t, benType[t.programme_id] === "HOUSEHOLD" ? "DELIVERED" : "ADMINISTRATION_SUCCESS", "delivered")).finally(() => { why.disabled = false; }); });
      why.addEventListener("change", () => {
        if (!why.value) return;
        const label = NOT_DONE[why.value].toLowerCase();
        why.disabled = true;
        act(ok, "Saving…", () => record(t, why.value, "not delivered, " + label)).finally(() => { why.disabled = false; why.value = ""; });
      });
      actions = el("div", { class: "actions" }, ok, why);
    }
    return el("div", { class: "task" }, chip(t.programme_id),
      el("div", { class: "what" }, `${t.product} × ${t.quantity}`), el("div", { class: "small muted" }, forWhom), actions);
  };

  const all = list.flatMap((v) => v.tasks);
  const done = all.filter((t) => t.state === "DONE").length;
  const next = list.find((v) => v.tasks.some((t) => t.state !== "DONE"));
  const programmesToday = new Set(all.map((t) => t.programme_id)).size;
  view.replaceChildren(el("div", { class: "phone" },
    el("h1", { tabindex: "-1" }, "My visits"),
    el("div", { class: "row", style: "margin-bottom:.8rem" },
      el("div", { class: "field" }, el("label", { for: "who" }, "Worker"),
        el("select", { id: "who", onchange: (e) => { store.worker = e.target.value; store.day = null; render(); } },
          workers.map((w) => el("option", { value: w.id, selected: w.id === me.id }, `${short(w.id)} · ${words(w.role)}`)))),
      days.length ? el("div", { class: "field" }, el("label", { for: "day" }, "Day"),
        el("select", { id: "day", onchange: (e) => { store.day = e.target.value; render(); } },
          days.map((d) => el("option", { value: d, selected: d === store.day }, `${niceDay(d)} · ${plural(me.visits_by_day[d], "visit")}`)))) : null),
    el("p", { class: "muted small" }, `Can deliver: ${me.interventions.map(interventionName).join(", ")}. ${words(me.transport)}, up to ${me.range_km} km${me.cold_chain ? ". Carries cold chain." : "."}`),
    list.length ? el("div", { class: "progress" },
      el("div", {}, el("span", { class: "strong" }, `${done} of ${plural(all.length, "task")} recorded`), ` · ${plural(list.length, "visit")}${programmesToday > 1 ? ` · ${programmesToday} programmes in one list` : ""}`),
      meter(all.length ? done / all.length : 0), done === all.length ? el("p", { class: "small", style: "margin:.4rem 0 0" }, "All done for this day.") : null)
      : emptyState(withWork.length ? "No visits planned for this worker. Choose another worker, or post more requests." : "No visits planned yet. Visits appear here once programmes post delivery requests.", "#/programme", "Go to the Programme desk"),
    list.map((v) => {
      const finished = v.tasks.every((t) => t.state === "DONE");
      return el("article", { class: "visit" + (finished ? " finished" : "") + (v === next ? " next" : ""), "aria-label": `Stop ${v.order}, household ${short(v.household_id)}` },
        el("h3", {}, el("span", { class: "order", "aria-hidden": "true" }, v.order), `Household ${short(v.household_id)}`,
          v === next && el("span", { class: "badge good" }, "Next"), finished && el("span", { class: "badge plain" }, "Finished")),
        el("div", { class: "small muted" }, `${plural(v.member_count, "member")} · grid cell ${v.cell}`),
        v.pick_up.length && !finished ? el("div", { class: "pick" }, el("span", { class: "strong" }, "Collect first: "), v.pick_up.map((p) => `${p.product} × ${p.quantity} at ${p.facility_name}`).join("; ")) : null,
        v.tasks.map(taskBlock));
    })));
}

/* ---------- Supply ---------- */
async function supply() {
  const facilities = await api("/facilities");
  view.replaceChildren(el("div", {}, el("h1", { tabindex: "-1" }, "Supply"),
    el("p", { class: "muted" }, "Stock at each pick-up point, and how much of it the current plan has already set aside for visits."),
    facilities.map((f) => card(`${f.name}`,
      el("p", { class: "small muted" }, `${f.kind || "Facility"} · grid cell ${f.cell}${f.location_estimated ? " · position estimated from the households it serves, because HCM holds no location for it" : ""}`),
      table(["Product", { label: "In stock", num: true }, { label: "Set aside", num: true }, { label: "Left", num: true }, "Share set aside"],
        f.stock.map((s) => {
          const share = s.available ? Math.min(1, s.reserved / s.available) : 0;
          const left = Math.max(0, s.available - s.reserved);
          return [s.product, s.available, s.reserved, el("span", { class: left === 0 ? "strong" : null }, left),
            el("div", {}, el("div", { style: "min-width:120px" }, meter(share, share >= 1 ? "reserved" : null)),
              el("span", { class: "small " + (share >= 1 ? "strong" : "muted") }, share >= 1 ? "All set aside: more requests for this will be short of stock" : pct(share)))];
        }), "No stock recorded.", `Stock at ${f.name}`))),
    facilities.length ? null : emptyState("No pick-up points in this area.")));
}

/* ---------- shell ---------- */
const ROUTES = { "#/programme": programmeDesk, "#/supervisor": supervisor, "#/worker": workerScreen, "#/supply": supply };
let drawing = 0, shown = null, refreshTimer = null;
async function render({ quiet = false } = {}) {
  const route = ROUTES[location.hash] ? location.hash : "#/programme";
  const moved = route !== shown;
  document.querySelectorAll("nav a").forEach((a) => a.getAttribute("href") === route ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  document.title = `${TITLES[route]} · Integrated delivery`;
  const turn = ++drawing;
  clearTimeout(refreshTimer);
  if (!quiet) showError(null);
  $("#tip").hidden = true;
  if (moved) { store.cell = null; view.replaceChildren(el("p", { class: "loading", role: "status" }, "Loading…")); }
  const y = window.scrollY;
  document.body.classList.add("busy");
  try {
    if (!store.programmes.length) {
      store.programmes = await api("/programmes");
      store.programmes.forEach((p, i) => { store.colour[p.id] = SLOTS[i] || "var(--muted)"; store.name[p.id] = p.name; store.byIntervention[p.intervention] = p.name; });
    }
    if (turn !== drawing) return;
    await ROUTES[route]();
    if (turn !== drawing) return;
    shown = route;
    $("#keybar").hidden = true;
    $("#updated").textContent = "Updated " + new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    if (moved) { window.scrollTo(0, 0); const h = $("h1", view); if (h) h.focus({ preventScroll: true }); } else window.scrollTo(0, y);
  } catch (err) {
    if (turn !== drawing) return;
    if (moved && !err.needsKey) view.replaceChildren();
    if (moved && err.needsKey) view.replaceChildren(el("p", { class: "muted" }, "Waiting for the access key."));
    if (!quiet || err.needsKey) showError(err);                 // a failed background refresh keeps what is on screen
  } finally {
    if (turn === drawing) {
      document.body.classList.remove("busy");
      const every = AUTO_REFRESH[route];
      if (every) refreshTimer = setTimeout(() => { if (!document.hidden && !inFlight && !$("#keybar:not([hidden])")) render({ quiet: true }); else render.again(); }, every);
    }
  }
}
render.again = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => render({ quiet: true }), 5000); };

async function start() {
  try {
    const h = await (await fetch("/health")).json();
    $("#source").textContent = `${h.note ? h.note.replace(/\.?\s*$/, ". ") : ""}${h.hcm_write ? "Results are saved to HCM." : "Results are not saved to HCM (dry run)."}`;
    $("#reset").hidden = !h.reset_allowed;
    if (h.access_key_needed && !sessionStorage.getItem("accessKey")) $("#keybar").hidden = false;
  } catch (e) { showError(new Error("The service is not answering.")); }
  render();
}
$("#keybar").addEventListener("submit", (e) => {
  e.preventDefault();
  const value = $("#key").value.trim();
  if (!value) { $("#keynote").textContent = "Paste the key first."; return; }
  sessionStorage.setItem("accessKey", value); $("#key").value = ""; $("#keynote").textContent = "";
  shown = null; render();
});
$("#refresh").addEventListener("click", () => render());
{
  const b = $("#reset"); let armed = null;
  b.addEventListener("click", () => {
    if (!armed) { b.textContent = "Press again to clear"; armed = setTimeout(() => { b.textContent = "Clear all requests"; armed = null; }, 4000); return; }
    clearTimeout(armed); armed = null; b.textContent = "Clear all requests";
    act(b, "Clearing…", async () => { await api("/reset", { method: "POST" }); store.form = {}; toast("All requests, tasks and visits were cleared."); await render(); b.disabled = false; b.textContent = "Clear all requests"; b.removeAttribute("aria-busy"); });
  });
}
window.addEventListener("hashchange", () => render());
document.addEventListener("visibilitychange", () => { if (!document.hidden && AUTO_REFRESH[shown]) render({ quiet: true }); });
window.addEventListener("online", () => render());
window.addEventListener("offline", () => showError(new Error("You are offline. What you see may be out of date.")));
start();
