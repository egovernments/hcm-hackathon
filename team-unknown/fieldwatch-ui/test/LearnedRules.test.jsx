import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import LearnedRules, { readable } from "../src/pages/employee/LearnedRules.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";

vi.mock("../src/services/fieldwatch/FieldWatchService.js", () => ({ FieldWatchService: { learning: vi.fn(), learn: vi.fn(), decideLearned: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const RULE = {
  id: 1, ruleId: "R-T", kind: "CHANGE_LIMIT", limitNow: 20, limit: 26, title: "Made-up rule", severity: "high", innocentReason: "Made-up", reason: "Made-up reason.", source: "AI", status: "PENDING", comments: null,
  options: [{ limit: 24, falseAlarmsAvoided: 4, confirmedKept: 3 }, { limit: 26, falseAlarmsAvoided: 6, confirmedKept: 3 }],
};
const DATA = {
  campaignNumber: "one", ready: true, aiOn: true, Suggestions: [RULE],
  Memory: [{ campaignNumber: "zero", title: "Rule from before", limit: 9, accepted: true }],
  lastRun: { status: "DONE", days: 3, workerDays: 100, suggested: 1, brief: '{"worker_days":100}', duplicates: [{ rule: "Same thing", coveredBy: "Old rule" }], problem: null },
};
const show = () => render(
  <QueryClientProvider client={new QueryClient()}><ToastProvider><LearnedRules /></ToastProvider></QueryClientProvider>,
);

test("a manager can choose another checked limit and accept", async () => {
  S.learning.mockResolvedValue(DATA);
  S.decideLearned.mockResolvedValue({ Suggestion: { ...RULE, status: "ACCEPTED" } });
  show();
  expect(await screen.findByText("Made-up rule")).toBeTruthy();
  expect(screen.getByText(/already covered by/).textContent).toContain("Old rule");
  fireEvent.change(screen.getByLabelText(/Flag above/), { target: { value: "24" } });
  expect(screen.getByText(/avoided 4 false alarms and kept all 3 confirmed/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Accept for the next campaign" }));
  await vi.waitFor(() => expect(S.decideLearned).toHaveBeenCalledWith({ id: 1, action: "ACCEPT", limit: 24 }));
});

const AREAS = {
  ...RULE, id: 2, title: "Rule with areas", op: "GT", metric: "visits_at_night",
  options: [{ limit: 24, falseAlarmsAvoided: 4, confirmedKept: 3, allAreas: true }, { limit: 28, falseAlarmsAvoided: 9, confirmedKept: 2, allAreas: false }],
  limit: 24,
  evidence: { confirmed: 3, dismissed: 12, unclear: 1, supervisors: 4, areas: [
    { area: "d1/", name: "North", confirmed: 1, dismissed: 40, unclear: 0, supervisors: 3, enough: true,
      options: [{ limit: 24, falseAlarmsAvoided: 3, confirmedKept: 1, usable: true }, { limit: 28, falseAlarmsAvoided: 8, confirmedKept: 1, usable: true }] },
    { area: "d2/", confirmed: 2, dismissed: 3, unclear: 1, supervisors: 1, enough: false,
      options: [{ limit: 24, falseAlarmsAvoided: 1, confirmedKept: 2, usable: false }, { limit: 28, falseAlarmsAvoided: 1, confirmedKept: 1, usable: false }] },
  ] },
};

test("a changed limit shows its evidence and can be used in some areas only", async () => {
  S.learning.mockResolvedValue({ ...DATA, Suggestions: [AREAS], areaRules: { minAnswers: 30, minSupervisors: 2, spotCheckEvery: 10 } });
  S.decideLearned.mockResolvedValue({ Suggestion: { ...AREAS, status: "ACCEPTED" } });
  show();
  expect(await screen.findByRole("button", { name: "Yes, use 24 in all areas" })).toBeTruthy();
  expect(screen.getByRole("img", { name: /Removes 4 of 12 false alarms, 33%/ })).toBeTruthy();
  expect(screen.getByText(/1 unclear answer/)).toBeTruthy();
  expect(screen.getByText(/0 real problems missed/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Only some areas"));
  expect(screen.getByRole("button", { name: "Pick an area first" }).disabled).toBe(true);
  expect(screen.getByText("needs 30 answers from 2 supervisors, has 5 from 1")).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Flag above/), { target: { value: "28" } });
  expect(screen.getByLabelText("All areas").disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /North/ }));
  expect(screen.getByRole("checkbox", { name: /d2\// }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Yes, use 28 in 1 area" }));
  await vi.waitFor(() => expect(S.decideLearned).toHaveBeenCalledWith({ id: 2, action: "ACCEPT", limit: 28, inAreas: ["d1/"] }));
});

test("a rejection needs a reason", async () => {
  S.learning.mockResolvedValue(DATA);
  S.decideLearned.mockResolvedValue({ Suggestion: { ...RULE, status: "REJECTED" } });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
  const reject = screen.getAllByRole("button", { name: "Reject" }).at(-1);
  expect(reject.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Why/), { target: { value: "Normal here" } });
  fireEvent.click(reject);
  await vi.waitFor(() => expect(S.decideLearned).toHaveBeenCalledWith({ id: 1, action: "REJECT", comments: "Normal here" }));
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
  const running = { ...DATA, Suggestions: [], lastRun: { ...DATA.lastRun, status: "RUNNING", days: 1, brief: null, duplicates: [] } };
  S.learning.mockResolvedValueOnce({ ...DATA, Suggestions: [], lastRun: null }).mockResolvedValueOnce(running).mockResolvedValue(DATA);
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
  S.learning.mockResolvedValue({ ...DATA, lastRun: { ...DATA.lastRun, status: "FAILED", problem: "The engine was restarted" } });
  show();
  expect(await screen.findByText(/The engine was restarted/)).toBeTruthy();
});

test("a brief that is not JSON is shown as it is and does not break the page", async () => {
  expect(readable('{"worker_days":100}')).toContain('"worker_days": 100');
  expect(readable("not json")).toBe("not json");
  S.learning.mockResolvedValue({ ...DATA, lastRun: { ...DATA.lastRun, brief: "not json" } });
  show();
  expect(await screen.findByText("Made-up rule")).toBeTruthy();
});

test("a limit an earlier campaign of the same kind accepted is offered, and says where it comes from", async () => {
  const earlier = { ...RULE, id: 2, source: "EARLIER", learnedFrom: "CMP-EARLIER-1", campaignType: "MR-DN", reason: "A limit of 26 was accepted after the earlier MR-DN campaign." };
  S.learning.mockResolvedValue({ ...DATA, campaignType: "MR-DN", Suggestions: [earlier] });
  show();
  expect(await screen.findByText("From an earlier MR-DN campaign")).toBeTruthy();
  expect(screen.getByText(/Learned in campaign CMP-EARLIER-1/).textContent).toContain("keeps the default rule until you accept");
  expect(screen.getByRole("heading", { name: "one · MR-DN" })).toBeTruthy();
});
