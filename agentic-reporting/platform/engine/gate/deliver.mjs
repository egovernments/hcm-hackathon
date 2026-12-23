// The only file that calls a connector. `action.started` is stored first, in the same step that read the mode; the result follows.
// If the process dies in between, start() finds a start without a result and says "unsure". Nothing is sent a second time.
const LIMIT_MS = 5000;

/** Inside a transaction: writes action.started and lines the call up for after the commit. Actions on our own list are done at once. */
export function startInside(ctx, id, data, causes) {
  const { levels, ...say } = data;
  const started = ctx.emit("action.started", { causes, key: `started:${id}`, place: data.place, data: { ...say, levels } });
  if (data.connector !== "none") { ctx.outgoing.push(started); return started; }
  const hours = data.fields.find((f) => f.key === "hours")?.value, now = Date.parse(ctx.core.now().at);
  const done = ctx.emit("action.done", { causes: [started.id], key: `end:${id}`, place: data.place, data: { ...say, ...(data.action === "followup.set" && { due_at: new Date(now + hours * 3600_000).toISOString() }) } });
  if (data.action === "followup.close") for (const f of done.chains.flatMap((c) => ctx.ledger.openFollowUps(c)))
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
    let answer;
    try { answer = await Promise.race([c.send({ key: id, to: to.id, body: text }), late]); }
    catch (e) { ctx.say(`connector ${connector}: ${e.message}`); answer = { broken: true }; }
    if (answer?.ok === true) end("action.done", null, { receipt: String(answer.id ?? "").slice(0, 80) });
    else if (answer?.ok === false) end("action.failed", "The connector said that it wasn't sent.");
    else end("action.unsure", answer?.late ? "The connector didn't answer in time. It may or may not have been sent." : "The connection broke. It may or may not have been sent.");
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
