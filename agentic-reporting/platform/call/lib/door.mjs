// The only way to the engine: as the signed-in person, with their own proof (lib/people.mjs). Our server is the sender, so it names the engine's own address as origin
// (the engine takes changes from nowhere else); our pages were checked for the same thing before they got this far.
import { MARK } from "./words.mjs";

const COOKIE = "engine_person";
const DOWN = "The campaign system can't be reached.";
export const AWAY = "Sign-in isn't available right now. Try again shortly.";

/** renews: sign-ins are renewed by themselves, so a 401 from the engine can pass, for example when Keycloak has just got another address.
 *  mark: "text" puts the mark for unconfirmed words into the text; "field" sends `confirmed` (contract 61). Never both. */
export function makeDoor({ engine, headers = async (proof) => ({ cookie: `${COOKIE}=${proof}` }), renews = false, mark = "text", wait = 6000 }) {
  if (!["text", "field"].includes(mark)) throw new Error("CALL_MARK is text or field.");
  const origin = new URL(engine).origin;
  async function ask(path, { body, cookie, signal } = {}) {
    let person; try { person = cookie ? await headers(cookie) : {}; } catch { return { status: 503, away: true, json: { error: { code: "sign_in_away", text: AWAY } }, cookie: null }; } // Keycloak doesn't answer
    try {
      if (!person) return { status: 401, ended: true, json: null, cookie: null }; // the sign-in has ended
      const r = await fetch(origin + path, { method: body ? "POST" : "GET", redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(wait)]) : AbortSignal.timeout(wait), headers: { ...person, ...(body && { origin, "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
      let json = null; try { json = await r.json(); } catch { /* no answer we can read */ }
      return { status: r.status, json, cookie: r.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE}=`)) ?? null };
    } catch { return { status: 0, json: null, cookie: null }; }
  }
  return {
    ask, down: DOWN,
    async me(cookie) { return cookie ? ask("/api/me", { cookie }) : { status: 401, json: null }; },
    async mode() { const r = await ask("/health"); return r.status === 200 && r.json?.engine === "hack-engine" && r.json.ok ? r.json.mode ?? null : null; },
    /** Does an AI model read what this person says? "model", null (prepared answers), or "unknown" if the engine doesn't tell. */
    async reads(cookie) { const r = await ask("/api/status", { cookie }); return r.status !== 200 || !r.json ? "unknown" : r.json.answers === "model" ? "model" : null; },
    /** Calls to this person (platform/engine/core/calls.mjs). */
    calls: (cookie) => ask("/api/calls", { cookie }),
    /** The stories this person may see, newest first. */
    stories: (cookie, { signal } = {}) => ask("/api/stories?last=100", { cookie, signal }),
    act: (cookie, id, body) => ask(`/api/calls/${encodeURIComponent(id)}`, { cookie, body }),
    /** -> { ok, chain, warning } only after a 202. `later`: trying again can help. */
    async capture(cookie, place, { key, text, confirmed }) {
      const r = await ask("/api/capture", { cookie, body: { channel: "call", place, key, text: mark === "text" && !confirmed ? MARK + text : text, ...(mark === "field" && { confirmed }) } });
      if (r.status === 202 && r.json?.event?.chain) return { ok: true, chain: r.json.event.chain, warning: r.json.warning };
      const old = renews && r.status === 401 && !r.ended; if (old) return { ok: false, status: 401, code: "sign_in", later: true, reason: "The campaign system doesn't accept your sign-in at the moment." };
      if (r.status === 422 && r.json?.error?.code === "outside_area") return { ok: false, status: 422, code: "outside_area", drop: true, later: false, reason: r.json.error.text };
      return { ok: false, status: r.status, code: r.json?.error?.code, later: r.status === 0 || r.status === 202 || r.status === 429 || r.status >= 500, reason: r.status ? r.json?.error?.text ?? "The campaign system gave no clear answer." : DOWN };
    },
  };
}
