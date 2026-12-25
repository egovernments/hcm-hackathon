// A person who leaves at the wrong moment must not stop the server for everybody.   node --test test/chat-late.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "chat-late-"))); // its own invented sign-in file and log, never the real ones
writeFileSync(join(dir, "app.json"), JSON.stringify({ client: "app", issuers: [{ tenant: "TEST", issuer: "http://127.0.0.1:9/realms/test" }] })); process.env.IDENTITY_CLIENT = join(dir, "app.json"); process.env.OPENED = join(dir, "opened");

test("the connection is already gone when the answer starts: a late time-out stays without effect", async () => {
  const engine = http.createServer((q, r) => { r.writeHead(200, { "content-type": "application/json" }); r.write("{"); }); // starts to answer and never ends
  await new Promise((r) => engine.listen(0, "127.0.0.1", r)); process.env.CHAT = `http://127.0.0.1:${engine.address().port}`;
  const real = AbortSignal.timeout, uncaught = [], open = [engine], seen = (e) => uncaught.push(e.name), late = new AbortController(); AbortSignal.timeout = () => late.signal; // the status limit of 6 seconds runs out when this test says so, however busy the machine is
  process.on("uncaughtException", seen);
  try {
    const { chat } = await import("../server/chat.mjs"); let done, reached = false;
    const front = http.createServer((req, res) => { const start = res.flushHeaders; res.flushHeaders = function () { start.call(this); reached = true; this.destroy(); }; done = chat(req, res, "status"); });
    open.push(front); await new Promise((r) => front.listen(0, "127.0.0.1", r));
    await new Promise((r) => http.get(`http://127.0.0.1:${front.address().port}/`, (a) => { a.on("error", () => {}); a.on("close", r); a.resume(); }).on("error", r));
    await done; assert.ok(reached, "the answer had started"); late.abort(new DOMException("too late", "TimeoutError")); await new Promise((r) => setTimeout(r, 100)); assert.deepEqual(uncaught, []);
  } finally { process.off("uncaughtException", seen); AbortSignal.timeout = real; for (const s of open) { s.close(); s.closeAllConnections(); } }
});
