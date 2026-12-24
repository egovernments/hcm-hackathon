// The browser's end of the voice line. One form for both kinds: { mute(on), speaker(on), close() }. The page only ever talks to our own server.
export class MicError extends Error { constructor(kind) { super(kind); this.kind = kind; } } // refused, none, insecure

export async function microphone() {
  if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new MicError("insecure");
  try { return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { throw new MicError(["NotFoundError", "NotReadableError", "OverconstrainedError"].includes(e.name) ? "none" : "refused"); }
}

// Phones start sound only inside a tap, but the line is ready seconds later. So the tap itself opens what the ringing and the call then use.
let awake = null;
export function wake() { try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch { /* only iPhones have it */ } if (!awake || awake.state === "closed") awake = new AudioContext(); awake.resume().catch(() => {}); return awake; }

/** Has this page been touched yet? Until then browsers keep it silent, so it couldn't ring aloud either. */
export const mayRing = () => awake?.state === "running" || Boolean(navigator.userActivation?.hasBeenActive);
const NOTHING = { mute() {}, speaker() {}, close() {}, telling: () => null, resume: async () => true, outputs: async () => [], choose: async () => {} };

/** Sound both ways over one WebSocket to our own server. While the network is away the sound waits here, for at most 15 seconds.
 *  mic: null if there is none; then the desk can only be heard. from: the line opens after this (it rings a little first, until the sound is ready).
 *  onSound({ blocked, speaking }): the browser keeps the page silent; the desk is speaking right now. */
export async function connect(line, { mic, onLost, onSound = () => {}, from = null }) {
  if (line.kind !== "voice") { await from; return NOTHING; }
  const ctx = wake(), out = ctx.createGain(), meter = ctx.createAnalyser(); out.connect(ctx.destination); out.connect(meter); const level = new Float32Array(meter.fftSize);
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${line.path}`; let ws = null, over = false, muted = false, lostAt = null, waiting = [], next = 0, turn = 0, playing = new Set(), ended = null, loudest = 0, text = null, began = null, told = null, whole = null;
  const tell = (m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); }, now = () => onSound({ blocked: ctx.state !== "running", speaking: playing.size > 0 });
  ctx.onstatechange = () => { if (!over) now(); };
  const hush = () => { for (const p of playing) { p.onended = null; p.stop(); } playing = new Set(); next = 0; ended = null; now(); };
  // Says also whether anything came out of the page: the state of its sound, and how loud the sentence was. What the loudspeaker does, no page can know.
  const played = () => { if (ended === null || playing.size) return; const n = ended; ended = null; tell({ played: n, sound: ctx.state, level: Math.round(loudest * 100) }); loudest = 0; now(); };
  const measure = setInterval(() => { if (!playing.size) return; meter.getFloatTimeDomainData(level); for (const x of level) loudest = Math.max(loudest, Math.abs(x)); }, 120);
  function start(b, gap = 0.06) { const s = ctx.createBufferSource(); s.buffer = b; s.connect(out); next = Math.max(next, ctx.currentTime + gap); s.start(next); next += b.duration; return s; }
  function play(data) {
    const x = new Int16Array(data); if (!x.length) return; const b = ctx.createBuffer(1, x.length, 16000), to = b.getChannelData(0); for (let i = 0; i < x.length; i++) to[i] = x[i] / 32768;
    const s = start(b), first = !playing.size; began ??= next - b.duration; playing.add(s); s.onended = () => { playing.delete(s); played(); }; if (first) now();
  }
  /** Two short tones: somebody has picked up. */
  function pickedUp() { const rate = 16000, b = ctx.createBuffer(1, rate * 0.45, rate), to = b.getChannelData(0); for (const [at, f] of [[0, 660], [0.16, 880]]) for (let i = 0; i < rate * 0.12; i++) to[at * rate + i] = 0.16 * Math.sin(2 * Math.PI * f * i / rate) * Math.min(1, i / 160, (rate * 0.12 - i) / 160); start(b); }
  let first = true;
  function open() {
    ws = new WebSocket(url); ws.binaryType = "arraybuffer"; const mine = ws;
    ws.onopen = () => { lostAt = null; tell({ sound: ctx.state }); for (const b of waiting) ws.send(b); waiting = []; };
    ws.onmessage = (e) => { if (typeof e.data !== "string") return turn && play(e.data); const m = JSON.parse(e.data); if (m.hush) { hush(); turn = 0; } if (m.play) { turn = m.play; text = m.text ?? null; began = whole = null; told = performance.now() / 1000; if (first) { first = false; pickedUp(); } } if (m.end) { ended = m.end; whole = began === null ? null : next - began; played(); } };
    ws.onclose = () => { if (over || ws !== mine) return; hush(); lostAt ??= Date.now(); if (Date.now() - lostAt > 15_000) return onLost(); setTimeout(() => { if (!over) open(); }, 800); };
  }
  await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))]); await ctx.audioWorklet.addModule("/js/sound.js"); // a blocked page never finishes resume(): the call goes on in writing
  let node = null;
  if (mic) {
    const heard = ctx.createMediaStreamSource(mic); node = new AudioWorkletNode(ctx, "sound", { numberOfOutputs: 0 }); heard.connect(node);
    // Muted means silence, not nothing: the desk then knows that a sentence has ended.
    let told = 0; node.port.onmessage = ({ data: { sound, lost_ms } }) => { if (ws?.readyState !== 1 && !lostAt) return; if (lost_ms > told && ws.readyState === 1) { told = lost_ms; tell({ lost_ms }); } const b = muted ? new ArrayBuffer(sound.byteLength) : sound; if (ws.readyState === 1) ws.send(b); else { waiting.push(b); if (waiting.length > 190) waiting.shift(); } };
  }
  await from; if (!over) open(); now();
  return {
    mute: (on) => { muted = on; for (const t of mic?.getTracks() ?? []) t.enabled = !on; }, speaker: (on) => { out.gain.value = on ? 1 : 0; },
    /** From a tap: the browser lets the page make sound again. -> whether it does */
    async resume() { await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 600))]); now(); return ctx.state === "running"; },
    /** Where the sound can go, as the browser names it. Only shown here, never sent anywhere. Empty where the browser doesn't let a page choose. */
    async outputs() { if (!ctx.setSinkId) return []; return (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "audiooutput" && d.label).map((d) => ({ id: d.deviceId === "default" ? "" : d.deviceId, label: d.label })); },
    choose: (id) => ctx.setSinkId(id),
    /** What the desk is saying or has just said, how many seconds of it were heard, and how long all of it is (null while sound is still coming). A silenced page goes by the clock. */
    telling() { if (text === null) return null; const silent = ctx.state !== "running"; return { text, at: silent ? performance.now() / 1000 - told : began === null ? 0 : Math.max(0, ctx.currentTime - began), total: silent ? null : whole }; },
    close() { if (over) return; hush(); over = true; clearInterval(measure); ctx.onstatechange = null; if (node) node.port.onmessage = null; for (const t of mic?.getTracks() ?? []) t.stop(); ws?.close(); ctx.close().catch(() => {}); },
  };
}
/** The tone one hears while it rings; `loud` when somebody is being called. -> stop() */
export function ringing(loud = false) {
  let c; try { c = wake(); } catch { return () => {}; }
  const g = c.createGain(); g.gain.value = 0; g.connect(c.destination);
  for (const f of [400, 450]) { const o = c.createOscillator(); o.frequency.value = f; o.connect(g); o.start(); o.stop(c.currentTime + 46); }
  for (let t = c.currentTime; t < c.currentTime + 45; t += 3) for (const [at, v] of [[0, loud ? .16 : .06], [.4, 0], [.6, loud ? .16 : .06], [1, 0]]) g.gain.setValueAtTime(v, t + at);
  return () => g.disconnect(); // the call goes on with the same sound
}
