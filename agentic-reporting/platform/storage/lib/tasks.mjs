// Long work with a list you can come back to (docs/CHAT-API.md). A task is one small JSON file, so it survives a restart; the person's sign-in is
// kept in memory only, so work that hadn't finished by then says "Sign in again" and never runs with other rights.
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canDo, covers } from "../../access/lib/policy.mjs";
import { person, policy, Refused } from "./signin.mjs";
import { body, json } from "./web.mjs";

const TYPES = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
const ACTION = { pdf: "export_pdf", docx: "export_word", xlsx: "export_excel", pptx: "export_powerpoint" };
const OPEN = ["waiting", "working"], AGAIN = ["failed", "cancelled", "expired"], ENDED = ["ready", ...AGAIN], DAY = 86400_000;
const WORDS = {
  sign_in_again: "Your sign-in ran out before this could be made. Sign in again, then press Try again.",
  wrong_sign_in: "This sign-in can't be used to make files. Open the report in the app and make the file there.",
  interrupted: "The service restarted while this was being made. Press Try again.",
  renderer_not_safe: "Files can't be made right now, because the file maker doesn't check who is asking yet. Nothing was made.",
  renderer_down: "The file maker is not answering. Try again in a few minutes.",
  too_slow: "This took too long. Use fewer sections or fewer dates, then try again.",
  too_big: "This report is too big for one file. Use fewer sections or fewer dates.",
  busy: "Too many files are being made right now. Try again in a minute.",
  no_access: "You don't have access to something in this report. Take it out, then try again.",
  failed: "The file could not be made. Try again; if it fails twice, tell the support team.",
};
export class Failed extends Error { constructor(code, message) { super(message ?? WORDS[code]); this.code = code; } }
const audienceOf = (token) => [JSON.parse(Buffer.from(token.split(".")[1], "base64url")).aud].flat();

/** What the person could see when the file was made, kept to compare with what they may see on the day they open it. */
const rightsOf = (who) => ({ role: who.role, version: who.version, places: who.places === "all" ? "all" : who.places.map((p) => Object.values(p).join("/")), campaigns: who.campaigns,
  shown: ["measures", "splits"].flatMap((g) => Object.entries(who[g] ?? {}).filter(([, x]) => x.how === "shown").map(([k]) => `${g}.${k}`)) });
function stillMay(r, who) {
  if (r.version !== who.version || !r.campaigns.every((c) => who.campaigns.includes(c))) return false;
  if (r.places === "all" ? who.places !== "all" : !r.places.every((p) => covers(who, p))) return false;
  return r.shown.every((x) => { const i = x.indexOf("."); return who[x.slice(0, i)]?.[x.slice(i + 1)]?.how === "shown"; });
}

// 280 seconds: Node's own fetch gives up after 300 without an answer. A dashboard as PDF took 92 on a busy machine.
/** The report kind. Our own token never exists here: the renderer, or the bridge for its drafts, is called with the person's. */
export function reportMaker({ renderer, bridge, seconds = 280, slowAfter = 45 }) {
  let safe = 0;
  const post = async (url, token, b, signal) => {
    let r; try { r = await fetch(url, { method: "POST", signal, headers: { "content-type": "application/json", "x-app": "tasks", authorization: `Bearer ${token}` }, body: JSON.stringify(b) }); }
    catch (e) { if (e.name === "TimeoutError") throw new Failed("too_slow"); if (e.name === "AbortError") throw e; throw new Failed("renderer_down"); }
    return r;
  };
  /** A renderer that gives a file to a sign-in that is plainly false would give everybody everything. Asked again every minute. */
  async function check(signal) {
    if (Date.now() - safe < 60_000) return;
    const r = await post(`${renderer}/render`, "not-a-sign-in", { format: "pdf", spec: { id: "check", title: "Check", campaign: "SMC 2026", audience: "internal", filters: [], sections: [{ id: "a", title: "Check", show: "text", query: null, text: "Check" }] } }, signal);
    await r.body?.cancel();
    if (r.ok) throw new Failed("renderer_not_safe"); if (![401, 403].includes(r.status)) throw new Failed("renderer_down");
    safe = Date.now();
  }
  return async ({ task, token, signal, step }) => {
    const all = AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)]); let r;
    // One call does both, and doesn't say where it is, so neither do we.
    step("Getting the figures and drawing the pages"); const slow = setTimeout(() => step(`Still working. A big report can take up to ${Math.ceil(seconds / 60)} minutes`), slowAfter * 1000);
    try {
    if (task.input.draft) r = await post(`${bridge}/api/drafts/${task.input.draft}/file`, token, { format: task.format, ...(task.input.spec ? { spec: task.input.spec } : {}) }, all);
    else { await check(all); r = await post(`${renderer}/render`, token, { format: task.format, spec: task.input.spec }, all); }
    let bytes; try { bytes = Buffer.from(await r.arrayBuffer()); } catch (e) { if (signal.aborted) throw e; throw new Failed(all.aborted ? "too_slow" : "renderer_down"); }
    if (r.ok) { if (!bytes.length || bytes.subarray(0, 4).toString("latin1") !== (task.format === "pdf" ? "%PDF" : "PK\x03\x04")) throw new Failed("failed"); return bytes; }
    let j = {}; try { j = JSON.parse(bytes); } catch {} const code = typeof j.error === "object" ? j.error?.code : j.error, said = typeof j.error === "object" ? j.error?.message : j.message;
    console.error(`task ${task.id}: ${r.status} ${code}`);
    if (r.status === 401) throw new Failed("sign_in_again");
    // Their own words when they are about the report; ours when they are about the machine.
    if (r.status === 403) throw new Failed("no_access", said); if ([400, 404, 410, 422].includes(r.status)) throw new Failed("bad_report", said ?? "Something in this report can't be read.");
    throw new Failed({ 413: "too_big", 429: "busy", 503: "renderer_down", 502: "renderer_down", 504: "too_slow" }[r.status] ?? "failed");
    } finally { clearTimeout(slow); }
  };
}

export class Tasks {
  constructor({ dir, log, note = () => {}, store, makers, address, sources = [], atOnce = 2, perPerson = 5, perDay = 40, fileMs }) {
    Object.assign(this, { dir, log, note, store, makers, address, sources, atOnce, perPerson, perDay, all: new Map(), signIns: new Map(), running: new Map(), watchers: new Set() });
    this.fileMs = fileMs ?? (() => { const d = policy().data.time_limits.task_file_days; return (Number.isFinite(d) && d > 0 ? d : 7) * DAY; });
    mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) { try { const t = JSON.parse(readFileSync(join(dir, f), "utf8")); this.all.set(t.id, t); } catch { console.error(`task file ${f} can't be read, left alone`); } }
    for (const t of this.all.values()) if (OPEN.includes(t.state)) this.end(t, "failed", { error: t.state === "waiting" ? "sign_in_again" : "interrupted" });
  }
  save(t) { const f = join(this.dir, `${t.id}.json`); writeFileSync(f + ".new", JSON.stringify(t), { mode: 0o600 }); renameSync(f + ".new", f); }
  set(t, change) { Object.assign(t, change); this.save(t); for (const w of this.watchers) if (w.owner === t.owner) w.send("task", this.show(t)); }
  end(t, state, { error, message, ...more } = {}) { this.signIns.delete(t.id); this.set(t, { state, step: null, finished: new Date().toISOString(), error: error ? { code: error, message: message ?? WORDS[error] } : null, ...more }); this.log({ what: `task ${state}`, who: t.owner, id: t.id, ...(error ? { why: error } : {}) }); }
  show(t) {
    return { id: t.id, kind: t.kind, format: t.format, title: t.title, source: t.source, state: t.state, step: t.step, progress: null, created: t.created, started: t.started, finished: t.finished, expires: t.expires ?? null,
      file: t.state === "ready" ? { name: t.name, bytes: t.bytes, url: `${this.address}/tasks/${t.id}/file` } : null, error: t.error, can: { cancel: OPEN.includes(t.state), retry: AGAIN.includes(t.state), open: t.state === "ready", delete: ENDED.includes(t.state) } };
  }
  mine(who, id) { const t = this.all.get(id); if (!t || t.owner !== who.owner || t.state === "deleted") { this.note(who.id, "task", /^[0-9a-f-]{36}$/.test(id) ? id : "unknown", true); throw new Refused(404, "There is no such task for you.", "no_task"); } return t; }
  list(who) { return [...this.all.values()].filter((t) => t.owner === who.owner && t.state !== "deleted").sort((a, b) => b.created.localeCompare(a.created) || b.n - a.n).map((t) => this.show(t)); }

  room(who) {
    const own = [...this.all.values()].filter((t) => t.owner === who.owner);
    if (own.filter((t) => OPEN.includes(t.state)).length >= this.perPerson) throw new Refused(429, `You already have ${this.perPerson} files being made. Wait for one, or cancel it.`, "too_many");
    if (own.flatMap((t) => t.starts).filter((x) => Date.now() - x < DAY).length >= this.perDay) throw new Refused(429, `You have made ${this.perDay} files in the last 24 hours. Try again later.`, "too_many");
  }
  may(who, format, { source, draft }) {
    const may = canDo(policy(), who, ACTION[format]); if (!may.ok) throw new Refused(403, may.text, "no_access");
    // A draft always comes from a dashboard, whatever `source` says, and a dashboard can't be turned into a partner version.
    if (who.version === "partner" && (draft || source?.system?.toLowerCase() === "superset")) throw new Refused(403, "Partners can't make files from Superset. Open the report in the app and make it there.", "no_access");
  }
  /** `signIn()` gives { person, token } as it is when the work starts, or null. It lives in memory and goes when the task ends. */
  add(who, b, signIn) {
    const bad = (m) => { throw new Refused(400, m, "bad_request"); }, text = (x, n) => typeof x === "string" && x.trim() && x.length <= n;
    if (!Object.hasOwn(this.makers, b?.kind)) bad("This kind of task doesn't exist."); if (!Object.hasOwn(TYPES, b.format)) bad("Choose pdf, docx, xlsx or pptx.");
    if (!text(b.title, 200)) bad("Give a title, up to 200 characters.");
    if (b.draft !== undefined && !/^[a-f0-9]{40}$/.test(b.draft)) bad("That is not a draft's id."); if (b.spec !== undefined && (typeof b.spec !== "object" || !Array.isArray(b.spec?.sections) || !b.spec.sections.length || b.spec.sections.length > 40)) bad("The report needs 1 to 40 sections.");
    if (!b.draft && !b.spec) bad("Send a draft or a spec."); if (b.once !== undefined && !text(b.once, 100)) bad("`once` is a text of up to 100 characters.");
    let source = null; if (b.source) { const s = b.source; let url = null; if (s.url !== undefined) { try { url = new URL(s.url); } catch { bad("The source's address can't be read."); } if (!(["http:", "https:"].includes(url.protocol) && url.hostname === new URL(this.address).hostname || url.protocol === "https:" && this.sources.includes(url.host))) bad("The source must be on one of our own addresses."); } source = { system: String(s.system ?? "").slice(0, 40), title: String(s.title ?? "").slice(0, 200), url: url?.href ?? null }; }
    this.may(who, b.format, { source, draft: b.draft });
    const same = b.once && [...this.all.values()].find((t) => t.owner === who.owner && t.once === b.once); if (same) return same;
    this.room(who);
    const t = { id: randomUUID(), n: this.all.size, owner: who.owner, rows: who.rows, kind: b.kind, format: b.format, title: b.title.trim(), source, once: b.once ?? null, input: { ...(b.draft ? { draft: b.draft } : {}), ...(b.spec ? { spec: b.spec } : {}) }, state: "waiting", step: "Waiting for a free place", created: new Date().toISOString(), started: null, finished: null, error: null, starts: [Date.now()] };
    this.all.set(t.id, t); this.signIns.set(t.id, signIn); this.set(t, {}); this.log({ what: "task made", who: t.owner, id: t.id, kind: t.kind, format: t.format }); this.next(); return t;
  }
  async retry(who, id, signIn) {
    const t = this.mine(who, id); if (!AGAIN.includes(t.state)) throw new Refused(409, "This task doesn't need another try.", "not_now");
    this.may(who, t.format, { source: t.source, draft: t.input.draft }); this.room(who);
    this.signIns.set(t.id, signIn); this.set(t, { state: "waiting", step: "Waiting for a free place", started: null, finished: null, expires: null, error: null, rights: null, key: null, starts: [...t.starts.slice(-50), Date.now()] }); this.log({ what: "task again", who: t.owner, id: t.id }); this.next(); return t;
  }
  cancel(who, id) { const t = this.mine(who, id); if (!OPEN.includes(t.state)) throw new Refused(409, "This task has already ended.", "not_now"); this.end(t, "cancelled"); this.running.get(t.id)?.abort(); return t; }

  /** The person's own wish: the file goes first, then everything the task says. What stays for a day is only that a file was made, so the daily limit still counts it. */
  async delete(who, id) {
    const t = this.mine(who, id); if (!ENDED.includes(t.state)) throw new Refused(409, "This file is still being made. Cancel it first.", "not_now");
    if (t.key) await this.store.remove(t.key);
    if (!ENDED.includes(t.state)) throw new Refused(409, "This file is being made again. Cancel it first.", "not_now"); // Try again was pressed meanwhile
    Object.assign(t, { state: "deleted", title: "", name: null, source: null, once: null, input: null, key: null, rights: null, error: null, expires: null, finished: new Date().toISOString() }); this.save(t);
    for (const w of this.watchers) if (w.owner === t.owner) w.send("deleted", { id: t.id }); this.log({ what: "task deleted", who: t.owner, id: t.id });
  }

  /** Oldest first, but nobody takes a second place while somebody else is waiting for their first. */
  next() {
    while (this.running.size < this.atOnce) {
      const busy = new Set([...this.running.keys()].map((id) => this.all.get(id)?.owner)), line = [...this.all.values()].filter((t) => t.state === "waiting" && !this.running.has(t.id)).sort((a, b) => a.starts.at(-1) - b.starts.at(-1));
      const t = line.find((t) => !busy.has(t.owner)) ?? line[0]; if (!t) return;
      const stop = new AbortController(); this.running.set(t.id, stop);
      this.work(t, stop).catch((e) => console.error(`task ${t.id}`, e)).finally(() => { this.running.delete(t.id); this.next(); });
    }
  }
  async work(t, stop) {
    const going = () => t.state === "working" && !stop.signal.aborted; let key;
    try {
      const signIn = this.signIns.get(t.id); this.set(t, { state: "working", step: "Checking your sign-in", started: new Date().toISOString() });
      let s; try { s = await signIn?.(); } catch { s = null; } if (!s || s.person.expiresAt * 1000 - Date.now() < 5000) throw new Failed("sign_in_again");
      let who; try { who = person(s.person); } catch (e) { throw new Failed("no_access", e.message); }
      if (ownerOf(s.person) !== t.owner) throw new Failed("sign_in_again"); if (!going()) return;
      const bytes = await this.makers[t.kind]({ task: t, token: s.token, signal: stop.signal, step: (step) => going() && this.set(t, { step }) });
      if (!going()) return; this.set(t, { step: "Saving the file" });
      key = `${t.rows}/tasks/${t.id}-${t.starts.length}.${t.format}`; await this.store.put(key, bytes, TYPES[t.format]);
      if (!going()) { await this.store.remove(key); return; }
      const name = `${t.title.normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "report"}-${new Date().toISOString().slice(0, 10)}.${t.format}`;
      this.end(t, "ready", { key, name, bytes: bytes.length, rights: rightsOf(who), expires: new Date(Date.now() + this.fileMs()).toISOString() });
    } catch (e) {
      if (!going()) return; // cancelled meanwhile
      if (!(e instanceof Failed)) console.error(`task ${t.id}`, e);
      this.end(t, "failed", { error: e instanceof Failed ? e.code : "failed", message: e instanceof Failed ? e.message : undefined });
    }
  }
  /** Asked again each time: is it theirs, and may they still see all that is in it? */
  async open(who, id) {
    const t = this.mine(who, id); if (t.state === "ready" && Date.parse(t.expires) <= Date.now()) await this.expire(t);
    if (t.state === "expired") throw new Refused(410, "This file has been deleted. Press Try again to make a new one.", "expired"); if (t.state !== "ready") throw new Refused(409, "This file isn't ready.", "not_ready");
    if (!canDo(policy(), who, ACTION[t.format]).ok || !stillMay(t.rights, who)) { this.log({ what: "task file refused", who: t.owner, id: t.id }); this.note(who.id, "task", id, true); throw new Refused(403, "What you may see has changed since this file was made. Make the report again.", "no_access"); }
    this.log({ what: "task file opened", who: t.owner, id: t.id }); this.note(who.id, "task", id); return this.store.link(t.key, t.name);
  }
  async expire(t) { await this.store.remove(t.key); if (t.state !== "ready") return; this.end(t, "expired", { key: null, finished: t.finished }); }
  /** Deletes files past their day, and the task itself after as long again. */
  async sweep() {
    for (const t of [...this.all.values()]) {
      if (t.state === "ready" && Date.parse(t.expires) <= Date.now()) await this.expire(t);
      else if (t.state === "deleted" ? Date.now() - t.starts.at(-1) > DAY : AGAIN.includes(t.state) && Date.now() - Date.parse(t.expires ?? t.finished) > this.fileMs()) { this.all.delete(t.id); unlinkSync(join(this.dir, `${t.id}.json`)); }
    }
  }
}
export const ownerOf = (p) => `${p.tenant}:${p.sub}`; // the permanent id: a username can be given to somebody else

const page = (title, words, link) => `<!doctype html><html lang="en" data-theme="digit"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/shared/tokens.css"><link rel="stylesheet" href="/shared/digit.css"><body class="dg-page"><main class="dg-main"><section class="dg-card"><h1 class="dg-h2">${title}</h1><p>${words}</p>${link ? `<a class="dg-btn dg-btn-primary" href="${link}">Sign in</a>` : ""}</section></main>`;
/** The calls. `login` is the address of the sign-in that sets the cookie; `pages` may change things with it. Returns false for any path that isn't ours. */
export function taskRoutes({ tasks, signIn, login, pages }) {
  const signInAt = (next) => `${login}/auth/login?${new URLSearchParams({ next })}`;
  const plain = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return async (req, res, url) => {
    const p = url.pathname, m = req.method; if (p !== "/tasks" && !p.startsWith("/tasks/")) return false;
    const html = m === "GET" && /text\/html/.test(req.headers.accept ?? ""), send = (status, title, words, link) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(page(title, plain(words), link)); return true; };
    if (p === "/tasks/signed-in" && m === "GET") return send(200, "You are signed in", "You can close this window.");
    const [, , id, act, more] = p.split("/");
    try {
      const s = await signIn.current(req);
      if (!s) { if (html && act === "file") { res.writeHead(302, { location: signInAt(p), "cache-control": "no-store" }); res.end(); return true; } json(res, 401, { error: { code: "sign_in", message: "Sign in first.", signIn: signInAt("/tasks/signed-in") } }); return true; }
      const who = { ...person(s.person), owner: ownerOf(s.person) };
      const token = !!req.headers.authorization;
      // Our apps share one host, so the browser sends this cookie with calls from any of their ports. A change must therefore say which page it comes from.
      if (m !== "GET" && !token && !pages.includes(req.headers.origin)) throw new Refused(403, "This request came from another page.", "other_page");
      // Making files needs the person's token, sent by a server of ours. A page with only the cookie can look, open, cancel and delete.
      const later = () => {
        if (!token) throw new Refused(403, "Files are made through the app or Superset, not from this page.", "server_only");
        if (!audienceOf(s.token).includes("bridge")) throw new Refused(403, WORDS.wrong_sign_in, "wrong_sign_in");
        const headers = { authorization: req.headers.authorization }; return () => signIn.current({ headers });
      };
      if (more !== undefined) throw new Refused(404, "Nothing here.");
      if (p === "/tasks" && m === "GET") json(res, 200, { tasks: tasks.list(who) });
      else if (p === "/tasks" && m === "POST") json(res, 202, tasks.show(tasks.add(who, await body(req, 600_000), later())));
      else if (p === "/tasks/events" && m === "GET") watch(req, res, who);
      else if (!act && m === "GET") json(res, 200, tasks.show(tasks.mine(who, id)));
      else if (act === "cancel" && m === "POST") json(res, 200, tasks.show(tasks.cancel(who, id)));
      else if (act === "delete" && m === "POST") { await tasks.delete(who, id); json(res, 200, { deleted: id }); }
      else if (act === "retry" && m === "POST") json(res, 202, tasks.show(await tasks.retry(who, id, later())));
      else if (act === "file" && m === "GET") { const to = await tasks.open(who, id); res.writeHead(302, { location: to, "cache-control": "no-store" }); res.end(); }
      else throw new Refused(404, "Nothing here.");
    } catch (e) { if (html && act === "file" && e instanceof Refused) return send(e.status, "This file can't be opened", e.message); throw e; }
    return true;
  };
  function watch(req, res, who) {
    if ([...tasks.watchers].filter((w) => w.owner === who.owner).length >= 6) throw new Refused(429, "Too many windows are open.", "too_many");
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`), w = { owner: who.owner, send }; tasks.watchers.add(w); send("tasks", { tasks: tasks.list(who) });
    let n = 0; const stop = () => { clearInterval(beat); tasks.watchers.delete(w); };
    const beat = setInterval(async () => {
      res.write(": still here\n\n");
      // Somebody who has signed out, or lost their access, stops hearing within a minute.
      // If Keycloak can't be asked, the line is closed without a word: the browser comes back by itself, and gets in once it can be.
      if (++n % 3 === 0) { let ok = false; try { const s = await signIn.current({ headers: req.headers }); ok = !!s && ownerOf(s.person) === who.owner && !!person(s.person); } catch (e) { if (e.status === 503) { stop(); return res.end(); } } if (!ok) { send("signed_out", {}); stop(); res.end(); } }
    }, 20_000);
    res.on("close", stop);
  }
}
