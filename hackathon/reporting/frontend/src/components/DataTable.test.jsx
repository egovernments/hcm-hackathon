import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DataTable from "./DataTable";

const columns = [
  { key: "ward", label: "Ward" },
  { key: "reached", label: "Reached" },
];
const rows = Array.from({ length: 60 }, (_, index) => ({ ward: `W${index + 1}`, reached: null }));

describe("DataTable", () => {
  it("shows one page at a time", () => {
    render(<DataTable columns={columns} rows={rows} caption="Coverage" />);
    expect(screen.queryByText("W51")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("W51")).toBeTruthy();
    expect(screen.getByText("Rows 51 to 60 of 60")).toBeTruthy();
  });

  it("shows a dash for a missing value", () => {
    render(<DataTable columns={columns} rows={rows.slice(0, 1)} caption="Coverage" />);
    expect(screen.getByText("-")).toBeTruthy();
  });

  it("moves a column with the arrow buttons", () => {
    const onMove = vi.fn();
    render(<DataTable columns={columns} rows={rows} onMove={onMove} caption="Coverage" />);
    fireEvent.click(screen.getByRole("button", { name: "Move right: Ward" }));
    expect(onMove).toHaveBeenCalledWith(0, 1);
  });
});
