// The made-up world behind the mock: people, stories and requests, with awkward cases on purpose.
import { createHash, randomUUID } from "node:crypto";

const B = "Zemebodor/Belepim", PLACES = ["Belozu", "Triavizu", "Brueboxa", "Mavimorno"].map((p) => `${B}/${p}`);
const who = (role, role_label, place) => ({ role, role_label, place });
const DISTRICT = who("district", "District data officer", B), STATE = who("state", "State programme manager", "Zemebodor"), STORE = who("warehouse", "Warehouse manager", B), SUPER = (p) => who("supervisor", "Field supervisor", p);
const LONG = "Since this morning we have nothing left for the older children and I have been trying to reach the store since yesterday. ".repeat(6) + "Pleasesendsomething".repeat(9) + " <b>Thank you</b> <script>alert(1)</script>";
const TEXT = "Belozu has 12 doses left for ages 12 to 59 months. The last delivery came on 9 July. Please prepare a delivery.";
const people = [["national", "National programme manager", ""], ["state", "State programme manager", "Zemebodor"], ["district", "District data officer", B], ["supervisor", "Field supervisor", PLACES[1]], ["partner", "Partner", ""], ["admin", "Access administrator", ""]].map(([role, role_label, place]) => ({ id: `p_${role}`, role, role_label, place }));
const hash = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

export function makeWorld({ scene = "day", pace = 500, soonMs = 20000 } = {}) {
  let mails = 0, log = [], requests = new Map(), unseen = [], parked = [], held = new Map(), run = randomUUID(), at = Date.parse("2026-07-14T09:12:00Z"), speed = 60, mode = scene === "stopped" ? "stopped" : "ask_first", since = new Date().toISOString();
  const more = new Map(), keys = new Map(), listeners = new Set(), timers = new Set(), cursors = new Map();
  const tell = (e) => { for (const f of listeners) f(e); };
  const soon = (work, n = 1) => { if (!pace) return work(); const t = setTimeout(() => { timers.delete(t); work(); }, pace * n); timers.add(t); };
  const real = (min) => new Date(Date.now() + min * 60000).toISOString();

  function put(type, data, { place = PLACES[0], cause, minutes = 1, ...more } = {}) {
    at += minutes * 60000;
    const id = "ev_" + randomUUID().slice(0, 12), from = cause && log.find((e) => e.id === cause);
    const e = { id, type, at: new Date(at).toISOString(), recorded_at: new Date().toISOString(), source: "mock", stand_in: false, trust: "trusted", based_on_untrusted: Boolean(from && (from.trust === "untrusted" || from.based_on_untrusted)), place, campaign: "SMC 2026", data, cause: cause ?? null, causes: cause ? [cause] : [], chain: from?.chain ?? id, ...more };
    log.push(e); cursors.set("c" + hash(id).slice(0, 16), id); tell(e); return e;
  }
  const last = (chain) => log.findLast((e) => e.chain === chain).id;
  const facts = (left = 12) => [{ fact: "stock.balance", label: "Doses left, ages 12 to 59 months", value: left, unit: "doses", as_of: "2026-07-14T06:00:00Z", source: "Stock records", stand_in: false },
    { fact: "stock.last_received", label: "Last delivery", value: "2026-07-09T14:30:00Z", as_of: "2026-07-09T14:30:00Z", source: "Stock records", stand_in: false },
    { fact: "coverage.today", label: "Children treated today", value: null, reason: "Phones in Belozu haven't sent anything since 13 July", source: "Treatment records", stand_in: false },
    { fact: "sync.last_down", label: "Phones last fetched data", value: "2026-07-14T05:40:00Z", as_of: "2026-07-14T05:40:00Z", source: "Replay", stand_in: true }];
  const agent = { agent: "stock-belepim", agent_name: "Stock agent, Belepim" };

  const isRequest = (e, more = {}) => {
    const d = e.data, r = { id: e.id, action_id: d.action_id, kind: "ask", state: "waiting", chain: e.chain, asked_at: e.at, expires_at: real(30), action: { id: d.action, label: d.label, connector: d.connector, audience: "outside_area", reversible: false }, by: d.proposed_by ? { person: true, ...d.proposed_by } : { name: d.agent_name }, to: d.to, text: d.text, fields: [], reason: "12 doses are enough for about an hour. The store in Belepim had 400 on the morning of 14 July.", facts: facts(), based_on_untrusted: e.based_on_untrusted, waits_for: DISTRICT, answer: null, ...more };
    r.contents_hash = hash([r.action, r.to, r.text, r.fields, r.expires_at]); requests.set(r.id, r); return r;
  };
  const doing = (action, label, to, text, connector, id = randomUUID()) => ({ action_id: id, action, label, agent_name: agent.agent_name, to, text, connector, level: "act", decided_by: "rule" });

  /** A shortage from the message to the request. */
  function shortage(text, place = PLACES[0], channel = "sms", more, confirmed) {
    if (confirmed === false) more = { ...more, unconfirmed: true };
    const first = put("report.received", { text, channel, ...(confirmed !== undefined && { confirmed }) }, { place, trust: "untrusted", actor: { kind: "person" } }), chain = first.chain;
    const go = (type, data) => put(type, data, { place, cause: last(chain) });
    soon(() => { go("rule.matched", { rule: "stock-out-reported", title: "A place reports that a medicine ran out" }); go("agent.called", { ...agent, purpose: "handle", kind: "stock", call: "c-" + chain, attempt: 1 }); });
    soon(() => {
      go("agent.answered", { ...agent, purpose: "handle", call: "c-" + chain, attempt: 1, finding: `${place.split("/").at(-1)} really is running out`, reason: "12 doses are left, and the last delivery came on 9 July.", facts: facts().map(({ label, ...f }) => f) });
      const tellBoss = doing("message.staff", "Send a message to a colleague", DISTRICT, `${place.split("/").at(-1)} reports a shortage. 12 doses are left. I am asking you separately about a delivery.`, "whatsapp"); if (/very tired/.test(text)) Object.assign(tellBoss, { health: true, text: `A message from ${place.split("/").at(-1)} may be about somebody's health. Please read it now.` });
      go("action.proposed", tellBoss); go("action.started", tellBoss); put("action.done", tellBoss, { place, cause: last(chain), stand_in: true });
      const later = doing("followup.set", "Look at this again later", null, "Find out whether medicine has arrived.", null); go("action.proposed", later); go("action.done", later);
    }, 2);
    soon(() => { const d = { ...doing("stock.request", "Request stock", STORE, TEXT, "email"), level: "ask", decided_by: "action_list", waits_for: DISTRICT }; go("action.proposed", d); isRequest(go("action.asked", d), more); tell(null); }, 3);
    return first;
  }
  /** A second report while a request is waiting: its own story only points to the first, and the first shows its words. */
  function second(text, place, channel) {
    const r = waits().find((x) => x.kind === "ask" && log.find((e) => e.id === x.chain)?.place === place); if (!r) return null;
    const e = put("report.received", { text, channel }, { place, trust: "untrusted", actor: { kind: "person" } }); more.set(r.chain, [...(more.get(r.chain) ?? []), e]);
    soon(() => put("rule.skipped", { rule: "stock-out-reported", again: 1, report: e.id, why: "once_per", reason: `A request for ${place.split("/").at(-1)} is already waiting. Reported again, 1 time.`, joined: { chain: r.chain, request: r.id, waiting: true } }, { place, cause: last(r.chain), causes: [last(r.chain), e.id] })); return e;
  }
  /** A message an agent couldn't judge: the district is told that it may be about somebody's health. */
  function unclear() {
    const e = put("report.received", { text: "Something is not right here since the morning", channel: "sms" }, { place: PLACES[0], trust: "untrusted", actor: { kind: "person" } }), d = { ...doing("message.staff", "Send a message to a colleague", DISTRICT, "A message from Belozu may be about somebody's health. Please read it now.", "whatsapp"), rule: "message-about-health", health: true };
    const go = (type, data, more) => put(type, data, { place: PLACES[0], cause: last(e.chain), ...more }); go("rule.matched", { rule: d.rule }); go("agent.answered", { purpose: "judge", rule: d.rule, answer: "unsure" }); go("action.proposed", d); go("action.done", d, { stand_in: true });
  }
  const answered = (r, answer) => { r.answer = { ...answer, at: new Date(at).toISOString() }; };

  function fill() {
    const wait = pace; pace = 0;
    // An hourly story that is over
    const silent = put("clock.hour", {}, { place: PLACES[3], minutes: 0 }), chain = silent.chain, at3 = { place: PLACES[3] };
    put("rule.matched", { rule: "silent-place", title: "A ward has sent nothing up for a day" }, { ...at3, cause: chain });
    const ask = { ...doing("message.staff", "Send a message to a colleague", SUPER(PLACES[3]), "Mavimorno n'a rien envoyé depuis 26 heures. Merci de vérifier les téléphones et le réseau sur place.", "sms"), lang: "fr", native_read: false };
    put("action.done", ask, { ...at3, cause: last(chain), stand_in: true });
    put("reply.received", { text: "The network was down since yesterday. Phones are sending again now.", by: SUPER(PLACES[3]), asked: true }, { ...at3, cause: last(chain), trust: "untrusted", minutes: 24 });
    put("follow_up.closed", { reason: "Records from Mavimorno arrive again." }, { ...at3, cause: last(chain) });
    // Nobody could check it
    const side = put("side_effect.reported", { text: "A child vomited after the medicine and is very tired." }, { place: PLACES[1], trust: "untrusted" }), at1 = { place: PLACES[1] };
    put("rule.matched", { rule: "side-effect", title: "A side effect is reported" }, { ...at1, cause: side.id });
    put("agent.failed", { agent: "safety-belepim", agent_name: "Side effects and safety agent, Belepim", reason: "The answer took longer than 20 seconds." }, { ...at1, cause: last(side.id) });
    put("action.done", { ...doing("message.staff", "Send a message to a colleague", DISTRICT, "A possible side effect was reported at Triavizu. I couldn't check it. A health worker should look at this.", "whatsapp"), agent_name: "Side effects and safety agent, Belepim" }, { ...at1, cause: last(side.id), stand_in: true });
    // A long text, and a step outside the area
    const long = put("report.received", { text: LONG, channel: "whatsapp" }, { place: PLACES[2], trust: "untrusted" });
    put("rule.skipped", { rule: "stock-out-reported", title: "A place reports that a medicine ran out", reason: "It isn't known how many doses are left in Brueboxa." }, { place: PLACES[2], cause: long.id });
    const foreign = { id: "ev_foreign1", chain: long.id, foreign: true }; log.push(foreign); cursors.set("cforeign", foreign.id);
    // Two requests: one normal, one that expires at once; an unsure one; and one for somebody else
    const again = shortage("No medicine left in Belozu since 8 this morning", PLACES[0]);
    const repeat = put("report.received", { text: "Still nothing here", channel: "sms" }, { trust: "untrusted" }), m = log.find((e) => e.chain === again.id && e.type === "rule.matched");
    put("rule.skipped", { rule: "stock-out-reported", again: 1, report: repeat.id }, { cause: m.id, causes: [m.id, repeat.id] });
    shortage("We used the last pack at noon, 60 children are waiting", PLACES[2], "call", { expires_at: new Date(Date.now() + soonMs).toISOString() });
    const odd = put("stock.reported_out", { item: "SPAQ 2", text: "SPAQ 2 is finished" }, { place: PLACES[3], trust: "untrusted" }), call = { ...doing("message.staff", "Send a message to a colleague", SUPER(PLACES[3]), "Please count the packs in Mavimorno once more this afternoon.", "sms"), reason: "The engine was restarted while the message went out." };
    put("rule.matched", { rule: "stock-out-reported" }, { ...at3, cause: odd.id }); put("action.started", call, { ...at3, cause: last(odd.id) });
    isRequest(put("action.unsure", call, { ...at3, cause: last(odd.id), stand_in: true }), { kind: "unsure", expires_at: null, reason: call.reason, facts: [] });
    const up = shortage("Nothing left in Triavizu", PLACES[1], "sms", { waits_for: STATE });
    put("action.escalated", { ...log.findLast((e) => e.chain === up.id).data, waits_for: STATE }, { ...at1, cause: last(up.id) });
    if (scene === "crowd") {
      const all = Array.from({ length: 23 }, (_, i) => ({ action_id: `act_held_${i}`, matter: i % 3 ? "A place reports that a medicine ran out" : "Families refuse the medicine", place: PLACES[i % 4], at: new Date(at - i * 60000).toISOString(), action: "Send a message to a colleague", chain: again.id }));
      const full = put("limit.reached", { limit: "person", reason: "One person gets at most 6 messages in an hour." }, { cause: last(again.id) });
      const msg = put("action.done", { ...doing("message.staff", "Send a message to a colleague", DISTRICT, "One person gets at most 6 messages in an hour. Held back: 5 x Families refuse the medicine (Belozu), and 18 more. Open Campaign live to see all of them.", "whatsapp"), collected: ["a"] }, { cause: full.id, stand_in: true });
      held.set(msg.data.action_id, all);
    }
    if (scene === "crowd") for (let i = 0; i < 34; i++) shortage(i % 7 ? `Shortage number ${i + 1}` : LONG, PLACES[i % 4], "sms", i % 5 ? {} : { text: LONG });
    const solved = put("stock.reported_out", { item: "SPAQ 1", text: "SPAQ 1 was finished yesterday, the new packs came this morning" }, { place: PLACES[1], trust: "untrusted" });
    put("rule.matched", { rule: "stock-out-reported" }, { ...at1, cause: solved.id });
    unseen.push({ why: "told", event: solved, to: DISTRICT, text: "A shortage was reported at Triavizu on 14 July. The message was read as already solved, so nothing was done. Please read it if that seems wrong." }); put("action.alerted", { ...doing("message.staff", "Send a message to a colleague", DISTRICT, "A shortage was reported at Triavizu on 14 July. The message was read as already solved, so nothing was done. Please read it if that seems wrong."), told: DISTRICT }, { ...at1, cause: last(solved.id) });
    unseen.push({ why: "nobody", to: DISTRICT, event: put("refusal.reported", { count: 4, text: "Four households refused today. They heard that the medicine makes children ill." }, { place: PLACES[2], trust: "untrusted" }) });
    unseen.push({ why: "nobody", to: DISTRICT, event: put("stock.received", { item: "SPAQ 1", doses: 200, note: "Came late. One box was open, we put it aside." }, { place: PLACES[3], trust: "untrusted" }) });
    if (scene === "stopped") for (const p of PLACES.slice(0, 2)) unseen.push({ event: put("report.received", { text: "Two families refused this morning.", channel: "sms" }, { place: p, trust: "untrusted" }), why: "stopped" });
    if (scene === "parked") parked.push({ handler: "rules", event: again.id, type: "report.received", place: PLACES[0], chain: again.id, since: real(-9), code: "error" });
    pace = wait;
  }

  const value = (v, stand_in = false) => ({ value: v, as_of: new Date(at).toISOString(), stand_in }), dark = (reason, stand_in = false) => ({ value: null, reason, as_of: null, stand_in });
  const level = (w) => ({ national: 0, state: 1, district: 2, supervisor: 3 })[w.role] ?? 9;
  const mine = (u, w) => !u.to || u.to.role === w.role;
  const can = (r, w) => r.waits_for.role === w.role;
  const waits = () => [...requests.values()].filter((r) => { if (r.state === "waiting" && r.expires_at && Date.parse(r.expires_at) <= Date.now()) { r.state = "expired"; const old = log.find((e) => e.id === r.id); put("action.expired", old.data, { place: old.place, cause: last(r.chain) }); } return r.state === "waiting"; });
  const seen = (r, w) => ({ ...r, can_answer: can(r, w) });

  const world = {
    people, get mode() { return mode; }, stop: () => { for (const t of timers) clearTimeout(t); timers.clear(); clearInterval(beat); },
    me: (p) => { const l = level(p); return { person: p, may: { care: l < 9, see: l < 9, mode: l < 2, clock: l < 2, capture: l < 9 }, places: l < 3 ? PLACES : l === 3 ? [p.place] : [] }; },
    cursor: (id) => [...cursors].find(([, v]) => v === id)?.[0], listen: (f) => { listeners.add(f); return () => listeners.delete(f); },
    since(c) { if (!c) return log; if (c === "start") return log; const i = log.findIndex((e) => e.id === cursors.get(c)); return i < 0 ? null : log.slice(i + 1); },
    status(w) {
      const sad = scene === "unknown", stands = waits().length > 0 && speed > 1;
      return { campaign: { name: "SMC 2026", from: "2026-07-02", to: "2026-08-31" }, time_zone: sad ? null : "Africa/Lagos", clock: { at: new Date(at).toISOString(), speed, replay: true, ended: false, waits_for_person: stands }, run, log: { ok: scene !== "parked", reason: null }, mode: { value: sad ? null : mode, since },
        today: { from: "2026-07-13T23:00:00Z", to: new Date(at).toISOString(), records: sad ? dark("The data service hasn't answered since 09:00.") : value(1284 + log.length), workers_sent: sad ? dark("The data service hasn't answered since 09:00.") : value(37), phones_fetched: sad ? dark("The replay has no figure for this.", true) : value(29, true), sign_ins: sad ? { value: null, under: 5, as_of: null, stand_in: true } : value(41, true), last_data: sad ? dark("Nothing has arrived yet.") : value("2026-07-14T08:55:00Z") },
        records_total: sad ? dark("The data service hasn't answered since 09:00.") : value(9870 + log.length), last_data_by_place: PLACES.map((place, i) => ({ place, ...(i === 3 ? dark("Nothing has arrived yet.") : value(`2026-07-14T0${8 - i}:55:00Z`)) })),
        parts: ["feeder", "rules", "agents", "connectors", "approvals"].map((part, i) => ({ part, state: sad ? (i === 2 ? "late" : i === 3 ? "not_known" : "ok") : "ok", last_at: sad && i === 2 ? real(-7) : new Date().toISOString() })),
        waiting_for_me: sad ? null : waits().filter((r) => can(r, w)).length, unseen_reports: unseen.filter((u) => mine(u, w)).length, ...(scene === "mail" && { answers: "prepared" }), ...(!sad && { sending: scene === "mail" ? { simulated: false, nobody_real: true, channels: { whatsapp: "preview", sms: "preview", call: "preview", email: "test_inbox", hcm: "preview" } } : { simulated: true }, demo_rules: [{ rule: "stock-out-reported", after_answer_minutes: 2 }] }) };
    },
    unclear,
    side() { const e = put("side_effect.reported", { text: "A child has a rash since the second dose." }, { place: PLACES[2], trust: "untrusted" }); put("action.done", { ...doing("message.staff", "Send a message to a colleague", DISTRICT, "A side effect was reported at Brueboxa. A health worker should look at this.", "whatsapp"), rule: "side-effect-reported", health: true, ...(scene === "mail" && { also: [{ connector: "email", result: mails++ % 2 ? "done" : "failed", reason: "The test inbox didn't answer." }] }) }, { place: PLACES[2], cause: e.id, stand_in: true }); },
    arrive() { shortage("We have no medicine left since this morning", PLACES[log.length % 4], "whatsapp"); },
    newRun() { log = []; requests = new Map(); unseen = []; run = randomUUID(); at = Date.parse("2026-07-14T09:12:00Z"); fill(); },
    answer({ name, id, post, input, who: w, url }) {
      const ok = (body, status = 200) => ({ status, body }), no = (status, code, text, more) => ok({ error: { code, text }, ...more }, status);
      if (name === "status") return ok(world.status(w));
      if (name === "stories") { const by = Map.groupBy(log, (e) => e.chain), list = [...by].filter(([, es]) => es.some((e) => !["clock.hour", "sync.up"].includes(e.type))).filter(([, es], i, all) => i >= all.length - Number(url.searchParams.get("last") ?? 40) || es.some((e) => e.data?.collected) || (es.some((e) => e.type === "side_effect.reported" || e.data?.health) && !es.some((e) => ["reply.received", "report.seen"].includes(e.type)))); return ok({ stories: list.map(([chain, events]) => ({ chain, events })), next: log.length ? world.cursor(log.at(-1).id) : "start" }); }
      if (name === "chain") { const own = log.filter((e) => e.chain === id || (e.causes?.includes(id) && e.data?.joined)), events = more.has(id) ? log.filter((e) => e.chain === id || more.get(id).includes(e)) : own; return events.length ? ok({ chain: id, events, can_reply: events.filter((e) => e.type === "action.done" && e.data.connector).map((e) => e.data.action_id), next: world.cursor(events.at(-1).id) }) : null; }
      if (name === "approvals" && !post) { const items = waits().map((r) => seen(r, w)); return ok({ items, answered: [...requests.values()].filter((r) => r.state !== "waiting").slice(-10).reverse().map((r) => seen(r, w)) }); }
      if (name === "approvals") return approve(requests.get(id), input, w, ok, no);
      if (name === "care" && post) {
        const events = log.filter((e) => e.chain === id), first = events[0], has = events.findLast((e) => e.type === "report.taken");
        if (!events.some((e) => e.type === "side_effect.reported" || e.data?.health)) return null;
        if (level(w) > 2) return no(403, "role", "Only the person responsible for this place, or somebody above them, can do this.");
        if (has && has.data.by.role === w.role) return ok({ by: has.data.by, at: has.at });
        if (has && !input.instead) return no(409, "taken", "Somebody else is already looking after this.", { by: has.data.by, at: has.at });
        const e = put("report.taken", { report: first.id, by: { role: w.role, role_label: w.role_label, place: w.place ?? null } }, { place: first.place, cause: first.id }); return ok({ by: e.data.by, at: e.at });
      }
      if (name === "held") { const all = held.get(id), items = all?.filter((x) => level(w) < 2 || x.place.startsWith(w.place)); return all ? ok({ total: all.length, outside: all.length - items.length, items }) : null; }
      if (name === "unseen" && !post) return ok({ items: unseen.filter((u) => mine(u, w)).map(({ to, ...u }) => ({ ...u, responsible: DISTRICT })) });
      if (name === "unseen") { const i = unseen.findIndex((u) => u.event.id === id); if (i >= 0 && !mine(unseen[i], w)) return null; if (i >= 0) { const [u] = unseen.splice(i, 1); put("report.seen", { by: w }, { place: u.event.place, cause: id }); } return ok({ seen_at: new Date().toISOString() }); }
      if (name === "parked") { if (level(w) > 1) return no(403, "role", "Only national and state staff can decide this."); if (!post) return ok({ items: parked }); parked = parked.filter((x) => x.event !== id); return ok({ ok: true }); }
      if (name === "capture" || name === "reply") {
        const odd = name === "capture" && Object.keys(input).find((k) => !["channel", "place", "type", "text", "key", "confirmed"].includes(k));
        if (odd) return no(400, "form", `Unknown field: ${odd}`);
        if (name === "capture" && "confirmed" in input && (input.channel !== "call" || typeof input.confirmed !== "boolean")) return no(400, "form", "confirmed is true or false, and only for a call.");
        if ([...(input.text ?? "")].length > 1000) return no(413, "too_long", "The text is too long.");
        const old = keys.get(input.key); if (old) return ok({ event: old, new: false, masked: false }, 202);
        const text = input.text.replace(/\+?\d[\d ]{7,}\d/g, "[number removed]"), masked = text !== input.text; let e;
        if (name === "capture") e = mode === "stopped" ? put("report.received", { text, channel: input.channel, ...("confirmed" in input && { confirmed: input.confirmed }) }, { place: input.place, trust: "untrusted" }) : (/^Still /.test(text) && second(text, input.place, input.channel)) || shortage(text, input.place, input.channel, undefined, input.confirmed);
        else { const to = log.find((x) => x.type === "action.done" && x.data?.action_id === input.action_id); if (!to) return null; const asked = to.data.to?.role === w.role && (to.data.to.place ?? null) === (w.place || null); e = put("reply.received", { text, by: who(w.role, w.role_label, w.place || null), asked, action_id: input.action_id }, { place: to.place, cause: to.id, trust: "untrusted" });
          if (/do not like|with him/.test(text)) { unseen.push({ to: to.data.proposed_by ?? DISTRICT, event: e, ...(/do not like/.test(text) ? { why: "unclear", text: "Not clear whether it is about a child's health." } : { why: "answer" }) }); tell(null); return ok({ event: { id: e.id, chain: e.chain }, new: true, masked }, 202); }
           soon(() => put("follow_up.closed", { reason: "The answer says that the medicine arrived." }, { place: to.place, cause: e.id })); }
        const event = { id: e.id, chain: e.chain }; keys.set(input.key, event); return ok({ event, new: true, masked, ...(scene === "parked" ? { warning: "The engine's record is damaged. Your message is saved, but nobody acts on it." } : {}) }, 202);
      }
      if (name === "proposals") return byHand(id, input, w, ok, no, url);
      if (name === "mode") { if (post) { if (level(w) > 1) return no(403, "role", "Only national and state staff can change this."); mode = input.mode; since = new Date().toISOString(); tell(null); } return ok({ mode, since, in_flight: [] }); }
      if (name === "clock" && post) { speed = input.speed ?? speed; tell(null); return ok({ clock: world.status(w).clock }); }
      if (name === "agents") return ok({ agents: scene === "empty" ? [] : [
        { id: "stock-belepim", name: agent.agent_name, hcm_role: "WAREHOUSE_MANAGER", job: "Finds out whether a reported shortage is real and who should know", reports_to: DISTRICT, may: { "message.staff": "act", "stock.request": "ask", "task.create": "act" } },
        { id: "sync-belepim", name: "Data and sync agent, Belepim", hcm_role: "DISTRICT_SUPERVISOR", job: "Notices when records stop arriving from a place, and says what is therefore not known", reports_to: DISTRICT, may: { "message.staff": "act", "task.create": "act" } },
        { id: "safety-belepim", name: "Side effects and safety agent, Belepim", hcm_role: "DISTRICT_SUPERVISOR", job: "Makes sure that a reported side effect reaches a person at once, without judging it", reports_to: DISTRICT, may: { "message.staff": "act", "call.staff": "ask", "data.delete": "never" } }] });
      if (name === "rules") return ok({ rules: scene === "empty" ? [] : [
        { id: "stock-out-reported", title: "A place reports that a medicine ran out", when: { type: "stock.reported_out" }, check: [{ fact: "stock.balance", for: "event.place", is: "<", value: 50 }], judge: { question: "Does the message describe a shortage today, and not one that is already solved?" }, handle: "stock", actions: [{ do: "message.staff", to: "agent.reports_to", level: "act" }, { do: "stock.request", to: "role.warehouse", level: "ask" }], if_unsure: [{ do: "message.staff", to: "agent.reports_to", level: "act" }], once_per: { place: true, hours: 12 } },
        ...[["report.received", "A message"], ["reply.received", "An answer"]].map(([type, what]) => ({ id: `${type}-health`, title: `${what} may be about somebody's health`, when: { type }, words: "health", urgent: true, handle: "none", actions: [{ do: "message.staff", to: "agent.reports_to", level: "act" }] })),
        { id: "join-findings", title: "An agent has finished a finding", when: { type: "agent.answered" }, handle: "coordinator", actions: [{ do: "message.staff", to: "agent.reports_to", level: "act" }] },
        { id: "silent-place", title: "A ward has sent nothing up for a day", when: { type: "clock.hour", each: "ward" }, check: [{ fact: "sync.hours_since_up", is: ">=", value: 24 }], handle: "none", actions: [{ do: "message.staff", to: "role.supervisor", level: "act" }, { do: "task.create", level: "act" }], once_per: { place: true, hours: 24 } }] });
      if (name === "actions") return ok({ actions: [["message.staff", "Send a message to a colleague"], ["stock.request", "Request stock"], ["task.create", "Add a to-do"], ["call.staff", "Call a colleague"], ["data.delete", "Delete data"]].map(([i, label]) => ({ id: i, label })), facts: [{ id: "stock.balance", label: "Doses left", unit: "doses" }, { id: "stock.last_received", label: "Last delivery" }, { id: "coverage.today", label: "Children treated today" }, { id: "sync.last_down", label: "Phones last fetched data" }, { id: "sync.hours_since_up", label: "Time since records last arrived", unit: "hours" }], roles: [DISTRICT, STATE, STORE, SUPER("")].map((r) => ({ id: r.role, label: r.role_label })) });
      return null;
    },
  };
  /** Proposals by hand, in the form of gate/byhand.mjs. The text "break it" is refused by the rules, "too much" by a limit. */
  function byHand(what, input, w, ok, no, url) {
    const l = level(w), chain = url.searchParams.get("chain"), places = PLACES.filter((p) => p.startsWith(w.place)), first = (c) => log.find((e) => e.chain === c && !e.foreign);
    const boss = { supervisor: DISTRICT, district: STATE, state: who("national", "National programme manager", null) }[w.role] ?? null, to = (p) => [SUPER(p), DISTRICT, STATE].filter((x) => x.role !== w.role);
    const text = { required: true, max: 500 }, actions = l > 3 ? [] : [{ id: "message.staff", label: "Send a message to a colleague", text, places: places.map((place) => ({ place, to: to(place) })) }, { id: "followup.set", label: "Look at this again later", text, hours: { min: 1, max: 72, default: 24 }, places: places.map((place) => ({ place, to: [] })) },
      ...(boss ? [{ id: "stock.request", label: "Request stock", text, places: places.map((place) => ({ place, to: [STORE] })) }] : []), ...(chain ? [{ id: "followup.close", label: "Close the follow-up", text, places: places.slice(0, 1).map((place) => ({ place, to: [] })) }] : [])];
    if (what === "options") return ok({ actions });
    const a = actions.find((x) => x.id === input.action), p = a?.places.find((x) => x.place === input.place), person = p?.to.find((x) => x.role === input.to?.role && x.place === input.to?.place);
    if (!a || !p || (p.to.length && !person) || !input.text?.trim()) return no(400, "form", "Please write a text.");
    const never = mode === "stopped" ? "The engine is stopped, so nothing goes out." : /too much/.test(input.text) ? "You already proposed 6 actions in this hour. So this doesn't go out. Please try again later." : null, asks = a.id === "stock.request" || person?.role === "state", sending = a.id === "stock.request" ? "test_inbox" : person ? "preview" : null;
    if (what === "check") return ok(never ? { level: "never", reason: never } : asks ? { level: "ask", waits_for: boss, reason: "Somebody above you has to say yes first.", sending } : { level: "act", reason: "You may do this yourself.", ...(sending && { sending }) });
    const old = keys.get(input.key); if (old) return ok(old);
    const by = who(w.role, w.role_label, w.place || null), d = { action_id: randomUUID(), action: a.id, label: a.label, proposed_by: by, to: person ?? null, text: input.text, connector: a.id === "stock.request" ? "email" : person ? "whatsapp" : null }, more = { place: input.place, trust: "untrusted", actor: { kind: "person", role: w.role } };
    const made = put("proposal.made", { text: input.text, proposed_by: by }, { ...more, ...(input.chain && { cause: first(input.chain)?.id }) }), go = (type, x = {}, y = {}) => put(type, { ...d, ...x }, { place: input.place, cause: last(made.chain), ...y });
    let r = { action_id: d.action_id, chain: made.chain, state: "done", reason: null }; go("action.proposed");
    if (never || /break it/.test(input.text)) { const reason = never ?? "The text has a link in it. A message must not have one."; go("action.refused", { reason }); r = { ...r, state: "refused", reason }; }
    else if (asks) { isRequest(go("action.asked", { waits_for: boss }), { facts: [], waits_for: boss, reason: "The action list allows at most \"ask\"." }); r = { ...r, state: "waiting", waits_for: boss }; tell(null); } else go("action.done", {}, { stand_in: true });
    if (/unwell/.test(input.text)) { const of = { place: input.place, cause: made.id }, rule = "message-about-health"; put("agent.answered", { purpose: "judge", rule, urgent: true, for: made.id, answer: "unsure" }, of); put("rule.skipped", { rule, why: "unclear", report: made.id }, of); if (boss) unseen.push({ why: "unclear", to: boss, event: made, health: true, text: "Not clear whether it is about a child's health." }); tell(null); }
    keys.set(input.key, r); return ok(r);
  }
  function approve(r, input, w, ok, no) {
    if (!r) return null; waits();
    const now = () => ({ request: seen(r, w) });
    if (!can(r, w)) return no(403, "role", "Only somebody else can answer this.");
    if (input.again) { const old = log.find((e) => e.id === r.id); const d = { ...old.data, action_id: randomUUID(), waits_for: r.waits_for }; const n = isRequest(put("action.asked", d, { place: old.place, cause: last(r.chain) }), { reason: "The first message didn't arrive.", facts: [] }); return ok({ request: seen(n, w) }); }
    const old = log.find((e) => e.id === r.id), go = (type, more) => put(type, { ...old.data, ...more }, { place: old.place, cause: last(r.chain) });
    if (r.kind === "unsure") { if (r.state === "settled") return r.answer.result === input.result ? ok(now()) : no(409, "answered", "Somebody has already answered this.", now()); r.state = "settled"; answered(r, { result: input.result, by: w }); go("action.settled", { result: input.result, by: w }); return ok(now()); }
    if (r.state !== "waiting") return r.answer?.yes === input.yes ? ok(now()) : no(409, r.state, r.state === "expired" ? "The time to answer is over." : "Somebody has already answered this.", now());
    if (input.contents_hash !== r.contents_hash) return no(409, "changed", "This request has changed.", now());
    if (mode === "stopped" && input.yes) return no(409, "stopped", "The engine is stopped, so nothing can be sent. The request stays open.", now());
    r.state = input.yes ? "approved" : "rejected"; answered(r, { yes: input.yes, by: w }); go(input.yes ? "action.approved" : "action.rejected", { by: w });
    const stop = /stop the yes: (\w+)/.exec(log.find((e) => e.id === r.chain)?.data.text ?? "")?.[1]; if (input.yes && stop) { soon(() => { if (stop !== "refused") go("action.started"); go(`action.${stop}`, { reason: stop === "refused" ? "The warehouse keeper already got 6 messages in this hour. So this can't go out, and the request is closed." : "The mail server didn't answer." }); }); return ok(now()); }
    if (input.yes) { soon(() => go("action.started")); soon(() => { put("action.done", old.data, { place: old.place, cause: last(r.chain), stand_in: true }); }, 2); }
    return ok(now());
  }
  if (scene !== "empty") fill();
  const beat = setInterval(() => { if (speed && !(waits().length && speed > 1)) at += speed * 2000; }, 2000); beat.unref();
  return world;
}
