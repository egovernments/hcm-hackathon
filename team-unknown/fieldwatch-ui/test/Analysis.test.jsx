// The Analyse button on the Campaign review page and its two calls. All data is made up.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import App from "../src/App.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";
import { resultText } from "../src/utils/analysis.js";
import { as, call } from "./mockCall.js";

globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.scrollTo = () => {};
beforeEach(() => as("cm-samuel"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const T11 = Date.parse("2026-06-12T11:00:00+05:30");
const T1140 = T11 + 40 * 60_000;
const TZ = "Asia/Kolkata";
const current = (more) => ({ mode: "ON_DEMAND", mayStart: true, runningId: null, analysedUntil: T11, ...more });
const analysis = (more) => ({
  id: 8, status: "COMPLETED", dataFrom: T11, dataUntil: T1140, progress: { rulesDone: 12, rulesTotal: 12 },
  found: { newRecords: 95, workers: 2, flagsRaised: 1, flagsUpdated: 1 }, byRule: [], problem: null, ...more,
});
const answers = (one, now = current()) => vi.spyOn(S, "analyses").mockImplementation(async (_, id) => ({ Current: now, TotalCount: 1, Analyses: id == null ? [] : [one()] }));

const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={["/campaign-review"]}><ToastProvider><App /></ToastProvider></MemoryRouter>
  </QueryClientProvider>);
const button = (name = "Analyse") => screen.findByRole("button", { name }, { timeout: 5_000 });
const numbers = () => screen.queryByText("Flags raised", { selector: ".label" });

test("the numbers wait for Analyse, which shows its progress and then what it found", async () => {
  let done = false;
  answers(() => analysis(done ? {} : { status: "RUNNING", progress: { rulesDone: 5, rulesTotal: 12 }, found: null }));
  const start = vi.spyOn(S, "analyse").mockResolvedValue(analysis({ status: "QUEUED", progress: { rulesDone: 0, rulesTotal: 12 }, found: null }));
  open();
  const press = await button();
  expect(screen.getByText(/Analysed until 12 Jun, 11:00/)).toBeTruthy();
  expect(numbers()).toBeNull();
  fireEvent.click(press);
  expect(await screen.findByText("Checked 5 of 12 rules…")).toBeTruthy();
  expect(start).toHaveBeenCalledWith("demo", "CMP-SEED-7");
  expect((await button("Analysing…")).disabled).toBe(true);
  expect(numbers()).toBeNull();
  done = true;
  expect(await screen.findByText("95 new records from 2 workers. 1 new flag, and 1 flag with newer numbers.", {}, { timeout: 6_000 })).toBeTruthy();
  expect(await screen.findByText("Flags raised", { selector: ".label" }, { timeout: 5_000 })).toBeTruthy();
  expect((await button()).disabled).toBe(false);
}, 25_000);

test("a failed analysis says why, and shows no numbers", async () => {
  answers(() => analysis({ status: "FAILED", found: null, problem: { code: "NOT_READY", message: "The records could not be read." } }));
  vi.spyOn(S, "analyse").mockResolvedValue(analysis({ status: "QUEUED", found: null }));
  open();
  fireEvent.click(await button());
  expect(await screen.findByText("The records could not be read.", {}, { timeout: 5_000 })).toBeTruthy();
  expect(numbers()).toBeNull();
}, 15_000);

test("an analysis another manager started is followed, also when both press at once", async () => {
  const search = answers(() => analysis());
  vi.spyOn(S, "analyse").mockRejectedValue(new ApiError(400, { code: "ANALYSIS_RUNNING", message: "Running.", fields: ["8"] }));
  open();
  fireEvent.click(await button());
  expect(await screen.findByText(/95 new records/, {}, { timeout: 5_000 })).toBeTruthy();
  expect(search).toHaveBeenCalledWith("CMP-SEED-7", 8);
  cleanup();
  answers(() => analysis(), current({ runningId: 8, mayStart: false }));
  open();
  expect(await screen.findByText(/95 new records/, {}, { timeout: 5_000 })).toBeTruthy();
}, 20_000);

test("an engine that cannot analyse yet has a greyed-out button, and the numbers show as before", async () => {
  vi.spyOn(S, "analyses").mockRejectedValue(new ApiError(404, {}));
  open();
  expect((await button()).disabled).toBe(true);
  expect(screen.getByText(/The engine cannot run an analysis yet/)).toBeTruthy();
  expect(await screen.findByText("Flags raised", { selector: ".label" }, { timeout: 5_000 })).toBeTruthy();
}, 15_000);

test("the page names the campaign of the login, with its ID and day", async () => {
  answers(() => analysis());
  open();
  expect(await screen.findByRole("heading", { name: "Seed campaign, round 2 (synthetic)" }, { timeout: 5_000 })).toBeTruthy();
  expect(screen.getByText("CMP-SEED-7")).toBeTruthy();
  expect(screen.getByText("12 Jun 2026", { selector: "b" })).toBeTruthy();
}, 15_000);

test("an engine that does not name the campaign yet still gives its ID, beside the learned rules", async () => {
  const me = await S.me();
  vi.spyOn(S, "me").mockResolvedValue({ ...me, campaign: { id: null, name: "Campaign data from the FieldWatch engine", day: null, tz: TZ } });
  open();
  const box = (await screen.findByRole("heading", { name: "This campaign" }, { timeout: 5_000 })).closest(".fw-analysis");
  expect(await within(box).findByText("CMP-SEED-7", {}, { timeout: 5_000 })).toBeTruthy();
  expect((await button()).disabled).toBe(true);
}, 15_000);

test("an engine that analyses by itself has its numbers, and a greyed-out button that says why", async () => {
  answers(() => analysis(), current({ mode: "AUTOMATIC", mayStart: false }));
  open();
  expect(await screen.findByText("Flags raised", { selector: ".label" }, { timeout: 5_000 })).toBeTruthy();
  expect((await button()).disabled).toBe(true);
  expect(screen.getByText(/checks new records by itself now.*works once the engine is set to analyse on request/)).toBeTruthy();
}, 15_000);

test("an analysis over several days counts the days, as every rule runs once a day", async () => {
  answers(() => analysis({ status: "RUNNING", progress: { rulesDone: 12, rulesTotal: 12, daysDone: 2, daysTotal: 5 }, found: null }), current({ runningId: 8, mayStart: false }));
  open();
  expect(await screen.findByText("Checked 2 of 5 days…", {}, { timeout: 5_000 })).toBeTruthy();
}, 15_000);

test("while the engine still loads the campaign the button waits, and says why", async () => {
  answers(() => analysis(), current({ mayStart: false, analysedUntil: null }));
  open();
  expect(await screen.findByText(/still loading the campaign/, {}, { timeout: 5_000 })).toBeTruthy();
  expect((await button()).disabled).toBe(true);
}, 15_000);

test("a refused start says so, and the button stays", async () => {
  answers(() => analysis());
  vi.spyOn(S, "analyse").mockRejectedValue(new ApiError(503, { code: "NOT_READY", message: "The campaign is still loading. Try again in a minute." }));
  open();
  fireEvent.click(await button());
  expect(await screen.findByText(/Try again in a minute/)).toBeTruthy();
  expect((await button()).disabled).toBe(false);
}, 15_000);

test("the result reads well when there is nothing new, and when silence raised a flag", () => {
  const none = { newRecords: 0, workers: 0, flagsRaised: 0, flagsUpdated: 0 };
  expect(resultText(analysis({ found: none }), TZ)).toBe("No new records since 11:00. No new flags.");
  expect(resultText(analysis({ found: { ...none, flagsRaised: 2 } }), TZ)).toBe("No new records since 11:00. 2 new flags.");
  expect(resultText(analysis({ found: none, dataFrom: T11 - 86_400_000 }), TZ)).toBe("No new records since 11 Jun, 11:00. No new flags.");
});

test("the mock answers as the API spec says", async () => {
  const Analysis = { tenantId: "demo", campaignNumber: "CMP-SEED-7" };
  as("sup-aisha");
  await expect(call("/analysis/v1/_create", { Analysis })).rejects.toMatchObject({ status: 403, code: "NOT_AUTHORIZED" });
  expect((await call("/analysis/v1/_search", { Analysis })).Current).toMatchObject({ mode: "ON_DEMAND", mayStart: false });
  as("cm-samuel");
  await expect(call("/analysis/v1/_create", { Analysis: { ...Analysis, campaignNumber: "CMP-X" } })).rejects.toMatchObject({ code: "NON_EXISTENT_ENTITY" });
  await expect(call("/analysis/v1/_create", { Analysis: { tenantId: "demo" } })).rejects.toMatchObject({ code: "MISSING_FIELD", fields: ["Analysis.campaignNumber"] });
  const { Analysis: made } = await call("/analysis/v1/_create", { Analysis });
  expect(made).toMatchObject({ status: "QUEUED", scope: "NEW", found: null, progress: { rulesDone: 0 } });
  await expect(call("/analysis/v1/_create", { Analysis })).rejects.toMatchObject({ code: "ANALYSIS_RUNNING", fields: [String(made.id)] });
  expect((await call("/analysis/v1/_search", { Analysis })).Current).toMatchObject({ mayStart: false, runningId: made.id, analysedUntil: null });
  const realNow = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(realNow + 60_000);
  const { Current, Analyses } = await call("/analysis/v1/_search", { Analysis: { ...Analysis, id: [made.id] } });
  expect(Current).toMatchObject({ mayStart: true, runningId: null, analysedUntil: made.dataUntil });
  expect(Analyses[0].status).toBe("COMPLETED");
  expect(Analyses[0].found.newRecords).toBeGreaterThan(0);
  expect(Analyses[0].found.flagsRaised).toBe(Analyses[0].byRule.reduce((n, r) => n + r.flagsRaised, 0));
});
