// A copy of an email to a real address, through a mail provider that takes SMTP. OFF unless SHARE_OUTGOING=on and the file below says how.
// Our own inbox always gets every email first and stays the record; a copy that fails is only noted. The file, state/keys/outgoing.json, mode 600:
//   { "host": "smtp.resend.com", "port": 2465, "user": "resend", "key": "...", "from": "reports@our-domain", "to": { "HCMDEMO.district": "their real address" }, "most": 50 }
// `to` is the whole list: only these accounts, only these addresses. Nobody else ever gets a copy, whatever a report or a schedule says.
import { readFileSync, statSync } from "node:fs";
import nodemailer from "nodemailer";

const HOSTS = { "smtp.resend.com": [465, 2465] }, ADDRESS = /^[^\s@<>",;]{1,64}@[^\s@<>",;]{1,190}\.[a-z]{2,24}$/i; // TLS from the first byte; this machine's own mail server is not on the list
const STAYS = "This email stays in a test inbox.";
export function loadOutgoing({ on, file, log = console.log, connect = (o) => nodemailer.createTransport(o), clock = () => new Date() }) {
  if (!on) return null;
  const off = (why) => { log(`copies to real addresses stay off: ${why}`); return null; }; let c;
  try { if (statSync(file).mode & 0o077) return off("others can read the settings file"); c = JSON.parse(readFileSync(file, "utf8")); } catch { return off("the settings file is missing or can't be read"); }
  const to = new Map(Object.entries(c.to ?? {})); if (!HOSTS[c.host]?.includes(c.port)) return off("not a server and port we know");
  if (!c.user || !c.key || !ADDRESS.test(c.from ?? "")) return off("user, key or sender is missing"); if (!to.size || ![...to].every(([k, v]) => /^[A-Z]+\.[\w-]+$/.test(k) && typeof v === "string" && ADDRESS.test(v))) return off("the list of people is empty or has a wrong line");
  const transport = connect({ host: c.host, port: c.port, secure: true, auth: { user: c.user, pass: c.key }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 20000, disableFileAccess: true, disableUrlAccess: true }), most = Number.isInteger(c.most) ? c.most : 50;
  let day = "", sent = 0; log(`copies to real addresses are on for ${to.size} ${to.size === 1 ? "person" : "people"}, ${most} a day at most`);
  /** Resolves to "copied", "not on the list", "enough for today" or "failed"; never throws, never writes an address or a key to the log. */
  return async ({ account, messageId, ...mail }) => {
    const real = account && to.get(account); if (!real) return "not on the list";
    const today = clock().toISOString().slice(0, 10); if (day !== today) { day = today; sent = 0; } if (sent >= most) { log("copy to a real address: enough for today"); return "enough for today"; } sent++;
    const honest = (t) => t?.replaceAll(STAYS, "This is a copy, sent to your own address for the demo."); // the sentence that it stays in the test inbox is not true for a copy
    try { await transport.sendMail({ ...mail, text: honest(mail.text), html: honest(mail.html), from: { name: "Campaign reports (demo)", address: c.from }, to: { name: "", address: real }, messageId: `<${messageId}>`, headers: { "Resend-Idempotency-Key": messageId, "Auto-Submitted": "auto-generated" } }); return "copied"; }
    catch (e) { log(`copy to a real address failed: ${/^[A-Z]{3,20}$/.test(e.code ?? "") ? e.code : e.name}`); return "failed"; }
  };
}
