// What the inbox page of the server (server/inbox.mjs) and the Inbox in the app say and do alike. One place for both, so neither can differ.
const ZONE = "Africa/Lagos";
export const KIND = { "application/pdf": "PDF", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel" };
export const TEST = "This is our test inbox. Nobody outside gets these emails.";
const fmt = (o) => { const f = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, ...o }); return (d) => f.format(d); }, dayOf = fmt({ day: "numeric", month: "long", year: "numeric" }), clock = fmt({ hour: "2-digit", minute: "2-digit" });
export function when(iso, now = new Date()) { const d = new Date(iso), day = dayOf(d); return `${day === dayOf(now) ? "Today" : day === dayOf(new Date(+now - 864e5)) ? "Yesterday" : day === dayOf(new Date(+now + 864e5)) ? "Tomorrow" : day.replace(` ${dayOf(now).split(" ")[2]}`, "")}, ${clock(d)}`; }
export const bytes = (b) => b < 1e6 ? `${Math.max(1, Math.round(b / 1000))} KB` : `${(b / 1e6).toFixed(1)} MB`;
/** The report on this same site, whatever address the email itself carries. */
export const here = (link) => { try { const u = new URL(link); return /^\/r\/[\w@.-]+$/.test(u.pathname) ? u.pathname + u.search : null; } catch { return null; } };
/** The email's own page runs nothing and fetches nothing: the frame allows no scripts and no forms, its first line forbids every address, and links open in a new tab. */
const RULE = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`;
export const SANDBOX = "allow-popups allow-popups-to-escape-sandbox";
export const mailPage = (html) => `<!doctype html>${RULE}<base target="_blank">${html}`;
/** Its height can't be asked for from outside, so it is guessed from the text. */
export const mailHeight = (text = "") => `${Math.min(42, 15 + text.split("\n").reduce((n, l) => n + (l.trim() ? 1.5 * Math.ceil(l.length / 60) : 0), 0))}rem`;
