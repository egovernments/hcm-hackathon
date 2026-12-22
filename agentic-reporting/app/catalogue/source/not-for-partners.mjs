// Things and measures partners do not see. See "What partners may see" in docs/data/DEFINITIONS.md.
// Fields are marked in dimensions.mjs. The pack's packs/campaign/visibility.json wins where it says something.
export default [
  // every measure of these things
  ["area_checks", "issues", "quality_issues", "sync_days", "sync_cycles", "stock_movements", "stock_days", "stock_balances", "staff", "attendance", "user_actions", "checklists", "checklist_answers", "complaints", "side_effects", "facility_referrals"],
  // data quality
  ["record_issue_rate", "records_with_issue", "duplicate_rate", "duplicates", "missing_gps", "missing_head", "missing_household", "missing_child", "missing_gender", "age_zero", "age_over_59", "net_scan_rate", "nets_scanned", "nets_manual", "nets_no_code", "heads", "mobile_on_file_rate"],
  // how staff work, and health events
  ["median_sync_hours", "median_visit_minutes", "p90_visit_minutes", "late_start_rate", "side_effect_rate"],
];
