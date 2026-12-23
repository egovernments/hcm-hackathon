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
    CREATE TABLE IF NOT EXISTS hcm_facts (reference TEXT PRIMARY KEY, detail TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS hcm_pairs (a TEXT NOT NULL, b TEXT NOT NULL, staff INTEGER NOT NULL, stores TEXT NOT NULL, store_count INTEGER NOT NULL, PRIMARY KEY (a, b));
    CREATE TABLE IF NOT EXISTS links (token TEXT PRIMARY KEY, subscriber_id TEXT NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS replies (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, district TEXT NOT NULL, who TEXT NOT NULL, by TEXT, reason TEXT NOT NULL, note TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, at INTEGER NOT NULL, answer TEXT, answered_by TEXT, answered_at INTEGER, UNIQUE (campaign_id, district, who));
    CREATE TABLE IF NOT EXISTS workers (id TEXT PRIMARY KEY, name TEXT NOT NULL, district TEXT NOT NULL, email TEXT);
    CREATE TABLE IF NOT EXISTS worker_campaigns (worker_id TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE, name TEXT NOT NULL, category TEXT NOT NULL, role TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, PRIMARY KEY (worker_id, name, start));
    CREATE TABLE IF NOT EXISTS work_kinds (type TEXT PRIMARY KEY, kind TEXT);
    CREATE TABLE IF NOT EXISTS worker_messages (campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, worker_id TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE, message TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, emailed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (campaign_id, worker_id));
    CREATE TABLE IF NOT EXISTS events (at INTEGER NOT NULL, type TEXT NOT NULL, org_id TEXT, detail TEXT NOT NULL DEFAULT '{}');
  `);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  // Databases made before the microplan link existed
  if (!all("PRAGMA table_info(campaigns)").some((c) => c.name === "microplan")) db.exec("ALTER TABLE campaigns ADD COLUMN microplan TEXT NOT NULL DEFAULT ''");
  // Map points came later. They are optional, and reading the districts again keeps them
  if (!all("PRAGMA table_info(districts)").some((c) => c.name === "lat")) db.exec("ALTER TABLE districts ADD COLUMN lat REAL; ALTER TABLE districts ADD COLUMN lng REAL");
  if (!all("PRAGMA table_info(workers)").some((c) => c.name === "email")) db.exec("ALTER TABLE workers ADD COLUMN email TEXT; ALTER TABLE worker_messages ADD COLUMN emailed INTEGER NOT NULL DEFAULT 0");
  const transaction = (fn) => {
    db.exec("BEGIN");
    try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
  };

  const store = {
    all, one, run, transaction, close: () => db.close(),
    log: (type, orgId = null, detail = {}) => run("INSERT INTO events VALUES (?,?,?,?)", Date.now(), type, orgId, JSON.stringify(detail)),

    districts: () => all("SELECT * FROM districts ORDER BY name"),
    saveDistricts: (list) => transaction(() => list.forEach((d) => run("INSERT INTO districts (code, name, state) VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET name=excluded.name, state=excluded.state", d.code, d.name, d.state || ""))),

    placeDistrict: (code, lat, lng) => run("UPDATE districts SET lat = ?, lng = ? WHERE code = ?", lat, lng, code),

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
    addedOn: () => new Map(all("SELECT id, created FROM campaigns").map((r) => [r.id, r.created])),
    orgName: (id) => one("SELECT name FROM orgs WHERE id = ?", id)?.name ?? null,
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
    /** What the owners of campaigns that now follow HCM had entered, by campaign id. */
    originals: () => new Map(all("SELECT campaign_id AS id, original FROM hcm_requests WHERE reference IS NOT NULL AND original IS NOT NULL").map((r) => [r.id, JSON.parse(r.original)])),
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

    /** What HCM's project service said last. A new reading replaces it. */
    saveFacts: ({ details, pairs }) => transaction(() => {
      db.exec("DELETE FROM hcm_facts; DELETE FROM hcm_pairs");
      details.forEach((d) => run("INSERT INTO hcm_facts VALUES (?,?,?)", d.reference, JSON.stringify(d.detail), Date.now()));
      pairs.forEach((p) => run("INSERT INTO hcm_pairs VALUES (?,?,?,?,?)", p.a, p.b, p.staff, JSON.stringify(p.stores), p.storeCount));
    }),
    facts: () => new Map(all("SELECT reference, detail FROM hcm_facts").map((r) => [r.reference, JSON.parse(r.detail)])),
    pairs: () => new Map(all("SELECT * FROM hcm_pairs").map((p) => [[p.a, p.b].sort().join("|"), { staff: p.staff, stores: JSON.parse(p.stores), storeCount: p.store_count }])),

    /** A link in an email that opens an organisation's plans without signing in. Only its hash is kept. */
    createLink: (subscriberId, days) => {
      const token = randomBytes(24).toString("base64url");
      run("DELETE FROM links WHERE expires < ?", Date.now());
      run("INSERT INTO links VALUES (?,?,?)", sha(token), subscriberId, Date.now() + days * 86400000);
      return token;
    },
    subscriberForLink: (token) => (token ? one("SELECT s.* FROM links l JOIN subscribers s ON s.id = l.subscriber_id WHERE l.token = ? AND l.expires > ? AND s.confirmed = 1", sha(token), Date.now()) || null : null),

    /** "These dates will not work here", from a district. It is about those dates, so it goes away when they change. */
    replies: (today) => {
      const campaigns = new Map(store.campaigns().map((c) => [c.id, c]));
      return all("SELECT * FROM replies ORDER BY at").flatMap(({ campaign_id: id, answered_by: answeredBy, answered_at: answeredAt, ...r }) => {
        const c = campaigns.get(id);
        return c && c.status !== "cancelled" && c.end >= today && c.start === r.start && c.end === r.end && c.districts.includes(r.district) ? [{ ...r, answeredBy, answeredAt, campaign: c }] : [];
      });
    },
    saveReply: ({ campaign, district, who, by = null, reason, note }) => {
      run("DELETE FROM replies WHERE campaign_id = ? AND district = ? AND who = ?", campaign.id, district, who);
      run("INSERT INTO replies (id, campaign_id, district, who, by, reason, note, start, end, at) VALUES (?,?,?,?,?,?,?,?,?,?)", randomUUID(), campaign.id, district, who, by, reason, note, campaign.start, campaign.end, Date.now());
    },
    dropReply: (id, who) => run("DELETE FROM replies WHERE id = ? AND who = ?", id, who),
    answerReply: (id, answer, by) => run("UPDATE replies SET answer = ?, answered_by = ?, answered_at = ? WHERE id = ?", answer, by, Date.now(), id),

    /** Each with the campaigns they were assigned to. Assigned does not mean that they took part. */
    workers: () => {
      const work = Map.groupBy(all("SELECT * FROM worker_campaigns"), (x) => x.worker_id);
      return all("SELECT * FROM workers ORDER BY name").map((w) => ({ ...w, work: (work.get(w.id) || []).map(({ worker_id, ...x }) => x) }));
    },
    hasWorkers: () => Boolean(one("SELECT 1 FROM workers LIMIT 1")),
    addWorkers: (list) => transaction(() => list.forEach((w) => {
      if (!run("INSERT INTO workers (id, name, district, email) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING", w.id, w.name, w.district, w.email ?? null).changes) return;
      w.work.forEach((x) => run("INSERT INTO worker_campaigns VALUES (?,?,?,?,?,?)", w.id, x.name, x.category, x.role, x.start, x.end));
    })),
    /** The kind of work the AI worked out for campaign types that are not on our list. `kind` is null when none fits, so that it is asked once. */
    workKinds: () => new Map(all("SELECT * FROM work_kinds WHERE kind IS NOT NULL").map((x) => [x.type, x.kind])),
    hasSuggestion: (type) => Boolean(one("SELECT 1 FROM work_kinds WHERE type = ?", type)),
    saveWorkKind: (type, kind) => run("INSERT OR REPLACE INTO work_kinds VALUES (?,?)", type, kind),
    /** Kept with the dates it was about, so a later change of dates shows who has old news. */
    saveMessage: (campaign, workerIds, message, by) => transaction(() => workerIds.forEach((id) => run("INSERT OR REPLACE INTO worker_messages (campaign_id, worker_id, message, start, end, by, at) VALUES (?,?,?,?,?,?,?)", campaign.id, id, message, campaign.start, campaign.end, by, Date.now()))),
    markEmailed: (campaignId, workerId) => run("UPDATE worker_messages SET emailed = 1 WHERE campaign_id = ? AND worker_id = ?", campaignId, workerId),
    messages: () => Map.groupBy(all("SELECT campaign_id, worker_id AS worker, start, end, at, emailed FROM worker_messages"), (m) => m.campaign_id),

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
