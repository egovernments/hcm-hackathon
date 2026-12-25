// f(key, label, plain, type, sensitive?)  key = the pack's dimension key when there is one, else the database column.
const f = (key, label, plain, type = "text", sensitive = false) => ({ key, label, plain, type, sensitive });
// clickhouse stays null until we can log in and look. elasticsearch = index name in egovernments' public config (branch HCM-v2.2-DEMO).
const e = (key, label, plain, grain, group, icon, postgres, fields, elasticsearch = null) =>
  ({ key, label, plain, grain, group, icon, fields, source: { postgres, clickhouse: null, elasticsearch } });

export default [
  // Fields that are pack dimensions are added by build.mjs. Only columns the pack does not offer are listed here.
  e("performance", "Targets and results", "What each community was meant to do each day, beside what it did", "one row per community and campaign day", "Results", "target", "project_target + project_task (our view)", [], "project-index-v1, project-task-index-v1"),
  e("facility_cycles", "Health facility results", "How each health facility did in each cycle, with its status", "one row per health facility and cycle", "Results", "building", "project_target + project_task + facility (our view)", []),
  e("children", "Children across cycles", "Each child enrolled for SMC, and the cycles they were treated in", "one row per child enrolled for SMC", "Results", "baby", "project_beneficiary + project_task (our view)", []),
  e("issues", "Problems found", "A list of problems in the data, found by fixed rules. Nobody types these in", "one row per problem found", "Checks", "alert-circle", "our rules over the other tables", []),
  e("quality_issues", "Data problems", "One row for each thing wrong with a visit record", "one row per problem in a visit record; two problems make two rows", "Data quality", "file-warning", "our checks over project_task, household, individual and address", []),
  e("sync_days", "Phone syncs by day", "Whether each distributor's phone sent its work on each campaign day", "one row per distributor and campaign day", "Data quality", "refresh", "no table in DIGIT: worked out from when records arrived", [], "user-sync-index-v1"),
  e("sync_cycles", "Phone syncs by cycle", "How well each distributor's phone sent its work over a whole cycle", "one row per distributor and cycle", "Data quality", "smartphone", "no table in DIGIT: worked out from when records arrived", [], "user-sync-index-v1"),
  e("stock_movements", "Stock movements", "One row each time supplies move from one place to the next", "one row per movement", "Supplies", "boxes", "stock", [
    f("waybillnumber", "Waybill", "The delivery note number"), f("transactionreason", "Reason", "Received, returned, lost or damaged"),
  ], "stock-index-v1"),
  e("stock_days", "Stock by day", "What each store received, gave out and had left each day", "one row per stock place, product and day", "Supplies", "calendar", "stock (our view)", [], "stock-index-v1"),
  e("stock_balances", "Stock counts", "What should be left at the end of a cycle, beside what was counted", "one row per stock place, product and cycle", "Supplies", "clipboard-check", "stock_reconciliation_log + stock", [
    f("commentsonreconciliation", "Comment", "Free text, so it may name people", "text", true),
  ], "stock-reconciliation-index-v1"),
  e("households", "Households", "One row for each household a team registered", "one row per registered household", "People", "home", "household", [
    f("numberofmembers", "Number of members", "How many people the team was told live there", "number"),
  ], "household-index-v1"),
  e("members", "Household members", "One row for each person in a household, linking the person to the home", "one row per person-in-household", "People", "users", "household_member", [
    f("isheadofhousehold", "Is the head", "Whether this person is the head of the household", "yes/no"),
  ], "household-member-index-v1"),
  e("individuals", "People", "One row for each person registered. Reports only ever show counts of people", "one row per person", "People", "user", "individual", [
    f("dateofbirth", "Date of birth", "Often estimated, so use age groups instead", "date", true),
  ]),
  e("projects", "Campaigns", "The campaign and the areas it is split into", "one row per project (a campaign, or its share in one area)", "Plan", "flag", "project", [
  ], "project-index-v1"),
  e("beneficiaries", "Enrolments", "One row for each child (SMC) or household (bed nets) on the campaign's list. They may not have been visited yet", "one row per enrolment: a child in SMC, a household in bed nets", "People", "clipboard-list", "project_beneficiary", [
    f("dateofregistration", "Enrolled on", "The day it was enrolled in the campaign", "time"),
  ], "project-beneficiary-index-v1"),
  e("tasks", "Delivery visits", "One row for each visit: to a child in SMC, to a household in bed nets", "one row per visit record", "Delivery", "truck", "project_task", [
    f("createdtime", "Visit recorded on", "When the visit record was created", "time"),
  ], "project-task-index-v1"),
  e("resources", "Items given", "One row for each medicine or net on a visit", "one row per product line on a task", "Delivery", "package", "task_resource", [
    f("quantity", "Quantity", "How many were given", "number"),
  ], "project-task-index-v1"),
  e("side_effects", "Side effects", "One row for each side effect reported after a visit", "one row per reported side effect", "Safety", "heart-pulse", "side_effect", [
  ], "side-effect-index-v1"),
  e("referrals", "Referrals", "One row each time someone is sent on to a health facility or worker", "one row per referral of a beneficiary", "Safety", "share", "referral", [
  ], "referral-index-v1"),
  e("addresses", "Places on the map", "Where households are: ward, community and map position", "one row per address (households, people and visits each point at one)", "Places", "map-pin", "address", [
    f("latitude", "Latitude", "Map position of a home, so show it only grouped by area", "number", true),
    f("longitude", "Longitude", "Map position of a home, so show it only grouped by area", "number", true),
  ]),
  e("area_households", "Visited or not", "One row for each enrolled household, saying whether anyone has visited it yet", "one row per household enrolled in a campaign", "Checks", "search", "project_beneficiary + project_task (our view)", [
  ]),
  e("area_checks", "Area checks", "Each ward compared with its whole campaign, to find the ones that need a look", "one row per ward, campaign and check", "Checks", "alert-triangle", "our view over visits and enrolments", [
  ]),

  // Known from DIGIT's public code. Not in our data yet unless the live pack has the same key.
  e("boundaries", "Places", "The place list, from country down to community, and which place sits inside which", "one row per place in a hierarchy", "Places", "map", "boundary_relationship (with boundary, boundary_hierarchy)", [
    f("code", "Place code", "The code used everywhere to refer to the place"), f("boundarytype", "Level", "State, district, ward and so on. The names differ by country"),
    f("parent", "Inside", "The place directly above it"), f("ancestralmaterializedpath", "Full path", "Every place above it, down from the country"),
  ]),
  e("facilities", "Health facilities and stores", "Health facilities, warehouses and distribution points", "one row per facility", "Places", "building", "facility (with project_facility)", [
    f("name", "Facility", "The facility's name"), f("usage", "Kind", "What it is used for, such as warehouse or health facility"),
    f("ispermanent", "Permanent", "Whether it exists outside the campaign", "yes/no"), f("storagecapacity", "Storage space", "How much it can hold", "number"),
  ], "facility-index-v1"),
  e("products", "Medicines and nets", "The list of medicines and nets a campaign can give out", "one row per product variant", "Supplies", "pill", "product_variant (with product)", [
    f("name", "Product", "What it is called"), f("variation", "Pack", "The dose, age group or size"), f("sku", "Stock code", "The code used in the store"),
  ]),
  e("staff", "Campaign staff", "Who is assigned to which area, shown only as a code", "one row per person assigned to a campaign area", "Team", "id-badge", "project_staff", [
    f("staffid", "Staff code", "Links to a user account. Show a code such as CDD-0412, never a name", "text", true),
    f("startdate", "From", "First day assigned", "time"), f("enddate", "To", "Last day assigned", "time"),
  ], "project-staff-index-v1"),
  e("attendance", "Attendance", "One row each time a staff member is marked in or out", "one row per person, session and in/out mark", "Team", "calendar-check", "eg_wms_attendance_log (with _register, _attendee, _staff)", [
    f("event_type", "In or out", "Entry or exit"), f("time", "Time", "When it was marked", "time"),
    f("individual_id", "Staff code", "Show a code, never a name", "text", true),
  ], "attendance-log-index-v1"),
  e("checklists", "Supervision checklists", "One row for each checklist a supervisor filled in", "one row per submitted checklist", "Supervision", "list-checks", "eg_service (with eg_service_definition)", [
    f("code", "Checklist", "Which checklist and for which role"), f("createdtime", "Filled in on", "When it was submitted", "time"), f("accountid", "Filled in about or by", "Meaning differs by version. Check on real data", "text", true),
  ], "service-task-v1"),
  e("checklist_answers", "Checklist answers", "One row for each answer on a checklist", "one row per question answered", "Supervision", "message-square", "eg_service_attribute_value (with eg_service_attribute_definition)", [
    f("attributecode", "Question", "The question's code"), f("value", "Answer", "Often free text, so it may name people", "text", true),
  ], "service-task-v1"),
  e("complaints", "Complaints", "One row for each problem reported by staff or the public", "one row per complaint", "Supervision", "megaphone", "eg_pgr_service_v2 (with eg_pgr_address_v2)", [
    f("servicecode", "Type", "What the complaint is about"), f("applicationstatus", "Status", "Where it is: waiting, being handled, resolved or rejected"),
    f("description", "Details", "Free text, so it may name people", "text", true), f("createdtime", "Raised on", "When it was reported", "time"),
  ], "transformer-pgr-services"),
  e("facility_referrals", "Referrals seen at a facility", "One row for each referred person a health facility recorded", "one row per referral recorded at a facility", "Safety", "hospital", "hf_referral", [
    f("referralcode", "Referral code", "Matches the code on the referral, when both were filled in"), f("projectfacilityid", "Facility", "Where they were seen"),
  ], "hf-referral-index-v1"),
  e("microplans", "Microplan", "The plan made before the campaign: how many people, teams and supplies each place needs", "one row per place in a plan", "Plan", "clipboard", "plan (with plan_resource, plan_additional_field, plan_facility_linkage)", [
    f("estimated_number", "Planned amount", "Teams, supplies or households planned", "number"),
  ], "plan-index-v1"),
  e("census", "Population estimates", "How many people are thought to live in each place, before the campaign", "one row per place and estimate", "Plan", "bar-chart", "census (with population_by_demographics)", [
    f("boundary_code", "Place", "The place"), f("total_population", "People", "Estimated number of people", "number"), f("source", "Source", "Where the estimate came from"),
  ], "census-index-v1"),
  e("user_actions", "Team movements", "Where teams were and what they did, including closed houses", "one row per action on the phone", "Team", "route", "user_action", [
    f("action", "Action", "What was done"), f("boundarycode", "Place", "Where the team said it was"), f("latitude", "Latitude", "A person's position: only ever group it", "number", true), f("longitude", "Longitude", "A person's position: only ever group it", "number", true),
  ], "user-action-index-v1"),
];
