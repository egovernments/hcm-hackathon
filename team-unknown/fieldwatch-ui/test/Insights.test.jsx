import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";
import { ToastProvider } from "../src/components/ui.jsx";
import Insights from "../src/pages/employee/Insights.jsx";

vi.mock("../src/components/Shell.jsx", () => ({ useSession: () => ({ me: { areas: [{ area_path: "d1/", name: "District 1" }] }, tz: "Asia/Kolkata" }) }));
vi.mock("../src/services/http.js", async (load) => ({ ...(await load()), USE_MOCK: false }));

// Made up, in the engine's shape.
const INSIGHT = {
  id: 5, type: "SUPPORT_NEEDED", priority: 1, confidence: "MEDIUM", title: "A title", summary: "A summary", likely_cause: "A cause", suggested_action: "An action",
  coaching: "Some words", area_path: "d1/", flag_ids: [7, 8], about_user: "s2", source: "CLAUDE", status: "OPEN", reason_code: null, note: null, decided_by: null, decided_at: null,
};
const RUN = { id: 1, status: "DONE", source: "CLAUDE", problem: null, started_at: "2026-01-16T18:30:00Z", finished_at: "2026-01-16T18:30:00Z" };
const list = (more = {}) => ({ as_of: RUN.finished_at, ai_on: true, may_run: true, running: false, last_run: RUN, items: [INSIGHT], ...more });
let load;

beforeEach(() => {
  load = vi.spyOn(S, "insights").mockResolvedValue(list());
  vi.spyOn(S, "areas").mockResolvedValue({ features: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const open = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><MemoryRouter><Insights /></MemoryRouter></ToastProvider>
    </QueryClientProvider>,
  );

test("shows what to do, who may need help, the flags and that AI wrote it", async () => {
  open();
  await screen.findByRole("heading", { name: "A title" });
  for (const text of ["A summary", "A cause", "An action", "Some words", "AI", "Fairly sure"]) expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText(/District 1/).textContent).toContain("Supervisor: s2");
  expect(screen.getByRole("link", { name: "Flag 7" }).getAttribute("href")).toBe("/flags/7");
});

test("accept sends the decision and reloads the list", async () => {
  const send = vi.spyOn(S, "decideInsight").mockResolvedValue({ ...INSIGHT, status: "ACCEPTED" });
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(send).toHaveBeenCalledWith(5, { decision: "ACCEPT" });
});

test("reject needs a reason", async () => {
  const send = vi.spyOn(S, "decideInsight").mockResolvedValue({ ...INSIGHT, status: "REJECTED" });
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
  fireEvent.submit(document.getElementById("fw-reject"));
  expect(screen.getByText("Choose a reason.")).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Not a problem here"));
  fireEvent.change(screen.getByLabelText(/Note/), { target: { value: " Approved " } });
  fireEvent.submit(document.getElementById("fw-reject"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(send).toHaveBeenCalledWith(5, { decision: "REJECT", reason_code: "NOT_A_PROBLEM", note: "Approved" });
});

test("says so when someone else decided first", async () => {
  vi.spyOn(S, "decideInsight").mockRejectedValue(new ApiError(409, { code: "CHANGED", message: "Already decided." }));
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
  await screen.findByText("Already decided.");
});

test("analyse now waits for the run and says when nothing was new", async () => {
  vi.spyOn(S, "runInsights").mockResolvedValue({ started: 1 });
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Analyse now" }));
  await screen.findByText(/Nothing has changed since the last analysis/);
});

test("a new run is announced as ready", async () => {
  vi.spyOn(S, "runInsights").mockImplementation(async () => {
    load.mockResolvedValue(list({ last_run: { ...RUN, id: 2 } }));
    return { started: 1 };
  });
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Analyse now" }));
  await screen.findByText("The analysis is ready.");
});

test("a field supervisor cannot start a run, and standard checks are not called AI", async () => {
  load.mockResolvedValue(list({ may_run: false, ai_on: false, items: [{ ...INSIGHT, source: "STANDARD", about_user: null }] }));
  open();
  await screen.findByText("Standard check");
  expect(screen.getByText("AI is switched off")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Analyse now" })).toBeNull();
  expect(screen.queryByText(/Supervisor:/)).toBeNull();
});

test("an engine without insights is not an error", async () => {
  load.mockRejectedValue(new ApiError(404, { status: 404 }));
  open();
  await screen.findByText("Not built yet");
});
