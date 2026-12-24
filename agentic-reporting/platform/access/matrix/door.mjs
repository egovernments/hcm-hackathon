// fetch(), and for a rehearsal the way in through its trial door: HCM_TRIAL_DOOR=127.0.0.1:18443 and HCM_TRIAL_CERT=<cert.pem>.
// Only names that end in .trial.test go there. The host name and the certificate are checked as usual.
// A live sign-in page may stand behind another sign-in. For the ordinary questions on live, HCM_LIVE_DOOR=127.0.0.1:18444 leads to it through the test door on this
// machine, and only when somebody has agreed to that run. Its certificate is new at every start and kept nowhere, so it can't be checked: that is why only 127.0.0.1 is allowed.
import { readFileSync } from "node:fs"; import { request } from "node:https";
// Superset is entered by its public name as well: the sign-in service sends people back to that name only, and answers 400 to any other.
export const LIVE_SUPERSET = process.env.HCM_LIVE_SUPERSET ?? "https://reports.example.org/superset";
const LIVE_SIGNIN = process.env.HCM_LIVE_SIGNIN ?? "https://signin.example.org";
const mayPass = (w) => w.origin === LIVE_SIGNIN || `${w.origin}${w.pathname}/`.startsWith(`${LIVE_SUPERSET}/`);
export async function ask(u, o = {}) {
  const w = new URL(u), live = process.env.HCM_LIVE_DOOR && mayPass(w), door = live ? process.env.HCM_LIVE_DOOR : process.env.HCM_TRIAL_DOOR; if (!door || !(live || w.hostname.endsWith(".trial.test"))) return fetch(u, o);
  if (live && !/^127\.0\.0\.1:\d+$/.test(door)) throw new Error("HCM_LIVE_DOOR must be a door on this machine (127.0.0.1).");
  const [host, port] = door.split(":"), body = o.body === undefined ? null : Buffer.from(String(o.body));
  return new Promise((ok, no) => {
    const q = request({ host, port, servername: w.hostname, ...(live ? { rejectUnauthorized: false } : { ca: readFileSync(process.env.HCM_TRIAL_CERT) }), path: w.pathname + w.search, method: o.method ?? "GET", signal: o.signal, headers: { ...o.headers, host: w.host, ...(body ? { "content-length": body.length } : {}) } }, (r) => {
      const parts = []; r.on("data", (x) => parts.push(x)); r.on("error", no); r.on("end", () => {
        const all = Buffer.concat(parts), text = async () => all.toString("utf8");
        ok({ status: r.statusCode, ok: r.statusCode < 300, headers: { get: (k) => { const v = r.headers[k.toLowerCase()]; return Array.isArray(v) ? v.join(", ") : v ?? null; }, getSetCookie: () => r.headers["set-cookie"] ?? [] }, text, json: async () => JSON.parse(await text()), arrayBuffer: async () => all });
      });
    }); q.on("error", no); q.end(body ?? undefined);
  });
}
