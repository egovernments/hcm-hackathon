// Reports, templates, access, and writing the audit trail. Every function takes the person asking.
import { newId, asking } from "./db.mjs";
import * as P from "./policy.mjs";
import * as W from "./wording.mjs";
import { historyOf } from "./history.mjs";
import { cleanBlanks, cleanSpec, guard, markTitle, noAddress, stampFixed, text } from "./spec.mjs";
import { makeAccess } from "./access.mjs";
import { makeMetrics } from "./metrics.mjs";
import { makeTrail } from "./trail.mjs";
export { cleanSpec, markTitle, stampFixed } from "./spec.mjs";
export { checkFormula } from "./metrics.mjs";

const { Refusal } = P;
export function makeStore(db, { clock = () => new Date(), link = (id) => id, notify = () => {} } = {}) {
  const now = () => clock().toISOString();
  let seeding = false;
  const who = (id) => { const p = P.person(id); return { id, label: p?.label ?? seen(id)?.label ?? (id === "system" ? "Set up with the demo" : id === "engine" ? "The event engine" : id) }; };
  const seen = (id) => db.get("SELECT * FROM people WHERE id = ?", id);
  /** Keeps a name to show, and the last role and place to tell the next person up. Rights are never read from here. */
  function remember(p) {
    const s = seen(p.id); if (s && s.label === p.label && s.role === p.role && s.area === p.area) return;
    db.run("INSERT OR REPLACE INTO people (id, tenant, label, role, area) VALUES (?, ?, ?, ?, ?)", p.id, p.tenant, p.label, p.role, p.area);
  }
  const row = (id, kind) => { const r = db.get("SELECT * FROM items WHERE id = ?", String(id)); return r && (!kind || r.kind === kind) ? r : undefined; };
  const grants = (id) => db.all("SELECT * FROM shares WHERE item_id = ? AND channel = 'app'", id);
  const versionRow = (id, n) => db.get("SELECT * FROM versions WHERE item_id = ? AND version = ?", id, n);

  function audit(p, action, { item, outcome = "done", ...detail } = {}) {
    if (seeding) detail.demoContent = true; // set up by the service, not done by anyone
    db.insert("audit", { tenant: p.tenant ?? "demo", at: now(), person: p.id, role: p.role, area: p.area ?? null, action, outcome, item_id: item?.id ?? null, item_title: item?.title ?? null, item_owner: item?.owner ?? null, app: asking.getStore() ?? null, detail: JSON.stringify(detail) });
  }

  /** Somebody opened something kept here: person, thing, version and time, no figures. Once an hour for the same version, so reloading a page adds nothing. */
  function opened(p, item, version) {
    const since = new Date(+clock() - 3600000).toISOString(), action = `${item.kind}.open`;
    if (!db.get("SELECT 1 FROM audit WHERE person = ? AND item_id = ? AND action = ? AND at > ? AND json_extract(detail, '$.version') = ?", p.id, item.id, action, since, version)) audit(p, action, { item, version });
  }

  /** One entry from another program of ours. The same id twice is written once. Returns whether it is new. */
  function addOutside(source, e) {
    // The simulation's people are ours by another name; someone signed in is found by username.
    const tenant = !e.tenant || e.simulated !== false ? "demo" : e.tenant, name = e.person?.startsWith(`${e.tenant}.`) ? e.person.slice(e.tenant.length + 1) : e.person;
    const known = tenant === "demo" ? (e.simulated ? P.person(name) : null) : P.everyone(tenant).find((p) => p.username === name), id = known?.id ?? `${source}:${e.person ?? "unknown"}`;
    return db.tx(() => {
      if (db.get("SELECT 1 FROM outside_entries WHERE source = ? AND id = ?", source, e.id)) return false;
      db.insert("outside_entries", { source, id: e.id, at: now() });
      db.insert("audit", { tenant, at: e.at, person: id, role: e.role ?? "none", area: known?.area ?? null, action: e.action, outcome: e.outcome, item_id: null, item_title: e.report, item_owner: null, source, detail: JSON.stringify({ ...e.detail, ...(e.format && { format: e.format }), entry: e.id, simulated: e.simulated, ...(e.outcome === "refused" && { reason: String(e.detail.reason ?? e.detail.code ?? "no reason given") }) }) });
      return true;
    });
  }

  /** What a screen shows for one person. For answers only: never put this in a row, a log or a message. */
  const named = (id, lines) => lines.get(id) ?? { name: null, line: who(id).label };
  /** Ids of the people who shared something this person can still open. */
  const sharers = (p) => new Set(db.all("SELECT s.by, s.item_id FROM shares s JOIN items i ON i.id = s.item_id WHERE i.tenant = ? AND i.deleted = 0 AND (s.who_kind = 'everyone' OR (s.who_kind = 'role' AND s.who = ?) OR (s.who_kind = 'person' AND s.who = ?))", p.tenant, p.role, p.id).filter((x) => x.by !== p.id && P.rightOn(p, row(x.item_id), grants(x.item_id))).map((x) => x.by));
  const knows = (me, p) => P.knows(me, p, me.role === "partner" ? sharers(me) : []);
  /** Who gave this reader the report: the latest one that reaches them, else its owner. */
  const sharedBy = (p, r, gs) => { const g = gs.filter((x) => x.who_kind === "everyone" || (x.who_kind === "role" ? x.who === p.role : x.who === p.id) ).sort((a, b) => a.at < b.at ? 1 : -1)[0], id = g?.by ?? r.owner; return { ...who(id), ...named(id, P.linesOf(p, [id])), at: g?.at ?? null }; };
  const roleWord = (role) => (P.roles()[role]?.label ?? role).toLowerCase();
  const accessOf = (id, all = grants(id), me = null, lines = P.linesOf(me, all.filter((g) => g.who_kind === "person").map((g) => g.who))) => ({
    level: all.some((g) => g.who_kind === "everyone") ? "everyone" : all.length ? "shared" : "private",
    with: all.map((g) => ({ id: g.id, [g.who_kind]: g.who_kind === "everyone" ? true : g.who, label: g.who_kind === "everyone" ? "Everyone (not partners, unless it is a partner version)" : g.who_kind === "role" ? `Every ${roleWord(g.who)}` : who(g.who).label, ...(g.who_kind === "person" && named(g.who, lines)), right: g.right })),
  });

  /** Which version this person sees: people who cannot edit a template keep the last official one. */
  /** A report someone was sent stays as it was sent, whatever its owner saves later; they can ask for the present one. */
  const sentVersion = (p, r) => db.get("SELECT version FROM messages WHERE item_id = ? AND to_key = ? AND status IN ('sent','simulated') AND version IS NOT NULL ORDER BY at DESC, rowid DESC LIMIT 1", r.id, p.id)?.version ?? null;
  const visibleVersion = (p, r, right) =>
    r.kind === "report" ? (right === "view" && sentVersion(p, r)) || r.version :
    r.kind === "template" && right === "view" && r.official_version && !(r.status === "pending" && P.can(p, "template.approve")) ? r.official_version : r.version;

  /** Which ready-made report it came from, for reports saved before that was written down in them. */
  function basedOn(r, spec) {
    const from = !spec.basedOn && r.from_template ? row(r.from_template) : null, key = from && JSON.parse(from.meta).catalogueKey;
    return key ? { ...spec, basedOn: key } : spec;
  }
  /** The title of a saved item as this person may see it. */
  function titleFor(p, r) {
    if (!r || p.role !== "partner" || r.owner === p.id) return r?.title ?? null;
    return P.partnerTitle(basedOn(r, JSON.parse(versionRow(r.id, r.version).spec)));
  }
  /** `version`: a number, or "latest". Without it, people who can only read get the version that was sent to them. */
  /** One version as saved; from an older one, what its writer's area keeps to itself is left out: { spec, left }. */
  const older = (p, r, v) => { const spec = JSON.parse(v.spec); return v.version === r.version || r.owner === p.id ? { spec, left: [] } : W.olderFor(spec, JSON.parse(versionRow(r.id, r.version).spec), p.area); };
  function view(p, r, { full = false, version: asked } = {}) {
    const gs = grants(r.id), right = P.rightOn(p, r, gs);
    if (asked !== undefined && asked !== null && r.kind !== "report") asked = null;
    if (asked && asked !== "latest" && !Number.isInteger(Number(asked))) throw new Refusal(422, "VERSION", "A version is a number, or latest.");
    const v = versionRow(r.id, !asked ? visibleVersion(p, r, right) : asked === "latest" ? r.version : Number(asked));
    if (!v || (p.role === "partner" && JSON.parse(v.spec).audience !== "partner")) throw new Refusal(404, "NO_VERSION", "That version does not exist.");
    const spec = { ...W.forReader(guard(p, basedOn(r, older(p, r, v).spec), r.owner === p.id), p.area, { edits: right === "own" || right === "edit" }), id: r.id, createdBy: r.owner, createdAt: r.created_at };
    const out = {
      id: r.id, title: spec.title, subtitle: spec.subtitle, campaign: spec.campaign, audience: spec.audience, owner: who(r.owner), right,
      ...(r.kind === "report" && right !== "own" && { sharedBy: sharedBy(p, r, gs) }),
      access: right === "own" || right === "edit" ? accessOf(r.id, gs, p) : { level: accessOf(r.id, gs).level },
      version: v.version, updatedAt: v.at, fromTemplate: r.from_template, link: link(r.id, p),
    };
    if (r.kind === "template") {
      const official = r.official_version === v.version;
      Object.assign(out, JSON.parse(r.meta), {
        status: official ? "official" : r.status, officialVersion: r.official_version, officialFor: r.official_area ? P.placeLabel(r.official_area) : null, requiresApproval: Boolean(r.requires_approval), blanks: JSON.parse(v.blanks ?? "[]"),
      });
    }
    else {
      out.checked = JSON.parse(r.meta).checked ?? null;
      out.latestVersion = r.version; out.newerVersion = v.version < r.version ? { version: r.version, at: versionRow(r.id, r.version).at } : null;
      if (right === "view") out.sentVersion = sentVersion(p, r);
      else { // who has it already, so nobody is told "for you only" when it isn't so
        const got = db.all("SELECT DISTINCT to_key, version FROM messages WHERE item_id = ? AND to_key <> ? AND status IN ('sent','simulated') AND version IS NOT NULL", r.id, r.owner);
        out.sent = { people: new Set(got.map((x) => x.to_key)).size, versions: [...new Set(got.map((x) => x.version))].sort((a, b) => a - b) };
      }
    }
    if (spec.wording?.title && right === "own") out.titleWas = spec.wording.title.was; if (full) out.spec = spec; if (full && spec.wording) out.changedTexts = W.changes(spec, (id) => ({ ...who(id), ...named(id, P.linesOf(p, [id])) }));
    if (full && r.kind === "report" && spec.audience === "partner" && (right === "own" || right === "edit") && p.role !== "partner") out.titlesToConfirm = P.titlesToConfirm(spec);
    return out;
  }

  /** A ready-made template has one copy per tenant. Its plain id, as in links, means the reader's own copy. */
  const ownId = (p, id) => { const r = row(id); return r && r.tenant !== p.tenant && r.owner === "system" && row(`${id}_${p.tenant}`) ? `${id}_${p.tenant}` : id; };
  function open(p, id, kind) { const r = row(ownId(p, id), kind); P.mustSee(p, r, r ? grants(r.id) : []); return r; }

  function list(p, kind, { q = "", mine = false, official = false } = {}) {
    const needle = String(q).trim().toLowerCase();
    return db.all("SELECT * FROM items WHERE kind = ? AND tenant = ? AND deleted = 0 ORDER BY updated_at DESC, id", kind, p.tenant)
      .filter((r) => P.rightOn(p, r, grants(r.id)) && (!mine || r.owner === p.id) && (!official || r.official_version))
      .map((r) => view(p, r)).filter((v) => !needle || `${v.title} ${v.subtitle} ${v.answers ?? ""}`.toLowerCase().includes(needle));
  }

  function addVersion(r, n, spec, blanks, by, note) {
    db.insert("versions", { item_id: r.id, version: n, spec: JSON.stringify(spec), blanks: blanks ? JSON.stringify(blanks) : null, by, at: now(), note: note ? text(note, 500, "The note") : null });
  }

  function create(p, kind, body, { fromTemplate = null, base = null, meta = {}, action = `${kind}.create`, detail = {} } = {}) {
    P.must(p, kind === "template" ? "template.create" : "report.create");
    const typed = noAddress(P.mustBeClear(markTitle(stampFixed(p, cleanSpec(body.spec, { tenant: p.tenant })), body), base), base ?? (fromTemplate ? body.spec : null));
    const spec = W.stamp(p, typed, fromTemplate && detail.from === undefined ? body.spec : null, now(), { template: kind === "template" }), blanks = kind === "template" ? cleanBlanks(body.blanks) : null;
    if (p.role === "partner" && spec.audience !== "partner") throw new Refusal(422, "PARTNER_VERSIONS_ONLY", "Partners can only build partner versions.");
    const needs = body.requiresApproval !== false;
    return db.tx(() => {
      const id = newId(kind === "template" ? "t" : "r"), at = now();
      const r = { id, kind, tenant: p.tenant, owner: p.id, title: spec.title, audience: spec.audience, version: 1, status: kind === "template" ? (needs ? "draft" : "unofficial") : null,
        requires_approval: kind === "template" ? Number(needs) : null, from_template: fromTemplate, meta: JSON.stringify(meta), created_at: at, updated_at: at };
      db.insert("items", r);
      addVersion(r, 1, spec, blanks, p.id, body.note);
      audit(p, action, { item: r, ...detail });
      return view(p, row(id), { full: true });
    });
  }

  const inGrant = (g, tenant) => (g.who_kind === "person" ? [P.person(g.who)] : g.who_kind === "role" ? P.peopleInRole(g.who, tenant) : P.everyone(tenant));
  /** Everybody who can open this report, or gets it by a plan that is switched on. */
  const readersOf = (r) => [...grants(r.id), ...db.all("SELECT recipients FROM schedules WHERE item_id = ? AND active = 1 AND deleted = 0", r.id).flatMap((s) => JSON.parse(s.recipients)).filter((k) => !k.startsWith("mail:")).map((k) => (k.startsWith("role:") ? { who_kind: "role", who: k.slice(5) } : { who_kind: "person", who: k }))].flatMap((g) => inGrant(g, r.tenant));
  const specOf = (r) => JSON.parse(versionRow(r.id, r.version).spec);

  function save(p, kind, id, body, action = `${kind}.save`, before = null) {
    const spec = cleanSpec(body.spec, { tenant: p.tenant });
    return db.tx(() => {
      const r = open(p, id, kind);
      P.mustEdit(p, r, grants(id));
      if (!Number.isInteger(body.baseVersion)) throw new Refusal(422, "NO_BASE_VERSION", "Say which version you changed (baseVersion).", { version: r.version });
      if (body.baseVersion !== r.version) throw new Refusal(409, "CHANGED_SINCE", "Someone saved this after you opened it. Reload, or save yours as a copy.", { version: r.version });
      if (spec.audience === "internal" && r.audience === "partner" && grants(id).some((g) => (g.who_kind === "role" ? g.who : P.person(g.who)?.role) === "partner"))
        throw new Refusal(422, "SHARED_WITH_PARTNERS", "Partners can open this. Take their access away before making it internal.");
      if (p.role === "partner" && spec.audience !== "partner") throw new Refusal(422, "PARTNER_VERSIONS_ONLY", "Partners can only build partner versions.");
      // Turning a report everyone can open into a partner version would hand it to partners.
      if (spec.audience === "partner" && r.audience !== "partner" && grants(id).some((g) => g.who_kind === "everyone")) P.must(p, "share.partner");
      const saved = before ?? JSON.parse(versionRow(id, r.version).spec);
      stampFixed(p, spec, saved); markTitle(spec, body, saved); noAddress(P.mustBeClear(spec, saved), saved); if (kind === "report") W.mustHaveAsked(p, readersOf(r), spec, { before: saved, ok: body.typedOk }); W.stamp(p, spec, saved, now(), { template: kind === "template" });
      const n = r.version + 1;
      const blanks = kind === "template" ? cleanBlanks(body.blanks ?? JSON.parse(versionRow(id, r.version).blanks ?? "[]")) : null;
      addVersion(r, n, spec, blanks, p.id, body.note);
      const needs = body.requiresApproval === undefined ? r.requires_approval : Number(body.requiresApproval !== false);
      db.run("UPDATE items SET title = ?, audience = ?, version = ?, status = ?, requires_approval = ?, updated_at = ? WHERE id = ?",
        spec.title, spec.audience, n, kind === "template" ? (needs ? "draft" : "unofficial") : null, needs, now(), id);
      audit(p, action, { item: { ...r, title: spec.title }, version: n });
      return view(p, row(id), { full: true });
    });
  }

  /** "I have checked how this is counted": a person's own statement about one version. */
  function markChecked(p, id) {
    return db.tx(() => {
      const r = open(p, id, "report");
      const checked = { by: who(p.id), at: now(), version: r.version };
      db.run("UPDATE items SET meta = ? WHERE id = ?", JSON.stringify({ ...JSON.parse(r.meta), checked }), id);
      audit(p, "report.check", { item: r, version: r.version });
      return checked;
    });
  }

  function versions(p, kind, id) {
    const r = open(p, id, kind), right = P.rightOn(p, r, grants(id)), top = visibleVersion(p, r, right);
    // A viewer of an official template must not read unapproved drafts through its history.
    return db.all("SELECT version, by, at, note FROM versions WHERE item_id = ? ORDER BY version DESC", id)
      .filter((v) => right !== "view" || kind === "report" || v.version === top)
      .map((v) => ({ version: v.version, by: who(v.by), at: v.at, note: noteFor(p, r, v), official: r.official_version === v.version }));
  }
  /** What an editor wrote about a version is internal; a partner reads it only on their own work. */
  const noteFor = (p, r, v) => p.role === "partner" && r.owner !== p.id ? null : v.note;
  function version(p, kind, id, n) {
    const r = open(p, id, kind);
    if (!versions(p, kind, id).some((v) => v.version === Number(n))) throw new Refusal(404, "NO_VERSION", "That version does not exist.");
    const v = versionRow(id, Number(n));
    // An old internal version stays hidden from partners even after the report became a partner version.
    const { spec, left } = older(p, r, v);
    if (p.role === "partner" && spec.audience !== "partner") throw new Refusal(404, "NO_VERSION", "That version does not exist.");
    return { version: v.version, by: who(v.by), at: v.at, note: noteFor(p, r, v), spec: W.forReader(guard(p, spec, r.owner === p.id), p.area, { edits: ["own", "edit"].includes(P.rightOn(p, r, grants(id))) }), blanks: v.blanks ? JSON.parse(v.blanks) : undefined, ...(left.length && { textsLeftOut: left }) };
  }
  function restore(p, kind, id, n) {
    const r = open(p, id, kind); P.mustEdit(p, r, grants(id));
    const old = version(p, kind, id, n), now1 = JSON.parse(versionRow(r.id, r.version).spec), had = JSON.parse(versionRow(r.id, Number(n)).spec);
    if (old.textsLeftOut) W.keepNow(old.spec, now1, old.textsLeftOut); // they can't bring back words they may not read
    return save(p, kind, id, { spec: old.spec, blanks: old.blanks, baseVersion: r.version, note: `Version ${n} brought back` }, `${kind}.restore`, old.textsLeftOut ? W.keepNow(had, now1, old.textsLeftOut) : had);
  }
  function copy(p, kind, id, body = {}) {
    const src = view(p, open(p, id, kind), { full: true });
    let spec = { ...src.spec, title: body.title || `${src.title} (copy)`, audience: body.audience ?? src.audience }, hidden = [];
    if (spec.audience === "partner" && src.audience !== "partner") ({ spec, hidden } = P.partnerVersion(spec, p.tenant));
    const unread = spec.sections.filter((s) => s.data?.withheld);
    spec = { ...spec, sections: spec.sections.filter((s) => !s.data?.withheld) };
    hidden.push(...unread.map((s) => `"${s.title}" was left out: its figures cover more than your own area.`));
    const made = create(p, kind, { spec, titleForPartners: body.titleForPartners, titlesForPartners: body.titlesForPartners, blanks: src.blanks, note: `Copied from "${src.title}", version ${src.version}` }, { fromTemplate: src.fromTemplate, base: src.spec, action: `${kind}.copy`, detail: { from: id, leftOut: hidden.length } });
    return { ...made, hidden };
  }
  function remove(p, kind, id) {
    db.tx(() => {
      const r = open(p, id, kind); P.mustOwn(p, r, grants(id));
      db.run("UPDATE items SET deleted = 1, updated_at = ? WHERE id = ?", now(), id);
      db.run("UPDATE schedules SET deleted = 1, active = 0, next_run_at = NULL WHERE item_id = ?", id);
      audit(p, `${kind}.delete`, { item: r });
    });
  }

  const { isRevoked, giveAccess, share, setAccess, unshare } = makeAccess({ db, now, audit, grants, knows, accessOf, open, inGrant, specOf, notify });

  // ---- template approval
  function submit(p, id) {
    return db.tx(() => {
      const r = open(p, id, "template"); P.mustEdit(p, r, grants(id)); P.must(p, "template.submit");
      if (!r.requires_approval) throw new Refusal(422, "NO_APPROVAL", "This template does not need approval.");
      if (!["draft", "changes_requested"].includes(r.status)) throw new Refusal(409, "STATE", "Only a draft can be sent for approval.");
      db.run("UPDATE items SET status = 'pending', updated_at = ? WHERE id = ?", now(), id);
      audit(p, "template.submit", { item: r, version: r.version });
      return view(p, row(id), { full: true });
    });
  }
  function decide(p, id, { decision, note, version: seen }) {
    if (!["approve", "request_changes"].includes(decision)) throw new Refusal(422, "DECISION", "Decide approve or request_changes.");
    P.must(p, "template.approve");
    return db.tx(() => {
      const r = open(p, id, "template");
      if (r.status !== "pending") throw new Refusal(409, "STATE", "This template is not waiting for approval.");
      P.mustDecide(p, "template.approve", r.owner);
      P.mustDecide(p, "template.approve", versionRow(id, r.version).by); // nor whoever wrote this version
      if (seen !== undefined && seen !== r.version) throw new Refusal(409, "CHANGED_SINCE", "The template changed after you opened it.", { version: r.version });
      if (decision === "approve") db.run("UPDATE items SET status = 'official', official_version = version, official_area = ?, updated_at = ? WHERE id = ?", p.area, now(), id);
      else db.run("UPDATE items SET status = 'changes_requested', updated_at = ? WHERE id = ?", now(), id);
      audit(p, `template.${decision}`, { item: r, version: r.version, note: text(note, 500, "The note") });
      const after = row(id);
      return P.rightOn(p, after, grants(id)) ? view(p, after, { full: true }) : { id, status: after.status };
    });
  }

  /** What happened to a report, for whoever may edit it. People are named as elsewhere on a report, and only to somebody signed in. */
  function history(p, id) {
    const r = open(p, id, "report");
    if (P.mustSee(p, r, grants(id)) === "view") throw new Refusal(403, "VIEW_ONLY", "Only people who may change this report see its history.");
    return historyOf(db, r, (ids) => { const lines = P.linesOf(p, ids); return (one) => { const w = who(one); return lines.get(one) ?? { name: null, line: w.label === one ? "Somebody who has left" : w.label }; }; });
  }

  /** Official templates made from the catalogue. Updated when the catalogue changes, unless a person has changed the template. */
  function syncOfficial(key, spec, blanks, meta, tenant = "demo") {
    return db.tx(() => {
      const id = `t_${key.replace(/[^a-z0-9-]/gi, "")}${tenant === "demo" ? "" : `_${tenant}`}`, r = db.get("SELECT * FROM items WHERE id = ?", id), at = now();
      const clean = cleanSpec(spec, { tenant }), b = cleanBlanks(blanks);
      if (!r) {
        const made = { id, tenant, kind: "template", owner: "system", title: clean.title, audience: clean.audience, version: 1, status: "official", official_version: 1, official_area: "*", requires_approval: 1, from_template: null, meta: JSON.stringify(meta), created_at: at, updated_at: at };
        db.insert("items", made); addVersion(made, 1, clean, b, "system", "From the report catalogue"); audit({ id: "system", tenant, role: "system", area: null }, "template.create", { item: made, demoContent: true }); return "added";
      }
      const v = versionRow(id, r.version);
      if (r.deleted || v.by !== "system" || (v.spec === JSON.stringify(clean) && r.meta === JSON.stringify(meta))) return "same";
      addVersion(r, r.version + 1, clean, b, "system", "The report catalogue changed");
      db.run("UPDATE items SET title = ?, audience = ?, version = version + 1, official_version = version + 1, meta = ?, updated_at = ? WHERE id = ?", clean.title, clean.audience, JSON.stringify(meta), at, id);
      return "updated";
    });
  }
  const readAudit = makeTrail({ db, who, row, titleFor }), { proposeMetric, decideMetric, listMetrics } = makeMetrics({ db, now, audit, who });
  const seed = async (fn) => { seeding = true; try { return await fn(); } finally { seeding = false; } };
  return { knows, opened, titleFor, sentVersion, ownId, remember, seen, roleWord, giveAccess, isRevoked, syncOfficial, seed, audit, markChecked, list, open, view, create, save, versions, version, restore, copy, remove, share, setAccess, unshare, addOutside, submit, decide, proposeMetric, decideMetric, listMetrics, readAudit, history, grants, row, who, accessOf };
}
