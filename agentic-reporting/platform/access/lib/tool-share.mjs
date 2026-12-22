// The share service: its rights live in services/share/policy.mjs, which this folder may not edit. So this writes what the
// rights should be (compiled/share-rights.json, ready for the service to read) and checks what the running service does.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, roleRules, setting } from "./policy.mjs";
const FILE = join(ROOT, "compiled/share-rights.json"), URL_ = process.env.SHARE_URL ?? "http://127.0.0.1:8515";
export const NAMES = { save: "report.create", save_template: "template.create", submit_template: "template.submit", approve_template: "template.approve", propose_metric: "metric.propose", approve_metric: "metric.approve", share_in_app: "share.app", share_with_everyone: "share.everyone", share_by_message: "share.email", share_with_partners: "share.partner", schedule: "schedule", schedule_for_others: "schedule.others", see_all_activity: "audit.all" };
const EXPORTS = ["export_pdf", "export_word", "export_powerpoint", "export_excel", "export_csv", "export_phone", "export_message", "export_checklist"];
export function compileShare(P) {
  return Object.fromEntries(Object.keys(P.data.tenants).map((t) => [t, {
    roles: Object.fromEntries(Object.keys(P.data.roles).filter((r) => P.data.roles[r].version !== "none").map((role) => {
      const r = roleRules(P, t, role);
      return [role, { can: [...Object.entries(NAMES).filter(([a]) => r.actions[a].ok).map(([, n]) => n), ...(EXPORTS.every((a) => r.actions[a].ok) ? ["export"] : [])].sort(), covers: r.covers, hide: { measures: Object.keys(r.measures).filter((k) => r.measures[k].how === "never"), areaTotalsOnly: Object.keys(r.measures).filter((k) => r.measures[k].how === "area_totals"), splits: Object.keys(r.splits).filter((k) => r.splits[k].how === "never") } }];
    })),
    settings: { districtMaySendToPartners: setting(P, t, "district_may_send_to_partners").value, partnerSmallestCount: setting(P, t, "partner_smallest_count").value, supervisorArea: setting(P, t, "supervisor_covers").value, accessEndsWithCampaign: setting(P, t, "access_ends_with_campaign").value, whenOwnerLosesAccess: setting(P, t, "when_an_owner_leaves").value },
  }]));
}
export async function shareRoles() {
  const r = await (await fetch(`${URL_}/roles`, { signal: AbortSignal.timeout(5000) })).json();
  return Object.fromEntries(r.roles.map((x) => [x.key, x.can]));
}
export function shareTool(P) {
  const text = () => JSON.stringify({ $note: "Made by ./access apply from policy.yaml. Don't edit.", ...compileShare(P) }, null, 1);
  return {
    key: "share", label: "Share service (8515)",
    async plan() {
      let had = null; try { had = readFileSync(FILE, "utf8"); } catch { /* not made yet */ }
      const want = compileShare(P), code = Object.keys(want)[0], changes = [], notes = ["Nothing is written into it from here. Its new code reads this policy itself; the version running now is compared, and a difference is reported for its owner."];
      if (had !== text()) changes.push({ do: had ? "change" : "add", kind: "file", id: "share-rights", plain: "The rights file for the share service is written again" });
      const live = await shareRoles().catch(() => null);
      if (!live) notes.push("The share service didn't answer, so its rights weren't compared.");
      else for (const [role, w] of Object.entries(want[code].roles)) {
        const have = Array.isArray(live[role]) ? live[role] : Object.keys(live[role] ?? {}).filter((k) => live[role][k]), more = have.filter((x) => !w.can.includes(x)), less = w.can.filter((x) => !have.includes(x));
        if (more.length || less.length) changes.push({ do: "report", kind: "right", id: `right:${role}`, plain: `${P.data.roles[role].label}s in the running share service: ${[more.length && `may ${more.join(", ")}, which the policy doesn't give`, less.length && `may not ${less.join(", ")}, which the policy gives`].filter(Boolean).join("; ")}` });
      }
      return { tool: "Share service (8515)", changes, notes, total: Object.keys(want[code].roles).length };
    },
    async apply(changes) { if (changes.some((c) => c.kind === "file")) { mkdirSync(join(ROOT, "compiled"), { recursive: true }); writeFileSync(FILE, text()); } },
  };
}
