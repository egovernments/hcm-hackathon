// The door for what people send: a message, a call's text, a reply. A real provider would come in through the same functions.
import { CALL_KINDS, canonical, masked, MAX_TEXT } from "../event.mjs";
import { coversPlace } from "../people.mjs";
import { visible } from "../visible.mjs";
import { HttpError } from "./answer.mjs";

const CHANNELS = ["sms", "whatsapp", "call"], KINDS = ["report.received", "stock.reported_out", "side_effect.reported", "refusal.reported"], PER_MINUTE = 60;
const FIELDS = new Set(["channel", "place", "text", "type", "key", "confirmed", "kind"]);
const say = (o, k, max) => { const v = o[k]; if (typeof v !== "string" || !v.trim()) throw new HttpError(400, "form", `"${k}" is missing.`); if (v.length > max) throw new HttpError(413, "too_long", `"${k}" may have at most ${max} characters.`); return v; };

/** Whether this person is the one the message was for. A boss may answer in the same story, but closes nobody else's question. Stored with every answer, so that gate and page go by the same check. */
export const wasAsked = (to, who) => !!to && to.role === who.role && (to.place ?? null) === (who.place ?? null);

export function makeWriting(core, { places, mayStore = () => true }) {
  const bySender = (who) => core.read({ type: [...KINDS, "reply.received", "call.refused"], latest: true, limit: 2 * PER_MINUTE }).filter((e) => (e.source.startsWith("capture") || e.type === "call.refused") && e.actor.id === who.id && Date.now() - Date.parse(e.recorded_at) < 60_000).length;
  function store(who, input, key) {
    if (!mayStore()) throw new HttpError(503, "no_room", "This can't be stored right now. Nothing was received; please send it again later.");
    const full = { ...input, source: "capture", key: `${who.id}:${key}`, stand_in: true, trust: "untrusted", actor: { kind: "person", id: who.id, role: who.role } };
    const before = core.log.byKey(full.source, full.key), text = masked(input.data.text);
    const same = (e) => e.type === full.type && e.place === full.place && canonical(e.data) === canonical({ ...full.data, text });
    if (before && !same(before)) throw new HttpError(409, "key", "Something else was already sent under this key.");
    if (!before && bySender(who) >= PER_MINUTE) throw new HttpError(429, "too_many", `At most ${PER_MINUTE} messages a minute. Please wait a moment.`);
    const e = before ?? core.append(full), log = core.trustworthy();
    return { event: { id: e.id, chain: e.chain }, new: !before, masked: text !== input.data.text, ...(!log.ok ? { warning: "It is stored, but the event log is damaged: nobody will act on it." } : core.stoppedByItself() ? { warning: "It is stored, but the engine has stopped itself: nobody will act on it until a person starts it again." } : {}) };
  }
  /** A call, while calls are collected: refused if it names only places outside the caller's area, otherwise its kind. What may be about somebody's health is never refused; the gate sees to that. */
  function byCall(who, { text, key, kind }) {
    const ours = kind === "health" ? kind : core.parts.agents?.kindOfCall?.(text), outside = ours !== "health" && core.parts.gate?.callArea?.(who, text);
    if (outside) {
      if (bySender(who) < PER_MINUTE) core.append({ type: "call.refused", source: "core", key: `refused:${who.id}:${key}`, stand_in: true, trust: "trusted", actor: { kind: "person", id: who.id, role: who.role }, place: who.place, campaign: core.parts.feeder?.feed.campaign ?? null, data: { channel: "call", reason: "outside_area" } });
      throw new HttpError(422, "outside_area", outside.say);
    }
    return ours === "health" ? ours : kind ?? ours ?? "other";
  }
  return {
    capture(who, b) {
      const strange = Object.keys(b).filter((k) => !FIELDS.has(k)); if (strange.length) throw new HttpError(400, "form", `This isn't a field of a message: ${strange.slice(0, 5).map((k) => `"${k.slice(0, 40)}"`).join(", ")}. Nothing was stored.`);
      const text = say(b, "text", MAX_TEXT), key = say(b, "key", 200), place = say(b, "place", 300), type = b.type ?? "report.received";
      if (!CHANNELS.includes(b.channel)) throw new HttpError(400, "form", `"channel" is one of ${CHANNELS.join(", ")}.`);
      // Whether the caller said yes to what was read back (CONTRACT.md, 61). Left out: nothing was said about it.
      if (b.confirmed !== undefined && (b.channel !== "call" || typeof b.confirmed !== "boolean")) throw new HttpError(400, "form", '"confirmed" is true or false, and only for a call.');
      if (!KINDS.includes(type)) throw new HttpError(400, "form", "This kind of message can't be sent here.");
      if (!coversPlace(who, place) || !places().includes(place)) throw new HttpError(404, "place", "That isn't a place in your area.");
      if (b.kind !== undefined && (b.channel !== "call" || !CALL_KINDS.includes(b.kind))) throw new HttpError(400, "form", `"kind" is one of ${CALL_KINDS.join(", ")}, and only for a call.`);
      const kind = b.channel === "call" && core.parts.calls ? byCall(who, { text, key, kind: b.kind }) : b.kind;
      return store(who, { type, place, campaign: core.parts.feeder?.feed.campaign ?? null, data: { text, channel: b.channel, ...(b.confirmed !== undefined && { confirmed: b.confirmed }), ...(kind && { kind }) } }, key);
    },
    /** What the officer said in the desk's call beyond the answer (CONTRACT.md, 68). `asked: false`: it closes no question about somebody's health; that takes an answer in Campaign live. Nobody read it back to them, so it isn't confirmed. */
    inCall(who, call, { text, typed }) {
      return store(who, { type: "reply.received", place: call.place, campaign: call.campaign, cause: call.id, data: { text, action_id: call.data.action_id, asked: false, channel: "call", confirmed: false, typed, by: { role: who.role, role_label: who.role_label, place: who.place } } }, `call:${call.id}`);
    },
    reply(who, b) {
      const text = say(b, "text", MAX_TEXT), key = say(b, "key", 200), id = say(b, "action_id", 300);
      // The message that is being answered: the last thing that happened to this action, in the present run.
      const about = core.read({ run: core.now().run, type: ["action.done", "action.unsure", "action.settled"], latest: true, limit: 5000 }).find((e) => e.data.action_id === id);
      if (!about || !visible(about, who)) throw new HttpError(404, "not_found", "There is no such message.");
      return store(who, { type: "reply.received", place: about.place, campaign: about.campaign, cause: about.id, data: { text, action_id: id, asked: wasAsked(about.data.to, who), by: { role: who.role, role_label: who.role_label, place: who.place } } }, `reply:${key}`);
    },
  };
}
