// What the engine compares: the workers nearby, and the button of each row in the list.
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ActivityChart, Evidence } from "../src/components/FlagParts.jsx";
import { FlagComparison } from "../src/components/FlagComparison.jsx";
import { compareFlag } from "../src/utils/compare.js";
import { FlagList } from "../src/components/FlagList.jsx";

afterEach(cleanup);

const compared = (flag) => {
  const c = compareFlag(flag);
  return { ...c, rows: c.groups.flatMap((g) => g.rows).map((r) => [r.key, r.mine, r.other, r.tone, r.result]), parts: c.summary?.parts?.map((p) => [p.tone, p.value]) };
};

test("the measured value is compared with the limit, and with other workers only when the engine sends them, zero included", () => {
  expect(compared({}).groups).toEqual([]);
  const rate = { unit: "deliveries in 10 min", measured: 28, threshold: 20 };
  expect(compared({ ...rate, evidence: { others_usual: null } }).rows).toEqual([["limit", "28", "Limit 20", "bad", "Over the limit"]]);
  expect(compared(rate).summary).toMatchObject({ strong: "8 over the limit", rest: "· 28 measured, 20 allowed" });
  expect(compared(rate).parts).toEqual([["ok", 20], ["bad", 8]]);
  expect(compared({ ...rate, evidence: { others_usual: 0 } }).rows[1]).toEqual(["others_usual", "28", "0 is usual", "warn", "Above usual"]);
  expect(compared({ unit: "% of deliveries far away", measured: 28.6, threshold: 3, evidence: { block_flagged_median_pct: 30 } })).toMatchObject({
    summary: { strong: "25.6% over the limit" }, rows: [["limit", "28.6%", "Limit 3%", "bad", "Over the limit"], ["block_flagged_median_pct", "28.6%", "30% is typical", "ok", "Typical"]],
  });
  expect(compared({ measured: 3, threshold: 3 })).toMatchObject({ summary: null, rows: [["limit", "3", "Limit 3", "bad", "At the limit"]] });
});

test("stock out is compared with stock in, both ways, and with what could still explain the gap", () => {
  const stock = (evidence) => compared({ evidence });
  const more = stock({ received_accepted: 100, given_out: 90, returned: 30, in_transit: 0, gap_units: 20 });
  expect(more.summary).toMatchObject({ strong: "20 of 120 units", rest: "went out without received stock to cover them" });
  expect(more.parts).toEqual([["ok", 100], ["warn", 0], ["bad", 20]]);
  expect(more.rows).toEqual([["units", "120", "100 received", "bad", "20 more"], ["in_transit", "None", "20 needed", "bad", "Does not explain it"]]);
  expect(more.keys.has("gap_units")).toBe(true);
  expect(stock({ received_accepted: 100, given_out: 120, in_transit: 5 })).toMatchObject({ parts: [["ok", 100], ["warn", 5], ["bad", 15]], rows: [{}, ["in_transit", "5", "20 needed", "warn", "Explains part"]].map((r, i) => (i ? r : expect.anything())) });
  expect(stock({ received_accepted: 100, given_out: 120, in_transit: 80 }).rows[1].slice(3)).toEqual(["ok", "Explains it"]);
  const missing = stock({ received_accepted: 100, given_out: 60, returned: 10, return_unconfirmed: 10, gap_units: 30 });
  expect(missing.summary).toMatchObject({ strong: "30 of 100 units", rest: "received are not accounted for" });
  expect(missing.parts).toEqual([["ok", 70], ["warn", 10], ["bad", 20]]);
  expect(stock({ received_accepted: 0, given_out: 0 }).groups).toEqual([]);
});

test("the comparison is a table with words for each result, and says what usual means", () => {
  render(<FlagComparison flag={{ workerRef: "W-1", unit: "deliveries in 10 min", measured: 28, threshold: 20, evidence: { others_usual: 30, others_compared: 6 } }} />);
  expect(screen.getAllByRole("row").map((r) => [...r.children].map((c) => c.textContent))).toEqual([
    ["Detail", "This worker", "Compared with", "Result"], ["Deliveries in 10 min", "28", "Limit 20", "✕Over the limit"], ["Other workers nearby", "28", "30 is usual", "✓Usual"]]);
  expect(screen.getByText("1 of 2 as expected")).toBeTruthy();
  expect(screen.getByText(/middle value of 6 other workers/)).toBeTruthy();
});

test("the details keep one order, say in words which stock is zero, leave out what says nothing, and repeat nothing from the top", () => {
  const evidence = {
    product: "P-1", rejected: 0, returned: 25, gap_units: 12, given_out: 79, in_transit: 87, never_issued: false, last_given_at: "2030-01-02T08:00:00Z",
    last_issue_at: "2030-01-01T08:00:00Z", received_accepted: 92, in_transit_covers_gap: true, beneficiary_name: "Made-up",
  };
  const { container, rerender } = render(<Evidence evidence={evidence} tz="UTC" above={compareFlag({ evidence }).keys} />);
  expect([...container.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Last stock sent to the worker", "Last given out"]);
  expect(container.textContent).not.toContain("P-1");
  expect(screen.getByText("No stock was refused by the worker.")).toBeTruthy();
  expect(screen.getByText(/^1 item not shown/)).toBeTruthy();
  expect(container.textContent).not.toContain("Made-up");
  rerender(<Evidence evidence={{ in_transit: 0, rejected: 0, return_unconfirmed: 0, never_issued: false, in_transit_covers_gap: false, last_issue_at: null, later_accepted_same_product: false, open_returns: 0 }} tz="UTC" />);
  expect(screen.getByText("No stock is waiting to be accepted, was refused by the worker, or is in a return the store has not confirmed.")).toBeTruthy();
  expect([...container.querySelectorAll(".fw-facts > div")].map((d) => d.textContent)).toEqual(["Returns to the store not confirmed0", "Later accepted the same productNo"]);
  rerender(<Evidence evidence={{}} tz="UTC" />);
  expect(screen.getByText("No evidence recorded.")).toBeTruthy();
});

test("the day has the usual line, its legend and its table column only with usual hours", () => {
  const day = { workerRef: "W-1", hours: [{ hour: 9, deliveries: 3 }, { hour: 10, deliveries: 8 }] };
  const { container, rerender } = render(<ActivityChart activity={day} tz="UTC" />);
  expect(container.querySelector("line.usual")).toBeNull();
  expect(screen.queryByText("Usual for other workers nearby")).toBeNull();
  rerender(<ActivityChart activity={{ ...day, usualHours: [{ hour: 9, deliveries: 5 }] }} tz="UTC" />);
  expect(container.querySelectorAll("line.usual, .usual-fill")).toHaveLength(2); // one line and one area; an hour with nothing usual has neither
  expect(screen.getByText("Usual for other workers nearby")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
  expect(screen.getAllByRole("row").map((r) => r.textContent)).toEqual(["HourDeliveriesUsual nearby", "09:0035", "10:0080"]);
});

test("the day's times are clock times at the start of an hour, and the flagged hour always has one", () => {
  const hours = Array.from({ length: 14 }, (_, i) => ({ hour: 9 + i, deliveries: i + 1 }));
  const times = (focusHour, list = hours) => {
    const { container } = render(<ActivityChart activity={{ hours: list }} focusHour={focusHour} tz="UTC" />);
    const out = [...container.querySelectorAll(".time text")].map((t) => t.textContent);
    cleanup();
    return out;
  };
  expect(times(22)).toEqual(["10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00"]);
  expect(times(9)).toEqual(["09:00", "11:00", "13:00", "15:00", "17:00", "19:00", "21:00", "23:00"]);
  expect(times(22, hours.slice(-2))).toEqual(["21:00", "22:00", "23:00"]);
});

test("a worker is shown by name when the engine has one, and by code otherwise", () => {
  const item = (id, more) => ({ id, status: "NEW", title: "t", severity: "high", level: 1, areaPath: "d1/", eventAt: 0, ...more });
  const Flags = [item(1, { workerRef: "W-1", workerName: "distributor_01" }), item(2, { workerRef: "W-2", workerName: null }), item(3, { workerRef: null })];
  const { container } = render(<MemoryRouter><FlagList query={{ data: { Flags, TotalCount: 3 } }} now={0} tz="UTC" /></MemoryRouter>);
  expect([...container.querySelectorAll('[data-label="Worker"]')].map((td) => td.textContent)).toEqual(["distributor_01", "W-2", "Whole area"]);
});

test("a row's button is Start review on a new flag the user may review, View on a finished one, and Open on every other", () => {
  const item = (id, status, more) => ({ id, status, title: "t", severity: "high", level: 1, areaPath: "d1/", eventAt: 0, ...more });
  const Flags = [item(1, "NEW"), item(2, "IN_REVIEW"), item(3, "VALIDATED"), item(4, "CLOSED"), item(5, "NEW", { canAct: false }), item(6, "ACTION"), item(7, "DISMISSED")];
  render(<MemoryRouter><FlagList query={{ data: { Flags, TotalCount: 7 } }} now={0} tz="UTC" /></MemoryRouter>);
  expect(screen.getAllByRole("link").map((l) => l.getAttribute("aria-label")).sort()).toEqual(
    ["Open: flag #2", "Open: flag #3", "Open: flag #5", "Open: flag #6", "Start review: flag #1", "View: flag #4", "View: flag #7"]);
});

test("a click anywhere on a row opens its flag, but not while text is being selected", () => {
  const Where = () => <output>{useLocation().pathname}</output>;
  const Flags = [{ id: 7, status: "NEW", title: "Too fast", severity: "high", level: 1, areaPath: "d1/", eventAt: 0, workerRef: "W-1" }];
  render(<MemoryRouter><Where /><FlagList query={{ data: { Flags, TotalCount: 1 } }} now={0} tz="UTC" /></MemoryRouter>);
  const selection = vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "W-1" });
  fireEvent.click(screen.getByText("W-1"));
  expect(screen.getByRole("status").textContent).toBe("/");
  selection.mockRestore();
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  fireEvent.click(screen.getByText("Too fast"), { ctrlKey: true });
  expect(open).toHaveBeenCalledWith("/flags/7", "_blank", "noopener");
  expect(screen.getByRole("status").textContent).toBe("/");
  open.mockRestore();
  fireEvent.click(screen.getByText("Too fast"));
  expect(screen.getByRole("status").textContent).toBe("/flags/7");
});
