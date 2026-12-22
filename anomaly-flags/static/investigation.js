/* Investigation panel rendering for the flag drawer.
 *
 * Pure functions: API payload in, HTML string out. No DOM and no network access, so this file runs unchanged in the
 * browser and under Node's test runner. It shows only what GET /api/flags/{id}/investigation returns (it never invents
 * evidence or explanations), and every dynamic value is passed through esc().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.InvestigationView = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const arr = (x) => (Array.isArray(x) ? x : []);
  const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);   // only known words become CSS classes

  const LIKELIHOOD = { HIGH: "High likelihood", MEDIUM: "Medium likelihood", LOW: "Low likelihood" };
  const CATEGORY = { benign: "Possible innocent explanation", data_quality: "Possible data issue", concerning: "Needs verification" };
  const SOURCE = { rules: "Rule-based", llm: "AI-assisted" };
  const VERSION_STATUS = { DONE: "Complete", FALLBACK: "Fallback checklist", FAILED: "Failed" };
  const FALLBACK_WHY = {
    invalid_pack: "the evidence could not be read",
    insufficient_evidence: "there was too little evidence to explain this flag",
    validation_failed: "the generated explanation did not pass the safety checks",
    post_validation_failed: "the generated explanation did not pass the safety checks",
    template_error: "an internal error occurred",
  };

  function formatTime(ts) {
    if (typeof ts !== "number" || !isFinite(ts)) return "unknown time";
    return new Date(ts * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function parseRetryAfter(header) {
    const n = Number.parseInt(header, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  const seconds = (x) => Math.max(0, Math.ceil(Number(x) || 0));

  const BANNER = `<p class="inv-banner"><b>Decision support only.</b> This is a signal to check, not a finding about the worker. ` +
    `The explanations are possibilities drawn from the evidence below; the supervisor decides what to do, and nothing here changes the flag or affects the worker automatically.</p>`;

  const retryButton = `<button type="button" class="sm" data-inv-retry>Try again</button>`;
  const box = (kind, title, text, extra = "") =>
    `<div class="inv-status ${pick(kind, ["info", "warn", "error", "fallback"], "info")}" role="status"><b>${esc(title)}</b>${text ? ` <span>${text}</span>` : ""}${extra}</div>`;

  // -------------------------------------------------------------- pieces of a stored investigation
  const chips = (ids, cls) =>
    arr(ids).map((id) => `<button type="button" class="chip ${cls}" data-fact="${esc(id)}" title="Show evidence ${esc(id)}">${esc(id)}</button>`).join("");

  function renderHypothesis(h) {
    const cat = pick(h.category, Object.keys(CATEGORY), "unknown");
    const lik = pick(h.likelihood, Object.keys(LIKELIHOOD), "unknown");
    const sup = arr(h.supports), con = arr(h.contradicts);
    return `<article class="hyp cat-${cat}" data-hyp="${esc(h.id)}">
      <header><b>${esc(h.id)}</b> <span class="hyp-label">${esc(h.label)}</span>
        <span class="pill lik lik-${lik}">${esc(LIKELIHOOD[lik] || "Likelihood unknown")}</span>
        <span class="pill cat">${esc(CATEGORY[cat] || "Uncategorised")}</span></header>
      <p>${esc(h.text)}</p>
      ${sup.length ? `<div class="hyp-ev"><span>Evidence for</span> ${chips(sup, "sup")}</div>` : ""}
      ${con.length ? `<div class="hyp-ev"><span>Evidence against</span> ${chips(con, "con")}</div>` : ""}
    </article>`;
  }

  function renderFacts(facts) {
    const list = arr(facts);
    if (!list.length) return "";
    return `<details class="inv-facts"><summary>Evidence facts (${list.length})</summary><ol>${list.map((f) => {
      const s = f.source || {};
      const ids = arr(s.ids);
      const shown = ids.slice(0, 6).map(esc).join(", ");
      const more = Math.max((Number(s.row_count) || 0) - Math.min(ids.length, 6), 0);
      return `<li id="fact-${esc(f.id)}" data-fact-id="${esc(f.id)}"><b>${esc(f.id)}</b> ${esc(f.statement)}
        <small class="muted">Source: ${esc(s.table || "unknown")}${s.row_count != null ? ` (${esc(s.row_count)} rows)` : ""}${s.filter ? `, ${esc(s.filter)}` : ""}${
        shown ? `; record ids ${shown}${more ? ` and ${more} more` : ""}` : ""}</small></li>`;
    }).join("")}</ol></details>`;
  }

  function renderChecks(checks) {
    const list = arr(checks);
    if (!list.length) return "";
    return `<h5 class="inv-h">Recommended checks</h5><ol class="inv-checks">${list.map((c) =>
      `<li><b>${esc(c.check)}</b><div>${esc(c.how)}</div>
        <small class="muted">Who: ${esc(c.who)}${arr(c.related_hypotheses).length ? ` · Relates to ${arr(c.related_hypotheses).map(esc).join(", ")}` : ""}${
        arr(c.cites).length ? ` · Evidence ${chips(c.cites, "sup")}` : ""}</small></li>`).join("")}</ol>`;
  }

  function renderHistory(versions, current) {
    const list = arr(versions);
    if (list.length < 2) return "";
    return `<details class="inv-history"><summary>Version history (${list.length})</summary><ul>${list.map((v) =>
      `<li>Version ${esc(v.version)} · ${esc(VERSION_STATUS[v.status] || v.status)} · ${esc(SOURCE[v.source] || v.source || "no result")} · ${esc(formatTime(v.created_sim))} IST${
        v.version === current ? " <b>(shown)</b>" : ""}</li>`).join("")}</ul></details>`;
  }

  function renderBody(i, payload) {
    const r = i.result;
    if (!r || typeof r !== "object") return box("error", "The stored investigation has no readable content.", "Try regenerating it.");
    const fallback = i.status === "FALLBACK";
    const why = String(i.fallback_reason || r.fallback_reason || "").split(":")[0].trim();
    const meta = `<div class="inv-meta"><span class="pill ver">Version ${esc(i.version)}</span>
      <span class="pill src">${esc(SOURCE[i.source] || i.source || "Unknown source")}</span>
      <span>Generated ${esc(formatTime(i.created_sim))} IST <span class="muted">(replay time)</span></span>
      <span class="pill ${fallback ? "fb" : "ok"}">${fallback ? "Fallback checklist" : "Complete"}</span></div>`;
    const fallbackBox = fallback
      ? box("fallback", "Basic checklist only.", `An explanation could not be produced automatically because ${esc(FALLBACK_WHY[why] || "of an unspecified reason")}. ` +
          `Use the checks below and the evidence above to review this flag.`) : "";
    const summary = r.summary && r.summary.text
      ? `<div class="inv-summary"><p>${esc(r.summary.text)}</p>${arr(r.summary.cites).length ? `<div class="hyp-ev"><span>Based on</span> ${chips(r.summary.cites, "sup")}</div>` : ""}</div>` : "";
    const hyps = arr(r.hypotheses);
    const hypHtml = hyps.length
      ? `<h5 class="inv-h">Possible explanations</h5><p class="muted inv-note">Listed in order of how well the evidence fits. None is verified.</p>${hyps.map(renderHypothesis).join("")}` : "";
    const missing = arr(r.missing_data);
    const missingHtml = missing.length
      ? `<h5 class="inv-h">What we do not know</h5><ul class="inv-missing">${missing.map((m) => `<li><b>${esc(m.id)}</b> ${esc(m.text)}</li>`).join("")}</ul>` : "";
    const caveats = arr(r.caveats);
    const caveatHtml = caveats.length ? `<h5 class="inv-h">Please note</h5><ul class="inv-caveats">${caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : "";
    return meta + fallbackBox + summary + hypHtml + renderFacts(i.facts) + renderChecks(r.next_checks) + missingHtml + caveatHtml + renderHistory(payload.versions, i.version);
  }

  // -------------------------------------------------------------- state banners
  function stateBanner(p) {
    const has = !!p.investigation;
    switch (p.state) {
      case "pending":
        return has ? box("info", "A new investigation is being generated.", `Showing version ${esc(p.investigation.version)} meanwhile.`)
                   : box("info", "Generating the investigation…", "This usually takes a few seconds and will appear here automatically.");
      case "failed":
        return box("error", "The investigation could not be generated.", "The flag, its evidence and the review steps are unaffected. You can try again.");
      case "none":
        return box("info", "No investigation yet.", "One is created automatically when a flag is raised.");
      case "disabled":
        return box("warn", "Investigations are switched off.", has ? "Showing the last stored result." : "None has been generated for this flag.");
      case "ready":
        return p.last_attempt_status === "FAILED"
          ? box("warn", "The most recent attempt failed.", `Showing version ${esc(p.investigation && p.investigation.version)} instead.`) : "";
      default:
        return box("warn", "Unknown investigation state.", esc(p.state));
    }
  }

  // -------------------------------------------------------------- regenerate control
  function regenerateControl(payload, ctx) {
    const msg = `<div id="inv-msg" class="inv-msg ${pick(ctx.messageKind, ["info", "error"], "info")}" role="status" aria-live="polite">${esc(ctx.message || "")}</div>`;
    const r = payload && payload.regenerate;
    if (!r) return `<div class="inv-regen-wrap">${msg}</div>`;
    if (r.reason === "not_owner") return `<div class="inv-regen-wrap"><p class="muted inv-note">Only the responsible supervisor can regenerate this investigation.</p>${msg}</div>`;
    const label = payload.investigation ? "Regenerate investigation" : "Generate investigation";
    let text = label, retry = 0;
    const disabled = !!ctx.busy || !r.allowed;
    if (ctx.busy) text = "Requesting…";
    else if (!r.allowed) {
      if (r.reason === "cooldown") { retry = seconds(r.retry_after_seconds); text = `${label} (available in ${retry} s)`; }
      else if (r.reason === "pending") text = "Generating…";
      else if (r.reason === "disabled") text = "Investigations are switched off";
    }
    return `<div class="inv-regen-wrap"><div class="inv-regen"><button type="button" class="sm" id="inv-regen" ${disabled ? "disabled" : ""} data-label="${esc(label)}" data-retry="${retry}">${esc(text)}</button></div>${msg}</div>`;
  }

  /**
   * HTML for the panel body.
   * payload: the API response, or null while loading. ctx: { error, busy, message, messageKind }.
   */
  function render(payload, ctx = {}) {
    const out = [BANNER];
    if (!payload) {
      out.push(ctx.error ? box("error", "Investigation unavailable.", `${esc(ctx.error)} The flag and its evidence above are unaffected.`, ` ${retryButton}`)
                         : box("info", "Loading investigation…", ""));
    } else {
      if (ctx.error) out.push(box("warn", "Could not refresh the investigation.", `${esc(ctx.error)} Showing the last version loaded.`, ` ${retryButton}`));
      out.push(stateBanner(payload));
      if (payload.investigation) out.push(renderBody(payload.investigation, payload));
    }
    out.push(regenerateControl(payload, ctx));
    return out.join("");
  }

  return { render, esc, formatTime, parseRetryAfter, regenerateControl, LIKELIHOOD, CATEGORY };
});
