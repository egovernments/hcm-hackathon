// The one door for everything people read. Whatever a page gets about an event went through here: lists, stream, stories, status.
import { coversPlace, maySee, wholeCountry } from "./people.mjs";

const EVERYBODY = /^(engine\.|clock\.|rules\.changed$)/; // about the engine as a whole, with no place
export const SMALL = 5; // sign-ins below this are shown as "under 5"

export function visible(event, who) {
  if (!maySee(who)) return false;
  return event.place === null ? EVERYBODY.test(event.type) || wholeCountry(who) : coversPlace(who, event.place);
}

export function makeView({ log, seal }) {
  const alias = (id) => `x_${seal.seal("step", id)}`;
  const seen = (id, who) => { const e = log.byId(id); return e && visible(e, who) ? id : alias(id); };
  function show(e, who, roleLabel) {
    const chain = seen(e.chain, who);
    if (!visible(e, who)) return { id: alias(e.id), chain, foreign: true };
    const { type, at, recorded_at, source, stand_in, trust, based_on_untrusted, place, campaign } = e;
    const small = type === "login" && e.data.count > 0 && e.data.count < SMALL;
    return {
      id: e.id, type, at, recorded_at, source, stand_in, trust, based_on_untrusted, catch_up: e.data.catch_up === true,
      actor: { kind: e.actor.kind, role: e.actor.role ?? null, role_label: roleLabel(e.actor.role) }, place, campaign,
      data: small ? { ...e.data, count: null, under: SMALL } : typeof e.data.joined?.chain === "string" ? { ...e.data, joined: { ...e.data.joined, chain: seen(e.data.joined.chain, who) } } : e.data, cause: e.cause && seen(e.cause, who), causes: e.causes.map((c) => seen(c, who)), chain,
    };
  }
  return {
    show,
    /** The real id behind an id a page has. */
    idOf: (id) => String(id).startsWith("x_") ? seal.open("step", String(id).slice(2)) : String(id),
  };
}
