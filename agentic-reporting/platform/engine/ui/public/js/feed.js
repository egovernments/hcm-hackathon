// Stories as they happen: loads them once, follows the stream, and after a lost connection continues at the cursor where it stopped.
// `seen` makes sure that no event counts twice. The rest of the page only listens to "stories", "status", "link" and "signed-out".
import { get } from "./api.js";
import { counts } from "./words.js";

export const QUIET_MS = 15000;
const RETRY = [1000, 2000, 4000, 8000, 15000];

/** Whole stories by chain, without any connection. */
export class Book {
  constructor() { this.clear(); }
  clear() { this.stories = new Map(); this.seen = new Set(); }
  take(e) {
    if (!e?.id || this.seen.has(e.id)) return false;
    if (counts(e) && !this.stories.has(e.chain)) return false;
    this.seen.add(e.id);
    if (!this.stories.has(e.chain)) this.stories.set(e.chain, []);
    // An event with several causes stands in every story it joins, but names only the first as its chain.
    for (const [chain, list] of this.stories) if (chain === e.chain || (e.causes?.length > 1 && list.some((x) => e.causes.includes(x.id)))) list.push(e);
    return true;
  }
  /** The complete chain from the server, in its order; anything that arrived since stays behind it. */
  whole(chain, events) {
    const ids = new Set(events.map((e) => e.id)), later = (this.stories.get(chain) ?? []).filter((e) => !ids.has(e.id));
    this.stories.set(chain, [...events, ...later]);
    // A report of another story may stand in this one as well. It must still arrive in its own.
    for (const e of events) if (!e.chain || e.chain === chain || e.causes?.length > 1) this.seen.add(e.id);
  }
  lacksStart(chain) { const list = this.stories.get(chain); return Boolean(list?.length) && !list.some((e) => e.id === chain || e.foreign); }
}

export class Feed extends EventTarget {
  constructor({ load = get, Source = globalThis.EventSource, now = Date.now, later = (work, ms) => setTimeout(work, ms), cancel = (id) => clearTimeout(id) } = {}) {
    super();
    Object.assign(this, { load, Source, now, later, cancel, book: new Book(), status: null, cursor: null, run: null, heard: now(), lostAt: null, connected: false, tries: 0, asked: new Set(), turn: 0, skew: 0, unread: null, stale: true, reading: false });
  }
  tell(type, detail) { this.dispatchEvent(Object.assign(new Event(type), { detail })); }

  start() { this.stopped = false; return this.reload(); }
  stop() { this.stopped = true; this.turn++; this.source?.close(); this.cancel(this.timer); this.cancel(this.watch); }
  /** Try at once instead of waiting for the next try, for example when the browser is online again. */
  nudge() { if (!this.connected && !this.stopped) { this.cancel(this.timer); this.connect(); } }

  async reload() {
    const turn = ++this.turn;
    this.source?.close(); this.cancel(this.timer); this.cancel(this.watch);
    try {
      const [status, first] = await Promise.all([this.load("/api/status"), this.load("/api/stories?last=40")]);
      if (turn !== this.turn) return;
      this.book.clear(); this.asked.clear(); this.stale = true;
      for (const s of first.stories) this.book.whole(s.chain, s.events);
      this.cursor = first.next; this.run = status.run; this.loaded = true;
      this.gotStatus(status);
      this.tell("stories", { fresh: true });
      this.open();
    } catch (e) { if (turn === this.turn) this.lost(e); }
  }
  connect() { return this.loaded ? this.open() : this.reload(); }

  open() {
    const turn = ++this.turn, source = new this.Source("/api/stream?after=" + encodeURIComponent(this.cursor ?? ""));
    this.source?.close(); this.source = source;
    const on = (type, work) => source.addEventListener(type, (m) => { if (turn !== this.turn) return; this.alive(); work(m); });
    on("log", (m) => { const e = JSON.parse(m.data); this.cursor = m.lastEventId || this.cursor; this.stale = true; if (this.book.take(e)) { this.fill(e.chain); this.tell("stories", { event: e }); } });
    on("skip", (m) => { this.cursor = m.lastEventId || this.cursor; });
    on("status", (m) => this.gotStatus(JSON.parse(m.data)));
    on("reset", () => this.reload());
    source.onerror = () => { if (turn === this.turn) this.lost(); };
    this.heardBy(turn);
  }
  alive() {
    this.heard = this.now(); this.tries = 0;
    if (!this.connected) { this.connected = true; this.lostAt = null; this.tell("link"); }
  }
  /** A connection that hangs without an error is lost as well. */
  heardBy(turn) {
    this.cancel(this.watch);
    const opened = this.now(), check = () => {
      if (turn !== this.turn) return;
      if (this.now() - Math.max(this.heard, opened) >= QUIET_MS) return this.lost();
      this.watch = this.later(check, 1000);
    };
    this.watch = this.later(check, 1000);
  }
  async lost(error) {
    this.turn++; this.source?.close(); this.cancel(this.watch); this.cancel(this.timer);
    if (this.stopped) return;
    if (this.connected || !this.lostAt) { this.connected = false; this.lostAt = this.heard; this.tell("link"); }
    this.timer = this.later(() => this.connect(), RETRY[Math.min(this.tries++, RETRY.length - 1)]);
    // An EventSource doesn't say why it failed; ask once whether we are still signed in.
    const status = error?.status ?? await this.load("/api/me").then(() => 200, (e) => e.status);
    if ((status === 401 || status === 403) && !this.connected && !this.stopped) { this.stop(); this.tell("signed-out", { status }); }
  }
  gotStatus(status) {
    if (this.run != null && status.run !== this.run) { this.run = status.run; this.reload(); return; }
    this.status = status; const at = Date.parse(status.real_time); if (Number.isFinite(at)) this.skew = at - this.now(); this.tell("status"); this.read();
  }
  /** What the server keeps for this person until they mark it as seen. `unread` is null until it is known for the first time; if it can't be fetched later, the last list stays, so that no answer disappears. */
  async read(again = false) {
    if (again) this.stale = true;
    if (this.reading || (!this.stale && this.unread?.length === this.status.unseen_reports)) return;
    this.reading = true; this.stale = false;
    try { this.unread = this.status.unseen_reports === 0 && !again ? [] : (await this.load("/api/unseen")).items ?? []; }
    catch { this.stale = true; }
    finally { this.reading = false; }
    this.tell("unread");
  }
  /** Answers this person hasn't marked as seen; with a chain, only the ones in that story. */
  answers(chain) { return (this.unread ?? []).filter((x) => x.event.type === "reply.received" && (!chain || x.event.chain === chain)); }
  /** A story that began with a count, such as a stock level, arrives here without its beginning. Fetch it once. */
  async fill(chain) {
    if (!this.book.lacksStart(chain) || this.asked.has(chain)) return;
    this.asked.add(chain);
    try { const whole = await this.load("/api/chain/" + encodeURIComponent(chain)); this.book.whole(chain, whole.events); this.tell("stories", {}); }
    catch (e) { if (e.status !== 404) this.asked.delete(chain); }
  }
}
