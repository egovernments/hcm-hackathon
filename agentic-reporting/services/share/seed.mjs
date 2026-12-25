// Demo content: official templates from the catalogue, and a few saved reports, metrics and schedules.
import * as P from "./policy.mjs";

// The ids and the first cycles are the ones in the data. The last round of each is made up, so schedules have days to run on.
const CAMPAIGNS = [
  { id: "SMC 2026", label: "SMC 2026", type: "SMC", timezone: "Africa/Lagos", cycles: [{ name: "Cycle 1", from: "2026-07-02", to: "2026-07-06" }, { name: "Cycle 2", from: "2026-07-30", to: "2026-08-03" }, { name: "Cycle 3", from: "2026-08-27", to: "2026-08-31" }, { name: "Cycle 4", from: "2026-12-21", to: "2027-01-08", madeUp: true }] },
  { id: "Bed nets 2026", label: "Bed nets 2026", type: "ITN", timezone: "Africa/Monrovia", cycles: [{ name: "Single round", from: "2026-08-22", to: "2026-08-31" }, { name: "Catch-up round", from: "2026-12-21", to: "2027-01-08", madeUp: true }] },
];
export const BLANKS = [{ key: "campaign", label: "Which campaign?", required: true }, { key: "area", label: "Which area?" }, { key: "period", label: "Which days?" }];

export function seedCampaigns(db, list = CAMPAIGNS) { for (const c of list) if (!db.get("SELECT 1 FROM campaigns WHERE id = ?", c.id)) db.insert("campaigns", { ...c, cycles: JSON.stringify(c.cycles) }); }

// The catalogue's own bookkeeping. Everything else on a section goes with it into the template, so a new field isn't lost on the way.
const BOOKS = new Set(["availability", "availabilityNote", "needs", "partnerSafe", "campaignFilter", "replay", "over"]);
/** Only sections whose query runs today. Reports with none are left for the catalogue to show as planned. */
export function syncTemplates(store, catalogue, tenant = "demo") {
  const done = {};
  for (const r of catalogue.reports ?? []) {
    // A sentence of the catalogue's own stays, such as how to read an anomaly. "Written by the team" is a place to fill in, not something to send.
    const ready = r.sections.filter((s) => s.availability === "now" && (s.query?.kind || (s.show === "text" && s.text && !/^Written by the team/.test(s.text))));
    if (!ready.some((s) => s.query?.kind)) continue;
    const later = r.sections.filter((s) => s.availability !== "now").map((s) => s.title);
    const meta = { catalogueKey: r.key, for: r.for, when: r.when, answers: r.answers, campaignTypes: r.campaignTypes, waitingForData: later };
    const sections = ready.map((s) => ({ ...Object.fromEntries(Object.entries(s).filter(([k]) => !BOOKS.has(k))), note: s.note ?? "" }));
    let spec = { title: r.title, subtitle: r.answers ?? "", audience: "internal", sections };
    try {
      if (r.audience === "partner" || r.key.startsWith("partner")) { spec = P.partnerVersion({ ...spec, internalOnly: false }, tenant).spec; if (!spec.sections.length) { done[r.key] = "no partner-safe sections yet"; continue; } }
      done[r.key] = store.syncOfficial(r.key, spec, BLANKS, meta, tenant);
    } catch (e) { done[r.key] = `skipped: ${e.message}`; }
  }
  return done;
}

export async function seedContent({ db, lens, store, engine, useTemplate, log }) {
  if (db.get("SELECT 1 FROM items WHERE kind = 'report' AND tenant = 'demo'")) return;
  const who = P.person, tpl = (key) => db.get("SELECT id FROM items WHERE id = ?", `t_${key}`)?.id;
  const { measures } = await lens.as(who("national")).meta();
  const save = async (person, keys, title, values) => {
    const id = keys.map(tpl).find(Boolean); if (!id) return null;
    return (await useTemplate(who(person), id, { values: { campaign: "SMC 2026", ...values }, title, save: true })).report ?? null;
  };
  await store.seed(async () => {
    const attempt = async (name, fn) => { try { return await fn(); } catch (e) { log(`demo content "${name}" skipped: ${e.message}`); return null; } };
    const lga = await attempt("LGA daily", () => save("district", ["daily-progress", "campaign-overview"], "Daily progress, Belepim", { area: "Zemebodor|Belepim" }));
    const visit = await attempt("mop-up", () => save("district", ["mop-up", "missed-households"], "Households still to visit, Belepim", { area: "Zemebodor|Belepim" }));
    const state = await attempt("state", () => save("state", ["areas-to-check"], "Areas that need a look, Zemebodor", {}));
    const why = await attempt("reasons", () => save("analyst", ["why-not-given"], "Why items were not given", {}));
    const share = (r, p, w) => r && attempt("share", () => store.share(who(p), store.row(r.id), w, "view", ""));
    await share(visit, "district", [{ person: "supervisor" }]);
    await share(state, "state", [{ role: "district" }]);
    await share(why, "analyst", [{ everyone: true }]);
    await attempt("template", () => {
      if (!lga) return;
      const t = store.create(who("district"), "template", { spec: { ...lga.spec, id: undefined, title: "Morning check for a district", subtitle: "What to look at before teams go out" , sections: store.view(who("district"), store.row(tpl("daily-progress") ?? tpl("campaign-overview")), { full: true }).spec.sections }, blanks: BLANKS });
      store.submit(who("district"), t.id);
    });
    for (const [p, name, meaning, formula, decision] of [
      ["analyst", "Visits per enrolled household", "How many visits teams made for each household on the list. Above 1 means repeat visits.", "tasks / beneficiaries", "approve"],
      ["district", "Items given per visit", "How many items were given out for each visit, on average.", "quantity / tasks", null],
      ["state", "Side effects per 1,000 items", "How many side effects were reported for every 1,000 items given.", "side_effects / quantity * 1000", null],
    ]) await attempt(name, () => { const m = store.proposeMetric(who(p), { name, meaning, formula, campaign: "SMC 2026" }, measures); if (decision) store.decideMetric(who("national"), m.id, { decision, note: "Agreed for this campaign." }); });
    const plan = (p, r, name, b) => r && attempt(name, () => engine.createSchedule(who(p), { reportId: r.id, name, ...b }));
    await plan("district", lga, "Morning report", { when: { type: "daily", time: "07:00" }, channel: "email", to: ["me", "supervisor"], format: "pdf" });
    await plan("state", state, "End of day, all districts", { when: { type: "campaign_days", time: "18:30" }, channel: "email", to: ["me", "role:district"], format: "xlsx" });
    await plan("state", state, "A facility falls below 70% of target", { when: { type: "condition", time: "08:00", condition: { measure: "target_achievement", per: "facility", op: "below", value: 0.7 } }, channel: "email", to: ["me", "role:district"], format: "pdf" });
    await plan("district", visit, "End of cycle, link only", { when: { type: "end_of_cycle", time: "17:00" }, channel: "email", format: "link", to: ["me", "supervisor"] });
  });
}
