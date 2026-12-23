// What the engine compares: the workers nearby, and the button of each row in the list.
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ActivityChart, Evidence, KeyNumbers } from "../src/components/FlagParts.jsx";
import { FlagList } from "../src/components/FlagList.jsx";

afterEach(cleanup);

test("the numbers beside the sentence: stock, and the usual value nearby, only when the engine sends them, zero included", () => {
  const numbers = (evidence, unit) => {
    const { container } = render(<KeyNumbers evidence={evidence} unit={unit} />);
    const out = [...container.querySelectorAll("dl > div")].map((d) => d.textContent);
    cleanup();
    return out;
  };
  expect(numbers(undefined)).toEqual([]);
  expect(numbers({ deliveries: 21, others_usual: null })).toEqual([]);
  expect(numbers({ others_usual: 0, others_compared: 6 }, "deliveries")).toEqual(["Usual nearby0"]);
  expect(numbers({ others_usual: 4 }, "% of deliveries")).toEqual(["Usual nearby4%"]);
  expect(numbers({ received_accepted: 0, given_out: 12, returned: 0, in_transit: 0 })).toEqual(["Received0", "Gave out12", "Returned0"]);
  expect(numbers({ received_accepted: 200, given_out: 220, returned: 5, in_transit: 40 })).toContain("Sent, not yet accepted40");
  render(<KeyNumbers evidence={{ others_usual: 3, others_compared: 6 }} />);
  expect(screen.getByText(/middle value of 6 other workers/)).toBeTruthy();
});

test("the details keep one order, gather what is zero or No, and repeat nothing from the top", () => {
  const evidence = {
    product: "P-1", rejected: 0, returned: 25, gap_units: 12, given_out: 79, in_transit: 87, never_issued: false, last_given_at: "2030-01-02T08:00:00Z",
    last_issue_at: "2030-01-01T08:00:00Z", received_accepted: 92, in_transit_covers_gap: true, beneficiary_name: "Made-up",
  };
  const { container, rerender } = render(<Evidence evidence={evidence} tz="UTC" />);
  expect([...container.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Units unaccounted for", "Last stock sent to the worker", "Last given out"]);
  expect(container.textContent).not.toContain("P-1");
  expect(screen.getByText(/^Zero, “No” or empty:/).textContent).toBe("Zero, “No” or empty: Refused by the worker · Never issued this product");
  expect(screen.getByText(/^1 item not shown/)).toBeTruthy();
  expect(container.textContent).not.toContain("Made-up");
  rerender(<KeyNumbers evidence={evidence} />);
  expect(screen.getByText("The stock not yet accepted would cover the gap.")).toBeTruthy();
  rerender(<KeyNumbers evidence={{ ...evidence, in_transit_covers_gap: false }} />);
  expect(screen.queryByText(/would cover the gap/)).toBeNull();
  rerender(<Evidence evidence={{}} tz="UTC" />);
  expect(screen.getByText("No evidence recorded.")).toBeTruthy();
});

test("the stock bars share one scale, and the gap is put in words both ways", () => {
  const { container, rerender } = render(<KeyNumbers evidence={{ received_accepted: 100, given_out: 90, returned: 30, in_transit: 100, gap_units: 20 }} />);
  expect([...container.querySelectorAll(".fw-stock .part")].map((p) => [p.title, p.style.width])).toEqual(
    [["Received: 100", "50%"], ["Sent, not yet accepted: 100", "50%"], ["Gave out: 90", "45%"], ["Returned: 30", "15%"]]);
  expect(container.querySelector(".gap").textContent).toContain("20 more went out than the 100 received.");
  rerender(<KeyNumbers evidence={{ received_accepted: 100, given_out: 60, returned: 10, in_transit: 0, gap_units: 30 }} />);
  expect(container.querySelector(".gap").textContent).toContain("30 of the 100 received are not accounted for.");
  rerender(<KeyNumbers evidence={{ received_accepted: 0, given_out: 0 }} />);
  expect(container.querySelector(".fw-stock")).toBeNull();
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
