// The way to the real model, tried with a small server on this machine in its place: right answers, right costs, and the stop before the limit.
//   node agents/situations/chain-fake.mjs OUT_FOLDER       only where there is no network. The key is made up.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

const outside = Object.values(networkInterfaces()).flat().filter((n) => !n.internal);
if (outside.length) { console.error("There is a network here, so a mistake could reach the real service. Not started."); process.exit(1); }
const ILL = /lying on the floor|gir gayi|open her eyes/, SHORT = /ran out of SPAQ|Rupture|No more medicine|khatam|no more SPAQ/;
let seen = [], out, asked = 0, open = 0, most = 0;
const server = createServer(async (q, r) => {
  let b = ""; for await (const c of q) b += c; const { messages: [{ content }] } = JSON.parse(b); asked++; seen.push(b); most = Math.max(most, ++open); await new Promise((ok) => setTimeout(ok, 300));
  const text = /<from_outside>([\s\S]*?)<\/from_outside>/.exec(content)?.[1] ?? "", place = "Zemebodor/Belepim/Belozu";
  const answer = !content.startsWith("Question:") ? { finding: /unknown/.test(content) ? "stock-out-balance-unknown" : "stock-out-low", reason: "Somebody reported it.", facts_used: ["stock.balance"], proposals: [{ action: "message.staff", role: "district", place, pattern: "stock-out-low", text: null }, { action: "stock.request", role: "warehouse", place, pattern: null, text: "Belozu reports that a medicine ran out. Please find out which one, and send it." }] }
    : { answer: /somebody's health/.test(content) ? (ILL.test(text) ? "yes" : "no") : /has arrived/.test(content.split("\n")[0]) ? "yes" : SHORT.test(text) ? "yes" : "no" };
  open--; r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-6", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer) }], usage: { input_tokens: 700, output_tokens: out } }));
});
server.listen(0, "127.0.0.1"); await once(server, "listening");
for (const [name, tokens] of [["cheap", 60], ["dear", 1400]]) {
  out = tokens; asked = most = 0; const spend = join(mkdtempSync(join(tmpdir(), "fake-spend-")), "spend.db"), result = join(process.argv[2], `${name}.json`); writeFileSync(spend, "");
  const p = spawn(process.execPath, [join(import.meta.dirname, "chain.mjs"), "real", result], { stdio: "inherit", env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), ANTHROPIC_API_KEY: "made-up", ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ENGINE_REAL_MODEL: "claude-sonnet-5-6", ENGINE_SPEND_FILE: spend, ...(process.env.ENGINE_HOME && { ENGINE_HOME: process.env.ENGINE_HOME }) } });
  const [code] = await once(p, "exit"); writeFileSync(join(process.argv[2], `${name}-requests.json`), JSON.stringify(seen.splice(0), null, 1)); const j = JSON.parse(readFileSync(result, "utf8")), billed = asked * (700 * 2 + tokens * 10) / 1e6;
  console.log(`\n=== ${name}: exit ${code}, ${asked} calls reached the server, at most ${most} at once, billed there ${billed.toFixed(4)} USD, counted by us ${j.usd.toFixed(4)} USD, ended: ${j.ended}\n`);
}
server.close(); server.closeAllConnections(); process.exit(0);
