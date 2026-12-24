import React from "react";
import PropTypes from "prop-types";

/* 24×24 line drawings. Decorative: the card's name already says what it is. */
const SHAPES = {
  coverage: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14",
  beneficiaries: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0m1-15.700a3.500 3.500 0 0 1 0 6.400M18 14.500a6 6 0 0 1 3 5.500",
  cohort: "M12 3a9 9 0 1 0 9 9h-9V3Zm4 0.900V8h4.100A9 9 0 0 0 16 3.900Z",
  household: "M3 11.500 12 4l9 7.500M5.500 10v10h13V10M10 20v-5h4v5",
  movements: "M3 7h11v9H3V7Zm11 3h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  reconciliation: "M9 4h6v3H9V4Zm0 1.500H5V21h14V5.500h-4M8.500 14l2.500 2.500 4.500-5",
  performance: "M4 20V11m5.300 9V5m5.400 15v-7M20 20V8M3 20h18",
  quality: "M12 4 2.500 20h19L12 4Zm0 6v4.500m0 2.500v0.100",
  sync: "M20 11a8 8 0 0 0-14-4.500L4 9m0-5v5h5m-5 4a8 8 0 0 0 14 4.500l2-2.500m0 5v-5h-5",
  speed: "M5.500 19a9 9 0 1 1 13 0M12 13l4-4.500M12 14a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM5.500 13H7m10 0h1.500M12 6.500V8",
  daywise: "M4 6h16v14H4V6Zm0 4.500h16M8 3.500V7m8-3.500V7M8 14h0.100m3.900 0h0.100m3.900 0h0.100M8 17h0.100m3.900 0h0.100",
  transactions: "M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4",
  devices: "M7 3h10v18H7V3Zm3.500 15h3M10 7.500l4 4m0-4-4 4",
  treated: "M4.900 12.100l7.200-7.200a4.950 4.950 0 0 1 7 7l-7.200 7.200a4.950 4.950 0 0 1-7-7ZM8.500 8.500l7 7",
  cycles: "m12 3 9 4.500-9 4.500-9-4.500L12 3Zm-9 9 9 4.500 9-4.500M3 16.500 12 21l9-4.500",
  vaccination: "M12 3l8 3v5.500c0 4.500-3.200 8-8 9.500-4.800-1.500-8-5-8-9.500V6l8-3Zm0 5.500v7M8.500 12h7",
  site: "M12 21s7-6.200 7-11.500a7 7 0 0 0-14 0C5 14.800 12 21 12 21Zm0-9a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z",
  delivery: "M4 7.500 12 3l8 4.500v9L12 21l-8-4.500v-9Zm0 0 8 4.500 8-4.500M12 12v9",
  register: "M6 3h12v18H6V3ZM3.500 7.500H6m-2.500 4.500H6m-2.500 4.500H6M9.500 8h5m-5 4h5m-5 4h3",
  district: "M12 3v18M9 21h6M12 5h6l2.500 2.250L18 9.500h-6V5Zm0 6.500H6l-2.500 2.250L6 16h6v-4.500Z",
  distributor: "M8 10.500a3.250 3.250 0 1 0 0-6.500 3.250 3.250 0 0 0 0 6.500ZM2.500 20a5.500 5.500 0 0 1 9-4.200M13.500 13h8v7h-8v-7Zm4 0v3",
  facility: "M4 21V7h16v14M2.500 21h19M8.500 7V3h7v4M12 9.500v5M9.500 12h5M10 21v-3.500h4V21",
  checklist: "m3.500 6.500 1.500 1.500 3-3m-4.500 7.500L5 14l3-3m-4.500 7.500L5 20l3-3M11.500 6.500H21m-9.500 6H21m-9.500 6H21",
  responses: "M4 4h16v12h-8l-4.500 4v-4H4V4Zm4 4.500h8M8 12h5",
  missing: "M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4V6Zm6 6h6",
  duplicates: "M8 8h13v13H8V8Zm-3 8H3V3h13v2",
  identity: "M3 5h18v14H3V5Zm5.500 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM5.500 16a3 3 0 0 1 6 0M14.500 9.500H18m-3.500 4H18",
  flow: "M9 3h6v5H9V3ZM3 16h6v5H3v-5Zm12 0h6v5h-6v-5ZM12 8v4M6 16v-4h12v4",
  template: "m12 3 2.700 5.600 6.100 0.800-4.500 4.300 1.100 6.100-5.400-3-5.400 3 1.100-6.100L3.200 9.400l6.100-0.800L12 3Z",
  report: "M6 3h8l4 4v14H6V3Zm8 0v4h4M9 12h6m-6 4h6",
};

/** The service's template codes, then the ids of the sample reports. */
const KINDS = {
  COVERAGE_BY_BOUNDARY: "coverage",
  BENEFICIARY_LIST: "beneficiaries",
  BENEFICIARY_COHORT: "cohort",
  HOUSEHOLD_LIST: "household",
  STOCK_MOVEMENTS: "movements",
  STOCK_RECONCILIATION: "reconciliation",
  USER_PERFORMANCE: "performance",
  DATA_QUALITY_EXCEPTIONS: "quality",
  SYNC_STATUS: "sync",
  REGISTRATION_SPEED_AND_CLUSTER_ANOMALIES: "speed",
  USER_DAYWISE_DISTRIBUTION: "daywise",
  STOCK_TRANSACTIONS: "transactions",
  UNSYNCED_DEVICES: "devices",
  SMC_CHILDREN_TREATED: "treated",
  AZM_CHILDREN_TREATED: "treated",
  SMC_CHILDREN_COHORT_ACROSS_CYCLES: "cycles",
  SMC_CHILDREN_WITH_VACCINATION_STATUS: "vaccination",
  ITN_DISTRIBUTION_COVERAGE_BY_SITE: "site",
  ITN_HOUSEHOLD_DELIVERY_STATUS: "delivery",
  ITN_HOUSEHOLD_REGISTRATION_AND_DISTRIBUTION_EXTENDED: "register",
  ITN_HOUSEHOLD_DISTRIBUTION_BY_DISTRICT: "district",
  ITN_HOUSEHOLD_BEDNETS_BY_DISTRIBUTOR: "distributor",
  ITN_BEDNETS_BY_HEALTH_FACILITY_WITH_SUMMARY: "facility",
  SUPERVISION_CHECKLIST: "checklist",
  SUPERVISOR_CHECKLIST_RESPONSES: "responses",
  ITN_MISSING_VOUCHERS: "missing",
  ITN_DUPLICATE_VOUCHERS: "duplicates",
  HOUSEHOLD_HEAD_DUPLICATES: "identity",
  SI_STOCK_FLOW_RECONCILIATION: "flow",
  child_list: "beneficiaries",
  stock_transactions: "movements",
  households: "household",
  user_sync: "sync",
};

export const reportKind = (code) => KINDS[code] || "report";

const ReportIcon = ({ kind }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={SHAPES[kind] || SHAPES.report} />
  </svg>
);

ReportIcon.propTypes = { kind: PropTypes.string.isRequired };

export default ReportIcon;
