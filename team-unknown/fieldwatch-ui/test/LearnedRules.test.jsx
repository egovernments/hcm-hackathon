import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import LearnedRules from "../src/pages/employee/LearnedRules.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";

vi.mock("../src/services/fieldwatch/FieldWatchService.js", () => ({ FieldWatchService: { learning: vi.fn(), learn: vi.fn(), decideLearned: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const RULE = {
  id: 1, rule_id: "R-T", kind: "CHANGE_LIMIT", limit_now: 20, limit_value: 26, reason: "Made-up reason.", source: "AI", status: "PENDING", note: null,
  rule: { title: "Made-up rule", severity: "high", innocent_reason: "Made-up" },
  options: [{ limit: 24, false_alarms_avoided: 4, confirmed_kept: 3 }, { limit: 26, false_alarms_avoided: 6, confirmed_kept: 3 }],
};
const DATA = {
  campaign: "one", ready: true, agent: true, suggestions: [RULE],
  memory: [{ learned_from: "zero", rule: { title: "Rule from before" }, limit_value: 9, accepted: true }],
  last_run: { status: "DONE", days: 3, worker_days: 100, suggested: 1, brief: '{"worker_days":100}', duplicates: [{ rule: "Same thing", covered_by: "Old rule" }], problem: null },
};
const show = () => render(
  <QueryClientProvider client={new QueryClient()}><ToastProvider><LearnedRules /></ToastProvider></QueryClientProvider>,
);

test("a manager can choose another checked limit and accept", async () => {
  S.learning.mockResolvedValue(DATA);
  S.decideLearned.mockResolvedValue({ ...RULE, status: "ACCEPTED" });
  show();
  expect(await screen.findByText("Made-up rule")).toBeTruthy();
  expect(screen.getByText(/already covered by/).textContent).toContain("Old rule");
  fireEvent.change(screen.getByLabelText(/Flag above/), { target: { value: "24" } });
  expect(screen.getByText(/avoided 4 false alarms and kept all 3 confirmed/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Accept for the next campaign" }));
  await vi.waitFor(() => expect(S.decideLearned).toHaveBeenCalledWith(1, { decision: "ACCEPT", limit: 24 }));
});

test("a rejection needs a reason", async () => {
  S.learning.mockResolvedValue(DATA);
  S.decideLearned.mockResolvedValue({ ...RULE, status: "REJECTED" });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
  const reject = screen.getAllByRole("button", { name: "Reject" }).at(-1);
  expect(reject.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Why/), { target: { value: "Normal here" } });
  fireEvent.click(reject);
  await vi.waitFor(() => expect(S.decideLearned).toHaveBeenCalledWith(1, { decision: "REJECT", note: "Normal here" }));
});

test("says so when the engine cannot learn yet or the user may not see it", async () => {
  S.learning.mockRejectedValue(new ApiError(404, { message: "x" }));
  show();
  expect(await screen.findByText("This engine cannot learn rules yet.")).toBeTruthy();
  cleanup();
  S.learning.mockRejectedValue(new ApiError(403, { code: "NOT_ALLOWED", message: "x" }));
  show();
  expect(await screen.findByText("Only campaign managers can see learned rules.")).toBeTruthy();
});

test("follows an analysis that runs in the background", async () => {
  const running = { ...DATA, suggestions: [], last_run: { ...DATA.last_run, status: "RUNNING", days: 1, brief: null, duplicates: [] } };
  S.learning.mockResolvedValueOnce({ ...DATA, suggestions: [], last_run: null }).mockResolvedValueOnce(running).mockResolvedValue(DATA);
  S.learn.mockResolvedValue(running);
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Analyse this campaign" }));
  expect(await screen.findByText(/Analysing in the background/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Analysing…" }).disabled).toBe(true);
  expect(await screen.findByText("Made-up rule", {}, { timeout: 8000 })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Analyse again" }).disabled).toBe(false);
}, 10000);

test("shows what the AI was given, earlier campaigns and a failed analysis", async () => {
  S.learning.mockResolvedValue(DATA);
  show();
  expect((await screen.findByText(/"worker_days": 100/)).closest("details").textContent).toContain("What the AI was given");
  expect(screen.getByText("Rule from before").closest("tr").textContent).toContain("zero");
  cleanup();
  S.learning.mockResolvedValue({ ...DATA, last_run: { ...DATA.last_run, status: "FAILED", problem: "The engine was restarted" } });
  show();
  expect(await screen.findByText(/The engine was restarted/)).toBeTruthy();
});
