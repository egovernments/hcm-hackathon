// The SOP anomaly report: were records captured live, at each home, in working hours? Rules from our campaign expert; limits are in
// app/sql/procedure-settings.sql. Kept apart from the other source files and merged by build.mjs, as daily-report.mjs is.
// Wording: "worth checking", never "wrong". Every report lists innocent reasons. Nothing here is for partners.
import { byCycle } from "./anomalies.mjs";
const B = ["SMC", "ITN"], P = { sensitive: true }, I = { internal: true }, NUM = { type: "number" };
const is = (dimension, value, op = "eq") => ({ dimension, op, value });
const v = (measure) => ({ kind: "value", measure });
const b = (dimension, measure, measures = [], o = {}) => ({ kind: "breakdown", dimension, measure, ...(measures.length ? { measures } : {}), limit: 100, ...o });
const x = (title, show, query, o = {}) => ({ title, show, query, ...o });
const INNOCENT = "A result is a reason to ask, never proof that someone did wrong. Innocent reasons: a nomadic camp or a compound, a big family, a weak GPS signal, a phone showing the wrong time, one person entering records for a colleague.";
const about = { title: "Before you read this", show: "text", text: INNOCENT };
const ROUND = "One row per distributor code. For SMC, one row per cycle, because the same children come back in each: choose a cycle.";

// The columns of the real report, in its order. The first two headings follow the campaign's own names for its place levels.
const REAL = { lga: "District", state: "Administrative Province", distributor: "userName", sop_records: "total administrations by user", sop_max_in_minute: "max administrations in 1 min",
  sop_fast_times: "no. of times user administered >= 3 individuals in 1 min", sop_fast_at: "time of user administered >=3 individuals in 1 min", sop_with_location: "total administrations by user with coordinates",
  sop_max_5: "Max points within radius 5m", sop_percent_5: "percentage of records falls within radius" };
const EXTRA = ["sop_max_10", "sop_percent_10", "sop_no_location", "sop_outside_hours", "sop_accuracy", "sop_level", "sop_reason"];
const main = (filters) => ({ kind: "rows", entity: "procedure_workers", columns: [...Object.keys(REAL), ...EXTRA], limit: 1000, ...(filters ? { filters } : {}), orderBy: { key: "sop_level_number", dir: "desc" } });
const table = x("Each distributor, strongest first", "table", main(), {
  columnLabels: REAL, levelNames: { SMC: { state: "State", lga: "LGA" }, ITN: { state: "County", lga: "District" } },
  note: `${ROUND} The first ten columns are those of the report used today, in its order; the rest are ours. Its last column, the list of exact coordinates, is left out because it shows where homes are. Percentage = most records within 5 m ÷ records with a location. When GPS accuracy is worse than 5 m, read the 10 m column.` });
const nearCols = ["records_near_10", "near_5_share", "near_10_share", "largest_cluster_5", "largest_cluster_10", "typical_accuracy"];
const near = (dimension, title) => x(title, "table", b(dimension, "records_near_5", nearCols), { note: "Records by the same distributor in the same cycle. In SMC a record is a child, so brothers and sisters count." });
const followed = (dimension, title) => x(title, "table", b(dimension, "followed_share", ["records_checked", "records_not_live", "records_no_location", "records_outside_hours"], { sort: "asc" }));
const flagged = (title, check, emptyText) => x(title, "table", { kind: "rows", entity: "procedure_findings", columns: ["lga", "facility", "distributor", "cycle", "finding_level", "finding_reason"], limit: 200, filters: [is("procedure_check", check, "in"), is("finding_level", "Note only", "neq")] }, { mayBeEmpty: true, emptyText });

// "Too fast" has two rules, so each has its own line and the two add up to the total. Otherwise "more than 3 in a minute: 0" seems to
// contradict a report that says 3 rounds were too fast.
const RULE = "Too fast means more than 3 records in a minute at any time, or exactly 3 on two occasions or more in the same round. Exactly 3 only once is not counted.";
const fast = (level) => ({ ...v("procedure_results"), filters: [is("procedure_check", "Too fast"), is("finding_level", level)] });
const tooFast = [
  x("Rounds worth checking: too fast", "kpi", v("rounds_too_fast"), { note: `${RULE} The next two lines add up to this.` }),
  x("Of these, rounds with more than 3 in a minute", "kpi", fast("Not possible live"), { mayBeEmpty: true, emptyText: "0" }),
  x("Of these, rounds with exactly 3 in a minute, twice or more", "kpi", fast("Worth checking"), { mayBeEmpty: true, emptyText: "0" }),
];

// The after-campaign report covers the whole campaign, as the review that opens it does. Rounds and results have no dates of their own, so
// without this they would show only the last cycle.
const whole = (sections) => sections.map((s) => (/^(distributors_|rounds_|procedure_results)/.test(s.query?.measure ?? "") || /^procedure_(workers|findings)$/.test(s.query?.entity ?? "") ? { ...s, over: "none" } : s));
const { requires: _r, part: _p, ...cycles } = byCycle();

export default {
  reports: [
    { key: "sop-anomalies", title: "SOP anomaly report", for: ["district", "supervisor"], when: "daily", origin: "extended", campaignTypes: B, needs: ["visits with the phone's time and position"],
      answers: "Which records look as if they were not captured live, at each home, in working hours?", decision: "Which teams to visit or call, and what to ask them",
      sections: [about,
        x("Recorded live, with location, in working hours", "kpi", v("followed_share")), x("Rounds worth checking", "kpi", v("distributors_to_check"), { note: "A round is one distributor's work in one cycle." }), ...tooFast, x("Distributor days worth checking", "kpi", v("distributor_days_to_check"), { note: "The daily report counts in these: one distributor on one day. One round can have several." }), x("Distributor days worth checking: too fast", "kpi", v("days_too_fast")), x("Records without a location", "kpi", v("no_location_share")), x("Captured outside working hours", "kpi", v("outside_hours_share")),
        table,
        x("Results by check", "bar", b("procedure_check", "procedure_results", [], { by: "finding_level" })),
        x("Records by hour captured", "bar", b("capture_hour", "records_checked", [], { sortBy: "group", sort: "asc" }), { note: "The phone's own clock, not the time of the sync." }),
        x("Each day", "table", b("campaign_day", "records_checked", ["records_not_live", "records_no_location", "records_outside_hours", "records_near_5_day", "records_near_10_day"], { sortBy: "group", sort: "asc" }), { note: "Here, close together means the same distributor on the same day." }),
        near("facility", "Records within 5 m and 10 m of each other, by facility"),
        x("Where", "map", { kind: "points", entity: "procedure_findings", color: "procedure_check", label: "distributor", filters: [is("finding_level", "Note only", "neq")] }, { note: "The busiest spot of each result. Exact places: for people inside the campaign only." }),
      ] },
    { key: "sop-anomalies-review", title: "SOP anomalies after the campaign", for: ["national", "state", "district"], when: "after", origin: "new", campaignTypes: B, needs: ["visits with the phone's time and position"],
      answers: "Were records entered live, and did teams go door to door?", decision: "What to change in training, supervision and phones before the next campaign",
      sections: whole([about,
        x("Recorded live, with location, in working hours", "kpi", v("followed_share")), x("Rounds worth checking", "kpi", v("distributors_to_check"), { note: "A round is one distributor's work in one cycle." }), ...tooFast, x("Records entered more than 3 in a minute", "kpi", v("records_not_live"), { note: "Single records, not rounds. Exactly 3 in a minute is not in this number." }), cycles,
        followed("lga", "By LGA or district, lowest first"), followed("team", "By team, lowest first"),
        flagged("Were records entered live?", ["Too fast", "Entered in a batch"], "Nothing found."),
        flagged("Did teams go door to door?", ["Same place", "Possible shared handover point"], "Nothing found."),
        flagged("Was GPS on, and was work done in working hours?", ["No location", "Outside working hours"], "Nothing found."),
        near("lga", "Records within 5 m and 10 m of each other"),
        table,
      ]) },
  ],
  questions: [
    { ask: "Were records entered live?", report: "sop-anomalies-review" }, { ask: "Did teams go door to door?", report: "sop-anomalies-review" },
    { ask: "How many records were made within 5 or 10 metres of each other?", report: "sop-anomalies" }, { ask: "Which teams were using the app as planned?", report: "sop-anomalies-review" },
    { ask: "Which distributors' records are worth checking?", report: "sop-anomalies" }, { ask: "Did anyone turn GPS off?", report: "sop-anomalies" },
  ],
  entities: [
    ["procedure_workers", "How each distributor recorded", "One row for each distributor and cycle: how fast, where and at what hour they recorded", "one row per distributor and cycle", "Checks", "timer"],
    ["procedure_days", "How each distributor recorded, by day", "The same checks for each distributor on each campaign day", "one row per distributor and campaign day", "Checks", "calendar-clock"],
    ["procedure_findings", "Records worth checking", "One row for each check that found something about a distributor in a cycle. A reason to ask, never proof", "one row per distributor, cycle and check", "Checks", "search-check"],
    ["lga_days", "Each district, by day", "One row for each district and campaign day, with its status", "one row per district and campaign day", "Targets", "map"],
  ].map(([key, label, plain, grain, group, icon]) => ({ key, label, plain, grain, group, icon, fields: [], source: { postgres: key === "lga_days" ? "worked out from targets and project_task" : "worked out from project_task: clientcreatedtime and the position saved with it", clickhouse: null, elasticsearch: null } })),
  links: [
    ["procedure_workers", "sync_cycles", "one_to_one", "the same distributor in the same cycle"], ["procedure_days", "procedure_workers", "many_to_one", "each day belongs to one distributor's cycle"],
    ["procedure_findings", "procedure_workers", "many_to_one", "each result is about one distributor in one cycle"], ["performance", "lga_days", "many_to_one", "each community's day is part of its district's day"],
  ].map(([from, to, type, plain]) => ({ from, to, type, plain })),
  measures: [
    ["records_checked", "Records checked", "Visit records that went through the checks. Repeated records are left out", "visit records, without duplicates", "tasks", "none"],
    ["records_followed", "Recorded as planned", "Records made live, with a location, in working hours", "records not among more than 3 in a minute, with a location, from 07:00 to 17:00", "tasks", "up"],
    ["followed_share", "Share recorded live, with location, in working hours", "How much of the work was recorded the way it should be", "recorded as planned ÷ records checked", "tasks", "up"],
    ["records_too_fast", "Records entered 3 or more in a minute", "Records that came very quickly after each other from one phone", "records among 3 or more within any 60 seconds", "tasks", "down"],
    ["too_fast_share", "Share entered 3 or more in a minute", "How much of the work came very quickly", "records entered 3 or more in a minute ÷ records checked", "tasks", "down"],
    ["records_not_live", "Records not possible live", "More than 3 in a minute. So much is asked for each child that this can't be done live", "records among more than 3 within any 60 seconds", "tasks", "down"],
    ["records_no_location", "Records without a location", "The phone saved no position: GPS off, or no signal", "records with no latitude and longitude", "tasks", "down"],
    ["no_location_share", "Share without a location", "How much of the work has no position", "records without a location ÷ records checked", "tasks", "down"],
    ["records_outside_hours", "Records outside working hours", "Recorded on the phone before 07:00 or from 17:00", "records captured before 07:00 or from 17:00, local time", "tasks", "down"],
    ["outside_hours_share", "Share outside working hours", "How much of the work was recorded early or late", "records outside working hours ÷ records checked", "tasks", "down"],
    ...[5, 10].flatMap((m) => [
      [`records_near_${m}`, `Records within ${m} m of another`, `Records made within ${m} metres of another by the same distributor in the same cycle`, `records with another within ${m} m`, "tasks", "none"],
      [`near_${m}_share`, `Share within ${m} m of another`, `How much of the work was within ${m} metres of another record`, `records within ${m} m of another ÷ records checked`, "tasks", "none"],
      [`largest_cluster_${m}`, `Most records within ${m} m`, `The most records one distributor made around one spot in a cycle`, `largest count within ${m} m of one record, that record included`, "tasks", "none"],
      [`records_near_${m}_day`, `Records within ${m} m, same day`, `The same, counting only records of the same day`, `records with another by the same distributor that day within ${m} m`, "tasks", "none"],
      [`records_near_${m}_anyone`, `Records within ${m} m, any distributor`, `The same, whoever made the other record`, `records with any other in the cycle within ${m} m`, "tasks", "none"]]),
    ["typical_accuracy", "Typical GPS accuracy", "How many metres the phone's position may be off. Above 5, the 5 m counts are not reliable", "median of the accuracy saved with each record, in metres", "tasks", "down"],
    ["distributor_rounds", "Rounds checked", "A round is one distributor's work in one cycle", "distributors, once per cycle", "procedure_workers", "none"],
    ["distributors_to_check", "Rounds worth checking", "Rounds with something worth asking about. A round is one distributor's work in one cycle", "distributors marked Worth checking or Not possible live", "procedure_workers", "down"],
    ["distributors_not_live", "Rounds with records not possible live", "Rounds with more than 3 records in a minute at least once", "distributors marked Not possible live", "procedure_workers", "down"],
    ["distributor_days_to_check", "Distributor days worth checking", "Days on which a distributor's records are worth asking about", "distributor days marked Worth checking or Not possible live", "procedure_days", "down"],
    ["procedure_results", "Procedure check results", "How many times a check found something, notes included", "results, one per distributor, cycle and check", "procedure_findings", "down"],
  ].map(([key, label, plain, formula, entity, goodDirection]) => ({ key, label, plain, formula, entity, goodDirection, campaignTypes: B, note: "Worth checking, never proof." })).concat([
    ["target_whole", "Whole campaign's target", "Everyone we aim to reach by the end. Stays the same when a day is chosen", "target for all days", "none", B], ["treated_so_far", "Treated so far", "Everyone treated from Day 01 to the chosen day", "treated from Day 01 to this day", "up", B],
    ["target_nets_whole", "Whole campaign's target nets", "All the nets we aim to give. Stays the same when a day is chosen", "target nets for all days", "none", ["ITN"]], ["nets_so_far", "Nets given out so far", "Nets given from Day 01 to the chosen day", "nets given from Day 01 to this day", "up", ["ITN"]],
    ["net_coverage_of_whole_target_so_far", "Net coverage of the whole campaign's target so far", "Of all the nets we aim to give, how many are given so far", "nets given from Day 01 to this day ÷ target nets for all days", "up", ["ITN"]],
  ].map(([key, label, plain, formula, goodDirection, campaignTypes]) => ({ key, label, plain, formula, entity: "performance", goodDirection, campaignTypes, note: "For SMC, choose one cycle." })), [
    ...[["treated_without_target", "Treated where there is no target", "Treated by facilities that have no target. Left out of every percentage", "treated, only in facilities without a target", "none", B],
      ["records_without_target", "Visit records where there is no target", "Records of facilities that have no target", "visit records, only in facilities without a target", "none", B],
      ["nets_without_target", "Nets given where there is no target", "Nets given by facilities that have no target. Left out of net coverage", "nets given, only in facilities without a target", "none", ["ITN"]],
      ["target_without_records", "Target in places with no records", "Communities we aimed to reach but have no record from. They count as not reached", "target of communities with no visit record in the cycle", "down", B],
      ["target_nets_without_records", "Target nets in places with no records", "The same, in nets", "target nets of communities with no visit record in the cycle", "down", ["ITN"]],
      ...[["records_in_coverage", "Visit records", B], ["treated_in_coverage", "Treated", B], ["treated_once_in_coverage", "Treated once", B], ["nets_in_coverage", "Nets given", ["ITN"]], ["households_in_coverage", "Households visited", ["ITN"]], ["people_in_coverage", "People covered", ["ITN"]],
        ["treated_so_far_in_coverage", "Treated so far", B], ["nets_so_far_in_coverage", "Nets given so far", ["ITN"]], ...[1, 2, 3].map((n) => [`treated_in_coverage_cycle_${n}`, `Treated in cycle ${n}`, ["SMC"]])]
        .map(([k, l, c]) => [k, `${l}, facilities with a target`, "The top number of a coverage percentage", `${l.toLowerCase()}, only in facilities with a target`, "up", c]),
    ].map(([key, label, plain, formula, goodDirection, campaignTypes]) => ({ key, label, plain, formula, entity: "performance", goodDirection, campaignTypes })),
    { key: "days_synced_by_17", label: "Phones synced by 17:00", plain: "Phones that had sent in work before 17:00 that day", formula: "phones with a sync before 17:00", entity: "sync_days", goodDirection: "up", campaignTypes: B }]),
  dimensions: [
    ["procedure_check", "Check", "What was checked: too fast, same place, no location, outside working hours and so on", I], ["finding_level", "How strong", "Note only, Worth checking or Not possible live", I], ["finding_reason", "Reason in words", "What was found, with the numbers", P],
    ["sop_level", "How strong", "The strongest result for this distributor", P], ["sop_level_number", "Strength, 0 to 3", "The same as a number, for sorting", { ...P, ...NUM }], ["sop_reason", "Reason in words", "What was found, with the numbers", P],
    ["sop_records", "Records by this distributor", "Every visit record they made, repeated records left out", { ...P, ...NUM }], ["sop_max_in_minute", "Most records in 1 minute", "The most in any 60 seconds, by the phone's clock", { ...P, ...NUM }],
    ["sop_fast_times", "Times with 3 or more in 1 minute", "How often that happened. Exactly 3 is worth checking from the second time; more than 3 always is", { ...P, ...NUM }], ["sop_fast_at", "When: 3 or more in 1 minute", "The times, by the phone's clock", P], ["sop_with_location", "Records with a location", "Records where the phone saved a position", { ...P, ...NUM }],
    ["sop_max_5", "Most records within 5 m", "The most records around one spot", { ...P, ...NUM }], ["sop_percent_5", "Percentage within 5 m", "Most records within 5 m ÷ records with a location", { ...P, ...NUM }],
    ["sop_max_10", "Most records within 10 m", "The same, in a wider circle", { ...P, ...NUM }], ["sop_percent_10", "Percentage within 10 m", "Most records within 10 m ÷ records with a location", { ...P, ...NUM }],
    ["sop_spot_households", "Households at the busiest spot", "One household with many children is just a big family", { ...P, ...NUM }], ["sop_no_location", "Records without a location", "GPS off, or no signal", { ...P, ...NUM }], ["sop_outside_hours", "Records outside 07:00 to 17:00", "By the phone's clock, never the time of the sync", { ...P, ...NUM }],
    ["sop_accuracy", "Typical GPS accuracy (m)", "How many metres the position may be off", { ...P, ...NUM }], ["sop_accuracy_note", "Is the location accurate enough?", "Whether the 5 m count can be trusted", P], ["sop_spot", "Busiest spot, rounded", "Rounded to about 100 m, so it shows no single home", P],
    ["sop_coordinates", "List of exact coordinates", "Shows where homes are. Leave it out unless someone truly needs it", P], ["sop_who", "Distributor and team (checks)", "Both as codes, never names", P], ["sop_where", "Facility and LGA (checks)", "Where the distributor works", I], ["sop_when", "Campaign and cycle (checks)", "Which cycle was checked", I],
    ["capture_hours", "Captured in working hours?", "Whether it was recorded from 07:00 to 17:00, by the phone's clock", I], ["capture_hour", "Hour captured", "The hour on the phone when it was recorded", I], ["entry_speed", "Speed of entry", "Normal, 3 in a minute once, worth checking, or not possible live", I],
    ["lga_day_status", "District status that day", "Low, Moderate, High and so on, for the whole district on one day"], ["lga_status_to_date", "District status so far", "The same, from Day 01 to that day"], ["lga_status", "District status", "The same, for the whole cycle"],
    ["lga_day_percent", "Coverage that day, %", "Against that day's target", NUM], ["lga_to_date_percent", "Coverage of the target so far, %", "Against the target from Day 01 to that day", NUM], ["lga_when", "District, cycle and day", "All three in one column"],
    ["issue_finding_own", "What was found, own area only", "The figures behind the problem, without the campaign's own", I], ["check_reason_own", "This area's figure", "This area's own figure. Empty when the area is not known", I],
    ["data_version", "Data version", "Which version of the made-up data this is"], ["lga_without_target", "Treated that day where there is no target", "Left out of the percentages", NUM],
    ["issue_known_day", "Known on", "The first campaign day on which it could be seen", I], ["issue_state", "At the end of the cycle", "Worked out from the data: still there, over, or a one-day event", I], ["issue_next_step", "Suggested next step", "A fixed suggestion for this kind of problem. Nobody wrote it", I],
  ],
};
