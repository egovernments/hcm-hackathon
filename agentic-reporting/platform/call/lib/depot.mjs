// The way to the engine's "contact the warehouse" (platform/engine, /api/warehouse), as the person who is signed in. The engine decides who may do it, words the question, and keeps the log. Nothing is remembered here.
const wanted = (o) => ({ place: o.place, ...(o.medicine && { medicine: o.medicine }), ...(o.quantity && { quantity: o.quantity }), ...(o.again && { again: true }) });
/** door: lib/door.mjs */
export function makeDepot({ door }) {
  const problem = (r) => ({ ok: false, code: r.status === 0 || r.status >= 500 ? "lost" : r.json?.error?.code ?? "error", say: r.status && r.status < 500 ? r.json?.error?.text : undefined });
  return {
    /** What this person may do and what became of it, or null: the engine doesn't know it, or this person may not. */
    async state(cookie) { const r = await door.ask("/api/warehouse", { cookie }); return r.status === 200 && r.json?.on === true && r.json.may === "ask" && Array.isArray(r.json.places) ? { simulated: r.json.simulated !== false, places: r.json.places.map(({ place, state, say }) => ({ place, state, say })) } : null; },
    /** For one call of one person. */
    async of(cookie) {
      const s = await this.state(cookie); if (!s) return null;
      return {
        places: s.places.map((p) => p.place),
        async check(o) { const r = await door.ask("/api/warehouse/check", { cookie, body: wanted(o) }); return r.status === 200 && r.json?.question && r.json.contents_hash ? { ok: true, state: r.json.state, question: r.json.question, contents_hash: r.json.contents_hash } : problem(r); },
        async send(o) { const r = await door.ask("/api/warehouse", { cookie, body: { ...wanted(o), key: o.key, by: o.by, contents_hash: o.contents_hash } }); return r.status === 200 ? { ok: true, state: r.json?.state, say: r.json?.say } : problem(r); },
      };
    },
  };
}
