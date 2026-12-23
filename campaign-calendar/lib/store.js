import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { findOverlaps } from "./overlaps.js";
import { readRound } from "./rounds.js";

const sha = (v) => createHash("sha256").update(v).digest("hex");
const hashCode = (code, salt = randomBytes(16).toString("hex")) => `${salt}:${scryptSync(code, salt, 32).toString("hex")}`;
const codeMatches = (code, stored) => {
  const [salt, hash] = stored.split(":");
  return timingSafeEqual(scryptSync(code, salt, 32), Buffer.from(hash, "hex"));
};
const SESSION_MS = 7 * 86400000;

export const openStore = (path) => {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS districts (code TEXT PRIMARY KEY, name TEXT NOT NULL, state TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS orgs (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL, code TEXT);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), reference TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL,
      start TEXT NOT NULL, end TEXT NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, microplan TEXT NOT NULL DEFAULT '',
      UNIQUE (org_id, reference));
    CREATE TABLE IF NOT EXISTS campaign_districts (campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, district TEXT NOT NULL, PRIMARY KEY (campaign_id, district));
    CREATE TABLE IF NOT EXISTS overlaps (key TEXT PRIMARY KEY, start TEXT NOT NULL, type TEXT NOT NULL, first_seen INTEGER NOT NULL, decision TEXT, note TEXT, decided_by TEXT, decided_at INTEGER, resolved_at INTEGER, basis TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS subscribers (id TEXT PRIMARY KEY, email TEXT NOT NULL, district TEXT NOT NULL, token TEXT NOT NULL UNIQUE, confirmed INTEGER NOT NULL DEFAULT 0, UNIQUE (email, district));
    CREATE TABLE IF NOT EXISTS sent (subscriber_id TEXT NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE, item TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (subscriber_id, item));
    CREATE TABLE IF NOT EXISTS told (subscriber_id TEXT NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE, campaign_id TEXT NOT NULL, name TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, PRIMARY KEY (subscriber_id, campaign_id));
    CREATE TABLE IF NOT EXISTS rounds (id TEXT PRIMARY KEY, districts TEXT NOT NULL, shared TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, lead TEXT NOT NULL REFERENCES orgs(id), reply_by TEXT NOT NULL, note TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES orgs(id), created INTEGER NOT NULL, agreed_at INTEGER);
    CREATE TABLE IF NOT EXISTS round_members (round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, answer TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', answered_by TEXT, answered_at INTEGER, terms TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (round_id, campaign_id));
    CREATE TABLE IF NOT EXISTS hcm_requests (campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE, status TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', reference TEXT UNIQUE, original TEXT);
    CREATE TABLE IF NOT EXISTS events (at INTEGER NOT NULL, type TEXT NOT NULL, org_id TEXT, detail TEXT NOT NULL DEFAULT '{}');
  `);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  // Databases made before the microplan link existed
  if (!all("PRAGMA table_info(campaigns)").some((c) => c.name === "microplan")) db.exec("ALTER TABLE campaigns ADD COLUMN microplan TEXT NOT NULL DEFAULT ''");
  const transaction = (fn) => {
    db.exec("BEGIN");
    try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
  };

  const store = {
    all, one, run, transaction, close: () => db.close(),
    log: (type, orgId = null, detail = {}) => run("INSERT INTO events VALUES (?,?,?,?)", Date.now(), type, orgId, JSON.stringify(detail)),

    districts: () => all("SELECT * FROM districts ORDER BY name"),
    saveDistricts: (list) => transaction(() => list.forEach((d) => run("INSERT INTO districts VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET name=excluded.name, state=excluded.state", d.code, d.name, d.state || ""))),

    /** Returns the access code, which is stored only as a hash and cannot be shown again. */
    createOrg: (name, role = "partner") => {
      const id = randomUUID(), code = randomBytes(9).toString("base64url");
      run("INSERT INTO orgs VALUES (?,?,?,?)", id, name, role, hashCode(code));
      return { id, name, role, code };
    },
    /** An organisation no one can sign in to: it only owns campaigns read from HCM. */
    systemOrg: (name) => {
      run("INSERT INTO orgs VALUES (?,?,'system',NULL) ON CONFLICT(name) DO NOTHING", randomUUID(), name);
      return one("SELECT id, name, role FROM orgs WHERE name = ? AND role = 'system'", name);
    },
    signIn: (name, code) => {
      const org = one("SELECT * FROM orgs WHERE name = ?", name);
      if (!org?.code || !codeMatches(code, org.code)) return null;
      const token = randomBytes(32).toString("base64url");
      run("DELETE FROM sessions WHERE expires < ?", Date.now());
      run("INSERT INTO sessions VALUES (?,?,?)", sha(token), org.id, Date.now() + SESSION_MS);
      return { token, org: { id: org.id, name: org.name, role: org.role } };
    },
    orgForToken: (token) => (token ? one("SELECT o.id, o.name, o.role FROM sessions s JOIN orgs o ON o.id = s.org_id WHERE s.token = ? AND s.expires > ?", sha(token), Date.now()) || null : null),
    signOut: (token) => run("DELETE FROM sessions WHERE token = ?", sha(token)),

    /** Leaves out the microplan link, which is not public. Ask for it with microplans(). */
    campaigns: () => {
      const byCampaign = Map.groupBy(all("SELECT * FROM campaign_districts ORDER BY district"), (r) => r.campaign_id);
      return all("SELECT c.id, c.name, c.category, c.start, c.end, c.status, c.source, c.reference, c.updated, c.org_id AS orgId, o.name AS org, h.reference AS inHcm FROM campaigns c JOIN orgs o ON o.id = c.org_id LEFT JOIN hcm_requests h ON h.campaign_id = c.id ORDER BY c.start, c.name")
        .map((c) => ({ ...c, districts: (byCampaign.get(c.id) || []).map((r) => r.district) }));
    },
    microplans: () => new Map(all("SELECT id, microplan FROM campaigns WHERE microplan <> ''").map((r) => [r.id, r.microplan])),

    /**
     * Partner campaigns and HCM drafts, by campaign id:
     *   asked     its owner asked for a draft, and a coordinator has not answered
     *   declined  a coordinator said no, with a reason
     *   created   the draft exists, `reference` is its number, and our record follows HCM
     *   returned  the draft was removed in HCM, so the record is the owner's again
     */
    hcmRequests: () => new Map(all("SELECT campaign_id, status, at, by, reason, reference FROM hcm_requests").map((r) => [r.campaign_id, r])),
    setHcmRequest: (id, status, by, reason = "") => run(`INSERT INTO hcm_requests (campaign_id, status, at, by, reason) VALUES (?,?,?,?,?) ON CONFLICT(campaign_id) DO UPDATE SET
      status = excluded.status, at = excluded.at, by = excluded.by, reason = excluded.reason, reference = NULL, original = NULL`, id, status, Date.now(), by, reason),
    dropHcmRequest: (id) => run("DELETE FROM hcm_requests WHERE campaign_id = ? AND reference IS NULL", id),
    linkedToHcm: () => all("SELECT campaign_id AS id, reference FROM hcm_requests WHERE reference IS NOT NULL"),
    /** From now on the record follows HCM. What the owner entered is kept, in case the draft is removed. */
    joinHcm: (id, reference, by) => transaction(() => {
      const original = JSON.stringify(store.campaigns().find((c) => c.id === id));
      // HCM may have been read between creating the draft and this moment: one campaign, not two
      const copy = one("SELECT c.id FROM campaigns c JOIN orgs o ON o.id = c.org_id WHERE o.role = 'system' AND c.reference = ?", reference);
      if (copy) {
        run("DELETE FROM campaigns WHERE id = ?", copy.id);
        run("DELETE FROM overlaps WHERE instr('|' || key || '|', '|' || ? || '|') > 0", copy.id);
      }
      store.setHcmRequest(id, "created", by);
      run("UPDATE hcm_requests SET reference = ?, original = ? WHERE campaign_id = ?", reference, original, id);
      run("UPDATE campaigns SET status = 'planned', updated = ? WHERE id = ?", Date.now(), id);
    }),
    followHcm: (id, { name, category, start, end, status, districts }) => {
      const { org_id: orgId, source, reference } = one("SELECT org_id, source, reference FROM campaigns WHERE id = ?", id);
      return store.saveCampaign(orgId, { name, category, start, end, status, districts, source, reference, fromHcm: true }, id).result;
    },
    /** A removed draft gives the owner's entry back. A campaign HCM had already started is cancelled. */
    leaveHcm: (id) => {
      const { original } = one("SELECT original FROM hcm_requests WHERE campaign_id = ?", id);
      const now = one("SELECT status FROM campaigns WHERE id = ?", id);
      store.setHcmRequest(id, "returned", "HCM");
      if (now.status === "planned") store.saveCampaign(JSON.parse(original).orgId, JSON.parse(original), id);
      else run("UPDATE campaigns SET status = 'cancelled', updated = ? WHERE id = ?", Date.now(), id);
    },

    /** Joint rounds as they stand today, given what each campaign says now. */
    rounds: (today) => {
      const campaigns = new Map(store.campaigns().map((c) => [c.id, c]));
      const names = new Map(store.districts().map((d) => [d.code, d.name]));
      const members = Map.groupBy(all("SELECT * FROM round_members ORDER BY rowid"), (r) => r.round_id);
      return all("SELECT r.*, o.name AS created_by_name FROM rounds r JOIN orgs o ON o.id = r.created_by ORDER BY r.created, r.rowid").map((r) => readRound({
        id: r.id, districts: JSON.parse(r.districts), shared: JSON.parse(r.shared), start: r.start, end: r.end, lead: r.lead, replyBy: r.reply_by, note: r.note, createdBy: r.created_by, createdByName: r.created_by_name, agreedAt: r.agreed_at,
        members: (members.get(r.id) || []).map((m) => ({ campaignId: m.campaign_id, answer: m.answer, reason: m.reason, by: m.answered_by, at: m.answered_at, terms: JSON.parse(m.terms) })),
      }, campaigns, today, (d) => names.get(d) || d));
    },
    addRound: (r) => {
      const id = randomUUID();
      run("INSERT INTO rounds VALUES (?,?,?,?,?,?,?,?,?,?,NULL)", id, JSON.stringify(r.districts), JSON.stringify(r.shared), r.start, r.end, r.lead, r.replyBy, r.note, r.createdBy, Date.now());
      return id;
    },
    /** One side's answer. Also used to invite: a new member starts as "waiting". */
    answerRound: (roundId, campaignId, { answer, reason = "", by = null, terms = {} }) => run(`INSERT INTO round_members VALUES (?,?,?,?,?,?,?) ON CONFLICT(round_id, campaign_id) DO UPDATE SET
      answer = excluded.answer, reason = excluded.reason, answered_by = excluded.answered_by, answered_at = excluded.answered_at, terms = excluded.terms`, roundId, campaignId, answer, reason, by, Date.now(), JSON.stringify(terms)),

    /** The owner says the plan still holds, without changing it. */
    confirmCampaign: (orgId, id) => run("UPDATE campaigns SET updated = ? WHERE id = ? AND org_id = ?", Date.now(), id, orgId).changes === 1,
    addCampaign: (orgId, c) => store.saveCampaign(orgId, c, null, true),
    /** Creates or updates by (organisation, reference), so importing the same file twice is safe. */
    saveCampaign: (orgId, c, id = null, isNew = false) => {
      const reference = c.reference || (id ? one("SELECT reference FROM campaigns WHERE id = ?", id)?.reference : null) || randomUUID();
      const old = isNew ? null : id ? one("SELECT * FROM campaigns WHERE id = ? AND org_id = ?", id, orgId) : one("SELECT * FROM campaigns WHERE org_id = ? AND reference = ?", orgId, reference);
      const now = Date.now();
      if (!old) {
        const newId = randomUUID();
        run("INSERT INTO campaigns (id, org_id, reference, name, category, start, end, status, source, created, updated, microplan) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", newId, orgId, reference, c.name, c.category, c.start, c.end, c.status, c.source, now, now, c.microplan ?? "");
        c.districts.forEach((d) => run("INSERT INTO campaign_districts VALUES (?,?)", newId, d));
        return { id: newId, result: "created" };
      }
      // Importing an older file must not undo what HCM says now
      if (!c.fromHcm && one("SELECT 1 FROM hcm_requests WHERE campaign_id = ? AND reference IS NOT NULL", old.id)) return { id: old.id, result: "unchanged" };
      const before = all("SELECT district FROM campaign_districts WHERE campaign_id = ? ORDER BY district", old.id).map((r) => r.district).join();
      const microplan = c.microplan ?? old.microplan;
      const same = microplan === old.microplan && ["name", "category", "start", "end", "status", "source"].every((k) => old[k] === c[k]) && old.reference === reference && before === [...c.districts].sort().join();
      if (same) return { id: old.id, result: "unchanged" };
      run("UPDATE campaigns SET name=?, category=?, start=?, end=?, status=?, source=?, reference=?, updated=?, microplan=? WHERE id=?", c.name, c.category, c.start, c.end, c.status, c.source, reference, now, microplan, old.id);
      run("DELETE FROM campaign_districts WHERE campaign_id = ?", old.id);
      c.districts.forEach((d) => run("INSERT INTO campaign_districts VALUES (?,?)", old.id, d));
      return { id: old.id, result: "updated" };
    },

    /**
     * Current overlaps with the decision made on each. Also records when each was first flagged, and
     * when it went away because a campaign was moved or cancelled.
     */
    overlaps: (windowDays) => {
      const list = findOverlaps(store.campaigns(), windowDays);
      const read = () => new Map(all("SELECT * FROM overlaps").map((r) => [r.key, r]));
      const before = read();
      const current = new Set(list.map((o) => o.key));
      const save = db.prepare(`INSERT INTO overlaps (key, start, type, first_seen, basis) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET
        start = excluded.start, type = excluded.type, basis = excluded.basis, resolved_at = NULL, decision = nullif(decision, 'dismissed')`);
      transaction(() => {
        list.forEach((o) => {
          // "No action needed" was about these dates and places. If they change, people need to look again.
          const basis = [o.a.start, o.a.end, o.b.start, o.b.end, o.type, ...o.districts].join();
          const old = before.get(o.key);
          if (!old || old.basis !== basis || old.resolved_at) save.run(o.key, o.start, o.type, Date.now(), basis);
        });
        before.forEach((r) => { if (!r.resolved_at && !current.has(r.key)) run("UPDATE overlaps SET resolved_at = ? WHERE key = ?", Date.now(), r.key); });
      });
      const saved = read();
      return list.map((o) => { const r = saved.get(o.key); return { ...o, decision: r.decision, note: r.note, decidedBy: r.decided_by, decidedAt: r.decided_at }; });
    },
  };
  store.systemOrg("HCM"); // takes the name before anyone can join with it
  return store;
};
