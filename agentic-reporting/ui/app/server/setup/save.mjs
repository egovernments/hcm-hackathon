// Saving, sending, trying out and handing over to Superset. The person's own copy is saved first, then who gets it.
import { dated, keptAs, movingRange, No, rangeFor, undatedFor } from "./dates.mjs";
import { notADraft } from "./plans.mjs";
import { shown, specFor } from "./dashboard.mjs";
import { cantSave } from "./words.mjs";
import { body, BRIDGE, call, mustSetUp, outside, pageOf, share, SUPERSET } from "./base.mjs";
import { filled, mine, sendOf } from "./lists.mjs";

// ---- saving: the person's own copy first, then who gets it
export async function saveCopy(req, me, b) {
  let r = b.saved, before; const spec = Array.isArray(b.spec?.sections) ? keptAs(b) : null;
  if (!Array.isArray(spec?.sections) || !spec.sections.length) throw new No(422, "EMPTY", "Add at least one part first.");
  if (!r && !b.type) { const { report } = await share(req, "/reports", { method: "POST", body: { spec, note: "First version" } }); return { id: report.id, version: report.version }; } // from no type
  if (!r) {
    const u = await share(req, `/templates/${encodeURIComponent(b.type)}/use`, { method: "POST", body: { values: filled(b.campaign, me), title: typeof b.title === "string" ? b.title : spec.title, save: true } }); before = u.report.spec;
    r = { id: u.report.id, version: u.report.version }; if (!b.changed && !Number(b.last)) return r;
  } else if (!b.changed) { await share(req, `/reports/${encodeURIComponent(r.id)}`); return r; } // the sharing service says 404 if it is not theirs to see
  const why = cantSave(spec, before ?? (await share(req, `/reports/${encodeURIComponent(r.id)}`)).report.spec); if (why) throw Object.assign(new No(422, "TEXT", why), { saved: r });
  const { report } = await share(req, `/reports/${encodeURIComponent(r.id)}`, { method: "PUT", body: { spec, baseVersion: r.version, note: typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, 200) : "Changed in report setup" } });
  return { id: report.id, version: report.version };
}
/** How the email carries the report. With "link" there is no file: each reader opens it in the browser. */
const FILES = ["link", "pdf", "docx", "xlsx"];
const fileOf = (b, can) => { if (!FILES.includes(b.format) || can.files[b.format] === false) throw new No(422, "FORMAT", "Choose a link, PDF, Word or Excel."); return b.format; };
/** One file goes the way it always did; several only where the sharing service puts them into one email. */
const carried = (b, can) => { const l = [...new Set(Array.isArray(b.formats) && b.formats.length ? b.formats : [b.format])].map((format) => fileOf({ format }, can)); return l.length > 1 ? { channel: "email", formats: l } : { channels: [{ channel: "email", format: l[0] }] }; };
export async function save(req) {
  const { me, can } = await mustSetUp(req), b = undatedFor(can, await body(req)), { range: _, ...timed } = b.when ?? {}, when = { ...timed, ...movingRange(b) }, to = [...new Set(b.to ?? [])].filter((k) => k !== "role:partner"), done = [];
  if (!to.length && !b.partner) throw new No(422, "NOBODY", "Choose at least one person or role to send it to.");
  if (b.partner && !can.partners) throw new No(403, "NO_PARTNERS", `${can.whyPartners ?? can.whyOthers ?? "Partners get no reports here"}.`);
  if (!can.others && to.some((k) => k !== me.id)) throw new No(403, "SELF_ONLY", `${can.whyOthers}.`);
  if (when.type === "once") throw new No(422, "ONCE", "Choose how often it is sent."); const one = { when, ...carried(b, can) }, saved = await saveCopy(req, me, b), theirs = { ...one, when: timed };
  const fail = (e, what) => Object.assign(e instanceof No ? e : new No(500, "FAILED", "That didn't work."), { saved, message: `${what} ${e.message}` });
  try {
    if (to.length) done.push((b.scheduleId ? await share(req, `/schedules/${encodeURIComponent(b.scheduleId)}`, { method: "PATCH", body: { ...one, to, active: true } }) : await share(req, "/schedules", { method: "POST", body: { reportId: saved.id, name: b.spec.title, to, ...one } })).schedule);
    else if (b.scheduleId) await share(req, `/schedules/${encodeURIComponent(b.scheduleId)}`, { method: "DELETE" });
  } catch (e) { throw fail(e, "Your report is saved, but it isn't being sent yet."); }
  let leftOut = [];
  try {
    // Partners get a version of their own, made by the sharing service from the parts that are safe for them. A changed report gets a new one.
    const old = b.partnerSend; let keep = b.partner && old && !b.changed && !b.titleChanged;
    if (keep) done.push((await share(req, `/schedules/${encodeURIComponent(old.id)}`, { method: "PATCH", body: { ...theirs, active: true } })).schedule);
    else if (b.partner) {
      const { report } = await share(req, `/reports/${encodeURIComponent(saved.id)}/copy`, { method: "POST", body: { title: b.spec.title, audience: "partner", titlesForPartners: Array.isArray(b.titlesForPartners) ? b.titlesForPartners : [] } }); leftOut = report.hidden ?? [];
      try {
        const { report: { spec, version } } = await share(req, `/reports/${encodeURIComponent(report.id)}`);
        if (!spec.sections.length) throw new No(422, "NOTHING_FOR_PARTNERS", "None of the parts in this report are safe to share outside. Add one that is, such as a part from “Partner summary”.");
        if (spec.range) await share(req, `/reports/${encodeURIComponent(report.id)}`, { method: "PUT", body: { spec: dated(spec, null), baseVersion: version, note: "Whole campaign: partners' figures have no days", titlesForPartners: Array.isArray(b.titlesForPartners) ? b.titlesForPartners : [] } });
        done.push((await share(req, "/schedules", { method: "POST", body: { reportId: report.id, name: report.title, to: ["role:partner"], ...theirs } })).schedule); }
      catch (e) { await share(req, `/reports/${report.id}`, { method: "DELETE" }).catch(() => {}); throw e; }
    }
    if (old && !keep) { await share(req, `/schedules/${encodeURIComponent(old.id)}`, { method: "DELETE" }); await share(req, `/reports/${encodeURIComponent(old.reportId)}`, { method: "DELETE" }); }
  } catch (e) { throw fail(e, to.length ? "Your own readers will get it, but partners won't yet." : "Your report is saved, but partners won't get it yet."); }
  return { saved, sends: done.map((s) => sendOf(s, me)), leftOut };
}
/** Kept, and nothing is sent. Who gets it and when is kept too where the sharing service can hold a paused schedule. */
export async function draft(req) {
  const { me, can } = await mustSetUp(req), b = undatedFor(can, await body(req)), to = [...new Set(b.to ?? [])].filter((k) => k !== "role:partner"); if (!can.others && to.some((k) => k !== me.id)) throw new No(403, "SELF_ONLY", `${can.whyOthers}.`);
  const saved = await saveCopy(req, me, { ...b, changed: true }); let plan = null;
  try {
    const { range: _, ...timed } = b.when ?? {}, when = { ...timed, ...movingRange(b) }, one = { when, ...carried(b, can), active: false };
    if (to.length && when.type !== "once") {
      if (b.scheduleId) { const old = (await share(req, "/schedules")).schedules.find((s) => s.id === b.scheduleId); if (old?.active) throw new No(409, "BEING_SENT", "This report is being sent. Stop sending it first, or save your changes."); plan = (await share(req, `/schedules/${encodeURIComponent(b.scheduleId)}`, { method: "PATCH", body: { ...one, to } })).schedule; }
      else if ((await share(req, "/options")).sending?.drafts) plan = (await share(req, "/schedules", { method: "POST", body: { reportId: saved.id, name: b.spec.title, to, ...one } })).schedule;
    }
  } catch (e) { throw Object.assign(e instanceof No ? e : new No(500, "FAILED", "That didn't work."), { saved }); }
  return { saved, plan: !!plan };
}
/** The plan of a draft was never switched on; the sharing service takes it away together with the report. */
export async function removeDraft(req) {
  const { me } = await mustSetUp(req), { id } = await body(req), { reports, sends } = await mine(req, me), r = reports.find((x) => x.id === id); if (!r) throw new No(404, "NOT_FOUND", "This draft isn't there any more.");
  const why = notADraft(r, sends); if (why) throw new No(409, "NOT_A_DRAFT", why); await share(req, `/reports/${encodeURIComponent(r.id)}`, { method: "DELETE" }); return { ok: true };
}
/** Once: now, or on a date where the sharing service can plan that. A schedule that is running stays as it is. */
export async function once(req) {
  const { me, can } = await mustSetUp(req), asked = undatedFor(can, await body(req)), to = [...new Set(asked.to ?? [])], { type, date, time } = asked.when ?? {}, b = !date && to.some((k) => k !== me.id) ? { ...asked, format: "link", formats: ["link"] } : asked /* what goes to others now carries no file: the sharing service's rule */, how = carried(b, can);
  if (!to.length) throw new No(422, "NOBODY", "Choose at least one person or role to send it to."); if (to.includes("role:partner") || b.partner) throw new No(422, "PARTNERS_LATER", "Partners get their own version, and only by schedule. Choose another cadence for them.");
  if (!can.others && to.some((k) => k !== me.id)) throw new No(403, "SELF_ONLY", `${can.whyOthers}.`);
  const saved = await saveCopy(req, me, b);
  if (date) try { const { schedule: s } = await share(req, "/schedules", { method: "POST", body: { reportId: saved.id, name: b.spec.title, to, when: { type, date, time, ...movingRange(b) }, ...how } }); return { saved, planned: s.nextRunAt }; } catch (e) { throw Object.assign(e, { saved }); }
  try { const { share: s } = await share(req, "/shares", { method: "POST", body: { reportId: saved.id, channel: "email", to, ...(how.formats ? { formats: how.formats } : { format: how.channels[0].format }) } }), r = reached(s), l = r.meant; return { saved, again: !!s.duplicate, page: pageOf(saved.id), sent: r.sent, of: l.length, leftOut: r.leftOut, status: s.status, wait: stillAt(s), why: [...new Set(l.filter((d) => d.status !== "sent").map((d) => d.error).filter(Boolean))].slice(0, 3) }; }
  catch (e) { throw Object.assign(e, { saved }); }
}

/** A look first: saves the report as it stands here, asks the bridge what a dashboard would keep, change and lose, and writes nothing in Superset. */
export async function toSuperset(req) {
  const { me, can } = await mustSetUp(req), b = undatedFor(can, await body(req)); if (!can.superset) throw new No(403, "NO_SUPERSET", "Your role can't make dashboards in Superset."); if (b.spec?.audience === "partner") throw new No(403, "TEAM_ONLY", "A partner version doesn't go to Superset.");
  if (b.onEdits !== undefined && !["keep", "replace"].includes(b.onEdits)) throw new No(422, "EDITS", "Choose to keep the changes made in Superset or to replace them.");
  const saved = await saveCopy(req, me, b);
  try { const a = await call(req, BRIDGE, "/api/send", { method: "POST", body: { spec: specFor(dated(b.spec, rangeFor(b)), saved.id), ...(b.onEdits && { onEdits: b.onEdits, token: b.token }) } }); return { saved, ...shown(a, [SUPERSET], req.person?.tenant) }; }
  catch (e) { // nothing goes to Superset: a draft made only for asking isn't left behind
    if (b.saved?.id) throw Object.assign(e, { saved }); await share(req, `/reports/${encodeURIComponent(saved.id)}`, { method: "DELETE" }).catch(() => Object.assign(e, { saved })); throw e; }
}
export async function test(req) {
  const { me, can } = await mustSetUp(req), b = undatedFor(can, await body(req)), format = fileOf(b, can), saved = await saveCopy(req, me, b);
  try {
    const { share: s } = await share(req, "/shares", { method: "POST", body: { reportId: saved.id, channel: "email", to: [me.id], format} }), d = s.deliveries?.[0];
    return { saved, status: s.status ?? d?.status, wait: stillAt(s), open: outside() ? null : d?.openInTestInbox ?? null, again: !!s.duplicate, attached: !!d?.attachment?.attached, page: pageOf(saved.id) };
  } catch (e) { throw Object.assign(e, { saved }); }
}

/** The sharing service is still at it, and says why. */
const stillAt = (s) => (s.status === "running" ? s.summary ?? "Still being sent." : null);
/** Who a sending was meant for and who got it. Somebody left out on purpose (their area has no part in the campaign) is no failure: they are named with the reason and not counted. */
export function reached(s) {
  const out = s.leftOut ?? [], ids = new Set(out.map((x) => x.id)), meant = (s.deliveries ?? []).filter((d) => !ids.has(d.to?.id));
  return { meant, sent: meant.filter((d) => d.status === "sent").length, leftOut: out.map((x) => `${x.label} was left out: ${x.why}`) };
}
