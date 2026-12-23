// Email that really goes out: into the test inbox of our made-up people, and nowhere else. Off unless ENGINE_EMAIL=test-inbox; without it email is a stand-in like the other channels.
// The engine sends nothing itself. It asks our share service on this machine, which sends to the test inbox only, looks the person up in Keycloak and never sends the same action twice.
// Nobody real can get anything, and the engine's half of that is checked at the start and again before every sending, before anything is connected:
//   where    only our share service on this machine
//   to whom  only a made-up account, found by its post in the list of made-up accounts; never an address
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = ["127.0.0.1", "localhost"], AT = "http://127.0.0.1:8515", STAYS = "test inbox";
const ACCOUNTS = join(import.meta.dirname, "../../identity/tenants/HCMDEMO.json");
const SAYS = { place: "Email may only go through our own service on this machine. Nothing was sent.", nobody: "There is no made-up account for this recipient. Nothing was sent.", key: "Email isn't set up here. Nothing was sent.", away: "The email service couldn't be reached. Nothing was sent.", refused: "The email service didn't take the message. Nothing was sent.", failed: "The test inbox didn't take the message. Nothing was sent." };
const stop = (why) => Object.assign(new Error(SAYS[why]), { why });

/** "district@Zemebodor/Belepim" -> { to: "district", role, place }: the one made-up account with exactly this post, otherwise null. */
export function madeUpAccounts(file = ACCOUNTS) {
  const { madeUpPeople, people } = JSON.parse(readFileSync(file, "utf8")), found = new Map();
  if (madeUpPeople !== true) throw new Error("The list of accounts doesn't say that its people are made up.");
  for (const p of people) if (!p.broken && p.roles?.length === 1 && p.areas?.length === 1) {
    const [role] = p.roles, [place] = p.areas, id = `${role}@${place}`; found.set(id, found.has(id) ? null : { to: p.username, role, place });
  }
  return (id) => found.get(id) ?? null;
}
/** Throws unless this is an address of a service on this machine, not one of its mail servers or system services. */
export function mustBeHere(at) {
  let u; try { u = new URL(at); } catch { throw stop("place"); }
  if (u.protocol !== "http:" || !HERE.includes(u.hostname) || !(Number(u.port) >= 1024) || u.pathname !== "/" || u.search || u.username || u.password) throw stop("place");
}
const keyFrom = (file) => { try { if (statSync(file).mode & 0o077) throw 0; const k = readFileSync(file, "utf8").trim(); if (k.length < 32) throw 0; return k; } catch { throw stop("key"); } };
const subject = (place) => `Campaign live: ${String(place ?? "").split("/").at(-1).replace(/\s+/g, " ").slice(0, 80) || "a message for you"}`;

/** `limit`: a service that has taken the message but doesn't answer leaves "unsure"; deliver.mjs never asks again. */
export function emailConnector({ at = AT, keyFile, accountOf = madeUpAccounts(), limit = 4500 }) {
  const line = {
    stand_in: false, test_inbox: true, at, accountOf,
    /** For the gate at the start: throws when a message could go anywhere else. A service that is away is no reason not to start. */
    check() { mustBeHere(line.at); },
    /** `key` is the action's id: one action, one email, whatever happens in between. */
    async send({ key, to, body, place }) {
      let r;
      try {
        line.check(); const who = line.accountOf(to); if (!who || `${who.role}@${who.place}` !== to) throw stop("nobody");
        const headers = { "content-type": "application/json", authorization: `Service ${keyFrom(keyFile)}` };
        r = await fetch(new URL("/mail/from-engine", line.at), { method: "POST", redirect: "error", headers, body: JSON.stringify({ id: key, ...who, subject: subject(place), text: body, stays: STAYS }), signal: AbortSignal.timeout(limit) });
      } catch (e) {
        const why = e.why ?? (["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"].includes(e.cause?.code) ? "away" : null);
        if (why) return { ok: false, reason: SAYS[why] };
        throw e; // it broke off in the middle: nobody knows whether it arrived
      }
      const a = await r.json().catch(() => ({}));
      if (r.status >= 400 && r.status < 500) return { ok: false, reason: a.error?.code === "NOBODY" ? SAYS.nobody : SAYS.refused };
      if (r.status === 503 && ["TRY_LATER", "NOT_OUR_INBOX"].includes(a.error?.code)) return { ok: false, reason: SAYS.away };
      if (a.result === "failed") return { ok: false, reason: SAYS.failed };
      if (r.ok && a.result === "sent" && a.stays === STAYS) return { ok: true, id: `email ${key}` };
      throw new Error(`the email service answered ${r.status} without saying whether it was sent`);
    },
  };
  return line;
}
