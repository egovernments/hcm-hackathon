// Reports set up by somebody who sees no figures: the access administrator. A way in of its own, apart from everything else in this service.
// Each reader is also the one who asks: their report is worked out with their rights alone. Nothing is worked out for whoever set it up, and
// what they can read back is the plan and whether it ran, never anything that depends on what the data says. Not even delivery: only a reader
// with records gets a mail, so a mail that fails would tell that there are some.
import * as P from "./policy.mjs";
import { newId } from "./db.mjs";
import { localDate, nextRun, nextRuns, toInstant } from "./time.mjs";

const { Refusal } = P, MIN = 60000, RETRY_AFTER = [MIN, 5 * MIN, 15 * MIN], LATE_LIMIT = 6 * 3600e3;
/** The result is shown this long after the planned time, whenever it was there: how long a run took would tell how much there was to send. */
const SHOWN_AFTER = 45 * MIN;
const OUTCOMES = { done: "It ran.", not_run: "It did not run." };
const address = (a) => String(a ?? "").trim().toLowerCase();

export function makeSetup({ db, store, lens, mailer, signIn, engine, useTemplate, tickets, clock, log }) {
  const now = () => clock().toISOString(), T = engine.tools, transient = (m) => Object.assign(new Error(m), { transient: true });
  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // ---- what may be offered. Words from the catalogue file only; the data service is never asked.
  const templateOf = (tenant, key) => db.get("SELECT * FROM items WHERE kind = 'template' AND tenant = ? AND owner = 'system' AND audience = 'internal' AND official_version IS NOT NULL AND deleted = 0 AND json_extract(meta, '$.catalogueKey') = ?", tenant, key);
  function reports(tenant) {
    const c = lens.catalogue(), label = new Map(c.measures.map((m) => [m.key, m.label]));
    return c.reports.filter((r) => templateOf(tenant, r.key)).map((r) => ({ key: r.key, title: r.title, answers: r.answers ?? null, for: (r.for ?? []).filter((x) => x !== "partner"), campaignTypes: r.campaignTypes ?? [],
      parts: r.sections.map((s) => ({ title: s.title, show: s.show ?? null, measures: [...new Set([s.query?.measure, ...(s.query?.measures ?? [])])].filter(Boolean).map((k) => label.get(k)).filter(Boolean) })) }));
  }
  const campaignsFor = (rights) => engine.campaigns().filter((c) => [c.id, c.label].some((x) => rights.campaigns.includes(x)));
  const options = (me) => ({ reports: reports(me.tenant), sendTo: me.setup.sendTo, campaigns: campaignsFor(me.setup).map((c) => ({ id: c.id, label: c.label, type: c.type, timezone: c.timezone, cycles: c.cycles, endsOn: c.endsOn, ended: c.ended })),
    formats: ["pdf", "docx", "xlsx", "link"], when: ["once", "daily", "weekly", "monthly", "campaign_days", "end_of_cycle"], conditions: false, earliest: "tomorrow", note: "Each person gets what they may see themselves. You see the plan and whether it was delivered, never a figure." });

  // ---- one plan
  const KEYS = new Set(["report", "campaign", "to", "when", "timezone", "formats", "active"]), WHEN = new Set(["type", "date", "time", "weekday", "monthDay", "endsOn", "range"]);
  const refuse = (code, message) => { throw new Refusal(422, code, message); };
  /** Nothing can be sent at once from here, so a refusal must not offer it. */
  const plainly = async (work) => { try { return await work(); } catch (e) { if (e instanceof Refusal) e.message = e.message.replace(", or send the report now.", "."); throw e; } };
  const firstRun = (x) => plainly(() => T.firstRun(x.rule, { timezone: x.tz, cycles: x.camp.cycles, endsOn: x.rule.endsOn }));
  async function clean(me, b, { draft }) {
    for (const k of Object.keys(b)) if (!KEYS.has(k)) refuse("NOT_HERE", ["note", "name", "title"].includes(k) ? "There is no room for your own words here: the readers get the report as it is." : `"${k.slice(0, 40)}" can't be set here.`);
    const report = reports(me.tenant).find((r) => r.key === b.report); if (!report) refuse("REPORT", "Pick one of the ready reports.");
    const camp = campaignsFor(me.setup).find((c) => [c.id, c.label].includes(b.campaign)); if (!camp) refuse("CAMPAIGN", "Pick one of the campaigns.");
    if (camp.ended) refuse("CAMPAIGN", `${camp.label} has ended.`);
    const may = new Set(me.setup.sendTo.map((x) => x.role)), roles = [...new Set((Array.isArray(b.to) ? b.to : [b.to]).map((t) => String(t?.role ?? t ?? "").replace(/^role:/, "")))];
    if (!roles.length || roles.some((r) => !may.has(r))) refuse("WHO", `Pick from: ${me.setup.sendTo.map((x) => x.label).join(", ")}. Partners, outside addresses and single people can't be chosen here.`);
    if (b.when?.type === "condition" || b.when?.condition !== undefined) refuse("NO_CONDITIONS", "A report set up here goes out at its time, whatever the figures say.");
    if (!b.when || typeof b.when !== "object" || Object.keys(b.when).some((k) => !WHEN.has(k))) refuse("WHEN", "Say when to send it.");
    const ways = T.cleanFormats(b.formats ?? ["pdf"]); if ((ways.formats ?? [ways.format]).some((f) => !["pdf", "docx", "xlsx", "link"].includes(f))) refuse("FORMAT", "Pick PDF, Word, Excel or the link.");
    const { rule, tz } = await plainly(() => T.cleanWhen(b.when, null, me, b.timezone, { draft, spec: { campaign: camp.id, audience: "internal", sections: [] } }));
    delete rule.ifNoNewData; await plainly(() => T.notBeforeIf(!draft, rule, tz, camp));
    return { report, camp, roles, formats: ways.formats ?? [ways.format], rule, tz };
  }
  const timing = (s, rule = JSON.parse(s.rule)) => ({ timezone: s.timezone, cycles: engine.campaigns().find((c) => c.id === s.campaign)?.cycles ?? [], endsOn: rule.endsOn ?? null });
  /** All that may be read back. Everything here follows from the plan, the clock and delivery. */
  function view(s) {
    const rule = JSON.parse(s.rule), c = engine.campaigns().find((x) => x.id === s.campaign), at = +clock(), roles = JSON.parse(s.roles), last = db.get("SELECT slot, outcome FROM setup_runs WHERE setup_id = ? ORDER BY slot DESC LIMIT 1", s.id);
    const shown = last && last.outcome && at >= +new Date(last.slot) + SHOWN_AFTER, status = last && (shown ? last.outcome : "under_way");
    const r = lens.catalogue().reports.find((x) => x.key === s.report), labels = P.roles(s.tenant);
    return { id: s.id, report: { key: s.report, title: r?.title ?? s.report }, campaign: { id: s.campaign, label: c?.label ?? s.campaign }, to: roles.map((role) => ({ role, label: labels[role]?.label ?? role })), formats: JSON.parse(s.formats), when: T.whenOf(rule), timezone: s.timezone,
      plain: T.plainOf(rule, s.timezone), active: Boolean(s.active), nextRunAt: s.next_run_at, nextRuns: s.active ? nextRuns(rule, timing(s, rule), now()) : [], finished: Boolean(rule.once && last),
      status: rule.once && last ? status : !s.active ? "paused" : s.next_run_at ? "planned" : "ended", lastRun: last ? { plannedFor: last.slot, status, ...(shown && { plain: OUTCOMES[last.outcome] }) } : null };
  }
  const item = (s) => { const t = templateOf(s.tenant, s.report); return t && { id: t.id, title: t.title, owner: t.owner }; };
  const note = (me, action, s, more = {}) => store.audit(me, action, { item: item(s), setup: s.id, ...more });
  const mine = (me, id) => { const s = db.get("SELECT * FROM setups WHERE id = ? AND deleted = 0", String(id)); if (!s || s.owner !== me.id) throw new Refusal(404, "NOT_FOUND", "This plan does not exist, or it is not yours."); return s; };
  const ready = () => { if (!tickets) throw new Refusal(503, "NOT_READY", "Reports can't be asked for in each reader's name right now, so nothing can be set up here."); };

  async function check(me, b) {
    const { rule, tz, camp } = await clean(me, b, { draft: false }), runs = nextRuns(rule, { timezone: tz, cycles: camp.cycles, endsOn: rule.endsOn }, now());
    return { when: T.whenOf(rule), timezone: tz, plain: T.plainOf(rule, tz), nextRuns: runs, note: runs.length ? null : "There are no days left to send on." };
  }
  async function create(me, b) {
    ready(); const draft = b.active === false, x = await clean(me, b, { draft }), s = { id: newId("p"), tenant: me.tenant, owner: me.id, report: x.report.key, rule: JSON.stringify(x.rule), timezone: x.tz, campaign: x.camp.id, roles: JSON.stringify(x.roles), formats: JSON.stringify(x.formats), active: Number(!draft),
      next_run_at: draft ? null : await firstRun(x), created_at: now() };
    db.tx(() => { db.insert("setups", s); note(me, "setup.create", s, { to: x.roles }); }); return view({ ...s, deleted: 0 });
  }
  async function change(me, id, b) {
    const s = mine(me, id), rule0 = JSON.parse(s.rule), begun = () => { if (rule0.once && db.get("SELECT 1 FROM setup_runs WHERE setup_id = ?", s.id)) throw new Refusal(409, "FINISHED", "This was planned for one time and has gone out. Make a new one to send it again."); }; begun();
    const active = b.active === undefined ? Boolean(s.active) : b.active === true;
    if (active) ready();
    if (!active && Object.keys(b).every((k) => k === "active")) db.tx(() => { begun(); db.run("UPDATE setups SET active = 0, next_run_at = NULL WHERE id = ?", s.id); note(me, "setup.change", s, { changed: ["active"] }); });
    else {
      const { waitUntil, startsOn, ...when0 } = T.whenOf(rule0), whole = { report: s.report, campaign: s.campaign, to: JSON.parse(s.roles), when: when0, timezone: s.timezone, formats: JSON.parse(s.formats), ...b };
      if (whole.when) { const w = { ...whole.when }; for (const k of ["waitUntil", "startsOn"]) delete w[k]; whole.when = w; }
      const x = await clean(me, whole, { draft: !active }), next = active ? await firstRun(x) : null;
      db.tx(() => { begun(); db.run("UPDATE setups SET report = ?, rule = ?, timezone = ?, campaign = ?, roles = ?, formats = ?, active = ?, next_run_at = ? WHERE id = ?", x.report.key, JSON.stringify(x.rule), x.tz, x.camp.id, JSON.stringify(x.roles), JSON.stringify(x.formats), Number(active), next, s.id); note(me, "setup.change", { ...s, report: x.report.key }, { changed: Object.keys(b).filter((k) => KEYS.has(k)) }); });
    }
    return view(db.get("SELECT * FROM setups WHERE id = ?", s.id));
  }
  function remove(me, id) { const s = mine(me, id); db.tx(() => { db.run("UPDATE setups SET deleted = 1, active = 0, next_run_at = NULL WHERE id = ?", s.id); note(me, "setup.delete", s); }); }
  const list = (me) => db.all("SELECT * FROM setups WHERE owner = ? AND deleted = 0 ORDER BY created_at DESC, rowid DESC", me.id).map(view);

  // ---- the clock
  let ticking = false;
  async function tick() {
    if (ticking) return; ticking = true;
    try {
      const at = now();
      for (const s of db.all("SELECT * FROM setups WHERE active = 1 AND deleted = 0 AND next_run_at <= ?", at)) {
        const rule = JSON.parse(s.rule), t = timing(s, rule); let slot = s.next_run_at; for (let n = nextRun(rule, t, slot); n && n <= at; n = nextRun(rule, t, slot)) slot = n; // after an outage only the latest counts
        const late = new Date(at) - new Date(slot) > LATE_LIMIT;
        db.tx(() => {
          const live = db.get("SELECT active, next_run_at FROM setups WHERE id = ?", s.id); if (!live.active || live.next_run_at !== s.next_run_at) return; // another worker has it
          db.run("UPDATE setups SET next_run_at = ? WHERE id = ?", nextRun(rule, t, at), s.id);
          db.run("INSERT OR IGNORE INTO setup_runs (id, setup_id, slot, plan, open, outcome) VALUES (?, ?, ?, ?, ?, ?)", newId("q"), s.id, slot, JSON.stringify({ report: s.report, campaign: s.campaign, roles: JSON.parse(s.roles), formats: JSON.parse(s.formats), rule, timezone: s.timezone }), late ? 0 : 1, late ? "not_run" : null);
        });
      }
      for (const r of db.all("SELECT id FROM setup_runs WHERE open = 1 AND (retry_at IS NULL OR retry_at <= ?) ORDER BY slot", at)) await work(r.id);
    } finally { ticking = false; }
  }
  async function work(id) {
    const run = db.get("SELECT * FROM setup_runs WHERE id = ?", id), s = db.get("SELECT * FROM setups WHERE id = ?", run.setup_id), plan = JSON.parse(run.plan), attempts = run.attempts + 1, tries = attempts - (plan.waits ?? 0);
    db.run("UPDATE setup_runs SET attempts = ?, retry_at = NULL WHERE id = ?", attempts, id);
    const by = { id: s.owner, tenant: s.tenant, role: "admin", area: null };
    // The result is set before the first reader's report is worked out, and stays: whatever comes after may depend on the data.
    const result = (outcome) => { if (run.outcome) return; db.run("UPDATE setup_runs SET outcome = coalesce(outcome, ?) WHERE id = ?", outcome, id); note(by, "setup.run", s, { outcome: outcome === "done" ? "done" : "failed", run: id, reason: OUTCOMES[outcome] }); };
    const end = () => { result("not_run"); db.run("UPDATE setup_runs SET open = 0, retry_at = NULL WHERE id = ?", id); };
    const again = (ms) => db.run("UPDATE setup_runs SET retry_at = ?, plan = ? WHERE id = ?", new Date(+clock() + ms).toISOString(), JSON.stringify(plan), id);
    if (s.deleted || !s.active) return end();
    let failed = 0, held = 0;
    try {
      if (!tickets) throw transient("no tickets");
      // Whoever set it up must still be allowed to, asked anew each time.
      const owner = await signIn.confirmSetup(s.tenant, s.owner).catch((e) => { throw transient(e.message); });
      const camp = owner && campaignsFor(owner.setup).find((c) => c.id === plan.campaign);
      if (!owner || !camp || camp.ended) { if (run.outcome) return end(); /* a second try depends on the data; the next run stops the plan */ db.run("UPDATE setups SET active = 0, next_run_at = NULL WHERE id = ?", s.id); note(by, "setup.stop", s, { outcome: "refused", reason: owner ? "The campaign is over or no longer open." : "Whoever set it up may no longer do so." }); return end(); }
      if (!(await signIn.refresh(s.tenant, 5))) throw transient("people unknown");
      const may = new Set(owner.setup.sendTo.map((x) => x.role)), t = templateOf(s.tenant, plan.report); if (!t) return end();
      const readers = plan.roles.filter((r) => may.has(r) && r !== "partner").flatMap((r) => P.peopleInRole(r, s.tenant)).filter((p) => p.id !== s.owner && p.signedIn && P.hasData(p) && P.worksOn(p, camp.id) && p.email);
      result("done");
      const until = toInstant(localDate(run.slot, plan.timezone), T.waitUntil(plan.rule), plan.timezone);
      for (const p of readers) { const x = await one(run, plan, t, camp, p, until, address(owner.email)); if (x === "failed") failed++; else if (x === "held") held++; }
    } catch (e) { if (!e.transient) log(`setup run ${id}: ${e.name}`); if (tries <= RETRY_AFTER.length) return again(RETRY_AFTER[tries - 1]); return end(); }
    if (failed && tries <= RETRY_AFTER.length) return again(RETRY_AFTER[tries - 1]);
    if (held) { plan.waits = (plan.waits ?? 0) + 1; return again(60 * MIN); }
    // Told to those who may read everybody's activity, never under the name of whoever set it up.
    // This entry exists only when there was data: whoever set it up must never see it, or how many entries there are, anywhere (activity list, health page).
    if (failed) note({ id: "system", tenant: s.tenant, role: "system", area: null }, "setup.delivery", s, { outcome: "failed", run: id, reason: "Not everybody got their report." });
    end();
  }
  /** One reader's own report, asked for by nobody but them. */
  async function one(run, plan, template, camp, person, until, owners) {
    const old = db.get("SELECT * FROM messages WHERE run_id = ? AND channel = 'email' AND to_key = ?", run.id, person.id); if (old && ["sent", "skipped"].includes(old.status)) return old.status;
    const id = old?.id ?? newId("g"), messageId = `${id}@hack-share.example.org`;
    const put = (status, m = {}, { figures, version, ...detail } = {}) => { const v = { status, subject: m.subject ?? null, text: m.text ?? null, html: m.html ?? null, detail: JSON.stringify(detail), at: now(), figures: figures ? JSON.stringify(figures) : null };
      if (db.get("SELECT 1 FROM messages WHERE id = ?", id)) db.run("UPDATE messages SET status = ?, subject = ?, text = ?, html = ?, detail = ?, at = ?, figures = ? WHERE id = ?", ...Object.values(v), id);
      else db.insert("messages", { id, run_id: run.id, item_id: template.id, to_key: person.id, to_role: person.role, address: person.email, channel: "email", simulated: 0, version: version ?? null, ...v }); return status; };
    try {
      if (old && ["sending", "failed"].includes(old.status) && JSON.parse(old.detail).messageId) { // it may have left just before a stop
        const found = await mailer.find(messageId).catch(() => { throw transient("inbox"); }); if (found) { db.run("UPDATE messages SET status = 'sent', detail = ? WHERE id = ?", JSON.stringify({ ...JSON.parse(old.detail), inboxId: found }), id); return "sent"; }
      }
      const today = await signIn.confirm(person).catch(() => { throw transient("sign-in"); }); if (!today || today.role !== person.role || !P.worksOn(today, camp.id) || !today.email || address(today.email) === owners) return put("skipped"); // an account with the address of whoever set it up would show them the figures
      const reader = P.withTicket({ ...today }, () => tickets(today, `schedule:${run.setup_id}`));
      const { spec } = await useTemplate(reader, template.id, { values: { campaign: camp.id } }, { quiet: true }), report = { title: spec.title, spec, version: template.version, campaign: camp.label, audience: "internal" }, last = plan.rule.dates ?? plan.rule.range?.last;
      const p = await engine.prepare(reader, reader, template, { given: report, last }); if (!p.scoped.spec.sections.length) return put("skipped");
      if (p.empty && +clock() < +until) { put("waiting"); return "held"; }
      const attachment = p.empty ? { ok: false, why: "Nothing is attached: a report on these dates would be empty." } : plan.formats[0] === "link" ? { ok: false, why: T.LINK_ONLY, linkOnly: true } : await T.attachAll(p.scoped, plan.formats, reader, p.reach, reader);
      const m = T.compose("email", { ...p, sender: { label: "Your access administrator" }, reader, note: "", notes: p.scoped.notes, link: T.linkFor(template, reader, p.place, null, { campaign: slug(camp.label), dates: p.linkDates }), attachment, why: `You got this because your access administrator set it up: ${T.describeRule(plan.rule, plan.timezone)}. It shows what you may see; they see no figures.` });
      const info = { noteOnly: p.empty || undefined, dates: p.dates ?? undefined, linkDates: p.linkDates ?? undefined, figures: p.figures, dataUpTo: p.dataUpTo, area: p.reach, place: p.place ?? undefined, campaign: slug(camp.label), version: template.version, messageId, attachment: { attached: attachment.ok, name: attachment.name, bytes: attachment.size, why: attachment.ok && !attachment.but ? undefined : attachment.why, error: attachment.error, files: attachment.list, linkOnly: attachment.linkOnly } };
      put("sending", m, info);
      try { await mailer.send({ to: reader.email, account: reader.signedIn && reader.username ? `${reader.tenant}.${reader.username}` : null, ...m, messageId, attachment: attachment.ok ? attachment : null }); } catch { throw transient("not taken"); }
      put("sent", m, { ...info, inboxId: await mailer.find(messageId).catch(() => null) }); return "sent";
    } catch (e) {
      if (e instanceof Refusal && !e.transient) return put("skipped", {}, { why: e.code }); // nothing in it for them: their place has no part, or no part of it is open to them
      if (!e.transient) log(`setup run ${run.id}: ${e.name}`);
      const had = db.get("SELECT * FROM messages WHERE id = ?", id); return put("failed", had ?? {}, had ? { ...JSON.parse(had.detail), figures: had.figures ? JSON.parse(had.figures) : undefined } : {});
    }
  }
  return { options, list, check, create, change, remove, tick, one: (me, id) => view(mine(me, id)) };
}
