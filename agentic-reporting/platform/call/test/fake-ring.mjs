// Plays the engine's side of a call from the desk, by platform/engine/core/calls.mjs, for the time before a real engine is asked. Who asks is taken from the real engine behind it.
export const REPORT = "This is the campaign desk with a report for Belepim. Two supervisors have called since nine o'clock. In Belozu, medicine is running out. In Triavizu, families are refusing. Shall I ask the warehouse for more medicine for Belozu?";
const QUESTION = "Shall I ask the warehouse for more medicine for Belozu?";
/** Plays the engine's side of "contact the warehouse" (/api/warehouse), in the form agreed on 24 December. Only the district officer may ask. */
export function warehouse(engine) {
  const me = { asked: [], old: false }, P = ["Zemebodor/Belepim/Triavizu", "Zemebodor/Belepim/Belozu"], last = (p) => p.split("/").at(-1);
  me.answer = async (req, res, b) => {
    const out = (s, o) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); }; if (me.old) return out(404, { error: { code: "not_found", text: "There is nothing here." } });
    const r = await fetch(`${engine}/api/me`, { headers: { cookie: req.headers.cookie ?? "" } }); if (r.status !== 200) return out(401, { error: { code: "sign_in", text: "Sign in first." } }); const may = (await r.json()).person.id === "district", was = me.asked.some((x) => x.place === b?.place);
    if (req.method === "GET") return out(200, { on: true, may: may ? "ask" : "report", simulated: true, places: may ? P.map((place) => ({ place, state: me.asked.some((x) => x.place === place) ? "approved" : "none", say: me.asked.some((x) => x.place === place) ? `The warehouse was asked for ${last(place)} a moment ago. The message is simulated.` : "Nothing was asked yet.", requests: [] })) : [] });
    if (!may) return out(403, { error: { code: "role", text: "Your role can't ask the warehouse." } }); if (!P.includes(b.place)) return out(404, { error: { code: "place", text: "That place isn't in your area." } });
    if (req.url.endsWith("/check")) return out(200, { state: was ? "already" : "free", question: was ? `The warehouse was asked for ${last(b.place)} a moment ago. Shall I ask again?` : `Shall I ask the warehouse for more medicine for ${last(b.place)}?`, contents_hash: `h${me.asked.length}`, yes: "own", left_out: [] });
    if (b.contents_hash !== `h${me.asked.length}`) return out(409, { error: { code: "changed", text: "Something changed." } }); me.asked.push(b); return out(200, { id: "w1", state: "approved", say: `I'm asking the warehouse for more medicine for ${last(b.place)} now. The message is simulated.` });
  };
  return me;
}
export function ringer(engine) {
  const me = { on: true, call: null, did: [], words: [], keeps: true, refuses: 0, asked: 0, broken: false, loses: false }; // loses: it takes the answer, and its reply never arrives
  /** Makes it ring for this person. */
  me.start = (to, { step = true, ms = 30_000 } = {}) => { me.did = []; const now = Date.now(); me.call = { to, state: "ringing", from: now, until: now + ms, key: null, id: `c${now}`, text: step ? REPORT : REPORT.replace(QUESTION, "Nothing needs your yes. Please say: understood."), question: step ? QUESTION : "Nothing needs your yes. Please say: understood.", step: step ? { asked: "a1", contents_hash: "h1", label: "Ask the warehouse for stock" } : null }; return me.call.id; };
  const show = (c) => ({ id: c.id, state: c.state, place: "Zemebodor/Belepim", since: new Date(c.from).toISOString(), rings_until: new Date(c.until).toISOString(), text: c.text, question: c.question, step: c.step, report: { items: [{ kind: "shortage", place: "Zemebodor/Belepim/Belozu", confirmed: true }, { kind: "refusal", place: "Zemebodor/Belepim/Triavizu", confirmed: false }] } });
  me.answer = async (req, res, body) => {
    const out = (s, o) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); }, over = () => out(409, { error: { code: "over", text: "This call is over." } });
    me.asked++; const r = await fetch(`${engine}/api/me`, { headers: { cookie: req.headers.cookie ?? "" } }); if (r.status !== 200) return out(401, { error: { code: "sign_in", text: "Sign in first." } });
    const who = (await r.json()).person.id, c = me.call; if (c?.state === "ringing" && Date.now() > c.until) { c.state = "not_picked_up"; me.did.push("time"); }
    if (req.method === "GET") return out(200, { on: me.on, ...(me.takes && { answered_by: me.takes }), calls: me.on && c?.to === who && ["ringing", "picked_up"].includes(c.state) ? [show(c)] : [] });
    if (!c || c.to !== who || req.url !== `/api/calls/${c.id}`) return out(404, { error: { code: "not_found", text: "There is nothing here." } });
    if (body.do === "answered" && !(me.takes ?? ["voice", "button"]).includes(body.by)) return out(400, { error: { code: "form", text: '"by" is voice or button.' } });
    if (body.do === "answered" && me.broken) return out(503, { error: { code: "no_room", text: "Not now." } });
    if (body.do === "picked_up") { if (c.state === "picked_up" && c.key === body.key) return out(200, { call: show(c) }); if (c.state !== "ringing") return over(); c.state = "picked_up"; c.key = body.key; }
    else if (body.do === "busy") { if (c.state !== "ringing") return over(); c.until = Date.now() + 30_000; }
    else if (body.do === "declined") { if (c.state !== "ringing") return over(); c.state = "not_picked_up"; }
    else if (c.state === "answered" && body.do === "answered" && me.refuses) { /* the same answer again, without the words */ }
    else if (c.state !== "picked_up") return over();
    else if (body.do === "answered") { if (body.answer !== "understood" && body.contents_hash !== c.step?.contents_hash) return over(); c.state = "answered"; }
    else c.state = "not_answered";
    if (body.words !== undefined && me.refuses) return out(me.refuses, { error: { code: me.refuses === 409 ? "key" : "too_many", text: "Not these words." } });
    me.did.push(body.do === "answered" ? `${body.answer} by ${body.by}` : body.do); if (body.words !== undefined) me.words.push({ words: body.words, typed: body.typed }); if (me.loses && body.do === "answered") return out(502, null); return out(200, { ...(body.words !== undefined && me.keeps && { kept: true }), call: show(c), say: body.do !== "answered" ? null : body.answer === "yes" ? "Thank you. I'm asking the warehouse now." : body.answer === "no" ? "All right. The warehouse isn't asked." : "Thank you. Goodbye." });
  };
  return me;
}
