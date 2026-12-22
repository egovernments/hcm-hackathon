// How long a phone on a 400 kbit/s line waits for the first figure, and how much it downloads: node test/slow.mjs [hash,...]
import { launch } from "./browser.mjs"; import { APP } from "./kit.mjs"; const b = await launch();
for (const h of (process.argv[2] ?? "#/home,#/reports,r/smc-2026").split(",")) {
  const x = await b.newContext({ viewport: { width: 390, height: 844 } }); await x.addInitScript(() => { try { localStorage.setItem("cr.person", '"district"'); } catch {} }); const p = await x.newPage(), c = await x.newCDPSession(p); let n = 0; const by = {};
  await c.send("Network.enable"); c.on("Network.responseReceived", (e) => { by[e.requestId] = e.response.url; }); const size = {}; c.on("Network.loadingFinished", (e) => { n += e.encodedDataLength; size[by[e.requestId]] = e.encodedDataLength; });
  await c.send("Network.emulateNetworkConditions", { offline: false, latency: 300, downloadThroughput: 50000, uploadThroughput: 25000 });
  const t = Date.now(); await p.goto(APP + h, { waitUntil: "commit", timeout: 60000 }); const first = await p.waitForFunction(() => /\d%/.test(document.body?.innerText ?? ""), null, { timeout: 90000 }).then(() => Date.now() - t, () => null);
  console.log(h, "first figure after", first === null ? "more than 90 s" : (first / 1000).toFixed(1) + " s", Math.round(n / 1024) + " KB"); Object.entries(size).sort((a, b) => b[1] - a[1]).slice(0, 6).forEach(([u, s]) => console.log("     ", Math.round(s / 1024) + " KB", u.replace(APP, "").slice(0, 70))); await x.close();
}
await b.close();
