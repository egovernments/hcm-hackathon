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
