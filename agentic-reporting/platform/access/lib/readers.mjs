// Asks every service that reads the policy whether it still can, with a real sign-in. See readers.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./policy.mjs";
import { clickhouse } from "./clickhouse-http.mjs";
import { warehouse } from "./targets.mjs";
import { token } from "../matrix/tokens.mjs";
export async function askReaders({ host = process.env.READERS_HOST ?? "127.0.0.1" } = {}) {
  const { readers, ask_as } = JSON.parse(readFileSync(join(ROOT, "readers.json"), "utf8"));
  return Promise.all(readers.map(async (r) => {
    if (r.host && r.host !== "127.0.0.1") throw new Error("readers.json: host may only be 127.0.0.1"); // a sign-in is sent there
    const base = { name: r.name, port: r.port, library: r.library };
    try {
      const who = r.ask_as ?? ask_as, t = await token(who.tenant, who.username);
      if (r.ask === "clickhouse") { const w = warehouse(); await clickhouse({ url: w.url, database: w.database, user: `hcm_${who.tenant.toLowerCase()}_${who.username}`, password: t }).run("SELECT 1 n"); return { ...base, ok: true, said: "signed in" }; }
      const x = await fetch(`http://${r.host ?? host}:${r.port}${r.ask}`, { headers: { authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(8000) }), text = await x.text();
      return { ...base, ok: r.expect.includes(x.status), said: r.expect.includes(x.status) ? "answers" : `${x.status} ${text.replace(/\s+/g, " ").slice(0, 220)}` };
    } catch (e) { return { ...base, ok: false, said: (e.cause?.code ?? e.message).slice(0, 220) }; }
  }));
}
/** Services that restart themselves need a moment, so a "no" is asked again for a while. */
export async function waitForReaders(seconds = 30) { let r; for (const end = Date.now() + seconds * 1000; ;) { r = await askReaders(); if (r.every((x) => x.ok) || Date.now() > end) return r; await new Promise((x) => setTimeout(x, 3000)); } }
