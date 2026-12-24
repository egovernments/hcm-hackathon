// Answers kept for people with exactly the same rights, and the waiting line in front of the data servers.
// A `Kept` belongs to one set of servers, so it is gone the moment the policy or the data changes. The rights are worked out before anything here is looked at.
import { request } from "node:http";

/** Everything that decides what a person may see, as text. The name is left out: it decides nothing. A header we don't know makes a key of its own. */
export function rightsKey(tenant, version, as, kind, policy, data) {
  const h = Object.entries(as).filter(([k]) => k !== "x-hcm-user").sort(([a], [b]) => (a < b ? -1 : 1));
  if (!tenant || !kind || !policy || !data || !as["x-hcm-roles"] || !as["x-hcm-tenant"]) return null; // unclear rights: nothing is kept
  return JSON.stringify([tenant, version, kind, policy, data, h]);
}
/** Tables that change while the service runs: calls come in all day. An answer about them is never kept, only shared by those who ask at the same moment. */
export const CHANGING = ["fact_call_report"];
/** Does this question name one of these measures or entities, anywhere in it? */
export const names = (words, x) => typeof x === "string" ? words.has(x) : x !== null && typeof x === "object" && Object.values(x).some((y) => names(words, y));
/** Every word of the pack that leads to a changing table: its entities, their measures, and the measures worked out from those. */
export const changingWords = (pack, measures) => new Set([...Object.entries(pack.entities).filter(([, e]) => CHANGING.includes(e.source)).map(([n]) => n), ...measures(pack, CHANGING)]);
export class Kept {
  #m = new Map(); #size = 0; #running = new Map(); hits = 0; asked = 0;
  constructor(limit = 64_000_000) { this.limit = limit; }
  get(key) { const x = this.#m.get(key); if (x === undefined) return; this.#m.delete(key); this.#m.set(key, x); return x; }
  put(key, text) {
    if (text.length > 2_000_000 || this.#m.has(key)) return; this.#m.set(key, text); this.#size += key.length + text.length;
    for (const [k, v] of this.#m) { if (this.#size <= this.limit) break; this.#m.delete(k); this.#size -= k.length + v.length; }
  }
  /** Answers the questions, asking `ask` only for those that are neither kept nor being asked at this moment. Returns id -> text of the result. */
  async answers(rights, path, rest, queries, ask, changing = () => false) {
    const ids = Object.keys(queries), key = new Map(ids.map((id) => [id, JSON.stringify([rights, path, rest, queries[id]])])), out = new Map(), mine = [], waits = [];
    for (const id of ids) {
      this.asked++; const k = key.get(id), had = changing(queries[id]) ? undefined : this.get(k);
      if (had !== undefined) { this.hits++; out.set(id, had); } else if (this.#running.has(k)) { this.hits++; waits.push([id, this.#running.get(k)]); } else { mine.push(id); let done; const p = new Promise((r) => { done = r; }); this.#running.set(k, p); p.done = done; }
    }
    let result = null, failed = null;
    if (mine.length) {
      try { result = await ask(Object.fromEntries(mine.map((id) => [id, queries[id]]))); } catch (e) { failed = e; }
      for (const id of mine) { const k = key.get(id), r = result?.results ? result.results[id] : undefined, text = r === undefined ? null : JSON.stringify(r); if (text) { out.set(id, text); if (r.ok === true && !changing(queries[id])) this.put(k, text); } const p = this.#running.get(k); this.#running.delete(k); p.done(text); }
    }
    for (const [id, p] of waits) { const t = await p; if (t) out.set(id, t); }
    if (failed) throw failed;
    // Somebody else's identical question failed: ask for ourselves, once.
    const left = ids.filter((id) => !out.has(id)); if (left.length && !(mine.length && !result?.results)) { const r = await ask(Object.fromEntries(left.map((id) => [id, queries[id]]))); if (!r.results) return { other: r }; for (const id of left) out.set(id, JSON.stringify(r.results[id])); }
    return result && !result.results ? { other: result } : { out: ids.map((id) => [id, out.get(id)]) };
  }
}

/** Several servers with the same data: the one with the least to do is asked. */
export class Servers {
  #n; constructor(ports) { this.ports = ports; this.#n = ports.map(() => 0); }
  take() { let i = 0; this.#n.forEach((x, j) => { if (x < this.#n[i]) i = j; }); this.#n[i]++; let back = false; return { port: this.ports[i], free: () => { if (!back) { back = true; this.#n[i]--; } } }; }
}
/** One question to a data server. A connection it had just closed is tried once more on a fresh one: asking only reads. */
export function ask(servers, { path, method, headers, body }, again = true) {
  return new Promise((ok, no) => {
    const s = servers.take(); let begun = false;
    const r = request({ host: "127.0.0.1", port: s.port, method, path, headers, timeout: 60_000, ...(again ? {} : { agent: false }) }, (res) => { begun = true; res.on("close", s.free); ok(res); });
    r.on("timeout", () => r.destroy(new Error("too slow")));
    r.on("error", (e) => { s.free(); if (again && !begun && e.code === "ECONNRESET") ask(servers, { path, method, headers, body }, false).then(ok, no); else no(e); });
    r.end(body);
  });
}
export const whole = (res) => new Promise((ok, no) => { const got = []; res.on("data", (x) => got.push(x)); res.on("end", () => ok(Buffer.concat(got).toString("utf8"))); res.on("error", no); res.on("aborted", () => no(new Error("cut off"))); });
