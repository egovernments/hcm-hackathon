/* Niramaya dashboard - vanilla JS, Leaflet for the map. All dynamic text goes through esc(). */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SEV = { HIGH: "#c62828", MEDIUM: "#e08a00", LOW: "#4a7bd0" };
const STEPS = ["OPEN", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"];
const STEP_LABEL = { OPEN: "Open", IN_REVIEW: "Review", VALIDATED: "Validated", ACTION_TAKEN: "Action", CLOSED: "Closed", DISMISSED: "Dismissed", SUPERSEDED: "Superseded" };
let token = sessionStorage.getItem("nm_token") || "", S = null, tab = "live", openId = null, map, layers = {}, detailLayer, lastKey = "";

const hm = (ts) => ts ? new Date(ts * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }) : "--";
const hms = (ts) => ts ? new Date(ts * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "--";
const wall = (ts) => ts ? new Date(ts * 1000).toLocaleTimeString("en-IN", { hour12: false }) : "--";

async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", "X-Token": token, ...(opts.headers || {}) } });
  if (r.status === 401 && path !== "/api/login") { showLogin(); throw new Error("401"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || r.statusText);
  return j;
}
const post = (p, b) => api(p, { method: "POST", body: JSON.stringify(b) });
/* Like api(), but returns { ok, status, body, headers } for any HTTP answer instead of throwing, so callers can react to 429 + Retry-After. */
async function apiX(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", "X-Token": token, ...(opts.headers || {}) } });
  if (r.status === 401) { showLogin(); return { ok: false, status: 401, body: {}, headers: r.headers }; }
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})), headers: r.headers };
}

/* ---------- login ---------- */
async function showLogin() {
  token = ""; sessionStorage.removeItem("nm_token"); closeDrawer();
  const us = await fetch("/api/login-options").then((r) => r.json()).catch(() => []);
  $("#loginuser").outerHTML = us.length
    ? `<select id="loginuser">${us.map((u) => `<option value="${esc(u.id)}">${esc(u.name)} (${esc(u.role)})</option>`).join("")}</select>`
    : `<input id="loginuser" autocomplete="username" placeholder="User ID, e.g. S-1" required>`;
  $("#login").hidden = false;
}
$("#loginform").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const j = await post("/api/login", { user_id: $("#loginuser").value, pin: $("#loginpin").value });
    token = j.token; sessionStorage.setItem("nm_token", token); $("#login").hidden = true; $("#loginpin").value = ""; $("#loginerr").textContent = "";
    lastKey = ""; boot();
  } catch (err) { $("#loginerr").textContent = err.message; }
};
$("#logout").onclick = async () => { try { await post("/api/logout", {}); } catch {} showLogin(); };
$("#reset").onclick = async () => { if (confirm("Reset the simulated day? All flags and audit trails are cleared.")) { await post("/api/replay", { action: "reset" }); closeDrawer(); lastKey = ""; poll(); } };
$("#speed").onchange = (e) => post("/api/replay", { action: "speed", speed: +e.target.value });

/* ---------- tabs ---------- */
$("#tabs").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  tab = b.dataset.tab; document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x === b));
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.id !== "tab-" + tab));
  if (tab === "live") setTimeout(() => map && map.invalidateSize(), 50);
  renderTab();
};
function renderTab() { ({ rules: renderRules, feedback: renderFeedback, metrics: renderMetrics, phone: renderPhone }[tab] || (() => {}))(); }

/* ---------- live ---------- */
function initMap() {
  if (map) return;
  map = L.map("map", { zoomControl: true }).setView([12.98, 77.59], 11);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "&copy; OpenStreetMap" }).addTo(map);
  layers.area = L.layerGroup().addTo(map); layers.worker = L.layerGroup().addTo(map); layers.flag = L.layerGroup().addTo(map);
  detailLayer = L.layerGroup().addTo(map);
}

function drawLive() {
  initMap();
  layers.area.clearLayers(); layers.worker.clearLayers(); layers.flag.clearLayers();
  const b = [];
  S.workers.forEach((w) => {
    L.circle([w.lat, w.lon], { radius: w.radius_m, color: "#0f7f77", weight: 1, fillOpacity: 0.05 }).addTo(layers.area).bindTooltip(`${esc(w.id)} assigned area`);
    if (w.last_gps) {
      L.circleMarker([w.last_gps.lat, w.last_gps.lon], { radius: 5, color: "#16202a", weight: 1, fillColor: "#fff", fillOpacity: 1 })
        .addTo(layers.worker).bindTooltip(`${esc(w.id)} - last seen ${hm(w.last_gps.ts)}`);
    }
    b.push([w.lat, w.lon]);
  });
  S.flags.filter((f) => ["OPEN", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN"].includes(f.status) && f.lat != null).forEach((f) => {
    L.circleMarker([f.lat, f.lon], { radius: 9, color: "#fff", weight: 2, fillColor: SEV[f.severity], fillOpacity: 0.95 })
      .addTo(layers.flag).bindTooltip(`#${f.id} ${esc(f.title)}`).on("click", () => openFlag(f.id));
  });
  if (!map._fitted && b.length) { map.fitBounds(b, { padding: [40, 40] }); map._fitted = true; }
}

function drawKpis() {
  const c = S.counts, n = (k) => c[k] || 0;
  const act = n("OPEN") + n("IN_REVIEW") + n("VALIDATED") + n("ACTION_TAKEN");
  const hi = S.flags.filter((f) => f.severity === "HIGH" && ["OPEN", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN"].includes(f.status)).length;
  const dels = S.workers.reduce((a, w) => a + w.deliveries, 0);
  const k = [[act, "need action"], [n("OPEN"), "not yet picked up"], [hi, "high severity open"], [n("CLOSED"), "closed with a recorded trail"],
    [n("DISMISSED"), "dismissed with a reason"], [dels, "deliveries received"], [S.workers.length, "workers in your scope"]];
  $("#kpis").innerHTML = k.map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join("");
}

function drawFlags() {
  const f = $("#fstatus").value, act = ["OPEN", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN"];
  const list = S.flags.filter((x) => f === "all" || (f === "active" ? act.includes(x.status) : ["CLOSED", "DISMISSED", "SUPERSEDED"].includes(x.status)));
  $("#flaglist").innerHTML = list.length ? list.map((x) => `
    <div class="flag ${x.severity}" data-id="${x.id}"><div class="t">#${x.id} ${esc(x.title)}</div>
    <div class="m"><span class="pill ${x.severity}">${x.severity}</span><span class="pill ${x.status}">${esc(STEP_LABEL[x.status])}</span>
    <span>${esc(x.rule_id)}</span><span>${esc(x.worker_id)}</span><span>event ${hm(x.event_ts)} &rarr; flag ${hm(x.flagged_sim)}</span></div></div>`).join("")
    : `<p class="muted">Nothing here yet. Flags appear as the replay runs.</p>`;
  document.querySelectorAll(".flag").forEach((el) => (el.onclick = () => openFlag(+el.dataset.id)));
}

function drawWorkers() {
  $("#workers").innerHTML = `<tr><th>Worker</th><th>Area</th><th class="n">Deliveries</th><th class="n">per hr</th><th>Coverage of assigned households</th>
    <th class="n">Route km</th><th>Last seen</th><th>Last sync</th><th class="n">Open flags</th></tr>` +
    S.workers.map((w) => `<tr><td>${esc(w.id)}</td><td>${esc(w.area)}</td><td class="n">${w.deliveries}</td><td class="n">${w.per_hour}</td>
    <td><span class="cov"><i style="width:${Math.min(100, w.coverage_pct)}%"></i></span>${w.coverage_pct}% (${w.households_visited}/${w.households_assigned})</td>
    <td class="n">${w.route_km}</td><td>${hm(w.last_gps && w.last_gps.ts)}</td><td>${hm(w.last_sync)}</td><td class="n">${w.open_flags || ""}</td></tr>`).join("");
}

function drawClock() {
  $("#simtime").textContent = hms(S.sim_now) + " IST";
  $("#simmeta").textContent = S.finished ? "day complete" : `${S.speed ? "replay " + S.speed + "x" : "paused"} - ${S.events_received} events`;
  $("#simbar").style.width = Math.max(0, Math.min(100, ((S.sim_now - S.sim_start) / (S.sim_end - S.sim_start)) * 100)) + "%";
  $("#whoami").textContent = `${S.user.name} (${S.user.role})`;
  $("#ctl").hidden = S.user.role !== "manager"; $("#reset").hidden = !S.demo_reset; if (document.activeElement !== $("#speed")) $("#speed").value = String(S.speed);
  $("#campaign").textContent = S.campaign;
}

async function poll() {
  if (!token) return;
  try { S = await api("/api/state"); } catch { return; }
  drawClock(); drawKpis(); drawFlags(); drawWorkers(); drawLive();
  if (tab === "phone") renderPhone(); if (tab === "metrics") renderMetrics();
}
$("#fstatus").onchange = () => S && drawFlags();

/* ---------- flag drawer ---------- */
async function openFlag(id) {
  openId = id; history.replaceState(null, "", "#flag-" + id);
  let d; try { d = await api("/api/flags/" + id); } catch (e) { alert(e.message); return; }
  renderDrawer(d);
}
function closeDrawer() { openId = null; stopInvestigationTimers(); inv.flagId = null; $("#drawer").hidden = true; detailLayer && detailLayer.clearLayers(); history.replaceState(null, "", location.pathname); }

function evidenceKV(ev) {
  const skip = new Set(["points", "centre", "deliveries", "cross_team_match"]);
  let rows = Object.entries(ev).filter(([k]) => !skip.has(k)).map(([k, v]) => `<dt>${esc(k.replace(/_/g, " "))}</dt><dd>${esc(Array.isArray(v) ? v.join(", ") : v)}</dd>`);
  if (ev.deliveries) rows.push(`<dt>deliveries</dt><dd>${ev.deliveries.map((x) => `${esc(x.worker)} at ${esc(x.time)} (${esc(x.household)})`).join("<br>")}</dd>`);
  if (ev.cross_team_match) rows.push(`<dt>other records</dt><dd>A possible matching record exists outside your team. Its details are not shown.</dd>`);
  return `<dl class="kv">${rows.join("")}</dl>`;
}

function renderDrawer(d) {
  const f = d.flag, cur = STEPS.indexOf(f.status);
  const steps = STEPS.map((s, i) => `<span class="${i < cur ? "done" : i === cur ? "cur" : ""}">${STEP_LABEL[s]}</span>`).join("");
  const terminal = ["DISMISSED", "SUPERSEDED"].includes(f.status);
  const hrs = Array.from({ length: 24 }, (_, h) => (d.hourly.find((x) => x.h === h) || { n: 0 }).n), mx = Math.max(1, ...hrs);
  const next = d.next_statuses.filter((s) => s !== "DISMISSED");
  const canDismiss = d.next_statuses.includes("DISMISSED");
  $("#drawer").innerHTML = `
    <div class="row"><span class="pill ${f.severity}">${f.severity}</span><button class="sm" id="dclose">Close</button></div>
    <h2>#${f.id} ${esc(f.title)}</h2>
    <p class="muted">${esc(f.message)}</p>
    ${terminal ? `<div class="pill ${f.status}">${STEP_LABEL[f.status]}</div>` : `<div class="steps">${steps}</div>`}
    <h4>Why it fired</h4>
    <dl class="kv"><dt>Rule</dt><dd>${esc(d.rule.name)} <span class="muted">(${esc(d.rule.id)} v${d.rule.version})</span></dd>
      <dt>What it checks</dt><dd>${esc(d.rule.description)}</dd><dt>Thresholds</dt><dd>${esc(JSON.stringify(d.rule.params))}</dd>
      <dt>Worker</dt><dd>${esc(f.worker_id)} - ${esc(d.worker.area_name)}</dd><dt>Event time</dt><dd>${hms(f.event_ts)} IST</dd>
      <dt>Flagged at</dt><dd>${hms(f.flagged_sim)} IST (${Math.round((f.flagged_sim - f.event_ts) / 60)} min after the event)</dd></dl>
    <h4>Data behind the flag</h4>${evidenceKV(f.evidence)}
    <h4>Investigation <span class="muted">(decision support)</span></h4><div id="inv" class="inv" data-flag="${f.id}"></div>
    <h4>Worker's activity (today)</h4>
    <div class="hours" title="deliveries per hour">${hrs.map((n, h) => `<i style="height:${(n / mx) * 100}%" title="${h}:00 - ${n}"></i>`).join("")}</div>
    <div class="scroll"><table><tr><th>Time</th><th>Kind</th><th>Detail</th></tr>${d.recent.slice(0, 12).map((e) => `<tr><td>${hm(e.ts)}</td><td>${esc(e.kind)}</td>
      <td>${esc(e.beneficiary_id || "")} ${esc(e.household_id || "")} ${e.qty != null ? "qty " + esc(e.qty) : ""}</td></tr>`).join("")}</table></div>
    ${d.other_flags_for_worker.length ? `<h4>Other flags on this worker today</h4>${d.other_flags_for_worker.map((o) => `<div><a href="#flag-${o.id}" data-open="${o.id}">#${o.id}</a> ${esc(o.rule_id)} - ${esc(STEP_LABEL[o.status])}</div>`).join("")}` : ""}
    <h4>Alerts sent</h4>${d.alerts.map((a) => `<div>${esc(a.channel)} to ${esc(a.recipient_id)} - <span class="muted">${esc(a.status)} (${esc(a.detail)})</span></div>`).join("")}
    <h4>Audit trail</h4><div class="timeline">${d.audit.map((a) => `<div><b>${esc(a.action)}</b> by ${esc(a.actor)}
      <small>sim ${hms(a.ts_sim)} IST - wall ${wall(a.ts_wall)}${a.from_status ? ` - ${esc(a.from_status)} &rarr; ${esc(a.to_status)}` : ""}</small>${a.note ? esc(a.note) : ""}</div>`).join("")}</div>
    ${next.length || canDismiss ? `<div class="actions"><b>Your action</b>
      <textarea id="anote" placeholder="Note (required for validate, action and close; recommended always)"></textarea>
      <div class="btnrow">${next.map((s) => `<button class="primary" data-to="${s}">Move to ${esc(STEP_LABEL[s])}</button>`).join("")}</div>
      ${canDismiss ? `<div class="btnrow"><select id="areason"><option value="">Dismiss - pick a reason...</option>${Object.entries(d.dismiss_reasons).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select>
      <button class="danger" id="adismiss">Dismiss as false alarm</button></div>` : ""}<div id="aerr" class="err"></div></div>` : `<p class="muted">${d.next_statuses.length === 0 && f.status !== "CLOSED" && !terminal ? "Only the responsible supervisor can act on this flag." : ""}</p>`}
    <p class="muted">Access to this view (it includes location data) is logged.</p>`;
  $("#drawer").hidden = false;
  $("#dclose").onclick = closeDrawer;
  $("#drawer").querySelectorAll("[data-open]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); openFlag(+a.dataset.open); }));
  $("#drawer").querySelectorAll("[data-to]").forEach((b) => (b.onclick = () => act(f.id, { to: b.dataset.to, note: $("#anote").value })));
  const dis = $("#adismiss"); if (dis) dis.onclick = () => act(f.id, { to: "DISMISSED", note: $("#anote").value, reason_code: $("#areason").value || null });
  drawDetailMap(d);
  mountInvestigation(f.id);
}
async function act(id, body) {
  try { const d = await post(`/api/flags/${id}/transition`, body); renderDrawer(d); poll(); } catch (e) { $("#aerr").textContent = e.message; }
}
function drawDetailMap(d) {
  detailLayer.clearLayers(); const f = d.flag, b = [];
  L.circle([d.worker.area_lat, d.worker.area_lon], { radius: d.worker.area_radius_m, color: "#0f7f77", weight: 2, dashArray: "6 4", fillOpacity: 0.07 }).addTo(detailLayer);
  d.households.forEach((h) => L.circleMarker([h.lat, h.lon], { radius: 2, color: "#889", weight: 0, fillOpacity: 0.6 }).addTo(detailLayer));
  if (d.route.length) { L.polyline(d.route.map((p) => [p.lat, p.lon]), { color: "#3949ab", weight: 2, opacity: 0.7 }).addTo(detailLayer); d.route.forEach((p) => b.push([p.lat, p.lon])); }
  (f.evidence.points || []).forEach((p) => { if (p.lat != null) { L.circleMarker([p.lat, p.lon], { radius: 6, color: "#fff", weight: 1, fillColor: SEV[f.severity], fillOpacity: 1 }).addTo(detailLayer).bindTooltip(hm(p.ts)); b.push([p.lat, p.lon]); } });
  if (f.lat != null) b.push([f.lat, f.lon]);
  b.push([d.worker.area_lat, d.worker.area_lon]);
  const wide = window.innerWidth > 900;
  if (b.length) map.fitBounds(b, { paddingTopLeft: [40, 40], paddingBottomRight: [wide ? 560 : 40, 40], maxZoom: 15 });
}

/* ---------- rules ---------- */
async function renderRules() {
  const [rules, log] = await Promise.all([api("/api/rules"), api("/api/config-log")]), mgr = S && S.user.role === "manager";
  $("#tab-rules").innerHTML = `<div class="card"><h3>Rules - configured per campaign, no code</h3>
    <p class="muted">${mgr ? "Change a threshold, severity or channel and save. Open flags that no longer match are marked 'superseded' (not counted as dismissals); new matches are raised. Every change is logged."
      : "Read only. The campaign manager changes rules."}</p></div>
    <div class="ruleform">${rules.map((r) => `<div class="card rule" data-id="${r.id}"><div class="row"><b>${esc(r.name)}</b><span class="muted">v${r.version}</span></div>
      <p class="muted">${esc(r.description)}</p>
      <label>Severity <select data-f="severity" ${mgr ? "" : "disabled"}>${["LOW", "MEDIUM", "HIGH"].map((s) => `<option ${s === r.severity ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      <label><span><input type="checkbox" data-f="enabled" ${r.enabled ? "checked" : ""} ${mgr ? "" : "disabled"}> Enabled</span></label>
      <div class="params">${Object.entries(r.params).map(([k, v]) => `<label>${esc(k)}<input type="text" data-p="${esc(k)}" value='${esc(JSON.stringify(v))}' ${mgr ? "" : "disabled"}></label>`).join("")}</div>
      <label>Alert channels (besides in-app)<span>${["sms", "whatsapp", "email"].map((c) => `<label style="display:inline-flex;flex-direction:row;gap:4px;margin-right:10px"><input type="checkbox" data-c="${c}" ${r.notify.includes(c) ? "checked" : ""} ${mgr ? "" : "disabled"}>${c}</label>`).join("")}</span></label>
      <label>Who acts<input value="Responsible supervisor of the worker's team" disabled></label>
      ${mgr ? `<div class="btnrow" style="margin-top:8px"><button class="primary" data-save="${r.id}">Save</button></div><div class="msg muted"></div>` : ""}</div>`).join("")}</div>
    <div class="card"><h3>Configuration log</h3>${log.length ? `<table><tr><th>When (sim)</th><th>Rule</th><th>By</th><th>Change</th><th>Effect on flags</th></tr>${log.map((l) => `<tr><td>${hm(l.ts_sim)}</td><td>${esc(l.rule_id)}</td><td>${esc(l.actor)}</td>
      <td>${esc(diff(l.before, l.after))}</td><td>${l.effect ? `${l.effect.created} new, ${l.effect.superseded} superseded` : "managers only"}</td></tr>`).join("")}</table>` : `<p class="muted">No changes yet.</p>`}</div>`;
  document.querySelectorAll("[data-save]").forEach((b) => (b.onclick = async () => {
    const card = b.closest(".rule"), msg = $(".msg", card), params = {};
    try {
      card.querySelectorAll("[data-p]").forEach((i) => (params[i.dataset.p] = JSON.parse(i.value)));
      const body = { severity: $("[data-f=severity]", card).value, enabled: $("[data-f=enabled]", card).checked, params, notify: [...card.querySelectorAll("[data-c]")].filter((c) => c.checked).map((c) => c.dataset.c) };
      const r = await api("/api/rules/" + b.dataset.save, { method: "PUT", body: JSON.stringify(body) });
      msg.textContent = `Saved. ${r.effect.created} new flags, ${r.effect.superseded} open flags superseded.`; poll(); setTimeout(renderRules, 1200);
    } catch (e) { msg.textContent = "Not saved: " + e.message; msg.className = "msg err"; }
  }));
}
function diff(a, b) { const out = []; for (const k of Object.keys(b)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(`${k}: ${JSON.stringify(a[k])} -> ${JSON.stringify(b[k])}`); return out.join("; "); }

/* ---------- feedback ---------- */
async function renderFeedback() {
  const fb = await api("/api/feedback");
  $("#tab-feedback").innerHTML = `<div class="card"><h3>Feedback loop - what dismissals tell us about each rule</h3>
    <p class="muted">Every dismissal needs a reason and is stored against the rule. A high dismissal rate suggests the rule is too sensitive; the manager can adjust it in Rules (manual tuning).</p></div>
    <div class="cards">${fb.map((r) => `<div class="card"><div class="row"><b>${esc(r.name)}</b><span class="pill ${r.severity}">${r.severity}</span></div>
      <div class="bignum">${r.dismissal_rate == null ? "-" : r.dismissal_rate + "%"}</div><div class="muted">dismissed of ${r.reviewed} reviewed (${r.raised} raised)</div>
      ${Object.entries(r.reasons).map(([k, v]) => `<div>${esc(k)}: <b>${v}</b></div>`).join("")}
      ${r.recent.map((d) => `<div class="muted">"${esc(d.note || d.reason_code)}" - ${esc(d.actor)}</div>`).join("")}
      ${r.suggestion ? `<p class="bad">${esc(r.suggestion)}</p>` : ""}</div>`).join("")}</div>`;
}

/* ---------- metrics ---------- */
async function renderMetrics() {
  const m = await api("/api/metrics"), a = m.accuracy, f1 = (x, u = "") => (x == null ? "-" : x + u);
  $("#tab-metrics").innerHTML = `<div class="cards">
    <div class="card"><div class="muted">Median event &rarr; flag</div><div class="bignum">${f1(m.median_event_to_flag_min, " min")}</div><div class="muted">${m.flags_raised} flags</div></div>
    <div class="card"><div class="muted">Median flag &rarr; closure</div><div class="bignum">${f1(m.median_flag_to_closure_min_sim, " min")}</div><div class="muted">simulated time - ${f1(m.median_flag_to_closure_sec_wall, " s")} wall clock, ${m.finished_flags} finished</div></div>
    <div class="card"><div class="muted">Dismissed as false alarm</div><div class="bignum">${f1(m.dismissal_rate_pct, "%")}</div><div class="muted">${m.dismissed} dismissed, ${m.closed} closed</div></div>
    <div class="card"><div class="muted">Planted anomalies caught</div><div class="bignum ${a.recall_pct === 100 ? "good" : ""}">${a.caught} / ${a.planted}</div><div class="muted">precision ${f1(a.precision_pct, "%")}; decoy false alarms raised ${a.decoy_false_alarms_raised}/${a.decoys}</div></div>
    <div class="card"><div class="muted">Coverage gaps flagged</div><div class="bignum">${m.coverage_gaps.flagged_during_shift} during</div><div class="muted">${m.coverage_gaps.flagged_after_shift} after the shift ended</div></div></div>
    <div class="card"><h3>Per rule</h3><table><tr><th>Rule</th><th class="n">Raised</th><th class="n">Closed</th><th class="n">Dismissed</th><th class="n">Open</th><th class="n">Dismissal rate</th></tr>
      ${Object.entries(m.per_rule).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.raised}</td><td class="n">${v.closed}</td><td class="n">${v.dismissed}</td><td class="n">${v.open}</td><td class="n">${f1(v.dismissal_rate, "%")}</td></tr>`).join("")}</table></div>
    <div class="card"><h3>Accuracy against planted anomalies</h3><div class="scroll"><table><tr><th>Rule</th><th>Worker</th><th>Planted</th><th>Caught</th><th class="n">Event &rarr; flag (min)</th><th>During shift</th></tr>
      ${a.detail.map((d) => `<tr><td>${esc(d.rule)}</td><td>${esc(d.worker)}</td><td>${esc(d.label)}</td><td class="${d.caught ? "good" : "bad"}">${d.caught ? "yes" : "no"}</td><td class="n">${f1(d.event_to_flag_min)}</td><td>${d.during_shift ? "yes" : "no"}</td></tr>`).join("")}</table></div>
    <p class="muted">${esc(m.notes)}</p></div>`;
}

/* ---------- phone / outbox ---------- */
async function renderPhone() {
  const o = await api("/api/outbox");
  $("#tab-phone").innerHTML = `<div class="card"><h3>Alerts sent to you outside the dashboard</h3>
    <p class="muted">Each alert goes only to the responsible supervisor. Channels without a configured gateway are simulated and marked so. Open the link to land on the flag.</p>
    ${o.length ? o.map((m) => `<div class="bubble ${esc(m.channel)}"><small>${esc(m.channel)} to ${esc(m.recipient)} - ${hm(m.ts_sim)} IST - ${esc(m.status)}</small>${esc(m.body)}
      <div><a href="#flag-${m.flag_id}" data-open="${m.flag_id}">Open flag #${m.flag_id}</a></div></div>`).join("") : `<p class="muted">No alerts yet.</p>`}</div>`;
  $("#tab-phone").querySelectorAll("[data-open]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); document.querySelector('[data-tab=live]').click(); openFlag(+a.dataset.open); }));
}

/* ---------- investigation panel (rendering lives in investigation.js) ---------- */
const INV_POLL_MS = 1500, INV_POLL_MAX = 40;
const inv = { flagId: null, payload: null, error: "", busy: false, message: "", kind: "info", seq: 0, pollTimer: null, polls: 0, tick: null, cooldownEnd: 0, awaiting: false };
const INV_KEEP_OPEN = ["inv-facts", "inv-history"];          // sections the supervisor may expand; a repaint must not collapse them

function stopInvestigationTimers() { clearTimeout(inv.pollTimer); clearInterval(inv.tick); inv.pollTimer = inv.tick = null; }

function mountInvestigation(flagId) {
  if (inv.flagId !== flagId) Object.assign(inv, { payload: null, error: "", busy: false, message: "", kind: "info", polls: 0, awaiting: false });   // a cached result is only reused for the same flag
  inv.flagId = flagId;
  stopInvestigationTimers();
  paintInvestigation();
  loadInvestigation(flagId);
}

function paintInvestigation() {
  const el = $("#inv");
  if (!el || +el.dataset.flag !== inv.flagId) return;
  const html = InvestigationView.render(inv.payload, { error: inv.error, busy: inv.busy, message: inv.message, messageKind: inv.kind });
  if (el._html !== html) {                                       // repaint only when something changed, and keep what the user has opened
    const open = INV_KEEP_OPEN.filter((c) => el.querySelector(`.${c}[open]`));
    el.innerHTML = html; el._html = html;
    open.forEach((c) => { const d = el.querySelector(`.${c}`); if (d) d.open = true; });
  }
  el.querySelectorAll("[data-fact]").forEach((b) => (b.onclick = () => showFact(b.dataset.fact)));
  const regen = $("#inv-regen", el); if (regen && !regen.disabled) regen.onclick = requestRegeneration;
  const retry = $("[data-inv-retry]", el); if (retry) retry.onclick = () => loadInvestigation(inv.flagId);
  startCooldownTicker();
}

async function loadInvestigation(flagId) {
  const seq = ++inv.seq;
  let res = null;
  try { res = await apiX(`/api/flags/${flagId}/investigation`); } catch { res = null; }
  if (seq !== inv.seq || flagId !== inv.flagId) return;          // a newer request, or another flag, took over
  if (!res) inv.error = "Could not reach the server.";
  else if (!res.ok) inv.error = res.status === 404 ? "This investigation is not available." : res.body.detail || `The server returned an error (${res.status}).`;
  else {
    const wasPending = inv.payload && inv.payload.state === "pending";
    inv.payload = res.body; inv.error = "";
    if (res.body.state !== "pending") {
      inv.polls = 0;
      if (inv.awaiting || wasPending) {                           // a run we were waiting for has finished
        inv.awaiting = false;
        const failed = res.body.last_attempt_status === "FAILED";
        inv.message = failed ? "The new investigation could not be generated; the previous version is shown." : "Investigation updated.";
        inv.kind = failed ? "error" : "info";
      }
    }
  }
  paintInvestigation();
  if (!inv.error && inv.payload && inv.payload.state === "pending") scheduleInvestigationPoll(flagId);
}

function scheduleInvestigationPoll(flagId) {
  clearTimeout(inv.pollTimer);
  if (inv.polls >= INV_POLL_MAX) { inv.message = "Still generating. It will appear here when ready; reopen the flag to check again."; inv.kind = "info"; paintInvestigation(); return; }
  inv.polls++;
  inv.pollTimer = setTimeout(() => { if (inv.flagId === flagId) loadInvestigation(flagId); }, INV_POLL_MS);
}

async function requestRegeneration() {
  const flagId = inv.flagId;
  if (!flagId || inv.busy) return;
  inv.busy = true; inv.message = ""; paintInvestigation();
  let res = null;
  try { res = await apiX(`/api/flags/${flagId}/investigation/regenerate`, { method: "POST" }); } catch { res = null; }
  if (flagId !== inv.flagId) return;
  inv.busy = false; inv.kind = "error";
  if (!res) inv.message = "Could not reach the server. Check your connection and try again.";
  else if (res.status === 202) { inv.kind = "info"; inv.polls = 0; inv.awaiting = true; inv.message = res.body.already_pending ? "An investigation is already being generated." : "Investigation requested. It will appear here when ready."; }
  else if (res.status === 429) inv.message = res.body.detail || "Please wait a little before regenerating.";
  else inv.message = res.body.detail || `The investigation could not be regenerated (error ${res.status}).`;
  paintInvestigation();
  await loadInvestigation(flagId);                                // pick up the pending job, or the cooldown the server reports
}

function startCooldownTicker() {
  clearInterval(inv.tick); inv.tick = null;
  const b = $("#inv-regen"), left = b ? Number(b.dataset.retry) : 0;
  if (!b || !(left > 0)) return;
  inv.cooldownEnd = Date.now() + left * 1000;
  inv.tick = setInterval(() => {
    const el = $("#inv-regen");
    if (!el) { clearInterval(inv.tick); inv.tick = null; return; }
    const s = Math.ceil((inv.cooldownEnd - Date.now()) / 1000);
    if (s > 0) el.textContent = `${el.dataset.label} (available in ${s} s)`;
    else { clearInterval(inv.tick); inv.tick = null; loadInvestigation(inv.flagId); }      // ask the server whether it is allowed now
  }, 1000);
}

function showFact(id) {
  if (!/^F\d+$/.test(id)) return;
  const det = $("#inv .inv-facts"), li = document.getElementById("fact-" + id);
  if (!det || !li) return;
  det.open = true; li.classList.add("hl"); li.scrollIntoView({ block: "nearest" });
  setTimeout(() => li.classList.remove("hl"), 2000);
}

/* ---------- boot ---------- */
async function boot() {
  if (!token) return showLogin();
  await poll();
  const m = location.hash.match(/^#(?:flag-|\/flags\/)(\d+)$/); if (m) openFlag(+m[1]);
}
setInterval(poll, 2000);
boot();
