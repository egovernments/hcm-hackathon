// Renderer tests for static/investigation.js. Run by tests/test_ui_investigation.py with Node's built-in test runner.
// INV_FIXTURES points at JSON captured from the real GET /api/flags/{id}/investigation endpoint (one payload per state).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const V = require("../../static/investigation.js");

const fx = process.env.INV_FIXTURES ? JSON.parse(fs.readFileSync(process.env.INV_FIXTURES, "utf8")) : null;
const needFixtures = { skip: fx ? false : "INV_FIXTURES not set" };
const has = (html, text) => assert.ok(html.includes(text), `expected output to contain: ${text}`);
const hasNot = (html, text) => assert.ok(!html.includes(text), `expected output NOT to contain: ${text}`);
const count = (html, needle) => html.split(needle).length - 1;

// ------------------------------------------------------------------ always-on safety message
test("every state carries the decision-support message", needFixtures, () => {
  for (const [name, payload] of Object.entries(fx)) {
    const html = V.render(payload);
    has(html, "Decision support only");
    has(html, "signal to check, not a finding about the worker");
    has(html, "the supervisor decides");
  }
  has(V.render(null), "Decision support only");
  has(V.render(null, { error: "x" }), "Decision support only");
});

// ------------------------------------------------------------------ the states
test("none: says nothing exists yet and offers to generate", needFixtures, () => {
  const html = V.render(fx.none);
  has(html, "No investigation yet");
  has(html, "Generate investigation");
  hasNot(html, "Possible explanations");
  hasNot(html, "inv-meta");
  hasNot(html, "disabled data-label");                                   // the button is usable
});

test("pending without a previous result: shows progress and disables the button", needFixtures, () => {
  const html = V.render(fx.pending);
  has(html, "Generating the investigation");
  has(html, "Generating…");
  assert.match(html, /<button[^>]*id="inv-regen"[^>]*disabled/);
  hasNot(html, "Possible explanations");
});

test("pending with a previous result keeps showing it and says so", needFixtures, () => {
  const html = V.render(fx.pending_existing);
  has(html, "A new investigation is being generated");
  has(html, `Showing version ${fx.pending_existing.investigation.version} meanwhile`);
  has(html, "Possible explanations");
  assert.match(html, /<button[^>]*id="inv-regen"[^>]*disabled/);
});

test("failed: explains that the flag is unaffected and offers another try", needFixtures, () => {
  const html = V.render(fx.failed);
  has(html, "The investigation could not be generated");
  has(html, "unaffected");
  has(html, "Generate investigation");
  hasNot(html, "Possible explanations");
  hasNot(html, "worker_error");                                           // internal reason codes are not shown
  hasNot(html, "RuntimeError");
});

test("disabled: says processing is off and blocks the button", needFixtures, () => {
  const html = V.render(fx.disabled);
  has(html, "Investigations are switched off");
  has(html, "None has been generated for this flag");
  assert.match(html, /<button[^>]*id="inv-regen"[^>]*disabled/);
});

test("ready: shows version, source, time, status and the full content", needFixtures, () => {
  const p = fx.ready, i = p.investigation, r = i.result;
  const html = V.render(p);
  has(html, `Version ${i.version}`);
  has(html, "Rule-based");
  has(html, `Generated ${V.formatTime(i.created_sim)} IST`);
  has(html, "(replay time)");
  has(html, ">Complete<");
  hasNot(html, "inv-status");                                             // no banner when all is well
  has(html, V.esc(r.summary.text));
  for (const h of r.hypotheses) {
    has(html, V.esc(h.label));
    has(html, V.esc(h.text));
    has(html, V.LIKELIHOOD[h.likelihood]);
    has(html, V.CATEGORY[h.category]);
  }
  for (const c of r.next_checks) { has(html, V.esc(c.check)); has(html, V.esc(c.how)); }
  for (const m of r.missing_data) has(html, V.esc(m.text));
  for (const c of r.caveats) has(html, V.esc(c));
  assert.equal(count(html, 'class="hyp '), r.hypotheses.length);
  has(html, `Evidence facts (${i.facts.length})`);
});

test("ready: every cited fact is a clickable chip and has a matching fact entry", needFixtures, () => {
  const i = fx.ready.investigation, r = i.result;
  const html = V.render(fx.ready);
  const cited = new Set([...r.summary.cites]);
  for (const h of r.hypotheses) [...h.supports, ...h.contradicts].forEach((x) => cited.add(x));
  for (const c of r.next_checks) c.cites.forEach((x) => cited.add(x));
  assert.ok(cited.size > 0);
  for (const id of cited) {
    has(html, `data-fact="${id}"`);
    has(html, `id="fact-${id}"`);
  }
  for (const f of i.facts) { has(html, V.esc(f.statement)); has(html, `Source: ${V.esc(f.source.table)}`); }
});

test("ready: supporting and contradicting evidence are labelled separately", needFixtures, () => {
  const html = V.render(fx.ready);
  has(html, "Evidence for");
  has(html, "Evidence against");                                          // the W-07 fixture has a contradicted hypothesis
  has(html, 'class="chip con"');
  has(html, 'class="chip sup"');
});

test("ready: raw fact data and internal fields are never rendered", needFixtures, () => {
  const p = JSON.parse(JSON.stringify(fx.ready));
  p.investigation.facts.forEach((f) => { f.data = { secret: "RAW-DATA-VALUE" }; });
  p.investigation.pack = { secret: "PACK" };
  p.investigation.result.internal = "INTERNAL";
  const html = V.render(p);
  hasNot(html, "RAW-DATA-VALUE");
  hasNot(html, "PACK");
  hasNot(html, "INTERNAL");
});

test("ready after a failed latest attempt warns and still shows the last good version", needFixtures, () => {
  const html = V.render(fx.ready_last_failed);
  has(html, "The most recent attempt failed");
  has(html, `Showing version ${fx.ready_last_failed.investigation.version} instead`);
  has(html, "Possible explanations");
  has(html, "Version history");
  has(html, "Failed");
  has(html, "<b>(shown)</b>");
});

test("fallback: clearly marked, no explanations, checks and caveats still shown", needFixtures, () => {
  const p = fx.fallback, html = V.render(p);
  has(html, "Basic checklist only");
  has(html, "Fallback checklist");
  has(html, "the generated explanation did not pass the safety checks");
  hasNot(html, "Possible explanations");
  hasNot(html, ">Complete<");
  for (const c of p.investigation.result.next_checks) has(html, V.esc(c.check));
  for (const c of p.investigation.result.caveats) has(html, V.esc(c));
  hasNot(html, "post_validation_failed");                                 // technical detail is translated, not dumped
});

test("fallback reasons are translated and unknown ones do not leak", needFixtures, () => {
  for (const [reason, phrase] of [["invalid_pack", "the evidence could not be read"], ["insufficient_evidence", "too little evidence"],
                                  ["template_error: ZeroDivisionError", "an internal error occurred"], ["weird_code: secret detail", "an unspecified reason"]]) {
    const p = JSON.parse(JSON.stringify(fx.fallback));
    p.investigation.fallback_reason = reason;
    p.investigation.result.fallback_reason = reason;
    const html = V.render(p);
    has(html, phrase);
    hasNot(html, "secret detail");
    hasNot(html, "ZeroDivisionError");
  }
});

// ------------------------------------------------------------------ regenerate control
test("regenerate: allowed for the owner, with the right label", needFixtures, () => {
  const html = V.render(fx.ready_allowed);
  assert.match(html, /<button[^>]*id="inv-regen"(?![^>]*disabled)[^>]*>Regenerate investigation</);
});

test("regenerate: cooldown shows the server's remaining seconds and is disabled", needFixtures, () => {
  const p = fx.cooldown, html = V.render(p);
  const n = p.regenerate.retry_after_seconds;
  assert.ok(n > 0);
  assert.match(html, new RegExp(`<button[^>]*id="inv-regen"[^>]*disabled[^>]*data-retry="${n}"`));
  has(html, `Regenerate investigation (available in ${n} s)`);
});

test("regenerate: a manager gets no button, only an explanation", needFixtures, () => {
  const html = V.render(fx.manager);
  hasNot(html, 'id="inv-regen"');
  has(html, "Only the responsible supervisor can regenerate");
});

test("regenerate: busy state disables the button while the request is in flight", needFixtures, () => {
  const html = V.render(fx.ready_allowed, { busy: true });
  assert.match(html, /<button[^>]*id="inv-regen"[^>]*disabled[^>]*>Requesting…</);
});

test("regenerate: server messages are shown, as errors or info, and escaped", needFixtures, () => {
  let html = V.render(fx.cooldown, { message: "An investigation was just generated. Try again in 25 seconds.", messageKind: "error" });
  assert.match(html, /<div id="inv-msg" class="inv-msg error"[^>]*>An investigation was just generated/);
  html = V.render(fx.cooldown, { message: "<b>x</b>", messageKind: "bogus" });
  has(html, "&lt;b&gt;x&lt;/b&gt;");
  has(html, 'class="inv-msg info"');                                      // unknown kinds fall back to a known class
  hasNot(html, "<b>x</b>");
});

// ------------------------------------------------------------------ request failures (no payload / stale payload)
test("failed request with nothing loaded: error with a retry button", () => {
  const html = V.render(null, { error: "Could not reach the server." });
  has(html, "Investigation unavailable");
  has(html, "Could not reach the server.");
  has(html, "data-inv-retry");
  has(html, "unaffected");
  hasNot(html, 'id="inv-regen"');                                         // nothing to regenerate until we know the flag's state
});

test("loading placeholder while the first request is running", () => {
  const html = V.render(null);
  has(html, "Loading investigation");
  hasNot(html, "data-inv-retry");
});

test("failed refresh keeps the last loaded result and warns", needFixtures, () => {
  const html = V.render(fx.ready, { error: "Could not reach the server." });
  has(html, "Could not refresh the investigation");
  has(html, "Showing the last version loaded");
  has(html, "data-inv-retry");
  has(html, "Possible explanations");
});

test("unknown state is shown defensively and does not crash", () => {
  const html = V.render({ flag_id: 1, state: "<weird>", investigation: null, versions: [], regenerate: { allowed: false, reason: "x", retry_after_seconds: 0 } });
  has(html, "Unknown investigation state");
  has(html, "&lt;weird&gt;");
});

test("a stored investigation with no result is handled", () => {
  const html = V.render({ flag_id: 1, state: "ready", investigation: { version: 1, status: "DONE", source: "rules", result: null, facts: [] },
                          versions: [], regenerate: { allowed: true, reason: null, retry_after_seconds: 0 } });
  has(html, "no readable content");
});

// ------------------------------------------------------------------ escaping (XSS)
test("hostile text from the API is escaped everywhere", needFixtures, () => {
  const evil = `<img src=x onerror="alert(1)">`;
  const p = JSON.parse(JSON.stringify(fx.ready));
  const r = p.investigation.result;
  r.summary.text = evil; r.hypotheses[0].label = evil; r.hypotheses[0].text = evil; r.hypotheses[0].supports = [evil];
  r.next_checks[0].check = evil; r.next_checks[0].how = evil; r.next_checks[0].who = evil; r.missing_data[0].text = evil; r.caveats[0] = evil;
  p.investigation.facts[0].statement = evil; p.investigation.facts[0].source.filter = evil; p.investigation.source = evil;
  p.versions[0].source = evil;
  const html = V.render(p, { message: evil, error: evil });
  hasNot(html, "<img");
  hasNot(html, 'onerror="');
  has(html, "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
});

// ------------------------------------------------------------------ helpers
test("retry-after parsing", () => {
  assert.equal(V.parseRetryAfter("30"), 30);
  assert.equal(V.parseRetryAfter("1"), 1);
  for (const bad of [null, undefined, "", "abc", "0", "-5"]) assert.equal(V.parseRetryAfter(bad), null);
});

test("times are shown in India time and bad values do not crash", () => {
  assert.equal(V.formatTime(Date.UTC(2026, 11, 22, 8, 5) / 1000), "13:35");            // 08:05 UTC is 13:35 IST
  for (const bad of [null, undefined, "x", NaN, Infinity]) assert.equal(V.formatTime(bad), "unknown time");
});

test("seconds from the server are sanitised before they reach the page", () => {
  const html = V.regenerateControl({ investigation: null, regenerate: { allowed: false, reason: "cooldown", retry_after_seconds: '"><script>' } }, {});
  hasNot(html, "<script>");
  has(html, 'data-retry="0"');
  const html2 = V.regenerateControl({ investigation: null, regenerate: { allowed: false, reason: "cooldown", retry_after_seconds: 12.2 } }, {});
  has(html2, 'data-retry="13"');
});
