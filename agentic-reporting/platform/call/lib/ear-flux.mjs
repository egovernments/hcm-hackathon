// One caller's sound on its way to recognition. If that connection breaks, it is opened again and the sentence being spoken is sent once more.
// Sound is kept only for that: the last seconds, or the sentence that isn't finished. It never leaves memory.
const PER_MS = 32, BEFORE = 2000, MOST = 60_000, LOUD = 0.015; // bytes per ms; ms; ms; 0 to 1
const loudness = (b) => { let sum = 0; const n = b.length >> 1; for (let i = 0; i < n; i++) { const v = b.readInt16LE(i * 2) / 32768; sum += v * v; } return Math.sqrt(sum / (n || 1)); };

/** on: { started, partial(text), early(text), final(text), nothing(), deaf() } */
export async function openEar({ listen, terms, on, log = () => {}, tries = 2 }) {
  let line = null, kept = [], size = 0, latest = "", talking = false, over = false, again = 0, loud = 0, quiet = 0, wake = null, sentMs = 0, clock = [];
  const last = { words: [], sound: false };
  const keep = (b) => { kept.push(b); size += b.length; const most = (talking ? MOST : BEFORE) * PER_MS; while (size > most) size -= kept.shift().length; };
  const handlers = (mine) => ({
    turn(m) {
      if (mine !== again) return; // a connection we have already given up
      const text = (m.transcript ?? "").trim(); if (text) loud = 0;
      if (m.event === "EndOfTurn") {
        const wordEnd = Number(m.words?.at(-1)?.end ?? m.audio_window_end) * 1000, spoken = clock.find((c) => c.ms >= wordEnd)?.at ?? null; talking = false; latest = ""; kept = []; size = 0;
        if (over) { if (text) last.words.push(text); return; }
        log("heard", { chars: text.length, trigger: m.trigger, after_speech_ms: spoken && Date.now() - spoken }); return text ? on.final(text, spoken) : on.nothing();
      }
      if (!text) return; if (!talking && !over) on.started(); talking = true; if (text !== latest) { latest = text; if (!over) on.partial(text); } if (m.event === "EagerEndOfTurn" && !over) on.early(text);
    },
    closed() { if (mine !== again) return; line = null; if (over) return wake?.(); void reopen(); },
  });
  const connect = async () => { sentMs = 0; clock = []; line = await listen(terms, handlers(again)); };
  const send = (b) => { sentMs += b.length / PER_MS; clock.push({ ms: sentMs, at: Date.now() }); if (clock.length > 400) clock.shift(); line.send(b); };
  async function reopen() {
    while (again < tries) { again++; try { await connect(); if (over) return line.cut(); log("ear_reopened", { try: again }); for (const b of kept) send(b); return; } catch (e) { log("ear_failed", { try: again, code: e.code }); } }
    if (over) return wake?.();
    if (latest) { const t = latest; latest = ""; on.final(t); } on.deaf();
  }
  await connect();
  return {
    audio(b) {
      if (over) return; keep(b); if (line) send(b);
      // Loud for a while and then quiet, but not one word: that is worth knowing, too.
      const ms = b.length / PER_MS; if (loudness(b) > LOUD) { loud += ms; quiet = 0; } else quiet += ms;
      if (!talking && quiet >= 1500) { if (loud >= 1200) on.nothing(); loud = 0; }
    },
    /** The call is over: what is still on its way counts. -> { text } | { nothing: true } | null */
    async finish(wait = 3000) {
      over = true; const done = new Promise((r) => { wake = r; setTimeout(r, wait).unref(); });
      if (line) { line.end(); await done; } again = tries + 1; line?.cut(); kept = []; size = 0;
      const text = [...last.words, latest].filter(Boolean).join(" "); return text ? { text } : loud >= 1200 ? { nothing: true } : null;
    },
  };
}
