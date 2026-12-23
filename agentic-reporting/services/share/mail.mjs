// Email to the test inbox, and nowhere else. The host is fixed to this machine, and every address is checked twice.
import nodemailer from "nodemailer";
import { Refusal } from "./policy.mjs";

const OK = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){0,4}example\.(?:org|com)$/i;
export const allowedAddress = (a) => typeof a === "string" && a.length <= 200 && !a.includes("..") && OK.test(a);
export function mustAllow(a) {
  if (!allowedAddress(a)) throw new Refusal(422, "ADDRESS_NOT_ALLOWED", "This demo only sends to made-up addresses ending in example.org or example.com, and they stay in the test inbox.");
  return a.toLowerCase();
}

/** `inbox`: where a person opens a message. `api`: where this service looks one up; its own setting, so the page can go behind the front door. */
export function makeMailer({ port = Number(process.env.SMTP_PORT ?? 1025), inbox = process.env.INBOX_URL ?? "http://127.0.0.1:8516", api = process.env.INBOX_API || inbox } = {}) {
  api = api.replace(/\/+$/, "");
  if ([25, 465, 587].includes(Number(port))) throw new Error("That is this machine's real mail server. Use the test inbox.");
  const transport = nodemailer.createTransport({ host: "127.0.0.1", port, secure: false, ignoreTLS: true, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 20000, disableFileAccess: true, disableUrlAccess: true });
  return {
    inbox,
    async send({ to, subject, text, html, messageId, attachment }) {
      mustAllow(to);
      await transport.sendMail({
        from: { name: "Campaign reports (demo)", address: "reports@example.org" }, to: { name: "", address: to }, subject, text, html, messageId: `<${messageId}>`,
        headers: { "X-Demo": "Simulated. Test inbox only.", "Auto-Submitted": "auto-generated" },
        attachments: (attachment ? attachment.files ?? [attachment] : []).map((f) => ({ filename: f.name, content: f.bytes, contentType: f.type })),
      });
    },
    /** The inbox's own id for a message, or null. Also how we find out whether a send survived a crash. Throws if the inbox is down. */
    async find(messageId) {
      const r = await fetch(`${api}/api/v1/search?limit=1&query=${encodeURIComponent(`message-id:"${messageId}"`)}`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`test inbox answered ${r.status}`);
      const m = (await r.json()).messages?.[0];
      return m && m.MessageID === messageId ? m.ID : null;
    },
  };
}
