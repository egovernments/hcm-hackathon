import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ColumnPicker from "./ColumnPicker";

const columns = [
  { key: "ward", label: "Ward" },
  { key: "reached", label: "Reached" },
];

describe("ColumnPicker", () => {
  it("reports the ticked columns", () => {
    const onChange = vi.fn();
    render(<ColumnPicker columns={columns} selected={["ward"]} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("Reached"));
    expect(onChange).toHaveBeenLastCalledWith(["ward", "reached"]);
    fireEvent.click(screen.getByLabelText("Ward"));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});
