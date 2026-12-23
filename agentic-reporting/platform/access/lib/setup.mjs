// Setting up reports without seeing a figure (policy: actions > setup_without_figures). The console and the share service both ask here, so they can't differ.
// It names what may be offered. It never asks the data service, and it gives no right to anything that does.
import { canDo } from "./policy.mjs";

/** -> { ok, text, sendTo: [{ role, label }], campaigns: [name], conditions: false } or { ok: false, text }. Pass what resolve() gave. */
export function setupRights(P, who) {
  if (!who?.ok || !who.actions || !Object.hasOwn(P.data.tenants, who.tenant ?? "")) return { ok: false, text: who?.text ?? "No access." };
  const a = canDo(P, who, "setup_without_figures");
  // Both must hold: the action, and a role that sees no numbers. Anyone else sets reports up in the usual way, with their own rights.
  if (!a.ok || who.version !== "none") return { ok: false, text: a.ok ? "This is only for a role that sees no numbers." : a.text };
  const team = Object.entries(P.data.roles).filter(([, r]) => !["none", "partner"].includes(r.version) && r.covers !== "nothing");
  return { ok: true, text: a.text, sendTo: team.map(([role, r]) => ({ role, label: r.label })), campaigns: Object.keys(P.data.tenants[who.tenant].campaigns),
    conditions: false }; // no "send only if ...": whether a mail went out would then tell a figure
}
