/**
 * SAMPLE DATA ONLY. Everything the Report Assistant shows comes from this file and from
 * mockConversation.js, so the real APIs can replace these two files. All values are made up.
 * Text on the screen is held as translation keys.
 */
import { RA } from "../../configs/reportAssistant/keys";

export const SAMPLE_CAMPAIGNS = [
  { number: "DEMO-001", name: "Demo SMC Campaign", start: "2026-12-01", end: "2026-12-28" },
  { number: "DEMO-002", name: "Demo Bednet Campaign", start: "2026-11-10", end: "2026-11-30" },
];

const PERIOD = { id: "period", label: RA.A_PERIOD, text: RA.Q_PERIOD, options: [RA.OPT_CAMPAIGN, RA.OPT_TODAY, RA.OPT_WEEK, RA.OPT_CUSTOM] };
const AREA = { id: "area", label: RA.A_AREA, text: RA.Q_AREA, options: [RA.OPT_CAMPAIGN, RA.OPT_PROVINCE_A, RA.OPT_PROVINCE_B, RA.OPT_PROVINCE_C] };

const column = (key, label, values) => ({ key, label, values });
const DATES = ["2026-12-20", "2026-12-19", "2026-12-18", "2026-12-17"];
const WARDS = ["Ward 1", "Ward 2"];

export const DEFAULT_REPORTS = [
  {
    id: "child_list",
    rows: 48000,
    name: RA.REPORT_CHILD,
    description: RA.REPORT_CHILD_DESC,
    prompts: [
      PERIOD,
      AREA,
      { id: "status", label: RA.A_STATUS, text: RA.Q_STATUS, options: [RA.OPT_ALL, RA.OPT_TREATED, RA.OPT_NOT_TREATED, RA.OPT_REFERRED] },
    ],
    columns: [
      column("child", RA.CL_CHILD, ["Child 1", "Child 2", "Child 3"]),
      column("ward", RA.CL_WARD, WARDS),
      column("age", RA.CL_AGE, [14, 32, 51]),
      column("status", RA.CL_STATUS, ["Treated", "Referred"]),
      column("date", RA.CL_DATE, DATES),
    ],
  },
  {
    id: "stock_transactions",
    rows: 1200,
    name: RA.REPORT_STOCK,
    description: RA.REPORT_STOCK_DESC,
    prompts: [
      PERIOD,
      AREA,
      { id: "movement", label: RA.A_MOVEMENT, text: RA.Q_MOVEMENT, options: [RA.OPT_ALL, RA.OPT_RECEIVED, RA.OPT_ISSUED, RA.OPT_RETURNED] },
    ],
    columns: [
      column("date", RA.CL_DATE, DATES),
      column("from", RA.CL_FROM, ["Store A", "Store B"]),
      column("to", RA.CL_TO, ["Facility 1", "Facility 2", "Facility 3"]),
      column("product", RA.CL_PRODUCT, ["SPAQ 1", "SPAQ 2"]),
      column("quantity", RA.CL_QUANTITY, [100, 250, 40]),
    ],
  },
  {
    id: "households",
    rows: 12000,
    name: RA.REPORT_HOUSEHOLDS,
    description: RA.REPORT_HOUSEHOLDS_DESC,
    prompts: [PERIOD, AREA],
    columns: [
      column("household", RA.CL_HOUSEHOLD, ["Household 1", "Household 2", "Household 3"]),
      column("ward", RA.CL_WARD, WARDS),
      column("members", RA.CL_MEMBERS, [4, 6, 3]),
      column("date", RA.CL_DATE, DATES),
    ],
  },
  {
    id: "user_sync",
    rows: 120,
    name: RA.REPORT_SYNC,
    description: RA.REPORT_SYNC_DESC,
    prompts: [AREA, { id: "lag", label: RA.A_LAG, text: RA.Q_LAG, options: [RA.OPT_EVERYONE, RA.OPT_DAY1, RA.OPT_DAY3, RA.OPT_DAY7] }],
    columns: [
      column("user", RA.CL_USER, ["User 1", "User 2", "User 3"]),
      column("role", RA.CL_ROLE, ["Distributor", "Supervisor"]),
      column("date", RA.CL_LAST_SYNC, DATES),
      column("pending", RA.CL_DAYS, [0, 1, 4]),
    ],
  },
];

export const reportById = (id) => DEFAULT_REPORTS.find((report) => report.id === id);

/** A sample template has a translated `nameKey`; templates the user saves carry a plain `name`. */
export const SAMPLE_TEMPLATES = [
  {
    id: "t1",
    nameKey: RA.TEMPLATE_STOCK,
    base: "stock_transactions",
    answers: { movement: RA.OPT_ISSUED },
    columns: ["date", "to", "product", "quantity"],
  },
  { id: "t2", nameKey: RA.TEMPLATE_REFERRED, base: "child_list", answers: { status: RA.OPT_REFERRED }, columns: ["child", "ward", "age", "date"] },
];

/** Past and planned reports of the signed-in user. */
export const SAMPLE_JOBS = [
  { id: "j1", nameKey: RA.TEMPLATE_STOCK, reportId: "stock_transactions", state: "scheduled", rows: 300, when: "2026-12-28 08:00" },
  { id: "j2", nameKey: RA.REPORT_SYNC, reportId: "user_sync", state: "running", rows: 120 },
  { id: "j3", nameKey: RA.REPORT_HOUSEHOLDS, reportId: "households", state: "done", rows: 12000, when: "2026-12-22 17:40" },
  { id: "j4", nameKey: RA.REPORT_CHILD, reportId: "child_list", state: "failed", rows: 48000, when: "2026-12-21 09:10" },
];

/** The next question still to be answered, or null when the preview can be shown. */
export const nextPrompt = (report, answers) => report.prompts.find((prompt) => !answers[prompt.id]) || null;

/** Made-up rows for the preview and the sample download. */
export const sampleRows = (report, count = 6) =>
  Array.from({ length: count }, (_, row) => Object.fromEntries(report.columns.map(({ key, values }) => [key, values[row % values.length]])));

const PERIOD_SHARE = { [RA.OPT_TODAY]: 0.05, [RA.OPT_WEEK]: 0.25, [RA.OPT_CUSTOM]: 0.5 };

/** A made-up row count, smaller as the filters narrow. The real API returns this with the preview. */
export const estimateRows = (report, answers) => {
  const area = answers.area && answers.area !== RA.OPT_CAMPAIGN ? 1 / 3 : 1;
  return Math.max(1, Math.round(report.rows * area * (PERIOD_SHARE[answers.period] || 1)));
};
