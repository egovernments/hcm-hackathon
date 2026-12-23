// The daily report, section by section in the order of a real SMC daily report (README.md, "What our campaign experts asked for").
// Kept apart from the other source files. build.mjs merges it: a report or measure with the same key replaces or adds to the one there.
//
// The campaigns are over, so this is a replay of one chosen day. Each section says which days a UI must filter to, in "replay":
//   "day"      the chosen cycle and the chosen day
//   "to date"  the chosen cycle, from Day 01 to the chosen day
//   "cycle"    the chosen cycle, every day
// "mayBeEmpty": no rows is a good result. Show "emptyText".
const S = ["SMC"], T = ["ITN"], low = { sort: "asc" };
const is = (dimension, value) => ({ dimension, op: Array.isArray(value) ? "in" : "eq", value });
const v = (measure) => ({ kind: "value", measure });
const b = (dimension, measure, measures = [], o = {}) => ({ kind: "breakdown", dimension, measure, ...(measures.length ? { measures } : {}), limit: 100, ...o });
const x = (replay, title, show, query, o = {}) => ({ title, show, query, replay, ...o });
const smc = { campaignTypes: S }, nets = { campaignTypes: T };
const none = (emptyText) => ({ mayBeEmpty: true, emptyText });
const SMC = ["target", "treated", "records", "not_treated", "population_coverage", "treatment_coverage", "redose"];
const NETS = ["target_nets", "nets_distributed", "household_coverage", "target_households", "households_visited", "records"];
const REASONS = ["absent", "refused", "ineligible", "referred", "migrated", "house_closed", "no_stock", "failed"];
const status = (value) => ({ ...low, filters: [is("day_status", value)] });
const DAY = "Coverage of the target for these dates", WHOLE = "Coverage of the whole campaign's target so far";
const BY_17 = "Synced by 17:00", BY_END = "Synced by end of day";

export default {
  reports: [{
    key: "daily-progress", title: "Daily report", for: ["national", "state", "district"], when: "daily", origin: "existing", campaignTypes: ["SMC", "ITN"],
    answers: "How was the campaign going in this period?", decision: "Where to send supervisors the next day",
    needs: ["targets", "visits", "phone syncs"],
    replay: "Replay: pick a cycle and a campaign day to see what this report would have shown. Records that arrived later are included.",
    replayDefault: { SMC: { cycle: "Cycle 2", campaign_day: "Day 01" }, ITN: { cycle: "Single round", campaign_day: "Day 01" } },
    sections: [
      x("day", "Summary", "table", b("campaign_day", "target_achievement", SMC), { ...smc, note: `Target achievement here is ${DAY.toLowerCase()}.` }),
      x("day", "Summary", "table", b("campaign_day", "net_coverage", NETS), { ...nets, note: "Net coverage here is measured against the day's target." }),
      x("day", DAY, "kpi", v("target_achievement"), { ...smc, note: "Treated that day ÷ that day's target." }),
      x("day", "Net coverage of the target for these dates", "kpi", v("net_coverage"), nets),
      x("to date", "Treated so far", "kpi", v("treated"), { note: "From Day 01 to the chosen day." }),
      x("cycle", "Target for the whole campaign", "kpi", v("target"), { note: "All days together. For SMC, the whole cycle. Never call the day's target this." }),
      x("day", WHOLE, "kpi", v("coverage_of_whole_target_so_far"), { ...smc, note: "Treated from Day 01 to the chosen day ÷ the target for all days." }),
      x("day", "Net coverage of the whole campaign's target so far", "kpi", v("net_coverage_of_whole_target_so_far"), { ...nets, note: "Nets given from Day 01 to the chosen day ÷ the target nets for all days." }),
      x("cycle", "Issues found in this cycle", "table", { kind: "rows", entity: "issues", columns: ["issue_place", "lga", "issue_theme", "issue_priority", "issue_finding_own"], limit: 200 },
        { ...none("No issues were found."), note: "Looks back over the whole cycle, so it can show things nobody knew on the chosen day." }),
      x("to date", "Issues log", "table", { kind: "rows", entity: "issues", columns: ["issue_place", "lga", "issue_known_day", "issue_theme", "issue_priority", "issue_finding_own", "issue_state", "issue_next_step"], limit: 200 },
        { ...none("No issues were known by that day."), note: "Issues that could be seen by the chosen day. The words and numbers in a finding, and the state at the end, are from the whole cycle. The state and next step come from fixed rules: a status or note written by a person is not in this data." }),
      x("day", "Performance by LGA", "table", b("lga", "target_achievement", [...SMC.slice(0, 4), "spaq1", "spaq2", ...REASONS.slice(0, 5)], low), smc),
      x("day", "Performance by LGA", "table", b("lga", "net_coverage", NETS, low), nets),
      x("day", "Status of each LGA", "table", { kind: "rows", entity: "lga_days", columns: ["lga", "lga_day_status", "lga_day_percent", "lga_status_to_date", "lga_to_date_percent"], limit: 200, orderBy: { key: "lga_day_percent", dir: "asc" } }, { note: "The same limits as for a facility." }),
      x("day", "Low-coverage facilities", "table", b("facility", "target_achievement", ["target", "treated", "records", "not_treated"], status("Low")), { ...smc, ...none("No facility was under 70% that day.") }),
      x("day", "Low-coverage facilities", "table", b("facility", "net_coverage", ["target_nets", "nets_distributed", "records"], status("Low")), { ...nets, ...none("No facility was under 70% that day.") }),
      x("day", "Low-activity facilities", "table", b("facility", "records", ["target"], status(["Low activity", "Not reported"])), { ...none("Every facility had 10 records or more that day."), note: "Under 10 records, or none. Check phone syncs before calling." }),
      x("day", "Reasons not treated", "bar", b("outcome", "tasks", [], { filters: [{ dimension: "outcome", op: "neq", value: "Treated" }] })),
      x("day", "Reasons not treated, by LGA", "table", b("lga", "not_treated", REASONS)),
      x("to date", "Progress by day", "table", b("campaign_day", "target_achievement", ["target", "treated", "records", "not_treated", "coverage_of_whole_target_so_far"], { ...low, sortBy: "group", limit: 40 }), { ...smc, note: "Target achievement is each day against its own target. The last column is everything up to that day against the whole target." }),
      x("to date", "Progress by day", "table", b("campaign_day", "net_coverage", [...NETS, "net_coverage_of_whole_target_so_far"], { ...low, sortBy: "group", limit: 40 }), { ...nets, note: "Net coverage is each day against its own target. The last column is everything up to that day against the whole target." }),
      x("day", "Sync summary", "table", b("campaign_day", "sync_rate", ["sync_days_due", "days_synced", "late_records"]), { note: `Days synced here is ${BY_END.toLowerCase()}. Distributor days are the phones expected.` }),
      x("day", BY_17, "kpi", v("synced_by_17"), { note: "Phones with a sync by 17:00 ÷ phones expected." }),
      x("day", "Phones synced by 17:00", "kpi", v("days_synced_by_17"), { note: "The count behind the share." }),
      x("day", "Sync by LGA", "table", b("lga", "sync_rate", ["sync_days_due", "days_synced", "late_records"], low), { note: `${BY_END}.` }),
      x("day", "10 lowest-sync facilities", "table", b("facility", "sync_rate", ["sync_days_due", "days_synced"], { ...low, limit: 10 }), { note: `${BY_END}. Facilities with the same rate can fall on either side of the cut.` }),
      { title: "Conclusion", show: "text", text: "Written by the team from the tables above, and checked against them before it is sent." },
    ],
  }],
  // Two coverages and two syncs, each with its own name. All four are in the pack under their own key.
  measures: [
    ["coverage_of_day_target", DAY, "Of those we aimed to treat that day, how many were treated that day. A place with no visit records in our data shows “No records”", "treated that day ÷ that day's target", "performance", ["SMC", "ITN"],
      "targets", `Not the same as "${WHOLE}".`],
    ["coverage_of_whole_target_so_far", WHOLE, "Of everyone we aim to treat by the end, how many are treated so far", "treated from Day 01 to this day ÷ target for all days", "performance", ["SMC", "ITN"],
      "targets", `Not the same as "${DAY}". For SMC, the whole campaign means one cycle.`],
    ["synced_by_17", BY_17, "The share of expected phones that sent in their work by 17:00 that day", "phones with a sync by 17:00 ÷ phones expected", "sync_days", ["SMC", "ITN"],
      "phone syncs", `Not the same as "${BY_END}". Always show the count too.`],
    ["synced_by_end_of_day", BY_END, "The share of expected phones that sent in their work by midnight that day", "phones with a sync that day ÷ phones expected", "sync_days", ["SMC", "ITN"],
      "phone syncs", `Not the same as "${BY_17}". Always show the count too.`],
  ].map(([key, label, plain, formula, entity, campaignTypes, needs, note]) => ({ key, label, plain, formula, entity, goodDirection: "up", campaignTypes, needs, note })).concat([
    { key: "distributors_latest", label: "Distributors, by their latest cycle", plain: "Each distributor once, with the status of the last cycle they worked in", formula: "distributors in their last cycle", entity: "sync_cycles", goodDirection: "none", campaignTypes: ["SMC", "ITN"] },
  ]),
  // Two facts in one column, so that a small table stays narrow.
  dimensions: [
    ["issue_where", "Place and LGA", "Where the issue is, with its LGA", { internal: true }],
    ["issue_when", "Campaign and cycle", "When the issue came up", { internal: true }],
    ["sync_who", "Distributor and team", "Both as codes, never names", { sensitive: true }],
    ["sync_where", "Facility and LGA", "Where the distributor works", { internal: true }],
    ["sync_when", "Campaign and cycle of the sync", "Which cycle the sync status is for", { internal: true }],
  ],
  // Added to measures that are already in measures.mjs.
  measureNotes: {
    target_achievement: `For one day, call it "${DAY}". Treated so far against the target for all days is "${WHOLE}".`,
    sync_rate: `For one day, call it "${BY_END}". "${BY_17}" is a different number.`,
  },
  questions: [{ ask: "What did the daily report say on a chosen day?", report: "daily-progress" }],
  // Words a reader may meet in place columns.
  terms: [
    { term: "Unknown", plain: "Place not recorded: these records did not say where they were made. They count in the total but in no area." },
    { term: "Same place, different spelling", plain: "Names that differ only in capitals, spaces or accents are one place and are added together." },
  ],
};
