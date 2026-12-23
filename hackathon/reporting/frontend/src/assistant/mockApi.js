/**
 * PROTOTYPE ONLY. Every piece of data the Report Assistant needs comes from here, so the real
 * backend can replace this one file once its contract is agreed. All names and figures are made up.
 */

export const TENANTS = [
  { code: "demo.north", name: "Demo North" },
  { code: "demo.south", name: "Demo South" },
];

const CAMPAIGNS = {
  "demo.north": [
    { number: "DEMO-001", name: "Demo SMC Campaign", type: "SMC", start: "2026-12-01", end: "2026-12-28" },
    { number: "DEMO-002", name: "Demo Bednet Campaign", type: "Bednet", start: "2026-11-10", end: "2026-11-30" },
  ],
  "demo.south": [{ number: "DEMO-101", name: "Demo SMC Campaign South", type: "SMC", start: "2026-12-05", end: "2026-12-30" }],
};

const AREAS = ["Whole campaign", "Province A", "Province B", "Province C"];

const PERIOD = {
  id: "period",
  text: "Which date range should the report cover?",
  options: ["Whole campaign", "Today", "Last 7 days", "Custom dates"],
};
const AREA = { id: "area", text: "Which area do you want?", options: AREAS };

const column = (key, label) => ({ key, label });

export const DEFAULT_REPORTS = [
  {
    id: "child_list",
    rows: 48000,
    name: "Child list",
    description: "Children reached, one row per child.",
    prompts: [PERIOD, AREA, { id: "status", text: "Which children should be listed?", options: ["All", "Treated", "Not treated", "Referred"] }],
    columns: [
      column("child", "Child"),
      column("ward", "Ward"),
      column("age", "Age (months)"),
      column("status", "Status"),
      column("date", "Visit date"),
    ],
    values: { child: ["Child 1", "Child 2", "Child 3"], ward: ["Ward 1", "Ward 2"], age: [14, 32, 51], status: ["Treated", "Referred"] },
  },
  {
    id: "stock_transactions",
    rows: 1200,
    name: "Stock transactions",
    description: "Every issue, receipt and return of stock.",
    prompts: [PERIOD, AREA, { id: "movement", text: "Which movements?", options: ["All", "Received", "Issued", "Returned"] }],
    columns: [column("date", "Date"), column("from", "From"), column("to", "To"), column("product", "Product"), column("quantity", "Quantity")],
    values: { from: ["Store A", "Store B"], to: ["Facility 1", "Facility 2", "Facility 3"], product: ["SPAQ 1", "SPAQ 2"], quantity: [100, 250, 40] },
  },
  {
    id: "households",
    rows: 12000,
    name: "Households",
    description: "Registered households and their members.",
    prompts: [PERIOD, AREA],
    columns: [column("household", "Household"), column("ward", "Ward"), column("members", "Members"), column("date", "Registered on")],
    values: { household: ["Household 1", "Household 2", "Household 3"], ward: ["Ward 1", "Ward 2"], members: [4, 6, 3] },
  },
  {
    id: "user_sync",
    rows: 120,
    name: "User sync",
    description: "When each field user last synced their device.",
    prompts: [AREA, { id: "lag", text: "Show users who have not synced for how long?", options: ["Everyone", "1 day", "3 days", "7 days"] }],
    columns: [column("user", "User"), column("role", "Role"), column("date", "Last sync"), column("pending", "Days since")],
    values: { user: ["User 1", "User 2", "User 3"], role: ["Distributor", "Supervisor"], pending: [0, 1, 4] },
  },
];

export const SAMPLE_TEMPLATES = [
  {
    id: "t1",
    name: "Weekly stock check",
    base: "stock_transactions",
    answers: { movement: "Issued" },
    columns: ["date", "to", "product", "quantity"],
  },
  { id: "t2", name: "Referred children", base: "child_list", answers: { status: "Referred" }, columns: ["child", "ward", "age", "date"] },
];

export const SAMPLE_JOBS = [
  { id: "j1", name: "Weekly stock check", campaign: "DEMO-001", state: "scheduled", when: "Every week at 08:00 until 2026-12-28" },
  { id: "j2", name: "User sync", campaign: "DEMO-001", state: "running", when: "Started just now", rows: 120 },
  { id: "j3", name: "Households", campaign: "DEMO-001", state: "done", when: "2026-12-22 17:40", rows: 12000 },
  { id: "j4", name: "Child list", campaign: "DEMO-002", state: "failed", when: "2026-12-21 09:10" },
];

/** Stands in for the login call. Any user name works; no password is checked or kept. */
export const login = async (username) => ({ name: username.trim() || "Demo user", role: "Province supervisor" });

export const campaignsFor = (tenant) => CAMPAIGNS[tenant] || [];

export const reportById = (id) => DEFAULT_REPORTS.find((report) => report.id === id);

/** The next question still to be answered, or null when the preview can be shown. */
export const nextPrompt = (report, answers) => report.prompts.find((prompt) => !answers[prompt.id]) || null;

/** Made-up rows for the preview and the sample download. */
export const sampleRows = (report, count = 6) =>
  Array.from({ length: count }, (_, row) =>
    Object.fromEntries(
      report.columns.map(({ key }) => {
        const list = report.values[key] || [`2026-12-${String(20 - (row % 5)).padStart(2, "0")}`];
        return [key, list[row % list.length]];
      }),
    ),
  );

const PERIOD_SHARE = { Today: 0.05, "Last 7 days": 0.25, "Custom dates": 0.5 };

/** A made-up row count, smaller as the filters narrow. The real API returns this with the preview. */
export const estimateRows = (report, answers) => {
  const area = answers.area && answers.area !== "Whole campaign" ? 1 / 3 : 1;
  return Math.max(1, Math.round(report.rows * area * (PERIOD_SHARE[answers.period] || 1)));
};
