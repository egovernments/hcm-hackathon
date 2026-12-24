// The two requests to Deepgram: listening (Flux, /v2/listen) and speaking (Aura on /v1/speak, Flux on /v2/speak). The key lives only in this closure.
// Every request opts out of Deepgram's model improvement and hides the hint words from its usage records. Errors carry a status, never an answer's text.
import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import https from "node:https";
import WebSocket from "ws";

const bind = (f) => AsyncLocalStorage.bind(f); // so that an error in here is known to belong to its call (lib/calls.mjs)
const HOST = "api.eu.deepgram.com"; // in the EU: nearer, and the sound is processed there
/** voices: the desk's own, then the one that takes over (lib/line-voice.mjs).
 *  One entry per language that is built. French and Hindi would listen with flux-general-multi and a language_hint; neither voice family was checked for them (docs of 23 December 2026). */
export const LANGUAGES = { en: { ear: { model: "flux-general-en" }, voices: ["flux-tobi-en", "aura-2-harmonia-en"], medicines: ["SPAQ", "sulfadoxine-pyrimethamine", "amodiaquine", "malaria", "side effect"] } };

// How sure Flux must be that somebody has finished, and how long a silence ends a sentence anyway. Measured on 23 December 2026: at 0.5 it cut
// "No, Belepim, not Belozu" in two; with these values a pause for thought of 0.9 seconds stays inside the sentence.
const SURE = "0.6", SILENCE = "1500";
/** `test`: another address, only on this machine. The key must never go anywhere but to Deepgram. */
export function makeDeepgram({ key, language = "en", test = null }) {
  const set = LANGUAGES[language]; if (!set) throw new Error(`Calls aren't built for the language "${language}".`);
  if (test && new URL(test).hostname !== "127.0.0.1") throw new Error("Deepgram's address can't be changed.");
  const base = test ?? `https://${HOST}`, headers = { authorization: `Token ${key}` }, fail = (code) => Object.assign(new Error("Deepgram can't be used right now."), { code });
  const agent = new (test ? http : https).Agent({ keepAlive: true, maxSockets: 6 });
  return {
    /** Sound: 16 kHz, 16 bit, one channel. `on`: { turn({ event, transcript, audio_window_end }), closed() } */
    listen(terms, on, wait = 4000) {
      const q = new URLSearchParams({ ...set.ear, encoding: "linear16", sample_rate: "16000", eot_threshold: SURE, eager_eot_threshold: "0.3", eot_timeout_ms: SILENCE, mip_opt_out: "true", redact_usage: "true" });
      for (const t of new Set([...terms, ...set.medicines])) q.append("keyterm", t);
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${base.replace(/^http/, "ws")}/v2/listen?${q}`, { headers, handshakeTimeout: wait }); let open = false;
        const no = (code) => { if (!open) { open = true; ws.terminate(); reject(fail(code)); } };
        ws.on("unexpected-response", (_q, r) => no(`deepgram_${r.statusCode}`)); ws.on("error", () => no("deepgram_unreachable"));
        ws.on("open", () => { open = true; resolve({ send: (b) => { if (ws.readyState === WebSocket.OPEN) ws.send(b); }, end: () => { if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"CloseStream"}'); }, cut: () => ws.terminate() }); });
        ws.on("message", bind((data, binary) => { if (binary) return; let m; try { m = JSON.parse(data); } catch { return; } if (m.type === "TurnInfo") on.turn(m); else if (m.type === "Error" || m.type === "FatalError") ws.terminate(); }));
        ws.on("close", () => { if (open) on.closed(); });
      });
    },
    /** voice: a model name, "aura-2-…" or "flux-…". -> the sound piece by piece, as soon as it comes. The connection is kept open for the next sentence. */
    async *speak(text, { voice = set.voices[0], wait = 8000, signal } = {}) {
      const q = new URLSearchParams({ model: voice, encoding: "linear16", sample_rate: "16000", container: "none", mip_opt_out: "true" }), url = new URL(`${base}/${voice.startsWith("flux-") ? "v2" : "v1"}/speak?${q}`), body = JSON.stringify({ text });
      let req; const r = await new Promise((resolve, reject) => {
        req = (test ? http : https).request(url, { method: "POST", agent, signal, headers: { ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, resolve);
        req.setTimeout(wait, () => req.destroy()); req.on("error", () => reject(fail("deepgram_unreachable"))); req.end(body);
      });
      if (r.statusCode !== 200) { r.resume(); throw fail(`deepgram_${r.statusCode}`); }
      try { for await (const b of r) yield b; } catch { throw fail("deepgram_broke_off"); }
    },
  };
}
