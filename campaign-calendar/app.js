import http from "node:http";
import { readFileSync } from "node:fs";
import { CATEGORIES } from "./lib/categories.js";
import { COLUMNS, STATUSES, districtFinder, readCampaignCsv, validateCampaign } from "./lib/csv.js";
import { addDays, dayInZone, daysBetween, isDay } from "./lib/dates.js";
import { buildIcs } from "./lib/ics.js";
import { findOverlaps, overlapsWith, suggestClearDates } from "./lib/overlaps.js";

const FILES = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/layout.js": ["layout.js", "text/javascript"], "/style.css": ["style.css", "text/css"], "/icon.svg": ["icon.svg", "image/svg+xml"] };
const MAX_BODY = 1024 * 1024;
const FRESH_DAYS = 14;
const MAX_CAMPAIGNS = 300; // for each organisation, so one cannot slow the calendar for everyone
const HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
};

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const html = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const readBody = async (req) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "The file is larger than 1 MB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** Slows down guessing and mail flooding. In memory, so it is per server process. */
const createLimiter = (limit, windowMs) => {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (hits.size > 5000) hits.clear();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
    hits.set(key, [...recent, now]);
  };
};

export const createApp = ({ store, notifier, config, sync = null, syncState = {}, now = () => Date.now() }) => {
  const today = () => dayInZone(now(), config.timeZone);
  const limitSignIn = createLimiter(10, 600000), limitMail = createLimiter(5, 600000), limitJoin = createLimiter(5, 600000);
  const alertSoon = () => notifier.run().catch((e) => console.error("Alerts failed:", e.message));
  const changed = () => { store.overlaps(config.windowDays); alertSoon(); };
  const districtName = (code) => store.one("SELECT name FROM districts WHERE code = ?", code)?.name || code;
  const requireOrg = (org) => { if (!org) throw new HttpError(401, "Sign in first"); return org; };
  const districtExists = (code) => Boolean(store.one("SELECT 1 FROM districts WHERE code = ?", code));
  const openOverlap = (o) => ({ key: o.key, type: o.type, reason: o.reason, gap: o.gap, start: o.start, end: o.end, districts: o.districts, a: o.a.id, b: o.b.id, decision: o.decision, note: o.note, decidedBy: o.decidedBy });

  const metrics = () => {
    store.overlaps(config.windowDays); // flags anything new first, for example after seeding
    const campaigns = store.campaigns().filter((c) => c.status !== "cancelled");
    const partner = campaigns.filter((c) => c.source !== "HCM");
    const flagged = store.all("SELECT * FROM overlaps");
    // Acted on: someone recorded a decision, or a campaign was moved or cancelled, before the second one began
    const acted = flagged.filter((r) => [r.decided_at, r.resolved_at].some((t) => t && dayInZone(t, config.timeZone) < r.start));
    const count = (type) => store.one("SELECT count(*) n FROM events WHERE type = ?", type).n;
    const share = (n, d) => (d ? Math.round((100 * n) / d) : 0);
    return {
      partnersActive: new Set(partner.map((c) => c.orgId)).size, campaigns: campaigns.length,
      outsideHcmPercent: share(partner.length, campaigns.length),
      freshPercent: share(partner.filter((c) => now() - c.updated < FRESH_DAYS * 86400000).length, partner.length), freshDays: FRESH_DAYS,
      overlapsFlagged: flagged.length, overlapsActedBeforeStart: acted.length,
      emailSubscribers: store.one("SELECT count(*) n FROM subscribers WHERE confirmed = 1").n, alertsSent: count("alert_sent"), icsDownloads: count("ics_fetched"), imports: count("import_saved"),
    };
  };

  const checkRoom = (org) => {
    if (store.one("SELECT count(*) n FROM campaigns WHERE org_id = ?", org.id).n > MAX_CAMPAIGNS) throw new HttpError(400, `An organisation can have at most ${MAX_CAMPAIGNS} campaigns`);
  };

  const saveOne = (org, input, id = null) => {
    if (id) {
      const existing = store.one("SELECT org_id FROM campaigns WHERE id = ?", id);
      if (!existing) throw new HttpError(404, "Campaign not found");
      if (existing.org_id !== org.id) throw new HttpError(403, "Only the organisation that owns a campaign can change it");
    }
    const { errors, value } = validateCampaign(input, districtFinder(store.districts()));
    if (errors) throw new HttpError(400, errors.join(". "), { errors });
    let saved;
    try { saved = store.transaction(() => { const r = id ? store.saveCampaign(org.id, value, id) : store.addCampaign(org.id, value); checkRoom(org); return r; }); } catch (e) {
      if (/UNIQUE/.test(e.message)) throw new HttpError(409, "Another of your campaigns already uses this reference");
      throw e;
    }
    store.log(`campaign_${saved.result}`, org.id, { source: value.source });
    changed();
    return saved;
  };

  const routes = {
    "GET /api/bootstrap": ({ org }) => ({
      org, today: today(), windowDays: config.windowDays, categories: CATEGORIES, statuses: STATUSES, districts: store.districts(),
      emailEnabled: notifier.enabled, publicUrl: config.publicUrl, hcm: { live: Boolean(sync), lastSync: syncState.at || null, error: syncState.error || null },
    }),
    "GET /api/campaigns": () => ({ campaigns: store.campaigns() }),
    "GET /api/overlaps": ({ query }) => {
      const asked = query.get("window");
      const days = asked === null ? config.windowDays : Number(asked);
      if (!Number.isInteger(days) || days < 0 || days > 60) throw new HttpError(400, "window must be 0 to 60 days");
      const saved = new Map(store.all("SELECT * FROM overlaps").map((r) => [r.key, r]));
      return { windowDays: days, overlaps: findOverlaps(store.campaigns(), days).map((o) => { const s = saved.get(o.key); return openOverlap({ ...o, decision: s?.decision ?? null, note: s?.note ?? null, decidedBy: s?.decided_by ?? null }); }) };
    },
    "GET /api/metrics": () => metrics(),
    "GET /api/template.csv": () => ({ raw: `${COLUMNS.join(",")}\r\nVITA-01,Vitamin A round 1,Vitamin A,${(store.districts().slice(0, 2).map((d) => d.name).join(";") || "District A;District B").replace(/"/g, "")},${addDays(today(), 30)},${addDays(today(), 34)},planned,DHIS2\r\n`, type: "text/csv", name: "campaigns-template.csv" }),

    "POST /api/check": ({ body }) => {
      const { start, end, category = "Other", id = null } = body;
      const districts = (Array.isArray(body.districts) ? body.districts : []).filter((d) => districtExists(d));
      if (!isDay(start) || !isDay(end) || end < start || daysBetween(start, end) > 730 || !districts.length) return { overlaps: [], suggestion: null };
      const campaigns = store.campaigns();
      const draft = { id, category: String(category), start, end, districts };
      const overlaps = overlapsWith(draft, campaigns, config.windowDays).map(({ other, type, reason, districts }) => ({ type, reason, districts, other: { name: other.name, org: other.org, start: other.start, end: other.end } }));
      return { overlaps, suggestion: overlaps.length ? suggestClearDates(draft, campaigns, config.windowDays, addDays(today(), 1)) : null };
    },

    "POST /api/join": ({ body, ip }) => {
      limitJoin(ip);
      const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
      if (name.length < 2) throw new HttpError(400, "Enter your organisation's name");
      if (store.one("SELECT 1 FROM orgs WHERE name = ?", name)) throw new HttpError(409, "This organisation has already joined. Sign in with its access code.");
      const org = store.createOrg(name);
      store.log("org_joined", org.id);
      return { code: org.code, ...signIn(name, org.code) };
    },
    "POST /api/login": ({ body, ip }) => { limitSignIn(ip); return signIn(String(body.name ?? "").trim(), String(body.code ?? "").trim()); },
    "POST /api/logout": ({ token }) => { if (token) store.signOut(token); return { cookie: "" }; },

    "POST /api/campaigns": ({ org, body }) => saveOne(requireOrg(org), body),
    "POST /api/import": ({ org, body }) => {
      requireOrg(org);
      const parsed = readCampaignCsv(String(body.csv ?? ""), districtFinder(store.districts()));
      if (parsed.fatal) throw new HttpError(400, parsed.fatal);
      const good = parsed.rows.filter((r) => r.value);
      const report = { total: parsed.rows.length, valid: good.length, errors: parsed.rows.filter((r) => r.errors).map(({ line, name, errors }) => ({ line, name, errors })) };
      if (!body.save) return report;
      const counts = { created: 0, updated: 0, unchanged: 0 };
      store.transaction(() => { good.forEach((r) => counts[store.saveCampaign(org.id, r.value).result]++); checkRoom(org); });
      store.log("import_saved", org.id, { ...counts, errors: report.errors.length });
      changed();
      return { ...report, ...counts };
    },
    "POST /api/overlaps/decision": ({ org, body }) => {
      requireOrg(org);
      if (!["clash", "combine", "dismissed"].includes(body.decision)) throw new HttpError(400, "Unknown decision");
      const overlap = store.overlaps(config.windowDays).find((o) => o.key === body.key);
      if (!overlap) throw new HttpError(404, "These campaigns no longer overlap");
      if (org.role !== "coordinator" && ![overlap.a.orgId, overlap.b.orgId].includes(org.id)) throw new HttpError(403, "Only the two organisations or a coordinator can decide this");
      store.run("UPDATE overlaps SET decision = ?, note = ?, decided_by = ?, decided_at = ? WHERE key = ?", body.decision, String(body.note ?? "").trim().slice(0, 300), org.name, now(), overlap.key);
      store.log("overlap_decided", org.id, { decision: body.decision });
      return { ok: true };
    },
    "POST /api/subscriptions": async ({ body, ip }) => {
      if (!notifier.enabled) throw new HttpError(503, "Email is not set up on this server. Use the calendar feed instead.");
      limitMail(ip);
      const email = String(body.email ?? "").trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) throw new HttpError(400, "Enter a valid email address");
      if (!districtExists(body.district)) throw new HttpError(400, "Choose a district");
      limitMail(email);
      try { await notifier.subscribe(email, body.district); } catch (e) { console.error("Confirmation email failed:", e.code || e.message); throw new HttpError(502, "The confirmation email could not be sent. Try again later."); }
      return { ok: true };
    },
    "POST /api/sync": async ({ org }) => {
      requireOrg(org);
      if (!sync) throw new HttpError(409, "This server is not connected to HCM");
      const counts = await sync();
      if (!counts) throw new HttpError(502, "HCM could not be read. The last good copy is still shown.");
      return counts;
    },
  };

  const signIn = (name, code) => {
    const result = store.signIn(name, code);
    if (!result) throw new HttpError(401, "The organisation name or access code is not right");
    return { org: result.org, cookie: result.token };
  };

  const calendarFeed = (query) => {
    const district = query.get("district"), category = query.get("category");
    if (district && !districtExists(district)) throw new HttpError(404, "Unknown district");
    const wanted = (c) => (!district || c.districts.includes(district)) && (!category || c.category === category);
    store.log("ics_fetched", null, { district: Boolean(district) });
    return {
      raw: buildIcs({
        title: district ? `Campaigns in ${districtName(district)}` : "Health campaigns", districtName, campaigns: store.campaigns().filter(wanted),
        // Overlaps only in a district feed: across every district they would bury the campaigns
        overlaps: district ? store.overlaps(config.windowDays).filter((o) => o.districts.includes(district) && o.decision !== "dismissed" && (wanted(o.a) || wanted(o.b))) : [],
      }),
      type: "text/calendar", name: "campaigns.ics",
    };
  };

  /** Links in emails open a page with a button, because mail scanners follow links on their own. */
  const subscriptionPage = (method, token, action) => {
    const s = token && store.one("SELECT * FROM subscribers WHERE token = ?", token);
    const page = (title, inner) => ({ raw: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="stylesheet" href="/style.css"><main class="narrow"><h1>${title}</h1>${inner}<p><a href="/">Open the campaign calendar</a></p></main></html>`, type: "text/html" });
    if (!s) return { ...page("Link not found", "<p>This link has expired or was already used.</p>"), status: 404 };
    const place = html(districtName(s.district));
    if (method === "GET") return page(s.confirmed ? "Stop alerts" : "Confirm alerts", `<p>Campaign alerts for ${place}.</p><form method="post" action="/subscription?token=${encodeURIComponent(token)}&amp;action=${s.confirmed ? "stop" : "confirm"}"><button class="primary">${s.confirmed ? "Stop these emails" : "Send me alerts"}</button></form>`);
    if (action === "stop") { store.run("DELETE FROM subscribers WHERE id = ?", s.id); return page("Alerts stopped", `<p>You will get no more emails about ${place}.</p>`); }
    if (!s.confirmed) { // repeating the request, for example by refreshing, changes nothing
      store.run("UPDATE subscribers SET confirmed = 1 WHERE id = ?", s.id);
      store.log("subscription_confirmed");
    }
    alertSoon();
    return page("Alerts are on", `<p>You will hear about overlaps and upcoming campaigns in ${place}.</p>`);
  };

  return http.createServer(async (req, res) => {
    const reply = (status, body, type = "application/json", headers = {}) => {
      res.writeHead(status, { ...HEADERS, "content-type": `${type}; charset=utf-8`, "cache-control": "no-store", ...headers });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    try {
      const url = new URL(req.url, "http://localhost");
      const method = req.method === "HEAD" ? "GET" : req.method;
      if (method === "GET" && FILES[url.pathname]) {
        const [file, type] = FILES[url.pathname];
        return reply(200, readFileSync(new URL(`./public/${file}`, import.meta.url)), type);
      }
      if (method === "GET" && url.pathname === "/health") return reply(200, '{"ok":true}');
      const token = /(?:^|;\s*)session=([\w-]+)/.exec(req.headers.cookie || "")?.[1];
      const context = { query: url.searchParams, token, org: store.orgForToken(token), ip: (config.trustProxy && req.headers["x-forwarded-for"]?.split(",").pop().trim()) || req.socket.remoteAddress };
      let result;
      if (method === "GET" && url.pathname === "/calendar.ics") result = calendarFeed(url.searchParams);
      else if (url.pathname === "/subscription" && ["GET", "POST"].includes(method)) result = subscriptionPage(method, url.searchParams.get("token"), url.searchParams.get("action"));
      else {
        const edit = method === "PUT" && /^\/api\/campaigns\/([\w-]+)$/.exec(url.pathname);
        const route = edit ? ({ org, body }) => saveOne(requireOrg(org), body, edit[1]) : routes[`${method} ${url.pathname}`];
        if (!route) throw new HttpError(404, "Not found");
        if (method !== "GET") {
          // A JSON content type cannot be sent by another site's form, and the cookie is SameSite=Strict
          if (!/^application\/json/.test(req.headers["content-type"] || "")) throw new HttpError(415, "Send JSON");
          try { context.body = JSON.parse((await readBody(req)) || "{}"); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, "The request is not valid JSON"); }
          if (!context.body || typeof context.body !== "object") throw new HttpError(400, "The request is not valid JSON");
        }
        result = await route(context);
      }
      if (result.raw !== undefined) return reply(result.status || 200, result.raw, result.type, result.name ? { "content-disposition": `attachment; filename="${result.name}"` } : {});
      const { cookie, ...body } = result;
      const headers = cookie === undefined ? {} : { "set-cookie": `session=${cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${cookie ? 604800 : 0}${config.publicUrl.startsWith("https:") ? "; Secure" : ""}` };
      return reply(200, JSON.stringify(body), "application/json", headers);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      return reply(e.status || 500, JSON.stringify({ message: e instanceof HttpError ? e.message : "Something went wrong", ...e.extra }));
    }
  });
};
