// The Rules page: one line per rule, and dialogs to change, pause or read more. All records are made up.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let canEdit = true;
let campaign;
vi.mock("../src/components/Shell.jsx", () => ({ useSession: () => ({ tz: "UTC", me: { permissions: { editRules: canEdit }, campaign } }) }));
const { default: Rules } = await import("../src/pages/employee/Rules.jsx");
const { FieldWatchService: S } = await import("../src/services/fieldwatch/FieldWatchService.js");

const RULE = {
  id: "R-RATE-01", tenantId: "st", version: 3, status: "ACTIVE", signal: "worker_deliveries", title: "Too many deliveries", params: { window_minutes: 10 },
  when: [{ metric: "deliveries_in_window", op: "GT", limit: 20 }], skipWhen: [], severity: "high", explanation: "e", innocentReason: "Entered together.",
};
const NO_SIGNAL = { ...RULE, id: "R-SPOT-01", title: "Far away", status: "PAUSED", signal: null, when: [], params: {} };
const SIGNAL = {
  code: "worker_deliveries", params: [{ name: "window_minutes", type: "INTEGER", min: 1, max: 240 }],
  metrics: [{ name: "deliveries_in_window", unit: "deliveries", min: 1, max: 1000 }],
};

beforeEach(() => {
  canEdit = true;
  campaign = undefined;
  vi.spyOn(S, "rules").mockResolvedValue([RULE, NO_SIGNAL]);
  vi.spyOn(S, "signals").mockResolvedValue([SIGNAL]);
  vi.spyOn(S, "ruleDrafts").mockResolvedValue([]);
  vi.spyOn(S, "ruleVersions").mockResolvedValue([RULE]);
  vi.spyOn(S, "metrics").mockResolvedValue({ byRule: [{ ruleId: "R-RATE-01", flags: 7, dismissed: 4, dismissalRate: 1, dismissReasons: {} }] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const open = async () => {
  render(<QueryClientProvider client={new QueryClient()}><Rules /></QueryClientProvider>);
  await screen.findByText("Too many deliveries");
};

test("each rule is one line; the rest opens on request", async () => {
  await open();
  expect(screen.getByText("More than 20 deliveries in 10 minutes.")).toBeTruthy();
  expect(await screen.findByText("7 flags")).toBeTruthy();
  expect(screen.queryByText("Waiting for you")).toBeNull();
  expect(screen.queryByText("Entered together.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Details: Too many deliveries" }));
  expect(screen.getByText("Entered together.")).toBeTruthy();
  expect(screen.getByText("Changes so far")).toBeTruthy();
  expect(await screen.findByRole("table")).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/R-RATE-01|version|\bv3\b/i); // rule ids and versions stay out of the screens
});

test("Change opens a dialog and saves a draft with a reason", async () => {
  const save = vi.spyOn(S, "createRule").mockResolvedValue({ ...RULE, version: 4, status: "DRAFT" });
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Change rule: Too many deliveries" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("button", { name: "Save change" }).disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText(/Deliveries in the window/), { target: { value: "25" } });
  fireEvent.submit(document.getElementById("fw-rule-form"));
  expect(dialog.getByText("Say why you change this rule.")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(dialog.getByLabelText(/Why this change/), { target: { value: "Busy days" } });
  fireEvent.submit(document.getElementById("fw-rule-form"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(save.mock.calls[0][0]).toMatchObject({ id: "R-RATE-01", basedOnVersion: 3, reason: "Busy days", when: [{ limit: 25 }] });
});

test("the switch asks first, and a rule with nothing to measure has none", async () => {
  const decide = vi.spyOn(S, "decideRule");
  await open();
  expect(screen.getAllByRole("switch")).toHaveLength(1);
  fireEvent.click(screen.getByRole("switch"));
  expect(screen.getByText("Pause this rule?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  expect(decide).not.toHaveBeenCalled();
});

test("others can read the rules but not change them", async () => {
  canEdit = false;
  await open();
  expect(screen.getByText(/Only a campaign manager can change them/)).toBeTruthy();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByRole("button", { name: /Change/ })).toBeNull();
});

// The campaign's days in its own time zone: until 14 June, 23:59 in Lagos.
const DATES = { tz: "Africa/Lagos", startDate: Date.parse("2026-06-09T23:00:00Z"), endDate: Date.parse("2026-06-14T22:59:59Z") };
const openAt = (time) => {
  campaign = DATES;
  vi.spyOn(S, "replay").mockResolvedValue({ now: Date.parse(time) });
  return open();
};

test("while the campaign runs a manager reads the rules too, and sees until when", async () => {
  S.ruleDrafts.mockResolvedValue([{ ...RULE, version: 4, status: "DRAFT", basedOnVersion: 3, reason: "Busy days" }]);
  for (const time of ["2026-06-09T23:00:00Z", "2026-06-12T10:00:00Z", "2026-06-14T22:30:00Z"]) {
    await openAt(time);
    expect(screen.getByText("Read only while the campaign runs")).toBeTruthy();
    expect(screen.getByText(/runs from 10 Jun 2026 until 14 Jun 2026\. You can change the rules again when it is over/)).toBeTruthy();
    expect(screen.queryByText(/Only a campaign manager/)).toBeNull();
    expect(await screen.findByText("Changes waiting")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /Change|Switch on|Reject|Describe/ })).toBeNull();
    cleanup();
  }
});

test("before the campaign and after it a manager can change the rules", async () => {
  await openAt("2026-06-09T22:59:00Z");
  expect(screen.getByRole("switch")).toBeTruthy();
  expect(screen.getByText(/until the campaign starts on 10 Jun 2026/)).toBeTruthy();
  expect(screen.queryByText(/Read only/)).toBeNull();
  cleanup();
  await openAt("2026-06-14T23:00:00Z");
  expect(await screen.findByRole("button", { name: "Change rule: Too many deliveries" })).toBeTruthy();
  expect(screen.getByText(/ended on 14 Jun 2026, so you can change them/)).toBeTruthy();
});

test("the rules wait for the campaign's day, so nothing can be changed too early", async () => {
  campaign = DATES;
  let answer;
  vi.spyOn(S, "replay").mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  S.metrics.mockReturnValue(new Promise(() => {}));
  render(<QueryClientProvider client={new QueryClient()}><Rules /></QueryClientProvider>);
  await waitFor(() => expect(S.rules).toHaveBeenCalled());
  expect(screen.getByText(/Loading rules/)).toBeTruthy();
  expect(screen.queryByText(/Only a campaign manager|Read only/)).toBeNull();
  answer({ now: Date.parse("2026-06-20T10:00:00Z") });
  expect(await screen.findByRole("switch")).toBeTruthy();
});

test("for reading, the rules are by subject, with the harmless reason in view and the ones off last", async () => {
  canEdit = false;
  S.rules.mockResolvedValue([NO_SIGNAL, RULE, { ...RULE, id: "R-LOAD-01", title: "Gave out too much" }, { ...RULE, id: "R-NEW-01", title: "A learned rule", severity: "low" }]);
  await open();
  const visits = within(screen.getByRole("region", { name: "Visits and deliveries" }));
  expect(visits.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Too many deliveries", "Far away Switched off"]);
  expect(visits.getAllByText("Entered together.")).toHaveLength(2);
  expect(await visits.findByText("7 flags")).toBeTruthy();
  expect(visits.getByText("4 dismissed")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Medicine stock" })).getByText("No flags")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Other checks" })).getByText("A learned rule")).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Children and records" })).toBeNull();
  fireEvent.click(visits.getByRole("button", { name: "Details: Too many deliveries" }));
  expect(await screen.findByRole("table")).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/R-RATE-01|version|\bv3\b/i);
});
