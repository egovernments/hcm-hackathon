import { planBasis } from "./store.js";

/**
 * Where a partner's plan stands with the coordinators: "waiting", "accepted" or "change". Everyone sees that a plan
 * is accepted. The rest is for its owner and coordinators. HCM's campaigns and a coordinator's own need no answer.
 */
export const planState = (store, today) => {
  const answers = store.planAnswers(), roles = new Map(store.all("SELECT id, role FROM orgs").map((o) => [o.id, o.role]));
  const someone = [...roles.values()].includes("coordinator");
  return (c, org) => {
    if (c.source === "HCM" || roles.get(c.orgId) !== "partner" || !["planned", "confirmed"].includes(c.status) || c.end < today) return {};
    const a = answers.get(c.id), inside = Boolean(org) && (org.role === "coordinator" || org.id === c.orgId);
    if (a && a.basis === planBasis(c)) return inside ? { answer: { state: a.answer, by: a.by, at: a.at, reason: a.reason } } : a.answer === "accepted" ? { answer: { state: "accepted", by: a.by, at: a.at } } : {};
    return inside && someone && c.start > today ? { answer: { state: "waiting", again: Boolean(a) } } : {};
  };
};
