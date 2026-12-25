// Rights, always asked of the access policy at the moment they are needed. Any problem means no.
import { readFileSync } from "node:fs";
import { POLICY_FILE, parsePolicy, resolve, canDo, canSee, covers } from "../../access/lib/policy.mjs";
import { EVERYWHERE } from "./places.mjs";

/** Accounts of system agents and rules. They may propose; they never answer, change the mode or mark anything as seen. */
// For now known by the name. The accounts will carry a mark of their own, and then the policy library answers this.
const AGENT = "engine.";
export const isAgent = (who) => who?.kind === "agent" || [who?.id, claimsOf(who)?.preferred_username, claimsOf(who)?.sub].some((x) => String(x ?? "").startsWith(AGENT));

const no = (code, text) => ({ ok: false, code, text });
const NO_ENGINE = new Set(["partner", "admin"]); // CONTRACT 12.17: no access to the engine in version 1

export function createRights({ tenant = "HCMDEMO", file = POLICY_FILE, own = () => ({}) } = {}) {
  let last = { text: null, policy: null };
  /** Read each time, worked out again only when the text changed. Throws when it can't be used. */
  function policy() {
    const text = readFileSync(file, "utf8");
    if (text !== last.text) last = { text, policy: parsePolicy(text) };
    return last.policy;
  }
  /** Sign-in claims -> what the policy says about this person: { ok, role, places, … } or { ok: false, text } */
  function person(who) {
    const claims = claimsOf(who);
    try {
      const found = resolve(policy(), claims);
      return found.ok && NO_ENGINE.has(found.role) ? no("ROLE", "This role has no access to the engine.") : found;
    } catch (e) { return no("POLICY", `The access policy can't be used: ${e.message.split("\n")[0]}`); }
  }
  /** May this person (claims) do this action of the policy, here, in this campaign? -> { ok, code, text } */
  function may(claims, action, place, campaign = null) {
    const who = person(claims);
    if (!who.ok) return no(who.code, who.text);
    const can = canDo(policy(), who, action);
    if (!can.ok) return no("ROLE", can.text);
    if (campaign && !who.campaigns.includes(campaign)) return no("CAMPAIGN", "The campaign isn't one of theirs, or it has ended.");
    if (place === EVERYWHERE ? who.places !== "all" : !covers(who, place)) return no("AREA", "The place is outside their area.");
    return { ok: true, code: null, text: can.text };
  }
  /** May this person see this figure of the policy, here, in this campaign? For whoever reads, not for whoever acts. -> { ok, text } */
  function maySee(claims, measure, place, campaign = null) {
    const who = person(claims); if (!who.ok) return no(who.code, who.text);
    if (place === EVERYWHERE && who.places !== "all") return no("AREA", "The place is outside their area.");
    return canSee(policy(), who, { measure, place, campaign });
  }
  return {
    person, may, maySee,
    /** Do they belong to the organisation whose campaign this is? */
    ours: (who) => claimsOf(who)?.tenant === tenant,
    /** Claims for a system agent or a rule: its one role, its one place. */
    claimsFor: ({ id, role, place }) => ({ tenant, preferred_username: `${AGENT}${id}`, realm_access: { roles: [role] }, areas: [place], campaigns: ["*"] }),
    /** Rights towards the engine itself, until the policy knows them (actions.yaml, `rights`). */
    mayEngine(who, right) {
      const p = person(who);
      if (!p.ok) return no(p.code, p.text);
      const r = own()[right];
      if (isAgent(who)) return no("ROLE", "Only a person can do this.");
      return r?.roles.includes(p.role) ? { ok: true } : no("ROLE", `Not open to this role: ${r?.label ?? right}.`);
    },
    /** Why the policy can't be used at the moment, or null. Then everybody is refused. */
    trouble() { try { policy(); return null; } catch (e) { return `The access policy can't be used, so every action and every answer is refused until this is mended${/Restart/.test(e.message) ? " and the engine is restarted" : ""}. ${(e.problems?.[0] ?? e.message).slice(0, 300)}`; } },
    knows: (action) => Object.hasOwn(policy().data.actions, action),
    covers: (claims, place) => { const who = person(claims); return who.ok && typeof place === "string" && (place === EVERYWHERE ? who.places === "all" : covers(who, place)); },
  };
}
/** How a person is written in the log. Core uses the same function for capture, so that "own proposal" can be recognised. */
export const personId = (who) => String(who?.id ?? who?.sub ?? who?.preferred_username ?? "");
/** Core hands over { id, …, claims }; a test may hand over the claims themselves. */
const claimsOf = (who) => who?.claims ?? who;
