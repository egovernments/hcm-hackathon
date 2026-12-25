// Metric proposals: a formula is checked and kept, never calculated.
import { newId } from "./db.mjs";
import * as P from "./policy.mjs";
import { bad, text } from "./spec.mjs";

const { Refusal } = P;

/** Tokens only: measure keys, numbers, + - * / and brackets. Nothing here is ever calculated. */
export function checkFormula(formula, measures) {
  const fail = (message) => ({ ok: false, uses: [], message });
  if (typeof formula !== "string" || !formula.trim()) return fail("Write a formula, such as (tasks - undelivered) / tasks.");
  if (formula.length > 500) return fail("Keep the formula under 500 characters.");
  const re = /\s*(?:([A-Za-z_][A-Za-z0-9_]*)|(\d+(?:\.\d+)?)|([-+*/()]))/y;
  const uses = new Set(); let depth = 0, wantValue = true, at = 0;
  const src = formula.trimEnd();
  while (at < src.length) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (!m) return fail(`"${src.slice(at).trim()[0]}" is not allowed. Use measures, numbers, + - * / and brackets.`);
    at = re.lastIndex;
    const [, word, num, sym] = m;
    if (word || num) {
      if (!wantValue) return fail(`There is a sign missing before "${word ?? num}".`);
      if (word && !measures.has(word)) return fail(`"${word}" is not a measure in the data. Pick one from the list.`);
      if (word) uses.add(word);
      wantValue = false;
    } else if (sym === "(") { if (!wantValue) return fail("There is a sign missing before a bracket."); depth++; }
    else if (sym === ")") { if (wantValue) return fail("Something is missing before a closing bracket."); if (--depth < 0) return fail("There is one closing bracket too many."); }
    else { if (wantValue) return fail(`Something is missing before "${sym}".`); wantValue = true; }
  }
  if (wantValue) return fail("The formula stops too early.");
  if (depth) return fail("A bracket is not closed.");
  if (!uses.size) return fail("Use at least one measure.");
  return { ok: true, uses: [...uses], message: "This formula can be read. It is a proposal: nothing is calculated from it yet." };
}

export function makeMetrics({ db, now, audit, who }) {
  const metricView = (m) => ({ id: m.id, name: m.name, meaning: m.meaning, formula: m.formula, uses: JSON.parse(m.uses), campaign: m.campaign, proposedBy: who(m.by), proposedAt: m.at, state: m.state, computed: false, history: JSON.parse(m.history) });
  function proposeMetric(p, body, measures) {
    P.must(p, "metric.propose");
    const name = text(body.name, 100, "The name").trim(), meaning = text(body.meaning, 500, "The meaning").trim();
    if (!name || !meaning) bad("Give the metric a name and say what it means.");
    const c = checkFormula(body.formula, measures);
    if (!c.ok) throw new Refusal(422, "FORMULA", c.message);
    return db.tx(() => {
      const m = { id: newId("m"), tenant: p.tenant, name, meaning, formula: body.formula.trim(), uses: JSON.stringify(c.uses), campaign: text(body.campaign, 200, "The campaign"), by: p.id, at: now() };
      db.insert("metrics", m);
      audit(p, "metric.propose", { metric: m.id, name });
      return metricView(db.get("SELECT * FROM metrics WHERE id = ?", m.id));
    });
  }
  function decideMetric(p, id, { decision, note }) {
    if (!["approve", "reject"].includes(decision)) throw new Refusal(422, "DECISION", "Decide approve or reject.");
    return db.tx(() => {
      const m = db.get("SELECT * FROM metrics WHERE id = ?", String(id));
      P.must(p, "metric.approve");
      if (!m || m.tenant !== p.tenant) throw new Refusal(404, "NOT_FOUND", "This metric does not exist.");
      P.mustDecide(p, "metric.approve", m.by);
      if (m.state !== "proposed") throw new Refusal(409, "STATE", "This metric was already decided.");
      const state = decision === "approve" ? "approved" : "rejected";
      db.run("UPDATE metrics SET state = ?, history = ? WHERE id = ?", state, JSON.stringify([...JSON.parse(m.history), { state, by: who(p.id), at: now(), note: text(note, 500, "The note") }]), m.id);
      audit(p, `metric.${decision}`, { metric: m.id, name: m.name });
      return metricView(db.get("SELECT * FROM metrics WHERE id = ?", m.id));
    });
  }
  const listMetrics = (p, { campaign } = {}) =>
    db.all("SELECT * FROM metrics WHERE tenant = ? ORDER BY at DESC", p.tenant).filter((m) => (!campaign || !m.campaign || m.campaign === campaign) && (p.role !== "partner" || m.state === "approved" || m.by === p.id)).map(metricView)
      .map((m) => p.role === "partner" && m.proposedBy.id !== p.id ? { ...m, history: m.history.map(({ note, ...h }) => h) } : m); // what staff wrote to each other stays inside
  return { proposeMetric, decideMetric, listMetrics };
}
