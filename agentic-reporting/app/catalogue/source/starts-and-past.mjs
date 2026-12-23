// Has the campaign started in each place, and the made-up earlier campaign to compare with. Shown once the pack has the keys.
const S = ["SMC"], T = ["ITN"], B = ["SMC", "ITN"], WHY = "Not for partners: they see only that there are no records.", MADE = "Made up for the demo. Kept apart from the present campaigns: never add the two.";
const m = (key, label, plain, formula, entity, goodDirection, campaignTypes, note) => ({ key, label, plain, formula, entity, goodDirection, campaignTypes, note, internal: true });
export default {
  entities: [{ key: "past_days", label: "Earlier campaign, by day (made up)", plain: "What a made-up Bed nets 2025 reached each day, to compare with 2026", grain: "one row per community and campaign day", group: "Results", icon: "calendar", fields: [], source: { postgres: "none: made up for the demo", clickhouse: null, elasticsearch: null } }],
  measures: [
    m("coverage_where_started", "Coverage where started", "How much of the target was reached, leaving out communities that are postponed or not started. A place with no visit records in our data shows “No records”", "treated \u00f7 target, where the campaign has started or we don't know", "performance", "up", S, `Show it beside Target achievement, never alone. ${WHY}`),
    m("target_where_started", "Target where started", "The target of communities where the campaign has started, or where we don't know", "sum of those targets", "performance", "none", S, WHY),
    m("treated_where_started", "Treated where started", "Treatments given in those communities", "treated there, facilities with a target only", "performance", "up", S, WHY),
    m("places", "Communities", "How many communities, once per cycle", "count of communities", "sync_cycles", "none", B, "Split it by whether the campaign has started."),
    m("past_coverage_so_far", "Net coverage so far, 2025", "How much of the whole 2025 target was reached by a day of the campaign", "nets given from Day 01 to that day \u00f7 target nets for all days", "past_days", "up", T, MADE),
    m("past_coverage", "Net coverage, 2025", "Nets given on the chosen days of 2025 against those days' target", "nets given \u00f7 target nets", "past_days", "up", T, MADE),
    m("past_nets", "Nets given out, 2025", "Nets given out on the chosen days of 2025", "sum of nets", "past_days", "up", T, MADE),
    m("past_nets_so_far", "Nets given out so far, 2025", "From Day 01 to the chosen day of 2025", "running total of nets", "past_days", "up", T, MADE),
    m("past_target_nets", "Target nets, 2025", "Nets planned for the chosen days of 2025", "sum of target nets", "past_days", "none", T, MADE),
    m("past_target_nets_whole", "Whole campaign's target nets, 2025", "Nets planned for all days of 2025", "target nets, all days", "past_days", "none", T, MADE),
    m("past_planned_days", "Planned campaign days, 2025", "How many days were planned there", "longest in the group", "past_days", "none", T, MADE),
    m("past_field_users_planned", "Field users assigned, 2025", "How many people were assigned there, whether or not they sent records", "count of assigned field users", "past_days", "none", T, MADE),
    m("planned_days", "Planned campaign days", "How many days were planned there in the cycle", "longest in the group", "sync_cycles", "none", B, "The whole target \u00f7 these days is the day's target."),
    m("field_users_planned", "Field users assigned", "How many distributors were assigned, whether or not they sent records", "distributor codes assigned", "sync_cycles", "none", B, "Not the same as those who sent records."),
    m("field_users_active", "Field users who sent records", "How many distributors sent at least one record", "distributor codes with a record", "sync_cycles", "up", B, "Not the same as those assigned."),
  ],
  dimensions: [["place_state", "Has the campaign started there?", "Postponed, not started, started with no data yet, or started", { internal: true }], ["place_start_date", "Start date", "The original start of the cycle there", { internal: true }], ["place_start_moved_to", "Start moved to", "The new date, if it was postponed", { internal: true }],
    ["place_first_login", "First login", "The first login from that community in the cycle", { internal: true }], ["place_logins_known", "Login information available", "No means we can't say whether it started", { internal: true }], ["past_campaign", "Earlier campaign", "Bed nets 2025, made up", { internal: true }]],
};
