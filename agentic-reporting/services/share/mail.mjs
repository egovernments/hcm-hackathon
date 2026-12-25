// Email to the test inbox, and nowhere else. The host is fixed to this machine, and every address is checked twice.
import { connect } from "node:net";
import nodemailer from "nodemailer";
import { Refusal } from "./policy.mjs";

const OK = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){0,4}example\.(?:org|com)$/i;
export const allowedAddress = (a) => typeof a === "string" && a.length <= 200 && !a.includes("..") && OK.test(a);
export function mustAllow(a) {
  if (!allowedAddress(a)) throw new Refusal(422, "ADDRESS_NOT_ALLOWED", "This demo only sends to made-up addresses ending in example.org or example.com, and they stay in the test inbox.");
  return a.toLowerCase();
}

const TYPES = new Set(["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
const person = (x) => ({ name: x?.Name ?? "", address: x?.Address ?? "" }), everybody = (m) => [m.To, m.Cc, m.Bcc].flatMap((l) => l ?? []).map((x) => x.Address);

/** `inbox`: where a person opens a message. `api`: where this service looks one up; its own setting, so the page can go behind the front door. */
export function makeMailer({ port = Number(process.env.SMTP_PORT ?? 1025), inbox = process.env.INBOX_URL ?? "http://127.0.0.1:8516", api = process.env.INBOX_API || inbox, copy = null } = {}) {
  api = api.replace(/\/+$/, "");
  if ([25, 465, 587].includes(Number(port))) throw new Error("That is this machine's real mail server. Use the test inbox.");
  const transport = nodemailer.createTransport({ host: "127.0.0.1", port, secure: false, ignoreTLS: true, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 20000, disableFileAccess: true, disableUrlAccess: true });
  const get = async (path) => { const r = await fetch(api + path, { signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error(`test inbox answered ${r.status}`); return r; };
  return {
    inbox,
    /** Asks the mail server who it is: true only when it says that it is one of our test inboxes. */
    testInbox: () => new Promise((ok) => {
      const s = connect({ host: "127.0.0.1", port }), end = (yes) => { clearTimeout(timer); s.destroy(); ok(yes); }, timer = setTimeout(() => end(false), 2000);
      s.once("error", () => end(false)); s.once("close", () => end(false)); s.once("data", (b) => end(/^220 .*\((?:Hackathon test|Rehearsal) inbox\)/i.test(b.toString("utf8", 0, 300))));
    }),
    async send({ to, from = "Campaign reports (demo)", account = null, subject, text, html, messageId, attachment }) {
      const attachments = (attachment ? attachment.files ?? [attachment] : []).map((f) => ({ filename: f.name, content: f.bytes, contentType: f.type }));
      mustAllow(to);
      await transport.sendMail({
        from: { name: from, address: "reports@example.org" }, to: { name: "", address: to }, subject, text, html, messageId: `<${messageId}>`,
        headers: { "X-Demo": "Simulated. Test inbox only.", "Auto-Submitted": "auto-generated" },
        attachments,
      });
      // Only after our own inbox has it, and without waiting: outgoing.mjs never throws. Off unless it is set up.
      if (copy && account) copy({ account, subject, text, html, messageId, attachments });
    },
    /** The inbox's own id for a message, or null. Also how we find out whether a send survived a crash. Throws if the inbox is down. */
    async find(messageId) {
      const r = await fetch(`${api}/api/v1/search?limit=1&query=${encodeURIComponent(`message-id:"${messageId}"`)}`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`test inbox answered ${r.status}`);
      const m = (await r.json()).messages?.[0];
      return m && m.MessageID === messageId ? m.ID : null;
    },
    // For mailbox.mjs, which decides who may see what. Never call these for anything a person asks without going through it.
    async sentTo(address) {
      const r = await get(`/api/v1/search?limit=500&query=${encodeURIComponent(`to:"${mustAllow(address)}"`)}`);
      return ((await r.json()).messages ?? []).map((m) => ({ id: m.ID, messageId: m.MessageID, from: person(m.From), to: everybody(m), subject: m.Subject ?? "", at: new Date(m.Created).toISOString(), files: m.Attachments ?? 0 }));
    },
    async open(id) {
      const m = await (await get(`/api/v1/message/${encodeURIComponent(id)}`)).json();
      return { id: m.ID, messageId: m.MessageID, from: person(m.From), to: everybody(m), subject: m.Subject ?? "", at: new Date(m.Date).toISOString(), text: m.Text ?? "", html: m.HTML ?? "", files: (m.Attachments ?? []).map((a) => ({ part: a.PartID, name: a.FileName || "file", type: TYPES.has(a.ContentType) ? a.ContentType : "application/octet-stream", size: a.Size })) };
    },
    async part(id, part) { return Buffer.from(await (await get(`/api/v1/message/${encodeURIComponent(id)}/part/${encodeURIComponent(part)}`)).arrayBuffer()); },
  };
}
