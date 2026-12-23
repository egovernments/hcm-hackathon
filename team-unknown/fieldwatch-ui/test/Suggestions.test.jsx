import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Suggestions } from "../src/pages/employee/Rules.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SUGGESTION = {
  id: 4, rule_id: "R-RATE-01", rule_title: "Unusually many deliveries in a short time", param: "max_events",
  current_value: 20, proposed_value: 24, note: "Most dismissals were just over the limit.", decision: null,
  evidence: { dismissals: 3, reasons: { BULK_ENTRY: 3 }, largest_dismissed_measured: 23, smallest_confirmed_measured: null },
};

async function open() {
  vi.spyOn(S, "suggestions").mockResolvedValue([SUGGESTION]);
  const decide = vi.spyOn(S, "decideSuggestion").mockResolvedValue({ suggestion: { ...SUGGESTION, decision: "REJECT" }, rule: null });
  render(<QueryClientProvider client={new QueryClient()}><Suggestions canEdit rules={[]} tz="Asia/Kolkata" /></QueryClientProvider>);
  await screen.findByText(/Most dismissals were just over the limit/);
  return decide;
}
const dialogButton = (name) => screen.getAllByRole("button", { name }).at(-1);

test("reject asks why and sends nothing until it is given", async () => {
  const decide = await open();
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  expect(screen.getByText("(required)")).toBeTruthy();
  fireEvent.click(dialogButton("Reject"));
  expect(screen.getByText("Say why you reject this suggestion.")).toBeTruthy();
  expect(decide).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/^Why/), { target: { value: "  Market days are busy; 20 is right.  " } });
  fireEvent.click(dialogButton("Reject"));
  await waitFor(() => expect(decide).toHaveBeenCalledWith(4, "REJECT", "Market days are busy; 20 is right."));
});

test("approve still works without a reason", async () => {
  const decide = await open();
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(screen.queryByText("(required)")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Approve and save" }));
  await waitFor(() => expect(decide).toHaveBeenCalledWith(4, "APPROVE", undefined));
});
