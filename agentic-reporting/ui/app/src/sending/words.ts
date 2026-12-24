/* A schedule in words. The service says when and why; this only joins what it gives. */
export type Run = { id: string; trigger: string; startedAt: string; status: string; reason: string | null; summary: string | null; deliveries: { id: string; to: { label: string }; channel: string; status: string; error: string | null }[] };
export type Plan = { id: string; name: string; report: { id: string; title: string }; plain: string; status: string; finished: boolean; draft: boolean; active: boolean; channels: { channel: string; format: string | null; /** Every file of it; `format` is only the first. */ formats?: string[] }[]; to: { key: string; label: string }[]; nextRunAt: string | null; startNote: string | null; lastRun: Run | null };
export const STATE: Record<string, string> = { planned: "On", sending: "Being sent now", sent: "Sent", partly_sent: "Sent, but not to everyone", not_sent: "Not sent", paused: "Switched off", stopped: "Stopped", draft: "Not switched on yet" };
const and = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
const FILE: Record<string, string> = { pdf: "PDF", docx: "Word", xlsx: "Excel" }, WAY: Record<string, string> = { sms: "SMS", whatsapp: "WhatsApp" };
export const whoOf = (s: Pick<Plan, "to">) => { const l = s.to.map((x) => x.label.replace(/^Every /, "every ")); return l.length > 4 ? `${l.slice(0, 3).join(", ")} and ${l.length - 3} more` : and(l); };
/** Every way it goes out: the email with its files, then the messages, which stay on this machine for now. */
export const fileOf = (s: Pick<Plan, "channels">) => {
  const mails = s.channels.filter((c) => c.channel === "email"), files = [...new Set(mails.flatMap((c) => c.formats ?? [c.format]))].filter((f): f is string => !!f && f !== "link"), other = [...new Set(s.channels.filter((c) => c.channel !== "email").map((c) => WAY[c.channel] ?? c.channel))];
  return [mails.length && (files.length ? `By email, with ${and(files.map((f) => FILE[f] ?? f))}.` : "By email, with a link and no file."), other.length && `By ${and(other)}, simulated: nothing leaves this service.`].filter(Boolean).join(" ");
};
/** Where a report's sending is changed: Report setup if it was made there, the editor for every other one. */
export const changeAt = (report: string, setUp: boolean) => `#/${setUp ? "setup" : "report"}/${encodeURIComponent(report)}`;
/** The report's name comes first, as under Templates. The schedule's own name only where it says something else. */
export const ownName = (s: Pick<Plan, "name" | "report">) => (s.name.trim().toLowerCase() === s.report.title.trim().toLowerCase() ? "" : s.name.trim());
export const bothNames = (s: Pick<Plan, "name" | "report">) => [s.report.title, ownName(s)].filter(Boolean).join(", ");
/** The service starts a schedule within seconds. A time that passed a minute ago is therefore not "next" any more. */
export const isDue = (s: Pick<Plan, "active" | "nextRunAt">, now = Date.now()) => s.active && !!s.nextRunAt && now - Date.parse(s.nextRunAt) > 6e4;
/** Milliseconds until the list is worth asking for again: shortly after the next sending, at least a minute from now. A day or more: not at all. */
export const askAgainIn = (all: Pick<Plan, "active" | "nextRunAt">[], now = Date.now()) => { const at = Math.min(...all.filter((s) => s.active && s.nextRunAt).map((s) => Date.parse(s.nextRunAt!))), wait = Math.max(6e4, at + 6.1e4 - now); return wait < 864e5 ? wait : null; };
