// The only file that calls a connector. `action.started` is stored first, in the same step that read the mode; the result follows.
// If the process dies in between, start() finds a start without a result and says "unsure". Nothing is sent a second time.
import { notReadable } from "./readable.mjs";

const LIMIT_MS = 5000, NOT_SENT = "The connector said that it wasn't sent.", LATE = "The connector didn't answer in time. It may or may not have been sent.", BROKE = "The connection broke. It may or may not have been sent.";
/** The same message by email as well, where the directory says so (`also`) and email really goes to the test inbox. Part of the same action: it is asked, counted and written down once. Not for a call that rings on our page: its words follow as a message only if nobody picks up (collect.mjs). */
const copyTo = async (ctx, connector, to) => (connector !== "email" && ctx.connectors[connector]?.own_page !== true && ctx.connectors.email?.test_inbox === true && ctx.directory.find(to.role, to.place)?.also === "email" ? ctx.connectors.email : null);

/** Inside a transaction: writes action.started and lines the call up for after the commit. Actions on our own list are done at once. */
export function startInside(ctx, id, data, causes) {
  const { levels, ...say } = data;
  const started = ctx.emit("action.started", { causes, key: `started:${id}`, place: data.place, data: { ...say, levels } });
  if (data.connector !== "none") { ctx.outgoing.push(started); return started; }
  const hours = data.fields.find((f) => f.key === "hours")?.value, now = Date.parse(ctx.core.now().at);
  const done = ctx.emit("action.done", { causes: [started.id], key: `end:${id}`, place: data.place, data: { ...say, ...(data.action === "followup.set" && { due_at: new Date(now + hours * 3600_000).toISOString() }) } });
  if (data.action === "followup.close") for (const f of done.chains.flatMap((c) => ctx.ledger.openFollowUps(c)).filter((f) => data.proposed_by || !f.hand)) // a rule leaves alone what a person set for themself
    ctx.emit("follow_up.closed", { causes: [done.id, f.done.id], key: `closed:${f.id}`, place: f.place, data: { follow_up: f.id, reason: data.text } });
  return started;
}

/** After the commit. Never throws: what goes wrong is written down, and if even that fails it is reported and the next start says "unsure". */
export async function deliver(ctx, started) {
  const { action_id: id, connector, to, text, levels: _, ...rest } = started.data, c = ctx.connectors[connector];
  const write = (type, reason, more) => ctx.tx(() => ctx.emit(type, { causes: [started.id], key: `end:${id}`, place: started.place, actor: { kind: "connector", id: connector ?? "none" }, stand_in: c?.stand_in ?? false, data: { ...rest, action_id: id, connector, to, text, ...(reason && { reason }), ...more } }));
  // The connector has answered. If that can't be stored, it is stored later; nothing is sent again for it.
  const end = (...result) => { try { write(...result); } catch (e) { ctx.unstored.push(() => write(...result)); throw e; } };
  let timer;
  try {
    if (!c) { end("action.failed", "There is no such connector."); return; }
    const late = new Promise((r) => { timer = setTimeout(r, ctx.sendLimitMs ?? LIMIT_MS, { late: true }); });
    /** An email that really leaves goes only to somebody who may read all of it, as the policy says at this moment (readable.mjs). */
    const ask = async (line, name) => { try {
      const why = name === "email" && line.stand_in !== true && notReadable(ctx, id); if (why) return { ok: false, reason: why };
      return await Promise.race([line.send({ key: id, to: to.id, body: text, place: started.place }), late]);
    } catch (e) { ctx.say(`connector ${name}: ${e.message}`); return { broken: true }; } };
    const [answer, copy] = await Promise.all([ask(c, connector), copyTo(ctx, connector, to).then((line) => line && ask(line, "email"))]);
    const also = copy && { also: [copy.ok === true ? { connector: "email", result: "done", receipt: String(copy.id ?? "").slice(0, 80) } : { connector: "email", result: copy.ok === false ? "failed" : "unsure", reason: copy.reason ?? (copy.ok === false ? NOT_SENT : copy.late ? LATE : BROKE) }] };
    if (copy?.ok === false) ctx.say(`connector email: ${id} not sent: ${copy.reason ?? NOT_SENT}`);
    if (answer?.ok === true) end("action.done", null, { receipt: String(answer.id ?? "").slice(0, 80), ...also });
    else if (answer?.ok === false) { ctx.say(`connector ${connector}: ${id} not sent${answer.reason ? `: ${answer.reason}` : ""}`); end("action.failed", answer.reason ?? NOT_SENT, also); }
    else end("action.unsure", answer?.late ? LATE : BROKE, also);
  } catch (e) { ctx.problem(`The result of ${id} couldn't be stored: ${e.message}`); }
  finally { clearTimeout(timer); }
}

/** After a restart: whatever was started and has no result. */
export function settleAfterRestart(ctx) {
  for (const a of ctx.ledger.actions()) if (a.started && !a.end) {
    const { levels: _, ...data } = a.started.data;
    ctx.tx(() => ctx.emit("action.unsure", { causes: [a.started.id], key: `end:${a.id}`, place: a.started.place, data: { ...data, reason: "The engine stopped while this was being sent. It may or may not have been sent." } }));
  }
}
