// Reports, templates, access, metric proposals and the audit trail. Every function takes the person asking.
import { newId, asking } from "./db.mjs";
import * as P from "./policy.mjs";
import * as W from "./wording.mjs";
import { newAddress } from "./said.mjs";
import { historyOf } from "./history.mjs";

const { Refusal } = P;
const SHOW = new Set(["kpi", "bar", "line", "table", "map", "text"]);
const KINDS = new Set(["breakdown", "series", "value", "rows", "points"]);
const bad = (message, extra) => { throw new Refusal(422, "CHECK_REPORT", message, extra); };
const text = (v, max, name) => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") bad(`${name} must be text.`);
  if (v.length > max) bad(`${name} is too long (at most ${max} characters).`);
  return v;
};

/** A title someone typed goes into a partner's file only if they said yes to that, for that very title: the answer is `titleForPartners` beside the
    spec, like `noteForPartners`. A mark already inside the spec counts only while the saved title is unchanged. Never set by itself. */
export function markTitle(spec, { titleForPartners: one, titlesForPartners: many } = {}, saved) {
  const line = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
  if (many !== undefined && (!Array.isArray(many) || many.length > 60 || many.some((t) => typeof t !== "string"))) throw new Refusal(422, "TITLE_FOR_PARTNERS", "Send the titles the author said yes to, as a list.", { confirm: "titlesForPartners" });
  // The parts: yes only to the titles that were listed. Earlier answers hold while a part still has that very title.
  const yeses = new Set((many ?? saved?.titlesForPartners ?? []).map(line)), parts = [...new Set((spec.sections ?? []).map((s) => line(s?.title)).filter((t) => t && yeses.has(t)))].filter((t) => { if (!P.holdsFigure(t)) return true; if (many) throw new Refusal(422, "TITLE_HAS_NUMBER", `Partners can't see "${t}", because it has a number in it. Take the number out, or leave the title off the list: they then see a neutral name.`, { title: t }); return false; }), said = one ?? (many && line(spec.title) !== line(P.partnerTitle({ ...spec, titleForPartners: false })) ? yeses.has(line(spec.title)) : undefined);
  delete spec.titlesForPartners; if (parts.length && spec.audience === "partner") spec.titlesForPartners = parts;
  if (said !== undefined && typeof said !== "boolean") throw new Refusal(422, "TITLE_FOR_PARTNERS", "Say yes or no: may partners see this title?", { confirm: "titleForPartners" });
  const yes = said ?? (saved?.titleForPartners === true && saved.title === spec.title);
  delete spec.titleForPartners;
  if (!yes || spec.audience !== "partner") return spec;
  if (/\p{N}/u.test(spec.title)) throw new Refusal(422, "TITLE_HAS_NUMBER", "Partners don't see typed titles with a number in them. Take the number out, or leave this off: their file then has the template's title.");
  spec.titleForPartners = true;
  return spec;
}
/** Checks the shape and keeps unknown fields, so UIs can store their own layout hints. */
export function cleanSpec(input, { checkAudience = true, tenant } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) bad("Send the report as `spec`.");
  const spec = structuredClone(input);
  spec.title = text(spec.title, 200, "The title").replace(/[\r\n]+/g, " ").trim();
  if (!spec.title) bad("Give the report a title.");
  spec.subtitle = text(spec.subtitle, 400, "The subtitle");
  spec.campaign = text(spec.campaign, 200, "The campaign");
  spec.audience ||= "internal";
  if (!["internal", "partner"].includes(spec.audience)) bad("Audience is either internal or partner.");
  spec.theme = text(spec.theme, 100, "The theme");
  spec.filters ??= [];
  if (!Array.isArray(spec.filters) || spec.filters.length > 20) bad("Filters must be a list of at most 20.");
  for (const f of spec.filters) if (!f || typeof f.dimension !== "string" || typeof f.op !== "string") bad("Each filter needs a dimension, an op and a value.");
  spec.sections ??= [];
  if (!Array.isArray(spec.sections) || spec.sections.length > 40) bad("Sections must be a list of at most 40.");
  const ids = new Set();
  spec.sections.forEach((s, i) => {
    if (!s || typeof s !== "object") bad(`Section ${i + 1} is empty.`);
    if (!SHOW.has(s.show)) bad(`Section ${i + 1}: "${String(s.show)}" is not a way to show data.`);
    s.title = text(s.title, 200, `Section ${i + 1}'s title`);
    s.note = text(s.note, 2000, `Section ${i + 1}'s note`);
    s.text = text(s.text, 20000, `Section ${i + 1}'s text`);
    s.query ??= {};
    if (typeof s.query !== "object" || Array.isArray(s.query)) bad(`Section ${i + 1}'s query is not valid.`);
    if (s.show !== "text" && Object.keys(s.query).length && !KINDS.has(s.query.kind)) bad(`Section ${i + 1}'s query is not a kind the data service knows.`);
    if (s.data !== undefined && s.data !== null && (typeof s.data !== "object" || !Array.isArray(s.data.columns) || !Array.isArray(s.data.rows))) bad(`Section ${i + 1}'s fixed figures need columns and rows.`);
    if (!s.data) delete s.data;
    if (typeof s.id !== "string" || !s.id || ids.has(s.id)) { let n = i + 1; while (ids.has(`s${n}`)) n++; s.id = `s${n}`; }
    ids.add(s.id);
  });
  if (checkAudience) P.mustSuitAudience(spec, tenant);
  return W.checkWording(spec);
}
const figures = (s) => JSON.stringify([s.data?.columns, s.data?.rows]);
/** Marks fixed figures with who saved them. Unchanged ones keep their mark, and ones hidden from this person are put back from the version before. */
export function stampFixed(p, spec, before = null) {
  const old = (before?.sections ?? []).filter((s) => s.data);
  spec.sections = spec.sections.flatMap((s) => {
    delete s.hiddenForYou;
    if (!s.data) return [s];
    const was = s.data.withheld ? old.find((o) => o.id === s.id) : old.find((o) => figures(o) === figures(s));
    if (was) return [{ ...s, data: was.data }];
    return s.data.withheld ? [] : [{ ...s, data: { ...s.data, readBy: P.stampOf(p) } }];
  });
  return spec;
}
/** The report as this person may read it: fixed figures they may not see are taken out, the part itself stays. */
/** Reports go out under our name, so a text can't send people to an address nobody checked. For every way of saving. */
const noAddress = (spec, before) => { const x = newAddress(spec, before); if (x) throw new Refusal(422, "TEXT", x.why, { at: x.at }); return spec; };
const guard = (p, whole, own = true) => { const spec = p.role === "partner" && !own ? P.wordsForPartners(whole).spec : whole; return { ...spec, sections: (spec.sections ?? []).map((s) => { const why = P.hidesFixed(p, s); return why ? P.withhold(s, why) : s; }) }; };
const BLANKS = { campaign: "Which campaign?", area: "Which area?", period: "Which period?" };
export function cleanBlanks(list = []) {
  if (!Array.isArray(list)) bad("Blanks must be a list.");
  const seen = new Set();
  return list.map((b) => {
    if (!b || !Object.hasOwn(BLANKS, b.key)) bad("A blank is one of campaign, area or period.");
    if (seen.has(b.key)) bad(`The ${b.key} blank is there twice.`);
    seen.add(b.key);
    return { key: b.key, label: text(b.label, 100, "A blank's label") || BLANKS[b.key], required: Boolean(b.required), default: typeof b.default === "string" ? b.default : "" };
  });
}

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

  // ---- access
  const parseGrant = (p, w, right = "view") => {
    if (!["view", "edit"].includes(right)) throw new Refusal(422, "BAD_RIGHT", "A right is view or edit.");
    if (w?.everyone) return { who_kind: "everyone", who: "*", right };
    if (typeof w?.role === "string") return { who_kind: "role", who: w.role, right };
    if (typeof w?.person === "string") return { who_kind: "person", who: P.colleague(p, w.person)?.id ?? w.person, right };
    throw new Refusal(422, "WHO", "Say who: a role, a person, or everyone.");
  };
  // The owner taking access back is remembered, so a schedule or another sender cannot quietly give it again.
  const revoke = (g) => { db.run("DELETE FROM shares WHERE id = ?", g.id); db.run("INSERT OR REPLACE INTO revoked (item_id, who_kind, who, at) VALUES (?, ?, ?, ?)", g.item_id, g.who_kind, g.who, now()); };
  const unrevoke = (id, kind, name) => db.run("DELETE FROM revoked WHERE item_id = ? AND who_kind = ? AND who = ?", id, kind, name);
  const isRevoked = (r, reader) => Boolean(db.get("SELECT 1 FROM revoked WHERE item_id = ? AND ((who_kind = 'person' AND who = ?) OR (who_kind = 'role' AND who = ?) OR who_kind = 'everyone')", r.id, reader.id, reader.role)) && !P.rightOn(reader, r, grants(r.id));
  /**
   * Sending or scheduling lets the people it reaches open the report: view only, never lowering what they have.
   * The caller has already checked the sender's rights (mustReceive). explicit: a person just asked for it, as opposed to a schedule running.
   */
  function giveAccess(p, r, readers, by, { explicit = true, dry = false } = {}) {
    return db.tx(() => {
      const fresh = [], out = [];
      for (const to of readers) {
        if (to.id === p.id || to.outside) continue;
        let right = P.rightOn(to, r, grants(r.id)), isNew = false;
        if (!right && !dry) {
          if (isRevoked(r, to)) {
            if (!explicit) continue;
            if (r.owner !== p.id) throw new Refusal(403, "ACCESS_TAKEN_BACK", `The owner took back access for ${to.label}. Ask them to share it again.`);
          }
          unrevoke(r.id, "person", to.id);
          db.insert("shares", { id: newId("s"), item_id: r.id, channel: "app", who_kind: "person", who: to.id, right: "view", by: p.id, at: now(), note: `Given by ${by === "email" ? "sending an email" : "a schedule"}` });
          right = "view"; isNew = true; fresh.push({ person: to.id });
        }
        if (right) out.push({ id: grants(r.id).find((g) => g.who_kind === "person" && g.who === to.id)?.id ?? null, person: to.id, label: to.label, right, isNew });
      }
      if (fresh.length) audit(p, "report.grant", { item: r, with: fresh, right: "view", because: by });
      return out;
    });
  }
  function putGrant(p, r, g, note, { keepHigher = false, toPartners = false } = {}) {
    const old = db.get("SELECT id, right FROM shares WHERE item_id = ? AND channel = 'app' AND who_kind = ? AND who = ?", r.id, g.who_kind, g.who);
    if (!old && g.who_kind === "person" && !knows(p, P.person(g.who))) { P.mustKnowPeople(p); throw P.nobodyCalled(g.who); }
    P.mustGrant(p, r, g);
    unrevoke(r.id, g.who_kind, g.who);
    if (old && keepHigher && old.right === "edit") return { id: old.id, isNew: false }; // sharing again never takes anything away
    if (old) { db.run("UPDATE shares SET right = ? WHERE id = ?", g.right, old.id); return { id: old.id, isNew: false }; }
    const id = newId("s");
    db.insert("shares", { id, item_id: r.id, channel: "app", who_kind: g.who_kind, who: g.who, right: g.right, by: p.id, at: now(), note: note ?? null });
    notify(p, r, g, note, toPartners);
    return { id, isNew: true };
  }
  function share(p, r, withList, right, note, toPartners = false, typedOk) {
    if (!Array.isArray(withList) || !withList.length || withList.length > 50) throw new Refusal(422, "WHO", "Say who to share with.");
    note = P.mustBeClearNote(text(note, 500, "The note"), toPartners);
    return db.tx(() => {
      P.mustOwn(p, r, grants(r.id));
      if (r.kind === "report") W.mustHaveAsked(p, withList.map((w) => parseGrant(p, w, w.right ?? right)).flatMap((g) => inGrant(g, r.tenant)), specOf(r), { message: note, ok: typedOk });
      const made = withList.map((w) => { const g = parseGrant(p, w, w.right ?? right), x = putGrant(p, r, g, note, { keepHigher: true, toPartners }); if (!x.isNew) notify(p, r, g, note, toPartners); return x; }); // shared again: they get the present version
      audit(p, `${r.kind}.share`, { item: r, with: withList, channel: "app" });
      return made;
    });
  }
  function setAccess(p, kind, id, { level, with: list = [], right, typedOk }) {
    if (!["private", "shared", "everyone"].includes(level)) throw new Refusal(422, "LEVEL", "Access is private, shared or everyone.");
    if (!Array.isArray(list) || list.length > 50) throw new Refusal(422, "WHO", "Say who to share with, as a list of at most 50.");
    if (level === "shared" && !list.length) throw new Refusal(422, "WHO", "Say who to share with.");
    return db.tx(() => {
      const r = open(p, id, kind); P.mustOwn(p, r, grants(id));
      const want = level === "private" ? [] : list.filter((w) => !w.everyone).map((w) => parseGrant(p, w, w.right ?? right));
      if (level === "everyone") want.push(parseGrant(p, { everyone: true }, "view"));
      if (kind === "report") W.mustHaveAsked(p, want.filter((w) => !grants(id).some((g) => g.who_kind === w.who_kind && g.who === w.who)).flatMap((g) => inGrant(g, r.tenant)), specOf(r), { ok: typedOk });
      for (const g of grants(id)) if (!want.some((w) => w.who_kind === g.who_kind && w.who === g.who)) revoke(g);
      for (const g of want) putGrant(p, r, g);
      audit(p, `${kind}.access`, { item: r, level, with: list });
      return accessOf(id, undefined, p);
    });
  }
  function unshare(p, shareId) {
    db.tx(() => {
      const s = db.get("SELECT * FROM shares WHERE id = ?", String(shareId));
      if (!s) throw new Refusal(404, "NOT_FOUND", "This share does not exist.");
      const r = open(p, s.item_id); P.mustOwn(p, r, grants(r.id));
      if (s.channel !== "app") throw new Refusal(422, "ALREADY_SENT", "A message that was sent cannot be taken back.");
      revoke(s);
      audit(p, `${r.kind}.unshare`, { item: r, with: { [s.who_kind]: s.who } });
    });
  }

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

  // ---- metrics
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

  // ---- audit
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
  const seed = async (fn) => { seeding = true; try { return await fn(); } finally { seeding = false; } };
  return { knows, opened, titleFor, sentVersion, ownId, remember, seen, roleWord, giveAccess, isRevoked, syncOfficial, seed, audit, markChecked, list, open, view, create, save, versions, version, restore, copy, remove, share, setAccess, unshare, addOutside, submit, decide, proposeMetric, decideMetric, listMetrics, readAudit, history, grants, row, who, accessOf };
}
