// Hands every event to each subscriber, in order. The position is stored only after the handler is done, so an event comes at least once.
// It is stored when the subscriber has caught up, and every 100 ms on the way there: after a crash the last few events come again.
// One subscriber never holds up another. One that throws is tried again after growing pauses; then that event is parked and the next one follows.
// A parked event stays on disk until a person has it tried again or settles it.
const PAUSES = [500, 2000, 8000, 30000];
const SYSTEM = { kind: "system", id: "core" };

export function makeSubscriptions(log, { pauses = PAUSES, timeout = 60_000, say = console.error } = {}) {
  const subs = new Map(); let stopped = false;
  const { st } = log;
  const position = (name) => st("SELECT * FROM positions WHERE name = ?").get(name);
  const save = (name, seq, tries = 0, retryAt = null, error = null) => st("INSERT INTO positions (name, seq, tries, retry_at, error) VALUES (?, ?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET seq = excluded.seq, tries = excluded.tries, retry_at = excluded.retry_at, error = excluded.error").run(name, seq, tries, retryAt, error);
  const at = (seq) => log.read({ after: seq - 1, limit: 1 })[0];
  /** The next event for this subscriber: any, or the next of its types. */
  const after = (s, seq) => {
    if (!s.wants) return s.types ? log.read({ after: seq, type: s.types, limit: 1 })[0] : at(seq + 1);
    for (let from = Math.max(seq, s.looked); ;) { // what it doesn't want is looked at once, not again for every event
      const page = log.read({ after: from, type: s.types, limit: 200 }), event = page.find(s.wants); s.looked = event ? event.seq - 1 : page.at(-1)?.seq ?? from;
      if (event || page.length < 200) return event; from = s.looked;
    }
  };
  // The error's code only: a message could quote what somebody wrote.
  const codeOf = (e) => String(e?.code ?? e?.name ?? "error").replace(/[^\w.-]/g, "").slice(0, 60) || "error";
  const note = (type, name, event, key, data, actor = SYSTEM) => log.append({ type, source: "core", key, stand_in: false, trust: "trusted", actor, place: event.place, campaign: event.campaign, cause: event.id, data: { handler: name, event: event.id, ...data } });

  function inTime(work) {
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error(`the handler took longer than ${timeout / 1000} seconds`), { code: "TOO_SLOW" })), timeout); });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  }
  const handle = (s, event) => inTime(Promise.resolve().then(() => s.handler(event)));

  async function step(s, event) {
    const p = s.pos, wait = (p.retry_at ?? 0) - Date.now();
    if (wait > 0) { await new Promise((r) => { s.wake = r; s.timer = setTimeout(r, wait); }); clearTimeout(s.timer); if (stopped || s.gone) return; }
    try { await handle(s, event); } catch (e) {
      if (stopped) return;
      const tries = p.tries + 1; say(`${s.name} failed at event ${event.seq}, try ${tries}: ${String(e?.message ?? e).slice(0, 300)}`);
      if (tries <= pauses.length) { const retry_at = Date.now() + pauses[tries - 1], error = codeOf(e); save(s.name, event.seq - 1, tries, retry_at, error); s.pos = { seq: event.seq - 1, tries, retry_at, error }; }
      else log.transaction(() => {
        st("INSERT OR IGNORE INTO parked (name, seq, tries, error, at) VALUES (?, ?, ?, ?, ?)").run(s.name, event.seq, tries, codeOf(e), new Date().toISOString());
        if (event.type !== "handler.parked") note("handler.parked", s.name, event, `parked:${s.name}:${event.id}`, { code: codeOf(e) }); // its own notice must not lead to the next one
        save(s.name, event.seq);
      });
      if (tries > pauses.length) s.pos = { seq: event.seq, tries: 0, retry_at: null, error: null };
      return;
    }
    if (stopped) return;
    s.pos = { seq: event.seq, tries: 0, retry_at: null, error: null }; s.dirty = true;
    if (Date.now() - s.saved > 100) { keep(s); await new Promise(setImmediate); } // and lets the rest of the engine have a turn
  }
  const keep = (s) => { if (s.dirty) save(s.name, s.pos.seq); s.dirty = false; s.saved = Date.now(); };
  /** A person asked for a parked event to be tried again: that comes first, still one at a time. */
  async function again(s, { seq, actor, done }) {
    const event = at(seq);
    try { await handle(s, event); } catch (e) { say(`${s.name} failed again at event ${seq}: ${e?.message}`); return done({ ok: false, code: codeOf(e) }); }
    done(finish(s.name, event, "retried", actor));
  }
  const finish = (name, event, result, actor) => log.transaction(() => {
    st("DELETE FROM parked WHERE name = ? AND seq = ?").run(name, event.seq);
    note("handler.resumed", name, event, `resumed:${name}:${event.id}`, { result }, actor);
    return { ok: true };
  });

  async function run(s) {
    if (s.running) { s.again = true; return; }
    s.running = true;
    try {
      while (!stopped && !s.gone) {
        s.again = false;
        if (s.asked.length) { await again(s, s.asked.shift()); continue; }
        const event = after(s, s.pos.seq);
        if (event) await step(s, event); else {
          if (s.types || s.wants) s.pos = { ...s.pos, seq: Math.max(s.pos.seq, log.last()?.seq ?? 0) }; // nothing for it up to here; not worth a write of its own
          keep(s); if (!s.again) return;
        }
        s.broken = null;
      }
    } catch (e) { // the position itself can't be stored: keep trying slowly, the event comes again
      s.broken = codeOf(e); say(`${s.name} can't go on: ${e?.message}`);
      if (!stopped) s.timer = setTimeout(() => run(s), 5000).unref();
    } finally { s.running = false; }
  }
  const off = log.onAppend(() => { for (const s of subs.values()) run(s); });
  const parked = () => st("SELECT * FROM parked ORDER BY at").all().map((p) => { const e = at(p.seq); return { handler: p.name, event: e.id, type: e.type, place: e.place, chain: e.chain, since: p.at, code: p.error }; });

  return {
    /** From the start of the log, or from where this name stopped. `types` or `wants`: only these, in a line of its own that waits for nobody else's. */
    subscribe(name, handler, { types = null, wants = null } = {}) {
      if (subs.has(name)) throw new Error(`There is already a subscriber called "${name}".`);
      if (!position(name)) save(name, 0);
      const s = { name, handler, types, wants, looked: 0, running: false, again: false, gone: false, asked: [], timer: null, wake: null, broken: null, pos: position(name), dirty: false, saved: Date.now() };
      subs.set(name, s); run(s);
      return () => { subs.delete(name); s.gone = true; clearTimeout(s.timer); s.wake?.(); };
    },
    parked,
    /** What a person decides about a parked event. how: "retry" or "settle" (it has been dealt with some other way). -> { ok, code? } or null when it isn't parked. */
    async resume(name, eventId, how, actor) {
      const event = log.byId(eventId), s = subs.get(name);
      if (!event || !st("SELECT 1 FROM parked WHERE name = ? AND seq = ?").get(name, event.seq)) return null;
      if (how === "settle") return finish(name, event, "settled", actor);
      if (!s) return { ok: false, code: "NOT_RUNNING" };
      return new Promise((done) => { s.asked.push({ seq: event.seq, actor, done }); run(s); });
    },
    state() {
      const end = log.last()?.seq ?? 0;
      return [...subs.values()].map((s) => {
        const p = s.pos, next = p.seq < end ? after(s, p.seq) : null;
        return { name: s.name, behind: (s.types || s.wants) && !next ? 0 : end - p.seq, waiting_since: next?.recorded_at ?? null, tries: p.tries, code: s.broken ?? p.error, parked: st("SELECT count(*) AS n FROM parked WHERE name = ?").get(s.name).n };
      });
    },
    /** Waits until everyone has seen everything. For tests. */
    async idle(ms = 10_000) { const end = Date.now() + ms; while ([...subs.values()].some((s) => s.running || s.pos.seq < (log.last()?.seq ?? 0))) { if (Date.now() > end) throw new Error("not idle in time"); await new Promise((r) => setTimeout(r, 5)); } },
    stop() { stopped = true; off(); for (const s of subs.values()) { clearTimeout(s.timer); s.wake?.(); try { keep(s); } catch { /* the last few events come again */ } } },
  };
}
