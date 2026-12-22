// fetch(), and for a rehearsal the way in through its trial door: HCM_TRIAL_DOOR=127.0.0.1:18443 and HCM_TRIAL_CERT=<cert.pem>.
// Only names that end in .trial.test go there. The host name and the certificate are checked as usual.
import { readFileSync } from "node:fs"; import { request } from "node:https";
export function ask(u, o = {}) {
  const w = new URL(u), door = process.env.HCM_TRIAL_DOOR; if (!door || !w.hostname.endsWith(".trial.test")) return fetch(u, o);
  const [host, port] = door.split(":"), body = o.body === undefined ? null : Buffer.from(String(o.body));
  return new Promise((ok, no) => {
    const q = request({ host, port, servername: w.hostname, ca: readFileSync(process.env.HCM_TRIAL_CERT), path: w.pathname + w.search, method: o.method ?? "GET", signal: o.signal, headers: { ...o.headers, host: w.host, ...(body ? { "content-length": body.length } : {}) } }, (r) => {
      const parts = []; r.on("data", (x) => parts.push(x)); r.on("error", no); r.on("end", () => {
        const all = Buffer.concat(parts), text = async () => all.toString("utf8");
        ok({ status: r.statusCode, ok: r.statusCode < 300, headers: { get: (k) => { const v = r.headers[k.toLowerCase()]; return Array.isArray(v) ? v.join(", ") : v ?? null; }, getSetCookie: () => r.headers["set-cookie"] ?? [] }, text, json: async () => JSON.parse(await text()), arrayBuffer: async () => all });
      });
    }); q.on("error", no); q.end(body ?? undefined);
  });
}
