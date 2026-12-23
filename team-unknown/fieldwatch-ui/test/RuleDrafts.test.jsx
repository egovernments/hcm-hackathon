// Rule drafts waiting for a campaign manager: what each changes, and that
// switching one on or rejecting it needs a reason. All records here are made up.
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RuleDrafts } from "../src/pages/employee/Rules.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const CURRENT = {
  id: "R-RATE-01", version: 3, status: "ACTIVE", signal: "worker_deliveries", title: "Unusually many deliveries in a short time",
  params: { window_minutes: 10 }, when: [{ metric: "deliveries_in_window", op: "GT", limit: 20 }], skipWhen: [], severity: "high",
};
const DRAFT = {
  ...CURRENT, version: 4, status: "DRAFT", proposedBy: "AI", basedOnVersion: 3,
  when: [{ metric: "deliveries_in_window", op: "GT", limit: 24 }],
  reason: "Most dismissals were just over the limit.",
};
const unitOf = (metric) => (metric === "deliveries_in_window" ? "deliveries" : "");

async function open({ draft = DRAFT, canEdit = true } = {}) {
  vi.spyOn(S, "ruleDrafts").mockResolvedValue([draft]);
  const decide = vi.spyOn(S, "decideRule").mockResolvedValue({ ...draft, status: "REJECTED" });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RuleDrafts canEdit={canEdit} rules={[CURRENT]} unitOf={unitOf} />
    </QueryClientProvider>,
  );
  await screen.findByText(/Most dismissals were just over the limit/);
  return decide;
}
const dialogButton = (name) => screen.getAllByRole("button", { name }).at(-1);

test("a draft says what it changes against the version that runs", async () => {
  await open();
  expect(screen.getByText("Deliveries in the window over 20 deliveries → over 24 deliveries")).toBeTruthy();
  expect(screen.getByText(/draft v4/)).toBeTruthy();
  expect(screen.getByText("AI suggestion")).toBeTruthy();
});

test("reject asks why and sends nothing until it is given", async () => {
  const decide = await open();
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  expect(screen.getByText("(required)")).toBeTruthy();
  fireEvent.click(dialogButton("Reject"));
  expect(screen.getByText("Say why you reject this draft.")).toBeTruthy();
  expect(decide).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/^Why/), { target: { value: "  Market days are busy; 20 is right.  " } });
  fireEvent.click(dialogButton("Reject"));
  await waitFor(() => expect(decide).toHaveBeenCalledWith({ id: "R-RATE-01", version: 4 }, "REJECT", "Market days are busy; 20 is right."));
});

test("switching a draft on also needs a reason", async () => {
  const decide = await open();
  fireEvent.click(screen.getByRole("button", { name: "Switch on" }));
  expect(screen.getByText("Switch on version 4 of R-RATE-01?")).toBeTruthy();
  fireEvent.click(dialogButton("Switch on"));
  expect(screen.getByText("Say why you switch this draft on.")).toBeTruthy();
  expect(decide).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/^Why/), { target: { value: "Agreed with the programme team." } });
  fireEvent.click(dialogButton("Switch on"));
  await waitFor(() => expect(decide).toHaveBeenCalledWith({ id: "R-RATE-01", version: 4 }, "ACTIVATE", "Agreed with the programme team."));
});

test("a draft based on an older version can only be rejected", async () => {
  await open({ draft: { ...DRAFT, basedOnVersion: 2 } });
  expect(screen.getByText(/Based on version 2, but version 3 runs now/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Switch on" })).toBeNull();
  expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
});

test("someone who is not a campaign manager sees the draft but no buttons", async () => {
  await open({ canEdit: false });
  expect(screen.getByText("Only a campaign manager switches a draft on or rejects it.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
});
