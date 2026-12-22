// Activity written by another of our programs: the bridge to Superset, or the AI chat. Only from this machine, with that program's own key.
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { Refusal } from "./policy.mjs";

const BRIDGE = { "draft from Superset": "bridge.draft_from_superset", "file from draft": "bridge.file_from_draft", "draft from file": "bridge.draft_from_file", "publish to Superset": "bridge.publish_to_superset", "translate": "bridge.translate" };
// The chat says what it allowed ("done") and what it refused. Doing it goes through this service as that person and is logged as its own entry, so
// the chat's entry reads "asked in the AI chat to ...", never as if it had been done twice.
const CHAT = { "save from chat": "chat.save", "template from chat": "chat.template", "download from chat": "chat.download", "share from chat": "chat.share", "schedule from chat": "chat.schedule" };
const SOURCES = { bridge: { actions: BRIDGE }, chat: { actions: CHAT, detail: ["policy", "to", "channel", "reason"] } };
const FIELDS = ["id", "at", "tenant", "person", "role", "simulated", "action", "outcome", "report", "format", "detail"];
const bad = (m) => { throw new Refusal(422, "ENTRY", m); };
const text = (v, most, name) => { if (v === null || v === undefined) return null; if (typeof v !== "string" || !v.trim() || v.length > most) bad(`"${name}" must be text of at most ${most} characters.`); return v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim(); };
const plainAddress = (a) => String(a ?? "").replace(/^::ffff:/, "");
/** A caller on this machine has this machine's own address. */
export const fromHere = (socket) => ["127.0.0.1", "::1"].includes(plainAddress(socket.remoteAddress)) || plainAddress(socket.remoteAddress) === plainAddress(socket.localAddress);
/** Which program is asking, by its own key: "bridge" or "chat". */
export function whichProgram(req, keyFiles) {
  if (!fromHere(req.socket)) throw new Refusal(403, "NOT_FROM_HERE", "This is only for programs on the same machine.");
  const given = /^Service +(\S{1,200})$/.exec(req.headers.authorization ?? "")?.[1] ?? "", h = (x) => createHash("sha256").update(x).digest();
  for (const [source, file] of Object.entries(keyFiles)) {
    let key = ""; try { key = readFileSync(file, "utf8").trim(); } catch { /* no key: that program doesn't get in */ }
    if (key.length >= 32 && timingSafeEqual(h(key), h(given))) return source;
  }
  throw new Refusal(401, "SERVICE_KEY", "This needs the program's own key.");
}
/** Checks one entry and gives it back in our own form. Unknown fields, actions and sizes are refused. */
export function cleanEntry(e, { tenants, roles, source }) {
  const { actions: ACTIONS, detail: allowed } = SOURCES[source];
  const extra = Object.keys(e).filter((k) => !FIELDS.includes(k)); if (extra.length) bad(`Unknown field: ${extra[0].slice(0, 40)}.`);
  if (typeof e.id !== "string" || !/^[\w-]{8,64}$/.test(e.id)) bad("\"id\" must be 8 to 64 letters, digits or dashes.");
  if (typeof e.at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/.test(e.at) || Number.isNaN(Date.parse(e.at)) || Date.parse(e.at) > Date.now() + 3e5) bad("\"at\" must be a time that has passed, such as 2026-12-22T10:44:42.897Z.");
  if (!Object.hasOwn(ACTIONS, e.action ?? "")) bad(`"action" must be one of: ${Object.keys(ACTIONS).join(", ")}.`);
  if (!["done", "refused"].includes(e.outcome)) bad("\"outcome\" must be done or refused.");
  const tenant = text(e.tenant, 60, "tenant"), role = text(e.role, 40, "role"), person = text(e.person, 120, "person");
  if (tenant && !tenants.includes(tenant)) bad("That tenant is not known."); if (role && !roles.includes(role)) bad("That role is not known.");
  if (![true, false, null, undefined].includes(e.simulated)) bad("\"simulated\" must be true or false.");
  if (e.outcome === "done" && (!tenant || !role || !person || typeof e.simulated !== "boolean")) bad("Something that was done needs its tenant, person, role and simulated."); // only a refusal can be about somebody unknown
  const detail = e.detail ?? {}; if (typeof detail !== "object" || Array.isArray(detail) || Object.keys(detail).length > 12) bad("\"detail\" must be an object with at most 12 values.");
  for (const [k, v] of Object.entries(detail)) if (!/^\w{1,40}$/.test(k) || !(v === null || ["number", "boolean"].includes(typeof v) || (typeof v === "string" && v.length <= 300))) bad("\"detail\" holds only short texts, numbers and yes or no.");
  const other = allowed && Object.keys(detail).find((k) => !allowed.includes(k)); if (other) bad(`"detail" can hold only ${allowed.join(", ")}.`);
  return { id: e.id, at: new Date(e.at).toISOString(), tenant, person, role, simulated: e.simulated ?? null, action: ACTIONS[e.action], outcome: e.outcome, report: text(e.report, 300, "report"), format: text(e.format, 20, "format"), detail };
}
