// Everything under /mine/: what one signed-in person has not finished yet. Drafts, questions in Ask, which chat belongs to which report.
//   GET /mine/        { person, shared, values }   nobody signed in: person null and no values
//   PUT /mine/<key>   { value }                    null takes it away. The header x-mine-for names whose page is writing
//   PUT /mine/drafts/<id>   { value: { spec, saved }, rev }    one unfinished report of many (drafts.mjs); 409 CHANGED when another tab was there first
// It stays here and not in the browser, because on the address v1 shares with Superset a script there could read the browser's storage.
// One file for each person, named by a hash, open to this server only. Anybody else, the menu of demo people included, has nothing here.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { changed, moved } from "./drafts.mjs";

const DIR = process.env.MINE ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../state/mine");
/** Is this address shared with another program, such as Superset under /superset? Then nothing private stays in the browser. */
export const SHARED = process.env.SHARED_ORIGIN === "1";
const KEYS = new Set(["draft", "saved", "turns", "chat.talks", "chat.draft", "ss.waiting"]);
const ONE = 6e6, ALL = 12e6, KEEP = 90 * 864e5;
mkdirSync(DIR, { recursive: true, mode: 0o700 }); chmodSync(DIR, 0o700);

const send = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
export const idOf = (p) => `${p.tenant}:${p.sub}`;
const fileOf = (p) => { if (!p?.tenant || !p?.sub) throw new Error("no person"); return path.join(DIR, createHash("sha256").update(idOf(p)).digest("hex") + ".json"); };
/** The folder of the app before this one, when both run beside each other (MINE_OLD). Only read: its unfinished report and saved ones appear here too, and what is done here never reaches it. */
const BEFORE = process.env.MINE_OLD;
async function load(f) { const own = await one(f); if (!BEFORE) return own; const old = await one(path.join(BEFORE, path.basename(f))); return { ...own, ...(old.draft && { draft: old.draft }), ...(!own.saved && old.saved && { saved: old.saved }) }; }
async function one(f) { let t; try { t = await fs.readFile(f, "utf8"); } catch (e) { if (e.code === "ENOENT") return {}; throw e; } return JSON.parse(t); }
/** One unfinished report of this person: { id, spec }. Without an id the newest one. Throws when it can't be read: that is not the same as having none. */
export async function draftOf(person, id) { const all = moved(await load(fileOf(person))).drafts ?? {}, k = id || Object.keys(all).sort((a, b) => all[b].at.localeCompare(all[a].at))[0]; return k && Object.hasOwn(all, k) ? { id: k, spec: all[k].spec } : null; }

// One write at a time for each person, so two tabs can't undo each other's other things. The file is changed whole or not at all.
const turn = new Map();
function change(f, fn) {
  const go = (turn.get(f) ?? Promise.resolve()).then(async () => {
    const next = fn(moved(await load(f))), text = JSON.stringify(next); if (text.length > ALL) throw Object.assign(new Error("too much"), { status: 413 });
    const tmp = `${f}.${randomBytes(6).toString("hex")}.tmp`;
    try { const h = await fs.open(tmp, "wx", 0o600); try { await h.writeFile(text); await h.sync(); } finally { await h.close(); } await fs.rename(tmp, f); } catch (e) { await fs.rm(tmp, { force: true }); throw e; }
  });
  const quiet = go.catch(() => {}); turn.set(f, quiet); quiet.then(() => { if (turn.get(f) === quiet) turn.delete(f); }); return go;
}
/** Unfinished work nobody has touched for three months goes. */
async function sweep() { try { for (const n of await fs.readdir(DIR)) { const f = path.join(DIR, n), s = await fs.stat(f); if (Date.now() - s.mtimeMs > KEEP) await fs.rm(f, { force: true }); } } catch (e) { console.error("mine:", e.message); } }
sweep(); setInterval(sweep, 864e5).unref();

const seen = ({ moved: _, ...all }) => all; // how it moved is the server's own note
export async function mine(req, res, key) {
  const p = req.person, one = /^drafts\/([^/]+)$/.exec(key)?.[1];
  try {
    if (req.method === "GET" && !key) return send(res, 200, p ? { person: idOf(p), shared: SHARED, values: seen(moved(await load(fileOf(p)))) } : { person: null, shared: SHARED });
    if (req.method !== "PUT" || !(one || KEYS.has(key))) return send(res, 404, { error: "There is no such thing here." });
    if (!p) return send(res, 401, { error: "Sign in to keep this.", code: "SIGN_IN" });
    if (!["same-origin", undefined].includes(req.headers["sec-fetch-site"]) || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return send(res, 403, { error: "This change came from another page.", code: "OTHER_SITE" });
    // A tab left open by the last person must not write into the next one's account.
    if (req.headers["x-mine-for"] !== idOf(p)) return send(res, 409, { error: "Someone else is signed in now.", code: "OTHER_PERSON" });
    let n = 0; const parts = []; for await (const c of req) { n += c.length; if (n > ONE) return send(res, 413, { error: "This is too big to keep.", code: "TOO_BIG" }); parts.push(c); }
    let b; try { b = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { b = null; } if (!b || !("value" in b)) return send(res, 400, { error: "This could not be read." });
    if (one) { let rev = 0; await change(fileOf(p), (all) => { const next = changed(all, one, b); rev = next.drafts[one]?.rev ?? 0; return next; }); return send(res, 200, { ok: true, rev }); }
    await change(fileOf(p), (all) => { const { [key]: _, ...rest } = all; return b.value === null ? rest : { ...rest, [key]: b.value }; });
    return send(res, 200, { ok: true });
  } catch (e) {
    if (e.status === 409) return send(res, 409, { error: "This report was changed in another tab or on another device.", code: "CHANGED", rev: e.rev });
    if (e.status === 400 || e.status === 404) return send(res, e.status, { error: "This could not be read." });
    if (e.status === 413) return send(res, 413, { error: "This is too big to keep.", code: "TOO_BIG" }); console.error("mine:", e.message); return send(res, 500, { error: "Your unfinished work could not be reached just now.", code: "DOWN" }); }
}
