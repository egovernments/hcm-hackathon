import { afterEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { FlagSummary } from "../src/components/FlagCard.jsx";

afterEach(cleanup);

const FLAG = {
  id: 7, tenantId: "st", rowVersion: 1, status: "NEW", severity: "high", level: 1, title: "t", explanation: "e", innocentReason: "r", measured: 21, threshold: 20,
  ruleId: "R-RATE-01", ruleVersion: 1, areaPath: "d1/", eventAt: Date.parse("2030-01-01T08:00:00Z"), detectedAt: Date.parse("2030-01-01T08:05:00Z"),
  allowedActions: [], trail: [],
};
const show = (flag) =>
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><FlagSummary flag={{ ...FLAG, ...flag }} /></MemoryRouter></QueryClientProvider>);

test("an open flag with no allowed actions says why, and has no buttons", () => {
  show({});
  expect(screen.getByText(/not been escalated to your level/)).toBeTruthy();
  expect(screen.queryAllByRole("button")).toEqual([]);
});

test("buttons come from allowedActions only", () => {
  show({ allowedActions: ["START_REVIEW", "DISMISS"] });
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Start review", "Dismiss"]);
  expect(screen.queryByText("Read only")).toBeNull();
});

test("a finished flag is finished, not read only", () => {
  show({ status: "CLOSED" });
  expect(screen.getByText("Closed. No further steps.")).toBeTruthy();
  expect(screen.queryByText("Read only")).toBeNull();
});
