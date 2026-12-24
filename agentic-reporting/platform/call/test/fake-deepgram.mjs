// Plays Deepgram on 127.0.0.1, in the form of its documentation of 23 December 2026. It "hears" the next of `words` whenever loud sound arrives.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { SAY } from "../lib/words.mjs";

export const loud = (ms = 80) => { const b = Buffer.alloc(ms * 32); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 5)), i * 2); return b; }, silent = (ms = 80) => Buffer.alloc(ms * 32);
export async function fakeDeepgram(port, { words = [] } = {}) {
  const me = { asked: [], words, open: new Set(), refuse: false, noFlux: false, mute: false, heardBytes: 0, spoken: [], url: `http://127.0.0.1:${port}` };
  const http = createServer(async (req, res) => { const parts = []; for await (const b of req) parts.push(b); me.asked.push({ url: req.url, auth: req.headers.authorization }); if (me.mute || (me.noFlux && req.url.startsWith("/v2/")) || !/^\/v[12]\/speak/.test(req.url)) { res.writeHead(500); return res.end("secret words of the provider"); } me.spoken.push(JSON.parse(Buffer.concat(parts)).text); res.writeHead(200); res.write(loud(101).subarray(0, 3001)); setTimeout(() => res.end(loud(101).subarray(3001)), 20); });
  const wss = new WebSocketServer({ noServer: true });
  http.on("upgrade", (req, socket, head) => {
    me.asked.push({ url: req.url, auth: req.headers.authorization }); if (me.refuse) return socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    wss.handleUpgrade(req, socket, head, (ws) => {
      me.open.add(ws); ws.on("close", () => me.open.delete(ws)); let ms = 0, text = "", quiet = 0, turn = 0; ws.send(JSON.stringify({ type: "Connected" }));
      const say = (event, transcript) => ws.send(JSON.stringify({ type: "TurnInfo", event, turn_index: turn, transcript, audio_window_end: ms / 1000, end_of_turn_confidence: 0.9, ...(event === "EndOfTurn" && { trigger: "model" }) }));
      ws.on("message", (b, binary) => {
        if (!binary) { if (text) say("Update", text); return ws.terminate(); }
        me.heardBytes += b.length; ms += b.length / 32; const isLoud = Math.abs(b.readInt16LE(10)) > 500 || Math.abs(b.readInt16LE(30)) > 500;
        if (isLoud) { quiet = 0; if (!text && me.words.length) { text = me.words[0]; say("StartOfTurn", text.split(" ")[0]); say("Update", text); } } else if (text && ++quiet >= 4) { const t = text; text = ""; me.words.shift(); say("EndOfTurn", t); turn++; }
      });
    });
  });
  await new Promise((r) => http.listen(port, "127.0.0.1", r)); me.drop = () => { for (const w of me.open) w.terminate(); }; me.close = () => { me.drop(); http.closeAllConnections(); http.close(); }; return me;
}
/** Tones in place of the desk's fixed sentences, whose real sound isn't in this copy. -> the folder, for CALL_FIXED */
export function tones(dir, voices) {
  for (const voice of voices) {
    const list = {}; mkdirSync(join(dir, voice), { recursive: true });
    for (const [name, text] of Object.entries(SAY)) if (typeof text === "string") { list[name] = { text, voice }; writeFileSync(join(dir, voice, `${name}.s16`), loud(60)); }
    writeFileSync(join(dir, voice, "voices.json"), JSON.stringify(list));
  }
  return dir;
}
