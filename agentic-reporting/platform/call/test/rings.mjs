// Does an open page ring, in every state it can be in, and is the ringing silent once somebody has picked up? In a real browser, through a proxy that holds every answer back until it is complete. Costs nothing.
//   PLAYWRIGHT=… CHROME=… node test/rings.mjs
import { createServer, request } from "node:http";
import { connect as plug } from "node:net";
import { createRequire } from "node:module";
import { fakeDeepgram } from "./fake-deepgram.mjs";
import { call, engine, port } from "./world.mjs";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright"), door = await engine(), dg = await fakeDeepgram(await port()), ENV = { CALL_LINE: "voice", DEEPGRAM_API_KEY: "made-up", CALL_TEST_DEEPGRAM: dg.url, CALL_RING_MS: "200" }, bad = []; let browser, desk = await call(door, ENV);
/** The proxy. It hands on nothing of an answer before its end; sound goes through as it is. cut: nobody gets through. */
const inner = new URL(desk.base), at = await port(), way = { cut: false }, outer = `http://127.0.0.1:${at}`, mine = (h) => ({ ...h, host: inner.host, ...(h.origin && { origin: desk.base }) });
const proxy = createServer((req, res) => { if (way.cut) { res.writeHead(502); return res.end(); } const r = request(desk.base + req.url, { method: req.method, headers: mine(req.headers) }, (a) => { const all = []; a.on("data", (b) => all.push(b)); a.on("end", () => { res.writeHead(a.statusCode, a.headers); res.end(Buffer.concat(all)); }); a.on("error", () => res.destroy()); }); r.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); }); res.on("close", () => r.destroy()); req.pipe(r); });
proxy.on("upgrade", (req, socket, head) => { const s = plug(Number(inner.port), "127.0.0.1", () => { s.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(mine(req.headers)).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`); s.write(head); s.pipe(socket); socket.pipe(s); }); for (const x of [s, socket]) x.on("error", () => { s.destroy(); socket.destroy(); }); });
await new Promise((r) => proxy.listen(at, "127.0.0.1", r));
/** What the ringing sends to the loudspeaker goes to a meter, too; the desk's voice doesn't. late: the page hears only after so many ms that somebody has picked up. */
const listen = (late) => {
  navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream; AudioContext.prototype.createMediaStreamSource = function () { return this.createGain(); };
  const join = AudioNode.prototype.connect, meters = []; globalThis.log = []; const put = (what) => globalThis.log.push([Math.round(performance.now()), what]);
  AudioNode.prototype.connect = function (to, ...x) { if (this instanceof OscillatorNode) to.ringing = true; if (this instanceof GainNode && to instanceof AudioDestinationNode) { const m = to.context.createAnalyser(); m.from = this; meters.push(m); join.call(this, m); } return join.call(this, to, ...x); };
  setInterval(() => { const x = new Float32Array(2048); for (const m of meters) { if (!m.from.ringing || m.context.state !== "running") continue; m.getFloatTimeDomainData(x); if (x.some((v) => Math.abs(v) > 0.02)) return put("tone"); } }, 100);
  const WS = globalThis.WebSocket; globalThis.WebSocket = class extends WS { constructor(...a) { super(...a); this.addEventListener("message", (e) => { if (typeof e.data === "string" && JSON.parse(e.data).play) put("desk"); }); } };
  if (late) { const ask = globalThis.fetch; globalThis.fetch = async (u, o) => { const r = await ask(u, o); if (/\/now/.test(u)) await new Promise((go) => setTimeout(go, late)); return r; }; const ES = globalThis.EventSource; globalThis.EventSource = class extends ES { set onmessage(f) { super.onmessage = (e) => setTimeout(() => f(e), late); } }; }
};
async function hear(name, late, person, begin) {
  const c = await browser.newContext(), p = await c.newPage(); p.setDefaultTimeout(30_000); await p.addInitScript(listen, late);
  try {
    await p.goto(outer); await p.waitForSelector("#who"); await p.selectOption("#who", person); await p.waitForTimeout(800);
    for (const round of [1, 2]) {
      await p.evaluate(() => { globalThis.log.length = 0; }); await begin(p); await p.waitForFunction(() => globalThis.log.some((x) => x[1] === "desk"), null, { timeout: 30_000 }); await p.waitForTimeout(7000);
      const log = await p.evaluate(() => globalThis.log), at = log.find((x) => x[1] === "desk")[0], before = log.filter((x) => x[1] === "tone" && x[0] < at).length, after = log.filter((x) => x[1] === "tone" && x[0] > at + 300).map((x) => ((x[0] - at) / 1000).toFixed(1));
      console.log(`${name}, call ${round}: tone heard ${before} times before the desk's voice, ${after.length} times after it${after.length ? ` (until ${after.at(-1)} s)` : ""}`); if (!before) bad.push(`${name} ${round}: no ringing at all`); if (after.length) bad.push(`${name} ${round}: rings on`);
      await p.locator(".stop").first().click(); await p.waitForSelector("[data-view=ended]"); await p.getByRole("button", { name: "Back" }).click(); await p.waitForTimeout(500);
    }
  } catch (e) { bad.push(`${name}: ${e.message.split("\n")[0]}`); } finally { await c.close(); }
}
const says = (p, state) => p.waitForFunction((s) => document.querySelector(".ring-hint")?.textContent.startsWith(s), state), READY = "Ready: the desk can call you here", AWAY = "Not connected, trying again";
/** Daniel's page stays open while things happen to the server, the engine and the way between them; nobody loads it again. */
async function open(name, run) {
  const c = await browser.newContext(), p = await c.newPage(); p.setDefaultTimeout(20_000);
  try { await p.goto(outer); await p.waitForSelector("#who"); await p.selectOption("#who", "district"); await says(p, READY); await run(p, c); console.log(`${name}: right`); } catch (e) { bad.push(`${name}: ${e.message.split("\n")[0]}`); } finally { way.cut = false; door.ring.call = null; await c.close(); }
}
const rings = async (p) => { door.ring.start("district"); await p.waitForSelector("[data-view=ringing]", { timeout: 6000 }); };
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
  await open("an open page rings", rings);
  await open("the way was cut for a while", async (p) => { way.cut = true; await says(p, AWAY); way.cut = false; await says(p, READY); await rings(p); });
  await open("the engine was restarted", async (p) => { await door.off(); await says(p, AWAY); await door.on(); await says(p, READY); await rings(p); });
  await open("the call server was restarted", async (p) => { await desk.close(); await says(p, AWAY); desk = await call(door, ENV, undefined, desk.base); await says(p, READY); await rings(p); });
  await open("the sign-in has ended", async (p, c) => { await c.clearCookies(); await says(p, "Sign in again"); });
  const go = (p) => p.click(".go"), called = async (p) => { await rings(p); await p.waitForTimeout(1500); await p.click(".go"); };
  await hear("calling the desk", 0, "supervisor-3", go); await hear("calling the desk, the page hears late", 5000, "supervisor-3", go); await hear("called by the desk", 0, "district", called);
} finally { await browser?.close(); proxy.closeAllConnections(); proxy.close(); await desk.close(); dg.close(); await door.close(); }
console.log(bad.length ? `PROBLEM ${bad.join("; ")}` : "Every open page rings, and the ringing ends with the desk's voice."); process.exit(bad.length ? 1 : 0);
