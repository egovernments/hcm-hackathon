// Events, stories and the live stream, all through visible(). A cursor is a sealed "run:seq".
import { HttpError, stream } from "./answer.mjs";
import { visible } from "../visible.mjs";
import { maySee } from "../people.mjs";

const COUNTS = new Set(["feeder", "core"]); // sources that write counts and the engine's own notes, not stories
const PAGE = 500;

export function makeReading(core, { view, roleLabel, refresh = async (who) => who, every = 5000 }) {
  const { seal } = core, open = new Set();
  const cursor = (seq, run = core.now().run) => seal.seal("cursor", `${run}:${seq}`);
  /** null: no longer fits. */
  const seqOf = (c) => { if (!c) return 0; const [run, seq] = (seal.open("cursor", c) ?? "").split(":").map(Number); return run === core.now().run && Number.isInteger(seq) ? seq : null; };
  const end = () => core.log.last()?.seq ?? 0;
  const show = (e, who) => view.show(e, who, roleLabel);

  function events(who, { after, limit }) {
    const from = seqOf(after); if (from === null) throw new HttpError(409, "cursor", "The replay began again. Load everything afresh.");
    const most = Math.min(Math.max(1, Number.parseInt(limit ?? PAGE, 10) || PAGE), 1000), out = []; let seq = from, more = true;
    while (out.length < most && more) {
      const some = core.read({ run: core.now().run, after: seq, limit: PAGE }); more = some.length === PAGE;
      for (const e of some) { if (out.length === most) { more = true; break; } seq = e.seq; if (visible(e, who)) out.push(show(e, who)); }
    }
    return { events: out, next: cursor(seq), more };
  }
  function chain(who, id) {
    const real = view.idOf(id), list = real ? core.read({ run: core.now().run, chain: real, limit: 5000 }) : [];
    if (!list.some((e) => visible(e, who))) throw new HttpError(404, "not_found", "There is no such story.");
    // A report that joined this story has a story of its own. Its words belong here, too: whoever answers the request should know what else was said.
    const have = new Set(list.map((e) => e.id)), joined = [...new Set(list.filter((e) => e.type === "rule.skipped" && (e.data.why === "again" || e.data.joined)).map((e) => e.data.report))].filter((r) => r && !have.has(r)).map((r) => core.get(r)).filter((e) => e?.run === core.now().run && visible(e, who));
    return joined.length ? [...list, ...joined].sort((a, b) => a.seq - b.seq) : list;
  }
  /** Every event of these types in this run that this person may see. */
  function* allOf(who, type) {
    for (let after = 0; ;) { const some = core.read({ run: core.now().run, type, after, limit: 5000 }); for (const e of some) if (visible(e, who)) yield e; if (some.length < 5000) return; after = some.at(-1).seq; }
  }
  /**
   * Stories that must be shown however many newer ones there are: about a child's health and not yet answered or seen, and the latest collected message to this person.
   * An answer counts only if it came after the matter and to the message about it: "the medicine has arrived" says nothing about a child in the same story. In doubt the story stays.
   * Somebody who has only read an answer (`read_only`, CONTRACT.md, 57) has settled nothing.
   */
  /** A health message to the person whose own answer led to it tells them nothing new. */
  function ownAnswer(e) {
    const from = e.cause && core.get(e.cause), id = from?.type === "reply.received" ? from.id : from?.data.report ?? from?.data.event, reply = id && core.get(id), to = e.data.to;
    return reply?.type === "reply.received" && !!to && !!reply.data.by && reply.data.by.role === to.role && (reply.data.by.place ?? null) === (to.place ?? null);
  }
  function always(who) {
    const matters = new Map(), about = new Set(), messages = new Set(), seen = new Map(), keep = new Set();
    for (const e of allOf(who, ["side_effect.reported", "action.proposed", "rule.skipped", "reply.received", "report.seen"])) {
      if (e.type === "rule.skipped") { if (e.data.why === "unclear") matters.set(e.chain, e.seq); } // the boss wrote it, and nobody could say whether it is about a child: it only stands on the page
      else if (e.type === "side_effect.reported" || (e.type === "action.proposed" && e.data.health === true && e.data.own_answer !== true && !ownAnswer(e))) { matters.set(e.chain, e.seq); if (e.type === "action.proposed") { about.add(e.chain); messages.add(e.data.action_id); } }
      else if ((e.type === "report.seen" && e.data.read_only !== true) || (e.type === "reply.received" && e.data.asked === true && (messages.has(e.data.action_id) || !about.has(e.chain)))) seen.set(e.chain, e.seq);
    }
    for (const [id, seq] of matters) if (!(seen.get(id) > seq)) keep.add(id);
    const day = Date.parse(core.now().at) - 24 * 3600_000; let mine = null;
    for (const e of allOf(who, ["action.done"])) if (e.data.collected && e.data.to?.role === who.role && (e.data.to.place ?? null) === who.place && Date.parse(e.at) >= day) mine = e;
    if (mine) keep.add(mine.chain);
    return keep;
  }
  function stories(who, last) {
    const next = cursor(end()), most = Math.min(Math.max(1, Number.parseInt(last ?? 40, 10) || 40), 100), ids = new Set(); // everything here happens in one go, so `next` fits exactly
    for (let before = null, looked = 0; ids.size < most && looked < 20_000;) {
      const some = core.read({ run: core.now().run, latest: true, before, limit: PAGE });
      for (const e of some) { if (!COUNTS.has(e.source) && visible(e, who) && ids.size < most) ids.add(e.chain); }
      if (some.length < PAGE) break; before = some.at(-1).seq; looked += some.length;
    }
    const lists = new Map([...ids].map((id) => [id, chain(who, id)])), older = [...always(who)].filter((id) => !ids.has(id)).map((id) => [id, chain(who, id)]), latest = ([id, list]) => list.findLast((e) => e.chain === id && visible(e, who))?.seq ?? 0;
    for (const [id, list] of older.sort((a, b) => latest(b) - latest(a))) lists.set(id, list); // all of them are older than the others, so the order stays: the latest first
    return { stories: [...lists].map(([id, all]) => { const list = all.map((e) => show(e, who)); return { chain: list.find((e) => e.id === id)?.chain ?? list[0].chain, events: list }; }), next };
  }

  /** Everything after the cursor, then whatever comes. */
  function follow(who, req, res, after) {
    if (open.size >= 200) throw new HttpError(503, "busy", "Too many pages are open.");
    stream(res);
    let run = core.now().run, seq = seqOf(after), closed = false, busy = false, wanted = false, statusDue = 0;
    const write = (event, data, id) => { if (!closed) res.write(`${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    const reset = () => { run = core.now().run; seq = end(); write("reset", {}, cursor(seq)); };
    const drained = () => new Promise((r) => { if (closed || !res.writableNeedDrain) return r(); const go = () => { res.off("drain", go); res.off("close", go); r(); }; res.on("drain", go); res.on("close", go); });
    const giveStatus = () => { statusDue = Date.now() + 1000; try { write("status", core.status(who)); } catch (e) { if (e.status !== 403) console.error(`stream: ${e.message}`); if (e.status === 403) stop(); } };
    async function flush() {
      if (busy) { wanted = true; return; }
      busy = true;
      try {
        do {
          wanted = false;
          for (;;) {
            if (closed) return;
            if (run !== core.now().run) { reset(); break; }
            const some = core.read({ run, after: seq, limit: PAGE }); if (!some.length) break;
            let skipped = false;
            for (const e of some) { seq = e.seq; if (visible(e, who)) { write("log", show(e, who), cursor(seq)); skipped = false; } else skipped = true; }
            if (skipped) write("skip", {}, cursor(seq));
            if (Date.now() >= statusDue) giveStatus();
            await drained();
          }
        } while (wanted);
      } catch (e) { console.error(`stream: ${e.message}`); stop(); } finally { busy = false; }
    }
    const off = core.log.onAppend(() => { flush(); });
    const timer = setInterval(async () => {
      try { who = await refresh(who, req); if (!maySee(who)) return stop(); giveStatus(); flush(); } catch { stop(); } // signed out, or the rules can't be read
    }, every);
    function stop() { if (closed) return; closed = true; clearInterval(timer); off(); open.delete(stop); res.end(); }
    open.add(stop); res.on("close", stop);
    if (seq === null) reset();
    giveStatus(); flush();
  }
  return { events, chain, stories, follow, cursor, show, end, closeAll: () => { for (const s of [...open]) s(); } };
}
