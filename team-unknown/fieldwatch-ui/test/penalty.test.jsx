// A penalty for the field supervisor of a flag that was not handled in time. All data is made up.
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../src/components/ui.jsx";
import App from "../src/App.jsx";
import { FieldWatchService as S } from "../src/services/fieldwatch/FieldWatchService.js";
import { ApiError } from "../src/services/errors.js";
import { lateness, missedLimit } from "../src/utils/rights.js";
import { as, call, flag } from "./mockCall.js";

globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.scrollTo = () => {};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const open = (path) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><ToastProvider><App /></ToastProvider></MemoryRouter></QueryClientProvider>);
const reported = async () => (await call("/flag/v1/_search", { Flag: { escalated: true } }, { limit: 50, offset: 0 })).Flags;
const give = (flagId, more) => call("/penalty/v1/_create", { Penalty: { flagId, tenantId: "demo", ...more } });
const dialog = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Penalize" }, { timeout: 5_000 }));
  return within(screen.getByRole("dialog"));
};

const min = (n) => 1_000_000 + n * 60_000;

test("the missed limit is the one that was running when the flag was reported, not the restarted one", () => {
  const f = { ackDueAt: min(30), closeDueAt: min(60) }; // the engine moved ackDueAt on when it reported
  expect(missedLimit({ ...f, trail: [{ action: "CREATED" }, { action: "ESCALATED", at: min(0) }, { action: "START_REVIEW" }] })).toEqual({ review: true, text: "The review was not started in time.", dueAt: min(0) });
  expect(missedLimit({ ...f, trail: [{ action: "START_REVIEW" }, { action: "ESCALATED", at: min(61) }] })).toEqual({ review: false, text: "The flag was not closed in time.", dueAt: min(60) });
  expect(missedLimit(f)).toMatchObject({ text: "The flag was not handled in time.", dueAt: null });
});

test("late counts from the missed limit, until now or until someone took the step", () => {
  const f = { ackDueAt: min(30), closeDueAt: min(60), trail: [{ action: "ESCALATED", at: min(0) }] };
  expect(lateness(f, min(135))).toBe("Review not started, 2 h 15 min late");
  expect(lateness({ ...f, trail: [...f.trail, { action: "START_REVIEW", at: min(20) }] }, min(135))).toBe("Review started, 20 min late");
  expect(lateness({ ...f, trail: [{ action: "START_REVIEW" }, { action: "ESCALATED", at: min(60) }] }, min(90))).toBe("Not closed, 30 min late");
  expect(lateness(f, null)).toBeNull();
  expect(lateness({ trail: [] }, min(90))).toBeNull();
});

test("when the engine cannot save penalties, the dialog says so and keeps the comment", async () => {
  as("cm-samuel");
  vi.spyOn(S, "penalize").mockRejectedValue(new ApiError(404, {}));
  open(`/flags/${(await reported())[0].id}`);
  const box = await dialog();
  fireEvent.change(box.getByLabelText(/Comment/), { target: { value: "Second time this week." } });
  fireEvent.click(box.getByRole("button", { name: "Submit penalty" }));
  expect(await box.findByText(/cannot save penalties yet, so nothing was saved/)).toBeTruthy();
  expect(box.getByLabelText(/Comment/).value).toBe("Second time this week.");
  expect(screen.queryByText("Penalty given")).toBeNull();
}, 15_000);

test("a district supervisor gives one penalty, without having to comment", async () => {
  as("dist-meera");
  const [{ id, status, rowVersion }] = await reported();
  open(`/flags/${id}`);
  const box = await dialog();
  const late = (await waitFor(() => expect(document.querySelector(".fw-next .due.late")).toBeTruthy()), document.querySelector(".fw-next .due.late").textContent);
  expect(late).toMatch(/^(Review not started|Not closed), .+ late$/);
  expect(box.getByText(new RegExp(late))).toBeTruthy();
  fireEvent.click(box.getByRole("button", { name: "Submit penalty" }));
  const card = within(await screen.findByRole("group", { name: "Penalty" }));
  expect(card.getByText(/by Meera Nair/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Penalize" })).toBeNull();
  await waitFor(() => expect(within(document.querySelector(".fw-trail")).getByText("Penalty given")).toBeTruthy());
  expect(await flag(id)).toMatchObject({ status, rowVersion, penalty: { givenBy: "dist-meera", comments: null } });
  await expect(give(id)).rejects.toMatchObject({ code: "DUPLICATE_PENALTY" });
}, 15_000);

test("the field supervisor reads the penalty but cannot give one", async () => {
  as("cm-samuel");
  const flags = await reported();
  as("sup-aisha");
  const own = [];
  for (const f of flags) if (await flag(f.id)) own.push(await flag(f.id));
  const free = own.find((f) => !f.penalty);
  await expect(give(free.id)).rejects.toMatchObject({ code: "NOT_AUTHORIZED" });
  open(`/flags/${free.id}`);
  expect(await screen.findByText("Read only", {}, { timeout: 5_000 })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Penalize" })).toBeNull();
  cleanup();
  as("cm-samuel");
  await give(free.id, { comments: "Not started all morning." });
  as("sup-aisha");
  open(`/flags/${free.id}`);
  expect(within(await screen.findByRole("group", { name: "Penalty" }, { timeout: 5_000 })).getByText("Not started all morning.")).toBeTruthy();
}, 15_000);

test("a flag that was not reported gets no penalty", async () => {
  as("cm-samuel");
  const { Flags } = await call("/flag/v1/_search", { Flag: { escalated: false } }, { limit: 1, offset: 0 });
  await expect(give(Flags[0].id)).rejects.toMatchObject({ code: "NOT_REPORTED" });
  await expect(give(undefined)).rejects.toMatchObject({ code: "MISSING_FIELD" });
});
