// GET /healthz/rules: can this app read the access rules, with its own copy of the code and the schema? Report setup needs them at every request.
// Whoever publishes new rules asks here first. The file is read afresh each time, nobody else is asked, and the reason for a no stays here.
import { loadPolicy } from "../../../platform/access/lib/policy.mjs";
export function rulesRead(load = loadPolicy) { try { load(); return [200, { ok: true }]; } catch { return [503, { ok: false }]; } }
export function answer(res) { const [code, body] = rulesRead(); res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); }
