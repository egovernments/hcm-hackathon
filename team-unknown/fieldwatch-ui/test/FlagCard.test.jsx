import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { FlagSummary } from "../src/components/FlagCard.jsx";

vi.mock("../src/services/http.js", async (load) => ({ ...(await load()), USE_MOCK: false }));

let wording;
beforeEach(() => {
  wording = vi.spyOn(S, "wording").mockResolvedValue({ text: "e", source: "RULE" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FLAG = {
  id: 7, status: "NEW", severity: "high", level: 1, title: "t", explanation: "e", innocent_reason: "r", measured: 21, threshold: 20,
  rule: { id: "R-RATE-01", version: 1 }, area_path: "d1/", event_at: "2030-01-01T08:00:00Z", detected_at: "2030-01-01T08:05:00Z", allowed_actions: [], trail: [],
};
const show = (flag) =>
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><FlagSummary flag={{ ...FLAG, ...flag }} /></MemoryRouter></QueryClientProvider>);

test("an open flag with no allowed actions says why, and has no buttons", () => {
  show({});
  expect(screen.getByText(/not been escalated to your level/)).toBeTruthy();
  expect(screen.queryAllByRole("button")).toEqual([]);
});

test("buttons come from allowed_actions only", () => {
  show({ allowed_actions: ["START_REVIEW", "DISMISS"] });
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Start review", "Dismiss"]);
  expect(screen.queryByText("Read only")).toBeNull();
});

test("a finished flag is finished, not read only", () => {
  show({ status: "CLOSED" });
  expect(screen.getByText("Closed. No further steps.")).toBeTruthy();
  expect(screen.queryByText("Read only")).toBeNull();
});

test("AI wording is marked, and the rule's own sentence stays", async () => {
  wording.mockResolvedValue({ text: "In plain words", source: "AI" });
  show({});
  expect(await screen.findByText("In plain words")).toBeTruthy();
  expect(screen.getByText("AI-written")).toBeTruthy();
  expect(screen.getByText("The rule says: e")).toBeTruthy();
});

test("without AI wording the rule's sentence is shown, not marked as AI", async () => {
  wording.mockRejectedValue(new Error("away"));
  show({});
  await vi.waitFor(() => expect(wording).toHaveBeenCalledWith(7));
  expect(screen.getByText("e")).toBeTruthy();
  expect(screen.queryByText("AI-written")).toBeNull();
});
