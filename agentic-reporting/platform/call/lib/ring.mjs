// Is anybody being called? For each signed-in person with an open page the engine is asked once a second, as that person; it alone decides whose call it is (platform/engine/core/calls.mjs).
/** busy(person): is this person in a call themselves? Then the engine is told every 10 seconds, so that it rings again afterwards. */
export function makeRing({ door, busy = () => false, log = () => {}, every = 1000, off = 3000, repeat = 10_000, linger = 15_000 }) {
  const watched = new Map(); // proof -> { person, pages, last, clock, told: id -> when }
  // state: ready = the engine answers, off = it has no calls for this person, away = it can't be asked right now; then a call that rings stays as it was.
  const line = (o) => `data: ${JSON.stringify(o)}\n\n`;
  async function look(proof) {
    const w = watched.get(proof); if (!w) return; let next = every;
    try {
      const r = await door.calls(proof); if (watched.get(proof) !== w) return;
      if (r.status === 200 && r.json?.on !== false && Array.isArray(r.json?.calls)) {
        const inCall = busy(w.person), ringing = r.json.calls.filter((c) => c.state === "ringing");
        for (const c of ringing) if (inCall && Date.now() - (w.told.get(c.id) ?? 0) >= repeat) { w.told.set(c.id, Date.now()); void door.act(proof, c.id, { do: "busy" }); }
        for (const id of w.told.keys()) if (!ringing.some((c) => c.id === id)) w.told.delete(id);
        push(w, { on: true, state: "ready", busy: inCall, calls: ringing.map((c) => ({ id: c.id, place: c.place, since: c.since })) });
      } else if (r.status === 404 || r.status === 403 || r.json?.on === false) { next = off; push(w, { on: false, state: "off", calls: [] }); }
      else away(w);
    } catch (e) { log("ring_not_asked", { code: e.code ?? e.name }); if (watched.get(proof) === w) away(w); }
    if (watched.get(proof) === w) w.clock = setTimeout(look, next, proof);
  }
  const away = (w) => push(w, { ...w.now, on: false, state: "away", calls: w.now?.calls ?? [] });
  const push = (w, o) => { w.now = o; const now = line(o); if (now === w.last) return; w.last = now; for (const p of w.pages) p.write(now); };
  return {
    follow(proof, person, page, role) {
      let w = watched.get(proof); if (!w) { w = { person, pages: new Set(), last: null, now: null, clock: null, gone: null, told: new Map() }; watched.set(proof, w); log("listens", { role }); void look(proof); }
      clearTimeout(w.gone); w.pages.add(page); if (w.last) page.write(w.last); const beat = setInterval(() => page.write(": \n\n"), 15_000);
      page.on("close", () => { clearInterval(beat); w.pages.delete(page); clearTimeout(w.gone);
        // Between two questions of one page nobody is here for a moment: that isn't the end of listening.
        if (!w.pages.size) w.gone = setTimeout(() => { clearTimeout(w.clock); if (watched.get(proof) === w) { watched.delete(proof); log("listens_no_more", { role }); } }, linger).unref(); });
    },
    close() { for (const w of watched.values()) { clearTimeout(w.clock); clearTimeout(w.gone); for (const p of w.pages) p.end(); } watched.clear(); },
  };
}
