import { planBasis } from "./store.js";

/**
 * A coordinator's request to change a partner's campaign: "asked" (no reply yet), "kept" (the owner says why it stays)
 * or "changed" (its dates, districts or category are different now). Only the owner and coordinators see it. A campaign
 * never waits for a coordinator, and nobody but its owner can change it.
 */
export const planState = (store, today) => {
  const requests = store.changeRequests(), roles = new Map(store.all("SELECT id, role FROM orgs").map((o) => [o.id, o.role]));
  return (c, org) => {
    if (c.source === "HCM" || roles.get(c.orgId) !== "partner" || !["planned", "confirmed"].includes(c.status) || c.end < today) return {};
    if (!org || (org.role !== "coordinator" && org.id !== c.orgId)) return {};
    const r = requests.get(c.id);
    return {
      ...(org.role === "coordinator" && c.start > today ? { canAsk: true } : {}),
      ...(r ? { request: { state: r.basis !== planBasis(c) ? "changed" : r.reply ? "kept" : "asked", by: r.by, at: r.at, reason: r.reason, ...(r.reply ? { reply: r.reply, repliedAt: r.replied_at } : {}) } } : {}),
    };
  };
};
