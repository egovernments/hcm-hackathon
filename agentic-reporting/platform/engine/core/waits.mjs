// Does something wait for a person? Followed in the log: a request opens with action.asked and ends with any of the others.
// Above speed 1 the replay then stands still, so that it doesn't overtake the people.
const ENDS = ["action.approved", "action.rejected", "action.expired", "action.refused", "action.settled"];

export function makeWaits(core, { pause = true } = {}) {
  let run = null, seq = 0, open = new Set();
  function follow() {
    const now = core.now();
    if (run !== now.run) { run = now.run; seq = 0; open = new Set(); }
    const end = core.log.last()?.seq ?? 0;
    for (;;) {
      const some = core.read({ run, after: seq, type: ["action.asked", ...ENDS], limit: 5000 });
      for (const e of some) { const id = e.data.action_id ?? e.data.request ?? e.id; if (e.type === "action.asked") open.add(id); else open.delete(id); seq = e.seq; }
      if (some.length < 5000) break;
    }
    seq = Math.max(seq, end);
  }
  return { tick() { follow(); core.clock.hold("person", pause && open.size > 0 && core.now().speed > 1); }, open: () => open.size };
}
