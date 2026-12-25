// Reading the audit trail: whose entries a person sees, and each one as a plain sentence.
import * as P from "./policy.mjs";

export function makeTrail({ db, who, row, titleFor }) {
  const SAID = {
    "engine.email": "sent a message by email to our test inbox",
    "report.create": "saved a new report", "report.save": "saved changes to", "report.restore": "brought back an old version of", "report.copy": "made a copy of", "report.delete": "deleted",
    "report.share": "shared", "report.grant": "gave view access, by sending or scheduling, to", "report.access": "changed who can open", "report.unshare": "took back access to", "report.export": "exported", "report.send": "sent", "report.preview": "previewed a message for", "report.open": "opened", "report.check": "checked how numbers are counted in",
    "template.open": "opened the template", "template.create": "made the template", "template.save": "saved changes to the template", "template.restore": "brought back an old version of the template", "template.copy": "copied the template", "template.delete": "deleted the template",
    "template.share": "shared the template", "template.access": "changed who can open the template", "template.unshare": "took back access to the template", "template.use": "used the template", "template.submit": "asked for approval of",
    "template.approve": "approved", "template.request_changes": "asked for changes to", "metric.propose": "proposed the metric", "metric.approve": "approved the metric", "metric.reject": "rejected the metric",
    "chat.save": "asked in the AI chat to save", "chat.template": "asked in the AI chat to make a template", "chat.download": "asked in the AI chat to download", "chat.share": "asked in the AI chat to share", "chat.schedule": "asked in the AI chat to schedule", "bridge.translate": "translated a report between tools:",
    "bridge.draft_from_superset": "started a draft from Superset:", "bridge.file_from_draft": "made a file from the draft", "bridge.draft_from_file": "started a draft from the file", "bridge.publish_to_superset": "published to Superset:",
    "setup.create": "planned, without seeing figures,", "setup.change": "changed the plan, set up without seeing figures, for", "setup.delete": "removed the plan, set up without seeing figures, for", "setup.run": "planned run, set up without seeing figures, of", "setup.stop": "a plan set up without seeing figures has stopped:",
    "schedule.create": "scheduled", "schedule.change": "changed the schedule of", "schedule.delete": "removed the schedule of", "schedule.test": "test-ran the schedule of", "schedule.run": "scheduled run of",
  };
  function readAudit(p, f = {}) {
    const cond = [], args = [];
    const add = (sql, ...v) => { cond.push(sql); args.push(...v); };
    const seen = [p, ...P.everyone(p.tenant)].filter((o) => P.seesActivityOf(p, o)), people = seen.map((o) => o.id), account = `${p.tenant}.`;
    add("tenant = ?", p.tenant);
    if (!P.can(p, "audit.all")) add(`(person IN (${people.map(() => "?").join(",")}) OR item_owner = ?)`, ...people, p.id);
    // TENANT.accountname stands for that person's id, found only among those whose activity this person sees anyway. Nobody by that name: no entries, never everybody's.
    if (p.signedIn && String(f.person ?? "").startsWith(account)) {
      const one = seen.find((o) => o.username && account + o.username === f.person); if (!one) { P.mustKnowPeople(p); return []; }
      f = { ...f, person: one.id };
    }
    for (const [k, col] of [["person", "person"], ["role", "role"], ["outcome", "outcome"], ["reportId", "item_id"]]) if (f[k]) add(`${col} = ?`, String(f[k]));
    if (f.action) add("(action = ? OR action LIKE ? ESCAPE '\\')", String(f.action), `%${String(f.action).replace(/[\\%_]/g, "\\$&")}%`);
    if (f.from) add("at >= ?", String(f.from));
    if (f.to) add("at <= ?", /^\d{4}-\d\d-\d\d$/.test(f.to) ? `${f.to}T23:59:59.999Z` : String(f.to));
    if (f.before) add("id < ?", Number(f.before) || 0);
    const limit = Math.min(Math.max(Number(f.limit) || 100, 1), 500);
    return db.all(`SELECT * FROM audit ${cond.length ? `WHERE ${cond.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ${limit}`, ...args).map((a) => {
      const d = JSON.parse(a.detail), r = a.item_id ? row(a.item_id) : null;
      // Trying an address doesn't tell anyone the title of what is behind it, and a partner reads the title partners see.
      const closed = a.outcome === "refused" && a.person === p.id && d.code === "NOT_FOUND" && r?.owner !== p.id, theirs = p.role === "partner" && r && r.owner !== p.id;
      if (closed) a.item_title = null; else if (theirs) a.item_title = titleFor(p, r);
      if (closed || theirs) { delete d.title; delete d.name; }
      const name = a.item_title ?? d.name;
      const end = a.outcome === "refused" ? ` (refused: ${d.reason ?? ""})` : a.outcome === "failed" ? ` (failed: ${d.reason ?? ""})` : "";
      return { id: a.id, at: a.at, person: who(a.person), role: a.role, area: { code: a.area, label: P.placeLabel(a.area) }, action: a.action, source: a.source ?? "share", app: a.app ?? null, outcome: a.outcome, report: a.item_id ? { id: a.item_id, title: a.item_title } : null, detail: d,
        plain: `${who(a.person).label} ${a.outcome === "refused" ? "tried: " : ""}${SAID[a.action] ?? a.action}${name ? ` "${name}"` : ""}${end}${a.source === "bridge" ? " (written by the bridge to Superset)" : a.source === "chat" ? " (written by the AI chat)" : ""}${d.demoContent ? " (demo content, set up by the service)" : ""}` };
    });
  }
  return readAudit;
}
