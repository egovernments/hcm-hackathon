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
const SUPERVISOR_ID = "SUP-DEMO";

const store = { programmes: [], colour: {}, name: {}, actingAs: null, supervisorView: "combined", worker: null, day: null };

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
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const niceDay = (iso) => new Date(iso + "T00:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

async function api(path, { method = "GET", body, programme } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (programme) headers["X-Programme-Id"] = programme;
  const key = sessionStorage.getItem("accessKey");
  if (key) headers["X-Access-Key"] = key;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 401) { $("#keybar").hidden = false; throw new Error("Enter the access key to continue."); }
  if (!res.ok) {
    let detail = res.statusText;
    try { const j = await res.json(); detail = typeof j.detail === "string" ? j.detail : "The request was not accepted."; } catch (e) { /* keep status text */ }
    throw new Error(detail);
  }
  return res.json();
}
function showError(err) { const box = $("#error"); box.textContent = err ? (err.message || String(err)) : ""; box.hidden = !err; }
const chip = (pid) => el("span", { class: "chip" }, el("span", { class: "dot", style: `background:${store.colour[pid] || "var(--muted)"}` }), store.name[pid] || pid);
const card = (title, ...children) => el("section", { class: "card" }, title && el("h2", {}, title), ...children);
function table(heads, rows, empty = "Nothing yet.") {
  if (!rows.length) return el("p", { class: "muted" }, empty);
  return el("div", { class: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, heads.map((h) => el("th", { class: h.num ? "num" : null, scope: "col" }, h.label || h)))),
    el("tbody", {}, rows.map((r) => el("tr", {}, r.map((c, i) => el("td", { class: heads[i].num ? "num" : heads[i].nowrap ? "nowrap" : null }, c)))))));
}
function verdictBadge(f) { const [cls, label] = VERDICT[f.verdict] || ["plain", f.verdict]; return el("span", { class: "badge " + cls }, label); }

/* ---------- Programme desk ---------- */
async function programmeDesk() {
  const requests = await api("/requests");
  const me = store.programmes.find((p) => p.id === store.actingAs) || store.programmes[0];
  store.actingAs = me.id;
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  const codes = Object.keys(me.boundaries);

  const form = el("form", { onsubmit: async (e) => {
    e.preventDefault();
    const chosen = [...form.querySelectorAll("input[name=code]:checked")].map((i) => i.value);
    if (!chosen.length) return showError(new Error("Choose at least one area."));
    try {
      await api("/requests", { method: "POST", programme: me.id, body: {
        programme_id: me.id, start_date: form.start.value, days: Number(form.days.value), boundary_codes: chosen, note: form.note.value } });
      render();
    } catch (err) { showError(err); }
  } },
    el("div", { class: "field" }, el("label", { for: "acting" }, "Acting as"),
      el("select", { id: "acting", onchange: (e) => { store.actingAs = e.target.value; render(); } },
        store.programmes.map((p) => el("option", { value: p.id, selected: p.id === me.id }, p.name)))),
    el("div", { class: "row" },
      el("div", { class: "field" }, el("label", { for: "start" }, "First day"), el("input", { id: "start", name: "start", type: "date", required: true, value: isoDay(tomorrow) })),
      el("div", { class: "field" }, el("label", { for: "days" }, "Days"), el("input", { id: "days", name: "days", type: "number", min: 1, max: 31, value: 3, style: "width:5rem" }))),
    el("fieldset", { class: "field", style: "border:0;padding:0;margin:0 0 .7rem" },
      el("legend", { class: "small muted" }, `Areas, in ${me.name}'s own boundary codes (${me.hierarchy_type})`),
      codes.map((c) => el("label", { class: "check" }, el("input", { type: "checkbox", name: "code", value: c, checked: true }), `${c} · ${me.boundaries[c]} cells`))),
    el("div", { class: "field" }, el("label", { for: "note" }, "Note (optional)"), el("input", { id: "note", name: "note", maxlength: 120, style: "width:100%" })),
    el("button", { class: "primary", type: "submit" }, "Post delivery request"));

  const rules = el("ul", { class: "plain small muted" }, (me.rules || []).map((r) =>
    el("li", {}, `${r.condition || "everyone"} → ${r.product || ""} × ${r.quantity ?? ""}`)));

  const rows = requests.map((r) => {
    const f = r.feasibility;
    const mine = r.programme_id === me.id;
    return [
      chip(r.programme_id),
      `${niceDay(r.start_date)}, ${r.days} day${r.days === 1 ? "" : "s"}`,
      r.status === "OPEN" ? verdictBadge(f) : el("span", { class: "badge plain" }, "Cancelled"),
      `${f.placed} of ${f.tasks}`,
      f.reasons.length ? el("ul", { class: "plain" }, f.reasons.map((x) => el("li", {}, `${x.tasks} task${x.tasks === 1 ? "" : "s"}: ${x.meaning}`))) : el("span", { class: "muted" }, "–"),
      mine && r.status === "OPEN"
        ? el("button", { type: "button", onclick: async () => { try { await api(`/requests/${r.id}`, { method: "PUT", programme: me.id, body: { status: "CANCELLED" } }); render(); } catch (err) { showError(err); } } }, "Cancel")
        : el("span", { class: "muted small" }, mine ? "" : "Another programme's"),
    ];
  });

  view.replaceChildren(
    el("h1", {}, "Programme desk"),
    el("p", { class: "muted" }, "Each programme posts its own delivery requests. Everyone can see every request and whether it can be delivered; only the owner can change it."),
    el("div", { class: "grid2" },
      el("div", {}, card("New request", form), card(`${me.name}: who is eligible`, rules,
        el("p", { class: "small muted", style: "margin-top:.5rem" }, `${me.beneficiary_type === "HOUSEHOLD" ? "Delivered per household" : "Delivered per person"}${me.needs_cold_chain ? " · needs cold chain" : ""}`))),
      card("All requests", table(
        ["Programme", { label: "Window", nowrap: true }, "Answer", { label: "Tasks placed", num: true }, "Why not", ""], rows,
        "No requests yet. Post one for each programme to see them planned together."))));
}

/* ---------- Supervisor ---------- */
function hexMap(cells, single) {
  if (!cells.length) return el("p", { class: "muted" }, "No cells to show.");
  const lat0 = cells[0].outline[0][1] * Math.PI / 180, kx = Math.cos(lat0);
  const pts = cells.flatMap((c) => c.outline.map(([lon, lat]) => [lon * kx, -lat]));
  const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1])), maxY = Math.max(...pts.map((p) => p[1]));
  const W = 640, s = (W - 16) / (maxX - minX || 1), H = Math.max(120, (maxY - minY) * s + 16);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Grid cells in the area, shaded by how many programmes cover each one. The table beside the map gives the same figures.");
  const tip = $("#tip");
  for (const c of cells) {
    const poly = document.createElementNS(NS, "polygon");
    poly.setAttribute("points", c.outline.map(([lon, lat]) => `${((lon * kx - minX) * s + 8).toFixed(1)},${((-lat - minY) * s + 8).toFixed(1)}`).join(" "));
    const n = c.programmes.length;
    poly.setAttribute("fill", single ? "var(--seq2)" : `var(--seq${Math.min(n, 3)})`);
    poly.setAttribute("tabindex", "0");
    const lines = [
      `Cell ${c.cell}`,
      ...c.boundaries.map((b) => `${store.name[b.programme_id] || b.programme_id}: ${b.code}`),
      `${c.households} household${c.households === 1 ? "" : "s"} in the demo set`,
      `Tasks: ${c.tasks.planned} planned, ${c.tasks.delivered} delivered, ${c.tasks.not_placed} not placed`,
    ];
    poly.setAttribute("aria-label", lines.join(". "));
    const show = (x, y) => {
      tip.replaceChildren(...lines.map((l, i) => el("div", { style: i ? "" : "font-weight:600" }, l)));
      tip.hidden = false;
      tip.style.left = Math.min(x + 14, window.innerWidth - 300) + "px";
      tip.style.top = (y + 14) + "px";
    };
    poly.addEventListener("mousemove", (e) => show(e.clientX, e.clientY));
    poly.addEventListener("mouseleave", () => { tip.hidden = true; });
    poly.addEventListener("focus", () => { const r = poly.getBoundingClientRect(); show(r.left, r.bottom); });
    poly.addEventListener("blur", () => { tip.hidden = true; });
    svg.append(poly);
  }
  return svg;
}

async function supervisor() {
  const pid = store.supervisorView === "combined" ? null : store.supervisorView;
  const [cov, area, tasks, workers, same, tel] = await Promise.all([
    api("/coverage"), api("/area" + (pid ? `?programme_id=${encodeURIComponent(pid)}` : "")), api("/tasks" + (pid ? `?programme_id=${encodeURIComponent(pid)}` : "")),
    api("/workers"), api("/possible-same-household"), api("/telemetry")]);

  const tell = async (v) => {
    try { await api("/events/view", { method: "POST", body: { supervisor_id: SUPERVISOR_ID, view: v === "combined" ? "combined" : "single", programmes: store.programmes.length } }); } catch (e) { /* counting only */ }
  };
  if (!store.viewTold) { store.viewTold = true; tell(store.supervisorView); }
  const choose = (v) => async () => { store.supervisorView = v; await tell(v); render(); };
  const seg = el("div", { class: "seg", role: "group", "aria-label": "Which programmes to show" },
    el("button", { type: "button", "aria-pressed": String(!pid), onclick: choose("combined") }, "All programmes"),
    store.programmes.map((p) => el("button", { type: "button", "aria-pressed": String(pid === p.id), onclick: choose(p.id) },
      el("span", { class: "dot", style: `background:${store.colour[p.id]}` }), p.name)));

  const tile = (name, value, sub, share, dot) => el("div", { class: "tile" },
    el("div", { class: "name" }, dot && el("span", { class: "dot", style: `background:${dot}` }), name),
    el("div", { class: "value" }, value), el("div", { class: "sub" }, sub),
    el("div", { class: "meter" }, el("span", { style: `width:${Math.round((share || 0) * 100)}%` })));
  const tiles = el("div", { class: "tiles" },
    cov.programmes.filter((p) => !pid || p.programme_id === pid).map((p) =>
      tile(p.name, pct(p.coverage), `${p.delivered} of ${p.eligible} eligible delivered`, p.coverage, store.colour[p.programme_id])),
    !pid && tile("All needs met", pct(cov.combined.needs_met.value), cov.combined.needs_met.note, cov.combined.needs_met.value),
    !pid && tile("Households fully served", pct(cov.combined.households_fully_served.value), cov.combined.households_fully_served.note, cov.combined.households_fully_served.value));

  // map and its table view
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
      el("span", {}, el("span", { class: "swatch", style: `background:var(--seq${n})` }), `${n} programme${n === 1 ? "" : "s"}`)));
  const mapCard = card("The shared grid",
    el("p", { class: "muted small" }, "Each programme keeps its own boundary codes. They are lined up on one grid of cells about 350 m across, so the same ground is recognised under different codes. Counts only; no household positions are shown."),
    el("div", { class: "map" }, hexMap(area.cells, !!pid)), legend);
  const gridTable = card("Cells by programmes covering them", table(
    ["Covered by", { label: "Cells", num: true }, { label: "Households", num: true }, { label: "Planned", num: true }, { label: "Delivered", num: true }, { label: "Not placed", num: true }],
    Object.keys(byCount).sort().map((k) => [`${k} programme${k === "1" ? "" : "s"}`, byCount[k].cells, byCount[k].households, byCount[k].planned, byCount[k].delivered, byCount[k].not_placed])),
    el("p", { class: "small muted", style: "margin-top:.6rem" }, same.length
      ? `${same.length} place${same.length === 1 ? "" : "s"} where records from different programmes sit within about 20 m. These may be the same household and need a person to confirm; nothing is merged automatically.`
      : "No records from different programmes sit within about 20 m of each other."));

  // tasks by programme and state
  const per = {};
  for (const t of tasks) {
    const p = per[t.programme_id] = per[t.programme_id] || { total: 0, ASSIGNED: 0, DONE: 0, UNASSIGNED: 0, OPEN: 0, reasons: {} };
    p.total++; p[t.state] = (p[t.state] || 0) + 1;
    if (t.state === "UNASSIGNED" && t.reason) p.reasons[t.reason_meaning || t.reason] = (p.reasons[t.reason_meaning || t.reason] || 0) + 1;
  }
  const taskTable = card("Tasks", table(
    ["Programme", { label: "Tasks", num: true }, { label: "Assigned", num: true }, { label: "Done", num: true }, { label: "Not placed", num: true }, "Why not"],
    Object.entries(per).map(([id, p]) => [chip(id), p.total, p.ASSIGNED, p.DONE, p.UNASSIGNED,
      Object.keys(p.reasons).length ? el("ul", { class: "plain" }, Object.entries(p.reasons).map(([m, n]) => el("li", {}, `${n}: ${m}`))) : el("span", { class: "muted" }, "–")]),
    "No tasks yet. Post requests on the Programme desk."));

  const days = [...new Set(workers.flatMap((w) => Object.keys(w.visits_by_day)))].sort();
  const workerTable = card("Workers", table(
    ["Worker", "Role", "Can deliver", "Travel", "Cold chain", ...days.map((d) => ({ label: niceDay(d), num: true }))],
    workers.map((w) => [short(w.id), w.role, el("span", {}, w.interventions.map((i) => el("span", { class: "chip", style: "margin-right:.25rem" }, i))),
      `${w.transport.toLowerCase()}, ${w.range_km} km`, w.cold_chain ? "Yes" : "No",
      ...days.map((d) => `${w.visits_by_day[d] || 0} / ${w.max_visits_per_day}`)])),
    days.length ? el("p", { class: "small muted", style: "margin-top:.5rem" }, "Visits planned out of each worker's daily limit.") : null);

  const wait = tel.request_to_assignment_seconds;
  const telemetry = card("Measures", table(["Measure", { label: "Value", num: true }], [
    ["Time from request to tasks assigned", wait.count ? `${wait.average} s average over ${wait.count}` : "–"],
    ["Requests that can be fully delivered", `${tel.requests.deliverable} of ${tel.requests.deliverable + tel.requests.not_fully_deliverable}`],
    ["Visits delivering more than one intervention", tel.visits.total ? `${tel.visits.more_than_one_intervention} of ${tel.visits.total} (${pct(tel.visits.share)})` : "–"],
    ["Tasks completed on the planned day", `${tel.tasks.on_planned_date} of ${tel.tasks.completed}`],
    ["Tasks moved to another worker or day by re-planning", tel.tasks.reassigned],
    ["Supervisors with several programmes who used the combined view", `${tel.combined_view.of_which_used_combined_view} of ${tel.combined_view.supervisors_with_more_than_one_programme}`],
  ]));

  view.replaceChildren(el("h1", {}, "Supervisor"), seg, tiles,
    el("div", { class: "grid-map" }, mapCard, el("div", {}, gridTable, taskTable)), workerTable, telemetry);
}

/* ---------- Worker ---------- */
async function workerScreen() {
  const workers = await api("/workers");
  const withWork = workers.filter((w) => Object.keys(w.visits_by_day).length);
  const me = workers.find((w) => w.id === store.worker) || withWork[0] || workers[0];
  store.worker = me.id;
  const days = Object.keys(me.visits_by_day).sort();
  if (!days.includes(store.day)) store.day = days[0] || null;
  const list = store.day ? (await api(`/workers/${encodeURIComponent(me.id)}/tasks?on=${store.day}`)).visits : [];
  const benType = Object.fromEntries(store.programmes.map((p) => [p.id, p.beneficiary_type]));

  const record = (task, status) => async () => {
    try { await api(`/tasks/${encodeURIComponent(task.id)}/outcome`, { method: "POST", body: { status, date: store.day } }); render(); }
    catch (err) { showError(err); }
  };
  const taskBlock = (t) => {
    const forWhom = t.member_id ? "For one person in the household" : "For the household";
    let actions;
    if (t.state === "DONE") {
      const ok = t.hcm_status === "DELIVERED" || t.hcm_status === "ADMINISTRATION_SUCCESS";
      actions = el("div", { class: "actions" }, el("span", { class: "badge " + (ok ? "good" : "warn") }, ok ? "✓ Delivered" : "Not delivered: " + (NOT_DONE[t.hcm_status] || t.hcm_status)),
        t.hcm_stored === true && el("span", { class: "badge plain" }, "Saved in HCM"),
        t.hcm_stored === false && el("span", { class: "badge plain" }, "Not saved in HCM"));
    } else {
      const why = el("select", { "aria-label": "Reason not delivered" }, el("option", { value: "" }, "Not delivered…"),
        Object.entries(NOT_DONE).map(([v, l]) => el("option", { value: v }, l)));
      why.addEventListener("change", () => { if (why.value) record(t, why.value)(); });
      actions = el("div", { class: "actions" },
        el("button", { class: "primary", type: "button", onclick: record(t, benType[t.programme_id] === "HOUSEHOLD" ? "DELIVERED" : "ADMINISTRATION_SUCCESS") }, "Delivered"), why);
    }
    return el("div", { class: "task" }, chip(t.programme_id),
      el("div", { class: "what" }, `${t.product} × ${t.quantity}`), el("div", { class: "small muted" }, forWhom), actions);
  };

  const done = list.flatMap((v) => v.tasks).filter((t) => t.state === "DONE").length;
  const total = list.flatMap((v) => v.tasks).length;
  view.replaceChildren(el("div", { class: "phone" },
    el("h1", {}, "My visits"),
    el("div", { class: "row", style: "margin-bottom:.8rem" },
      el("div", { class: "field" }, el("label", { for: "who" }, "Worker"),
        el("select", { id: "who", onchange: (e) => { store.worker = e.target.value; store.day = null; render(); } },
          workers.map((w) => el("option", { value: w.id, selected: w.id === me.id }, `${short(w.id)} · ${w.role}`)))),
      days.length ? el("div", { class: "field" }, el("label", { for: "day" }, "Day"),
        el("select", { id: "day", onchange: (e) => { store.day = e.target.value; render(); } },
          days.map((d) => el("option", { value: d, selected: d === store.day }, niceDay(d))))) : null),
    el("p", { class: "muted small" }, `Can deliver: ${me.interventions.join(", ")} · ${me.transport.toLowerCase()}, ${me.range_km} km${me.cold_chain ? " · carries cold chain" : ""}`),
    list.length ? el("p", {}, `${list.length} visit${list.length === 1 ? "" : "s"}, ${done} of ${total} tasks recorded. One list for every programme.`)
      : el("p", { class: "muted" }, "No visits planned for this worker yet."),
    list.map((v) => el("article", { class: "visit" },
      el("h3", {}, el("span", { class: "order", "aria-label": `Stop ${v.order}` }, v.order), `Household ${short(v.household_id)}`),
      el("div", { class: "small muted" }, `${v.member_count} member${v.member_count === 1 ? "" : "s"} · grid cell ${v.cell}`),
      v.pick_up.length ? el("div", { class: "pick" }, "Collect first: ", v.pick_up.map((p) => `${p.product} × ${p.quantity} at ${p.facility_name}`).join("; ")) : null,
      v.tasks.map(taskBlock)))));
}

/* ---------- Supply ---------- */
async function supply() {
  const facilities = await api("/facilities");
  view.replaceChildren(el("div", {}, el("h1", {}, "Supply"),
    el("p", { class: "muted" }, "Stock at each pick-up point, and how much of it the current plan has already set aside for visits."),
    facilities.map((f) => card(`${f.name}`,
      el("p", { class: "small muted" }, `${f.kind || "Facility"} · grid cell ${f.cell}${f.location_estimated ? " · position estimated from the households it serves, because HCM holds no location for it" : ""}`),
      table(["Product", { label: "In stock", num: true }, { label: "Set aside", num: true }, { label: "Left", num: true }, "Share set aside"],
        f.stock.map((s) => {
          const share = s.available ? Math.min(1, s.reserved / s.available) : 0;
          return [s.product, s.available, s.reserved, Math.max(0, s.available - s.reserved),
            el("div", {}, el("div", { class: "meter", style: "min-width:120px" }, el("span", { class: share >= 1 ? "reserved" : null, style: `width:${Math.round(share * 100)}%` })),
              el("span", { class: "small muted" }, share >= 1 ? "All set aside" : pct(share)))];
        }), "No stock recorded."))),
    facilities.length ? null : el("p", { class: "muted" }, "No pick-up points in this area.")));
}

/* ---------- shell ---------- */
const ROUTES = { "#/programme": programmeDesk, "#/supervisor": supervisor, "#/worker": workerScreen, "#/supply": supply };
let drawing = 0;
async function render() {
  const route = ROUTES[location.hash] ? location.hash : "#/programme";
  document.querySelectorAll("nav a").forEach((a) => a.getAttribute("href") === route ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  const turn = ++drawing;
  showError(null);
  $("#tip").hidden = true;
  try {
    if (!store.programmes.length) {
      store.programmes = await api("/programmes");
      store.programmes.forEach((p, i) => { store.colour[p.id] = SLOTS[i] || "var(--muted)"; store.name[p.id] = p.name; });
    }
    if (turn === drawing) await ROUTES[route]();
  } catch (err) { showError(err); }
}

async function start() {
  try {
    const h = await (await fetch("/health")).json();
    $("#source").textContent = `${h.note ? h.note.replace(/\.?\s*$/, ". ") : ""}${h.hcm_write ? "Results are saved to HCM." : "Results are not saved to HCM (dry run)."}`;
    $("#reset").hidden = !h.reset_allowed;
    if (h.access_key_needed && !sessionStorage.getItem("accessKey")) $("#keybar").hidden = false;
  } catch (e) { showError(new Error("The service is not answering.")); }
  render();
}
$("#keybar").addEventListener("submit", (e) => { e.preventDefault(); sessionStorage.setItem("accessKey", $("#key").value); $("#key").value = ""; $("#keybar").hidden = true; render(); });
$("#refresh").addEventListener("click", render);
let armed = null;
$("#reset").addEventListener("click", async (e) => {
  const b = e.currentTarget;
  if (!armed) { b.textContent = "Press again to clear"; armed = setTimeout(() => { b.textContent = "Clear all requests"; armed = null; }, 4000); return; }
  clearTimeout(armed); armed = null; b.textContent = "Clear all requests";
  try { await api("/reset", { method: "POST" }); render(); } catch (err) { showError(err); }
});
window.addEventListener("hashchange", render);
start();
