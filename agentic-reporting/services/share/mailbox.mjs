// The inbox of whoever is signed in: their own emails, read from our own mail server. That server shows everybody's mail to whoever may open it,
// so nobody is sent there. An email is somebody's only when BOTH are true: this service sent it to their account, and it went to the address their
// account has now. Mails to the made-up people of the demo menu share some addresses; the first rule keeps them apart.
import * as P from "./policy.mjs";

const { Refusal } = P, SHOWN = 200, HOST = "@hack-share.example.org";
const same = (a, b) => Boolean(a) && String(a).trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

export function makeMailbox({ db, store, mailer, engine, clock }) {
  const gone = () => { throw new Refusal(404, "NOT_FOUND", "There is no such email in your inbox."); };
  const away = () => { throw new Refusal(503, "INBOX_AWAY", "Your inbox can't be opened right now. Your emails are safe. Try again in a minute."); };
  const fromServer = async (work) => { try { return await work(); } catch (e) { if (e instanceof Refusal) throw e; away(); } };
  const row = (me, id) => db.get("SELECT * FROM messages WHERE id = ? AND to_key = ? AND channel = 'email' AND simulated = 0 AND status = 'sent'", String(id), me.id);
  const isRead = (id) => Boolean(db.get("SELECT 1 FROM mail_read WHERE message_id = ?", id));
  /** What this service knows of the email: which report, and who sent it. The words of the email itself come from the mail server. */
  function about(me, m) {
    const d = JSON.parse(m.detail), item = m.item_id ? store.row(m.item_id) : null, by = m.run_id ? db.get("SELECT by FROM runs WHERE id = ?", m.run_id)?.by : null; let may = false;
    // A ready-made report set up for them (setup.mjs) opens as itself; everything else only while they still have access.
    try { if (item) { store.open(me, item.id, item.kind); may = true; } } catch { /* no longer shared with them */ }
    return { id: m.id, unread: !isRead(m.id), from_engine: Boolean(d.engine), by: by ? store.who(by).label : null, report: item ? { id: item.id, title: store.titleFor(me, item), version: m.version ?? null, link: may ? engine.linkFor({ id: item.id }, me, d.place, m.version, { dates: d.linkDates }) : null } : null };
  }
  /** The newest first. Each one is looked up in both places; one that is missing in either isn't shown. */
  async function mine(me) {
    if (!me.email) return [];
    const rows = new Map(db.all("SELECT * FROM messages WHERE to_key = ? AND channel = 'email' AND simulated = 0 AND status = 'sent' ORDER BY at DESC LIMIT 1000", me.id).map((m) => [m.id + HOST, m])); if (!rows.size) return [];
    return (await fromServer(() => mailer.sentTo(me.email))).filter((x) => rows.has(x.messageId) && x.to.length === 1 && same(x.to[0], me.email)).map((x) => ({ x, m: rows.get(x.messageId) })).sort((a, b) => b.x.at.localeCompare(a.x.at)).slice(0, SHOWN);
  }
  async function list(me) {
    const all = await mine(me), emails = all.map(({ x, m }) => ({ ...about(me, m), from: x.from, subject: x.subject, at: x.at, files: x.files }));
    return { unread: emails.filter((e) => e.unread).length, emails };
  }
  const unread = async (me) => ({ unread: (await mine(me)).filter(({ m }) => !isRead(m.id)).length });
  async function email(me, id) {
    const m = row(me, id); if (!m || !me.email) gone();
    const x = await fromServer(async () => { const at = await mailer.find(m.id + HOST); return at ? mailer.open(at) : null; });
    if (!x || x.messageId !== m.id + HOST || x.to.length !== 1 || !same(x.to[0], me.email)) gone();
    return { m, x };
  }
  async function one(me, id) { const { m, x } = await email(me, id); return { email: { ...about(me, m), from: x.from, subject: x.subject, at: x.at, text: x.text, html: x.html, files: x.files.map((f, i) => ({ n: i + 1, name: f.name, type: f.type, size: f.size })) } }; }
  async function file(me, id, n) {
    const { m, x } = await email(me, id), f = /^\d{1,2}$/.test(n) ? x.files[Number(n) - 1] : null; if (!f) gone();
    const bytes = await fromServer(() => mailer.part(x.id, f.part)); store.audit(me, "mail.file", { item: m.item_id ? store.row(m.item_id) : undefined, message: m.id, file: f.name });
    return { file: bytes, type: f.type, name: f.name.replace(/[^\w .()-]+/g, "_").slice(0, 120) || "file", notes: [] };
  }
  function mark(me, id, read) {
    if (typeof read !== "boolean") throw new Refusal(422, "READ", "Say whether it is read: true or false.");
    const m = row(me, id); if (!m) gone();
    if (read) db.run("INSERT OR IGNORE INTO mail_read (message_id, at) VALUES (?, ?)", m.id, clock().toISOString()); else db.run("DELETE FROM mail_read WHERE message_id = ?", m.id);
    return { read };
  }
  return { list, unread, one, file, mark };
}
