import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SETTLED_MS } from "./report.js";
import { findOverlaps } from "./overlaps.js";
import { readRound } from "./rounds.js";

const sha = (v) => createHash("sha256").update(v).digest("hex");
const hashCode = (code, salt = randomBytes(16).toString("hex")) => `${salt}:${scryptSync(code, salt, 32).toString("hex")}`;
const codeMatches = (code, stored) => {
  const [salt, hash] = stored.split(":");
  return timingSafeEqual(scryptSync(code, salt, 32), Buffer.from(hash, "hex"));
};
const NOBODY = hashCode("nobody"); // compared when an account does not exist, so that the answer takes as long
const SESSION_MS = 7 * 86400000, RESET_MS = 3600000;
/** What a coordinator asked to change. */
export const planBasis = (c) => [c.start, c.end, c.category, ...[...c.districts].sort()].join("|");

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
    CREATE TABLE IF NOT EXISTS hcm_facts (reference TEXT PRIMARY KEY, detail TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS hcm_pairs (a TEXT NOT NULL, b TEXT NOT NULL, staff INTEGER NOT NULL, stores TEXT NOT NULL, store_count INTEGER NOT NULL, PRIMARY KEY (a, b));
    CREATE TABLE IF NOT EXISTS links (token TEXT PRIMARY KEY, subscriber_id TEXT NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS replies (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, district TEXT NOT NULL, who TEXT NOT NULL, by TEXT, reason TEXT NOT NULL, note TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, at INTEGER NOT NULL, answer TEXT, answered_by TEXT, answered_at INTEGER, UNIQUE (campaign_id, district, who));
    CREATE TABLE IF NOT EXISTS workers (id TEXT PRIMARY KEY, name TEXT NOT NULL, district TEXT NOT NULL, email TEXT);
    CREATE TABLE IF NOT EXISTS worker_campaigns (worker_id TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE, name TEXT NOT NULL, category TEXT NOT NULL, role TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, PRIMARY KEY (worker_id, name, start));
    CREATE TABLE IF NOT EXISTS emergencies (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, districts TEXT NOT NULL, message TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, workers INTEGER NOT NULL DEFAULT 0, emailed INTEGER NOT NULL DEFAULT 0, ended INTEGER, until TEXT, changed INTEGER NOT NULL DEFAULT 0, reminded TEXT);
    CREATE TABLE IF NOT EXISTS emergency_told (emergency_id TEXT NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE, email TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (emergency_id, email));
    CREATE TABLE IF NOT EXISTS emergency_closed (emergency_id TEXT NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, PRIMARY KEY (emergency_id, org_id));
    CREATE TABLE IF NOT EXISTS work_kinds (type TEXT PRIMARY KEY, kind TEXT);
    CREATE TABLE IF NOT EXISTS worker_messages (campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, worker_id TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE, message TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, emailed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (campaign_id, worker_id));
    CREATE TABLE IF NOT EXISTS plan_answers (campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id) ON DELETE CASCADE, answer TEXT NOT NULL, reason TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, basis TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sheets (org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, url TEXT NOT NULL, known TEXT NOT NULL DEFAULT '[]', checked INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'ok', news_at INTEGER);
    CREATE TABLE IF NOT EXISTS past_results (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, category TEXT NOT NULL, district TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, target INTEGER NOT NULL, reached INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', sample INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS date_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, old_start TEXT NOT NULL, old_end TEXT NOT NULL, new_start TEXT NOT NULL, new_end TEXT NOT NULL, at INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS resets (token TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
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
  // Alerts first stayed until someone ended them. Those that are open get two weeks from now, so that none disappears unseen
  if (!all("PRAGMA table_info(emergencies)").some((c) => c.name === "until")) db.exec("ALTER TABLE emergencies ADD COLUMN until TEXT; ALTER TABLE emergencies ADD COLUMN changed INTEGER NOT NULL DEFAULT 0; ALTER TABLE emergencies ADD COLUMN reminded TEXT; UPDATE emergencies SET until = date('now', '+14 days')");
  // A merge is a round with a gap: how far apart its campaigns may move before they are separate again
  if (!all("PRAGMA table_info(rounds)").some((c) => c.name === "gap")) db.exec("ALTER TABLE rounds ADD COLUMN gap INTEGER; ALTER TABLE rounds ADD COLUMN split TEXT");
  // Accounts first had only a name and a code. The code is the password until the organisation chooses its own
  if (!all("PRAGMA table_info(orgs)").some((c) => c.name === "email")) db.exec("ALTER TABLE orgs ADD COLUMN email TEXT; ALTER TABLE orgs ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0");
  // A coordinator checked who is behind the name. Nobody was checked before this column existed
  if (!all("PRAGMA table_info(orgs)").some((c) => c.name === "verified")) db.exec("ALTER TABLE orgs ADD COLUMN verified INTEGER NOT NULL DEFAULT 0");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS orgs_email ON orgs(email) WHERE email IS NOT NULL");
  // Whoever set an alert address before this column was told that organisations with overlaps see it
  if (!all("PRAGMA table_info(sheets)").some((c) => c.name === "kind")) db.exec("ALTER TABLE sheets ADD COLUMN kind TEXT NOT NULL DEFAULT 'sheet'; ALTER TABLE sheets ADD COLUMN skipped TEXT NOT NULL DEFAULT '[]'; ALTER TABLE sheets ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0");
  if (!all("PRAGMA table_info(plan_answers)").some((c) => c.name === "reply")) db.exec("ALTER TABLE plan_answers ADD COLUMN reply TEXT; ALTER TABLE plan_answers ADD COLUMN replied_at INTEGER");
  if (!all("PRAGMA table_info(subscribers)").some((c) => c.name === "shared")) db.exec("ALTER TABLE subscribers ADD COLUMN shared INTEGER NOT NULL DEFAULT 1");
  if (!all("PRAGMA table_info(past_results)").some((c) => c.name === "cause")) db.exec("ALTER TABLE past_results ADD COLUMN cause TEXT NOT NULL DEFAULT ''; ALTER TABLE past_results ADD COLUMN campaign_id TEXT");
  // What others may learn from a result. `key` is random, because the id holds the campaign's own id. shared: 0 no, 1 without the name, 2 with it
  if (!all("PRAGMA table_info(past_results)").some((c) => c.name === "key")) db.exec("ALTER TABLE past_results ADD COLUMN key TEXT; ALTER TABLE past_results ADD COLUMN worked TEXT NOT NULL DEFAULT ''; ALTER TABLE past_results ADD COLUMN missed TEXT NOT NULL DEFAULT ''; ALTER TABLE past_results ADD COLUMN shared INTEGER NOT NULL DEFAULT 0; ALTER TABLE past_results ADD COLUMN covered_by TEXT; ALTER TABLE past_results ADD COLUMN closed INTEGER NOT NULL DEFAULT 0; UPDATE past_results SET key = lower(hex(randomblob(16)))");
  const transaction = (fn) => {
    db.exec("BEGIN");
    try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
  };

  const store = {
    all, one, run, transaction, close: () => db.close(),
    log: (type, orgId = null, detail = {}) => run("INSERT INTO events VALUES (?,?,?,?)", Date.now(), type, orgId, JSON.stringify(detail)),

    districts: () => all("SELECT * FROM districts ORDER BY name"),
    /** A district that comes without a name, only its code, keeps the name and state it had. */
    saveDistricts: (list) => transaction(() => list.forEach((d) => run("INSERT INTO districts (code, name, state) VALUES (?,?,?) ON CONFLICT(code) DO UPDATE SET state = CASE WHEN excluded.name = code THEN state ELSE excluded.state END, name = CASE WHEN excluded.name = code THEN name ELSE excluded.name END", d.code, d.name, d.state || ""))),

    placeDistrict: (code, lat, lng) => run("UPDATE districts SET lat = ?, lng = ? WHERE code = ?", lat, lng, code),

    /** Only a hash of the password is kept. Without one, a password is made up and returned as `code`, to be shown once. */
    createOrg: (name, role = "partner", { email = null, password = randomBytes(9).toString("base64url") } = {}) => {
      const id = randomUUID();
      run("INSERT INTO orgs (id, name, role, code, email) VALUES (?,?,?,?,?)", id, name, role, hashCode(password), email);
      return { id, name, role, code: password };
    },
    /** An organisation no one can sign in to: it only owns campaigns read from HCM. */
    systemOrg: (name) => {
      run("INSERT INTO orgs (id, name, role) VALUES (?,?,'system') ON CONFLICT(name) DO NOTHING", randomUUID(), name);
      return one("SELECT id, name, role FROM orgs WHERE name = ? AND role = 'system'", name);
    },
    /** By email or by the organisation's name. */
    signIn: (login, password) => {
      const org = one("SELECT * FROM orgs WHERE email = ?", login.toLowerCase()) || one("SELECT * FROM orgs WHERE name = ?", login);
      if (!codeMatches(password, org?.code || NOBODY) || !org?.code) return null;
      const token = randomBytes(32).toString("base64url");
      run("DELETE FROM sessions WHERE expires < ?", Date.now());
      run("INSERT INTO sessions (token, org_id, expires) VALUES (?,?,?)", sha(token), org.id, Date.now() + SESSION_MS);
      return { token, org: { id: org.id, name: org.name, role: org.role } };
    },
    passwordFits: (orgId, password) => { const org = one("SELECT code FROM orgs WHERE id = ?", orgId); return Boolean(org?.code) && codeMatches(password, org.code); },
    /** Ends every other sign-in, and any reset link still open. Without a password, one is made up and returned. */
    setPassword: (orgId, password = randomBytes(9).toString("base64url"), keep = "") => transaction(() => {
      run("UPDATE orgs SET code = ? WHERE id = ?", hashCode(password), orgId);
      run("DELETE FROM sessions WHERE org_id = ? AND token <> ?", orgId, sha(keep));
      run("DELETE FROM resets WHERE org_id = ?", orgId);
      return password;
    }),
    /** The address to sign in with. It is private: only its organisation and coordinators see it. */
    account: (orgId) => one("SELECT id, name, role, email, confirmed FROM orgs WHERE id = ?", orgId),
    accountByEmail: (email) => one("SELECT id, name, role, email, confirmed FROM orgs WHERE email = ?", email),
    setEmail: (orgId, email) => transaction(() => {
      run("DELETE FROM resets WHERE org_id = ?", orgId);
      run("UPDATE orgs SET email = ?, confirmed = EXISTS (SELECT 1 FROM subscribers WHERE email = ? AND district = ? AND confirmed = 1) WHERE id = ?", email, email, `org:${orgId}`, orgId);
    }),
    /** The owner opened a link sent there. Alerts that waited for this start, unless they already go to another address the owner chose. */
    confirmEmail: (orgId, email) => transaction(() => {
      const topic = `org:${orgId}`;
      if (!run("UPDATE orgs SET confirmed = 1 WHERE id = ? AND email = ?", orgId, email).changes) return;
      if (one("SELECT 1 FROM subscribers WHERE district = ? AND email <> ? AND confirmed = 1", topic, email)) run("DELETE FROM subscribers WHERE district = ? AND email = ?", topic, email);
      else run("UPDATE subscribers SET confirmed = 1 WHERE district = ? AND email = ?", topic, email);
    }),
    createReset: (orgId) => {
      const token = randomBytes(24).toString("base64url");
      run("DELETE FROM resets WHERE expires < ? OR org_id = ?", Date.now(), orgId);
      run("INSERT INTO resets VALUES (?,?,?)", sha(token), orgId, Date.now() + RESET_MS);
      return token;
    },
    orgForReset: (token) => (token ? one("SELECT o.id, o.name, o.email FROM resets r JOIN orgs o ON o.id = r.org_id WHERE r.token = ? AND r.expires > ?", sha(token), Date.now()) || null : null),
    partners: () => all("SELECT o.id, o.name, o.email, o.confirmed, o.verified, (SELECT count(*) FROM campaigns c WHERE c.org_id = o.id AND c.status <> 'cancelled') AS campaigns FROM orgs o WHERE o.role = 'partner' ORDER BY o.name"),
    orgForToken: (token) => (token ? one("SELECT o.id, o.name, o.role FROM sessions s JOIN orgs o ON o.id = s.org_id WHERE s.token = ? AND s.expires > ?", sha(token), Date.now()) || null : null),
    signOut: (token) => run("DELETE FROM sessions WHERE token = ?", sha(token)),

    /** Leaves out the microplan link, which is not public. Ask for it with microplans(). */
    campaigns: () => {
      const byCampaign = Map.groupBy(all("SELECT * FROM campaign_districts ORDER BY district"), (r) => r.campaign_id);
      return all("SELECT c.id, c.name, c.category, c.start, c.end, c.status, c.source, c.reference, c.updated, c.org_id AS orgId, o.name AS org FROM campaigns c JOIN orgs o ON o.id = c.org_id ORDER BY c.start, c.name")
        .map((c) => ({ ...c, districts: (byCampaign.get(c.id) || []).map((r) => r.district) }));
    },
    addedOn: () => new Map(all("SELECT id, created FROM campaigns").map((r) => [r.id, r.created])),
    orgName: (id) => one("SELECT name FROM orgs WHERE id = ?", id)?.name ?? null,
    microplans: () => new Map(all("SELECT id, microplan FROM campaigns WHERE microplan <> ''").map((r) => [r.id, r.microplan])),

    /** A coordinator's answer to a partner's plan. It is about those dates and places, so it lapses when they change. */
    /** Requests to change a campaign. Older calendars also hold "accepted" rows here, which no longer mean anything. */
    changeRequests: () => new Map(all("SELECT * FROM plan_answers WHERE answer = 'change'").map((r) => [r.campaign_id, r])),
    askChange: (c, reason, by) => run("INSERT OR REPLACE INTO plan_answers (campaign_id, answer, reason, by, at, basis) VALUES (?,'change',?,?,?,?)", c.id, reason, by, Date.now(), planBasis(c)),
    keepPlan: (id, reply) => run("UPDATE plan_answers SET reply = ?, replied_at = ? WHERE campaign_id = ?", reply, Date.now(), id),
    closeRequest: (id) => run("DELETE FROM plan_answers WHERE campaign_id = ?", id),

    /** An organisation's own sheet or online calendar, read once a day. The link opens it, so only its owner sees it. `skipped` holds events that are not campaigns, `waiting` counts new ones without an answer. */
    sheet: (orgId) => { const r = one("SELECT * FROM sheets WHERE org_id = ?", orgId); return r ? { ...r, known: JSON.parse(r.known), skipped: JSON.parse(r.skipped) } : null; },
    sheets: () => all("SELECT org_id FROM sheets").map((r) => store.sheet(r.org_id)),
    /** `news` is true when the owner should hear about it. */
    saveSheet: (orgId, { url, known, note, state, news, kind = "sheet", skipped = [], waiting = 0 }) => run(`INSERT INTO sheets (org_id, url, known, checked, note, state, news_at, kind, skipped, waiting) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(org_id) DO UPDATE SET
      url = excluded.url, known = excluded.known, checked = excluded.checked, note = excluded.note, state = excluded.state, news_at = coalesce(excluded.news_at, news_at), kind = excluded.kind, skipped = excluded.skipped, waiting = excluded.waiting`, orgId, url, JSON.stringify(known), Date.now(), note, state, news ? Date.now() : null, kind, JSON.stringify(skipped), waiting),
    /** Where an organisation's alerts go once it has confirmed an address, or null. With one, following a district needs no email to confirm. */
    alertEmail: (orgId) => one("SELECT email FROM subscribers WHERE district = ? AND confirmed = 1", `org:${orgId}`)?.email ?? one("SELECT email FROM orgs WHERE id = ? AND confirmed = 1", orgId)?.email ?? null,
    follows: (email) => (email ? all("SELECT district FROM subscribers WHERE email = ? AND confirmed = 1 AND district NOT LIKE 'org:%'", email).map((r) => r.district) : []),
    follow: (email, district) => run("INSERT INTO subscribers (id, email, district, token, confirmed) VALUES (?,?,?,?,1) ON CONFLICT (email, district) DO UPDATE SET confirmed = 1", randomUUID(), email, district, randomUUID()),
    unfollow: (email, district) => run("DELETE FROM subscribers WHERE email = ? AND district = ?", email, district),
    dropSheet: (orgId) => run("DELETE FROM sheets WHERE org_id = ?", orgId),

    /** Joint rounds as they stand today, given what each campaign says now. */
    rounds: (today) => {
      const campaigns = new Map(store.campaigns().map((c) => [c.id, c]));
      const names = new Map(store.districts().map((d) => [d.code, d.name]));
      const members = Map.groupBy(all("SELECT * FROM round_members ORDER BY rowid"), (r) => r.round_id);
      const read = all("SELECT r.*, o.name AS created_by_name FROM rounds r JOIN orgs o ON o.id = r.created_by ORDER BY r.created, r.rowid").map((r) => readRound({
        id: r.id, districts: JSON.parse(r.districts), shared: JSON.parse(r.shared), start: r.start, end: r.end, lead: r.lead, replyBy: r.reply_by, note: r.note, createdBy: r.created_by, createdByName: r.created_by_name, agreedAt: r.agreed_at, gap: r.gap, split: r.split,
        members: (members.get(r.id) || []).map((m) => ({ campaignId: m.campaign_id, answer: m.answer, reason: m.reason, by: m.answered_by, at: m.answered_at, terms: JSON.parse(m.terms) })),
      }, campaigns, today, (d) => names.get(d) || d));
      // Once separated they stay so, even if the dates come close again later
      read.forEach((r) => { if (r.split) run("UPDATE rounds SET split = ? WHERE id = ? AND split IS NULL", r.split, r.id); });
      return read;
    },
    addRound: (r) => {
      const id = randomUUID();
      run("INSERT INTO rounds (id, districts, shared, start, end, lead, reply_by, note, created_by, created, gap) VALUES (?,?,?,?,?,?,?,?,?,?,?)", id, JSON.stringify(r.districts), JSON.stringify(r.shared), r.start, r.end, r.lead, r.replyBy, r.note, r.createdBy, Date.now(), r.gap ?? null);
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

    /** What an organisation's earlier campaigns reached, one row for each district. Only that organisation and coordinators may see it. */
    pastResults: (orgId) => all("SELECT * FROM past_results WHERE org_id = ? ORDER BY end DESC, district", orgId),
    addPastResult: (orgId, id, r) => run("INSERT OR IGNORE INTO past_results (id, org_id, category, district, start, end, target, reached, note, sample, cause, campaign_id, key, worked, missed, shared, covered_by, closed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", id, orgId, r.category, r.district, r.start, r.end, r.target, r.reached, r.note || "", r.sample ? 1 : 0, r.cause || "", r.campaign || null, r.key || randomUUID(), r.worked || "", r.missed || "", r.shared || 0, r.coveredBy || null, r.closed ? 1 : 0),
    allResults: () => all("SELECT p.*, o.name AS org FROM past_results p JOIN orgs o ON o.id = p.org_id"),
    dropSampleResults: (orgId) => run("DELETE FROM past_results WHERE org_id = ? AND sample = 1", orgId),
    coverGap: (key, campaignId) => run("UPDATE past_results SET covered_by = ?, closed = 0 WHERE key = ?", campaignId, key),
    /** Replaces what was entered before for this campaign, and marks it as completed. */
    saveResults: (c, { rows, cause, note, worked, shared, covered }) => transaction(() => {
      // A correction keeps what others promised, as long as the missed places are the same
      const old = new Map(all("SELECT * FROM past_results WHERE campaign_id = ?", c.id).map((r) => [r.district, r])), kept = (r) => { const o = old.get(r.district); return o ? { key: o.key, ...(o.missed === r.missed ? { coveredBy: o.covered_by, closed: o.closed } : {}) } : {}; };
      // Places this campaign had promised to cover: reached, or open again for the next one
      all("SELECT id, key FROM past_results WHERE covered_by = ?", c.id).forEach((g) => (covered.includes(g.key) ? run("UPDATE past_results SET closed = 1 WHERE id = ?", g.id) : run("UPDATE past_results SET closed = 0, covered_by = NULL WHERE id = ?", g.id)));
      run("DELETE FROM past_results WHERE campaign_id = ?", c.id);
      rows.forEach((r) => store.addPastResult(c.orgId, `${c.id}:${r.district}`, { ...r, category: c.category, start: c.start, end: c.end, cause, note, worked, shared, campaign: c.id, ...kept(r) }));
      run("UPDATE campaigns SET status = 'completed', updated = ? WHERE id = ?", Date.now(), c.id);
    }),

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
    /** Emergency alerts that show on this day, newest first: nobody ended them, and their last day has not passed. */
    emergencies: (day) => all("SELECT * FROM emergencies WHERE ended IS NULL AND until >= ? ORDER BY at DESC", day).map((e) => ({ ...e, districts: JSON.parse(e.districts) })),
    addEmergency: ({ kind, title, districts, message, by, until }) => { const id = randomUUID(); run("INSERT INTO emergencies (id, kind, title, districts, message, by, at, until) VALUES (?,?,?,?,?,?,?,?)", id, kind, title, JSON.stringify(districts), message, by, Date.now(), until); return id; },
    changeEmergency: ({ id, districts, message, until }) => run("UPDATE emergencies SET districts = ?, message = ?, until = ?, changed = ? WHERE id = ? AND ended IS NULL", JSON.stringify(districts), message, until, Date.now(), id).changes > 0,
    countEmergency: (id, workers, emailed) => run("UPDATE emergencies SET workers = ?, emailed = ? WHERE id = ?", workers, emailed, id),
    endEmergency: (id) => run("UPDATE emergencies SET ended = ? WHERE id = ? AND ended IS NULL", Date.now(), id).changes > 0,
    remindedOfEmergency: (id, until) => run("UPDATE emergencies SET reminded = ? WHERE id = ?", until, id),
    /** Who got the alert by email, so that the same people hear when it is over. Forgotten once it has ended. */
    emergencyTold: (id) => all("SELECT email, name FROM emergency_told WHERE emergency_id = ?", id),
    tellEmergency: (id, people) => transaction(() => people.forEach((p) => run("INSERT OR IGNORE INTO emergency_told VALUES (?,?,?)", id, p.email.toLowerCase(), p.name || ""))),
    forgetEmergencies: (day) => run("DELETE FROM emergency_told WHERE emergency_id IN (SELECT id FROM emergencies WHERE ended IS NOT NULL OR until < ?)", day),
    /** An organisation closed the notice for itself. A change that matters opens it again. */
    closedEmergencies: (orgId) => new Set(all("SELECT emergency_id AS id FROM emergency_closed WHERE org_id = ?", orgId).map((r) => r.id)),
    closeEmergency: (id, orgId) => run("INSERT OR IGNORE INTO emergency_closed VALUES (?,?)", id, orgId),
    reopenEmergency: (id) => run("DELETE FROM emergency_closed WHERE emergency_id = ?", id),
    districtFollowers: () => all("SELECT email, district FROM subscribers WHERE confirmed = 1 AND district NOT LIKE 'org:%'"),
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
    setVerified: (orgId, on) => run("UPDATE orgs SET verified = ? WHERE id = ? AND role = 'partner'", on ? 1 : 0, orgId),
    dateChanges: () => Map.groupBy(all("SELECT * FROM date_changes ORDER BY id"), (r) => r.campaign_id),
    /** Keeps the dates a campaign had. Corrections within the hour are one change, and none at all if the dates come back. */
    noteMove: (old, c, reason = "") => {
      const last = one("SELECT * FROM date_changes WHERE campaign_id = ? ORDER BY id DESC LIMIT 1", old.id);
      if (last && last.at > Date.now() - SETTLED_MS) {
        if (last.old_start === c.start && last.old_end === c.end) run("DELETE FROM date_changes WHERE id = ?", last.id);
        else run("UPDATE date_changes SET new_start = ?, new_end = ?, reason = ? WHERE id = ?", c.start, c.end, reason || last.reason, last.id);
      } else run("INSERT INTO date_changes (campaign_id, old_start, old_end, new_start, new_end, at, reason) VALUES (?,?,?,?,?,?,?)", old.id, old.start, old.end, c.start, c.end, Date.now(), reason);
    },
    /** Partners whose name no coordinator has checked. */
    unverified: () => new Set(all("SELECT id FROM orgs WHERE role = 'partner' AND verified = 0").map((o) => o.id)),
    coordinators: () => all("SELECT name FROM orgs WHERE role = 'coordinator' ORDER BY name").map((o) => o.name),
    /** The owner says that its campaign has started, or has finished. */
    setStatus: (orgId, id, status) => run("UPDATE campaigns SET status = ?, updated = ? WHERE id = ? AND org_id = ? AND source <> 'HCM'", status, Date.now(), id, orgId).changes === 1,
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
      const before = all("SELECT district FROM campaign_districts WHERE campaign_id = ? ORDER BY district", old.id).map((r) => r.district).join();
      const microplan = c.microplan ?? old.microplan;
      const same = microplan === old.microplan && ["name", "category", "start", "end", "status", "source"].every((k) => old[k] === c[k]) && old.reference === reference && before === [...c.districts].sort().join();
      if (same) return { id: old.id, result: "unchanged" };
      run("UPDATE campaigns SET name=?, category=?, start=?, end=?, status=?, source=?, reference=?, updated=?, microplan=? WHERE id=?", c.name, c.category, c.start, c.end, c.status, c.source, reference, now, microplan, old.id);
      if ((old.start !== c.start || old.end !== c.end) && c.status !== "cancelled" && old.status !== "cancelled") store.noteMove(old, c, c.moveReason);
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
  // Partner campaigns could once be sent to HCM, and then followed it. They are their owner's again, as the owner entered them
  if (one("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hcm_requests'")) transaction(() => {
    all("SELECT campaign_id AS id, original FROM hcm_requests WHERE reference IS NOT NULL AND original IS NOT NULL").forEach((r) => { const c = JSON.parse(r.original); store.saveCampaign(c.orgId, c, r.id); });
    db.exec("DROP TABLE hcm_requests");
  });
  store.systemOrg("HCM"); // takes the name before anyone can join with it
  return store;
};
