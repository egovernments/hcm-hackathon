// The voice line: the caller's page sends its sound over a WebSocket to us, we have it recognised, and send the desk's voice back the same way.
// To the page: {"play":n,"text":what it says}, sound, {"end":n}, {"hush":true}. From the page: sound, {"played":n}.
import { AsyncLocalStorage } from "node:async_hooks";
import { quietStart } from "./fixed.mjs";
import { SAY } from "./words.mjs";

const bind = (f) => AsyncLocalStorage.bind(f); // so that an error in here is known to belong to its call (lib/calls.mjs)
const BACK = 15_000, SLOW = 1200, FIRST = 1000;
/** ms. "Is that right?" takes this long at least at the end of a sentence, in both voices (measured: 640 and 1020 with the silence after it). */
const TAIL = 600;
/** openEar({ id, terms, on, log }) -> { audio, finish }.
 *  voices: [{ name, speak(text, { signal }) -> sound piece by piece, fixed: text -> sound made beforehand }], the first one first. If it refuses, or stays silent for FIRST ms, the next one
 *  says the whole sentence, and stays for the rest of the call; new calls try the first one again after a minute. Within a sentence the voice never changes. */
export function makeVoice({ openEar, voices, ready = () => true, log = () => {}, first = FIRST }) {
  const badUntil = voices.map(() => 0), last = voices.length - 1, start = () => { const k = badUntil.findIndex((t) => t <= Date.now()); return k < 0 ? last : k; };
  /** Starts making the sound of a text now; whoever plays it gets what is there and then the rest. `who`: { v }, the voice of this call. */
  function begin(text, who, note) {
    const parts = [], stop = new AbortController(); let done = false, error = null, wake = () => {}, dropped = false; const put = (b) => { parts.push(b); wake(); };
    const failed = (v, code) => { badUntil[v] = Date.now() + 60_000; if (v < last && who.v === v) { who.v = v + 1; note("voice_changed", { from: voices[v].name, to: voices[v + 1].name, code }); } };
    async function by(v) {
      const { speak, fixed } = voices[v], file = fixed.get(text); if (file) return put(file);
      // "I heard:" is there beforehand, only the caller's own words are made fresh. It waits until this voice has really begun, because the rest must come from the same one.
      // The same goes for the advice to get help in front of it, so nobody waits longer because of it.
      const ahead = []; let fresh = text; for (let p; (p = [SAY.danger, SAY.care, SAY.lead].find((x) => fresh.startsWith(`${x} `) && fixed.get(x)));) { ahead.push(fixed.get(p)); fresh = fresh.slice(p.length + 1); }
      const lead = ahead.length ? Buffer.concat(ahead) : null; if (lead && fixed.get(fresh)) { put(lead); return put(fixed.get(fresh)); }
      const late = new AbortController(), clock = v < last && setTimeout(() => late.abort(), first); let began = false, held = Buffer.alloc(0), started = false;
      try {
        for await (const b of speak(fresh, { signal: AbortSignal.any([stop.signal, late.signal]) })) {
          if (!began) { began = true; clearTimeout(clock); if (lead) put(lead); }
          if (started) { put(b); continue; }
          held = Buffer.concat([held, b]); const even = held.subarray(0, held.length & ~1), at = quietStart(even, lead ? 120 : 40); if (at + 40 * 32 >= even.length && held.length < 32_000) continue; // still silence
          started = true; put(held.subarray(Math.min(at, even.length)));
        }
        if (!began) throw Object.assign(new Error("No sound came."), { code: "no_sound" }); if (!started) { put(held); }
      } catch (e) {
        if (dropped) throw e; failed(v, late.signal.aborted ? "too_slow" : e.code ?? e.name); if (began || v === last) throw e; return by(v + 1);
      } finally { clearTimeout(clock); }
    }
    void by(who.v).catch((e) => { error = e; }).finally(() => { done = true; wake(); });
    return { text, drop: () => { dropped = true; stop.abort(); }, get error() { return error; }, async *sound() { for (let i = 0; ;) { if (i < parts.length) yield parts[i++]; else if (done) return; else await new Promise((r) => { wake = r; }); } } };
  }
  return {
    kind: "voice", get ready() { return ready(); },
    async open({ id, terms, on }) {
      let page = null, joined = false, over = false, gone = null, n = 0, turn = 0, waits = null, next = null, spokenAt = null, heardAt = null, lost = 0, sound = 0; const who = { v: start() }, fixed = { get: (t) => voices[who.v].fixed.get(t), has: (t) => voices[who.v].fixed.has(t) }; // the voice of this call
      const note = (what, more) => log(what, { id: id.slice(0, 8), ...more });
      const ear = await openEar({ id, terms, log: note, on: { ...on, final(text, at) { spokenAt = at ?? null; heardAt = Date.now(); on.final(text); } } });
      const tell = (m) => { if (page?.readyState === 1) page.send(Buffer.isBuffer(m) ? m : JSON.stringify(m)); };
      const done = (k) => { if (waits && (k === undefined || waits.n === k)) { clearTimeout(waits.t); waits.r(); waits = null; } };
      return {
        browser: { kind: "voice" },
        attach(socket) {
          if (over) return socket.close(); clearTimeout(gone); page?.close(); page = socket;
          socket.on("message", bind((data, binary) => { if (over || page !== socket) return; if (binary) { if (data.length <= 32_000 && data.length % 2 === 0) { sound += data.length / 32; ear.audio(data); } return; } let m; try { m = JSON.parse(data); } catch { return; } if (Number.isInteger(m.played)) { note("played", { sound: ["running", "suspended", "interrupted"].includes(m.sound) ? m.sound : "unknown", level: Number.isInteger(m.level) ? m.level : null }); done(m.played); } else if (m.sound) note("page_sound", { sound: m.sound === "running" ? "running" : "blocked" }); if (Number.isInteger(m.lost_ms)) lost = m.lost_ms; }));
          socket.on("close", () => { if (page !== socket || over) return; page = null; done(); gone = setTimeout(() => on.lost(), BACK); }); socket.on("error", () => {});
          if (!joined) { joined = true; on.joined(); }
        },
        prepare(text) { if (over || next?.text === text) return; next?.drop(); next = begin(text, who, note); },
        async say(text, asking) {
          const mine = ++turn, k = ++n, was = next?.text === text ? next : (next?.drop(), null), voice = was ?? begin(text, who, note); next = null; done(); tell({ hush: true }); tell({ play: k, text }); // the text goes with the sound: subtitles
          let bytes = 0, odd = null, first = null, due = null; const from = Date.now(), current = () => mine === turn && !over, put = (b) => { if (odd) { b = Buffer.concat([odd, b]); odd = null; } if (b.length % 2) { odd = b.subarray(-1); b = b.subarray(0, -1); } bytes += b.length; tell(b); };
          const moment = setTimeout(() => { if (current() && first === null && fixed.has(SAY.moment)) { note("one_moment"); put(fixed.get(SAY.moment)); } }, SLOW); // no dead air
          try {
            for await (const b of voice.sound()) { if (!current()) return voice.drop(); if (first === null) { first = Date.now(); note("answer", { voice: voices[who.v].name, prepared: Boolean(was), made_beforehand: fixed.has(text), sound_ms: first - from, after_heard_ms: heardAt && first - heardAt, after_speech_ms: spokenAt && first - spokenAt }); heardAt = spokenAt = null; } put(b); }
          } finally { clearTimeout(moment); }
          if (!current()) return;
          if (voice.error) { note("voice_failed", { code: voice.error.code ?? voice.error.name }); if (text.includes(`${SAY.lead} `) && fixed.has(SAY.onScreen)) put(fixed.get(SAY.onScreen)); }
          tell({ end: k }); if (!bytes || !page) return;
          if (asking && !voice.error) due = setTimeout(() => { if (current()) asking(); }, Math.max(0, bytes / 32 - TAIL - (Date.now() - (first ?? from)))); // the question stands at the end
          await new Promise((r) => { waits = { n: k, r, t: setTimeout(() => done(k), bytes / 32 + 3000 - (Date.now() - from)) }; }); clearTimeout(due);
        },
        hush() { turn++; done(); tell({ hush: true }); },
        finish() { over = true; note("sound", { got_ms: Math.round(sound), lost_in_browser_ms: lost }); next?.drop(); clearTimeout(gone); done(); page?.close(); return ear.finish(); },
      };
    },
  };
}
