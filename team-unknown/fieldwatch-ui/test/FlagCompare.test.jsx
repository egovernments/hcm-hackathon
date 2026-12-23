// What the engine compares: the workers nearby, and the button of each row in the list.
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ActivityChart, MeasureBar } from "../src/components/FlagParts.jsx";
import { FlagList } from "../src/components/FlagList.jsx";

afterEach(cleanup);

test("the usual value nearby is shown only when the engine sends it, zero included", () => {
  const { rerender } = render(<MeasureBar measured={21} threshold={20} unit="deliveries" />);
  expect(screen.queryByText("Usual nearby")).toBeNull();
  rerender(<MeasureBar measured={21} threshold={20} unit="deliveries" usual={0} compared={6} />);
  expect(screen.getByText("Usual nearby").parentElement.textContent).toBe("Usual nearby0");
  expect(screen.getByText(/middle value of 6 other workers/)).toBeTruthy();
});

test("the day has the usual line, its legend and its table column only with usual hours", () => {
  const day = { workerRef: "W-1", hours: [{ hour: 9, deliveries: 3 }, { hour: 10, deliveries: 8 }] };
  const { container, rerender } = render(<ActivityChart activity={day} tz="UTC" />);
  expect(container.querySelector("line.usual")).toBeNull();
  expect(screen.queryByText("Usual for other workers nearby")).toBeNull();
  rerender(<ActivityChart activity={{ ...day, usualHours: [{ hour: 9, deliveries: 5 }] }} tz="UTC" />);
  expect(container.querySelectorAll("line.usual")).toHaveLength(2);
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

test("a row's button is Start review on a new flag the user may review, and Open on every other", () => {
  const item = (id, status, more) => ({ id, status, title: "t", severity: "high", level: 1, areaPath: "d1/", eventAt: 0, ...more });
  const Flags = [item(1, "NEW"), item(2, "IN_REVIEW"), item(3, "VALIDATED"), item(4, "CLOSED"), item(5, "NEW", { canAct: false }), item(6, "ACTION")];
  render(<MemoryRouter><FlagList query={{ data: { Flags, TotalCount: 6 } }} now={0} tz="UTC" /></MemoryRouter>);
  expect(screen.getAllByRole("link").map((l) => l.getAttribute("aria-label")).sort()).toEqual(
    ["Open: flag #2", "Open: flag #3", "Open: flag #4", "Open: flag #5", "Open: flag #6", "Start review: flag #1"]);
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
