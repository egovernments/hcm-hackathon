import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { AreaFound } from "../api/types";
import { AreaPicker } from "./AreaPicker";

const kimpagu: AreaFound = {
  code: "TST_KIMP",
  name: "Kimpagu",
  boundary_type: "District",
  path: ["Testland", "Province Alpha"],
  has_places: true,
};
const empty: AreaFound = {
  code: "TST_KIMP_E",
  name: "Kimpagu East",
  boundary_type: "Locality",
  path: [],
  has_places: false,
};

describe("AreaPicker", () => {
  it("waits for two letters, then searches once with the trimmed text", async () => {
    const search = vi.spyOn(api, "searchAreas").mockResolvedValue([kimpagu, empty]);
    render(<AreaPicker value={null} onChange={vi.fn()} />);
    const box = screen.getByLabelText("Search the area");

    await userEvent.type(box, "k");
    await new Promise((r) => setTimeout(r, 400));
    expect(search).not.toHaveBeenCalled();

    await userEvent.type(box, "impagu  ");
    expect(await screen.findByRole("list", { name: "Areas found" })).toBeInTheDocument();
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("kimpagu");
  });

  it("shows each result with its type and where it is; one without places can't be chosen", async () => {
    vi.spyOn(api, "searchAreas").mockResolvedValue([kimpagu, empty]);
    const onChange = vi.fn();
    render(<AreaPicker value={null} onChange={onChange} />);
    await userEvent.type(screen.getByLabelText("Search the area"), "kimpagu");

    const first = await screen.findByRole("button", { name: /^Kimpagu · District/ });
    expect(first).toHaveTextContent("Kimpagu · District · Testland › Province Alpha");
    const disabled = screen.getByRole("button", { name: /Kimpagu East/ });
    expect(disabled).toBeDisabled();
    expect(disabled).toHaveTextContent("HCM has nothing below it");

    await userEvent.click(first);
    expect(onChange).toHaveBeenCalledWith(kimpagu);
  });

  it("says when nothing is called like that", async () => {
    vi.spyOn(api, "searchAreas").mockResolvedValue([]);
    render(<AreaPicker value={null} onChange={vi.fn()} />);
    await userEvent.type(screen.getByLabelText("Search the area"), "zzzz");
    expect(await screen.findByText("Nothing in HCM is called like that.")).toBeInTheDocument();
  });

  it("shows the chosen area and lets the user change it", async () => {
    const search = vi.spyOn(api, "searchAreas");
    const onChange = vi.fn();
    render(<AreaPicker value={kimpagu} onChange={onChange} />);
    expect(screen.getByText("Kimpagu")).toBeInTheDocument();
    expect(screen.getByText("TST_KIMP")).toBeInTheDocument();
    expect(screen.queryByLabelText("Search the area")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(onChange).toHaveBeenCalledWith(null);
    expect(search).not.toHaveBeenCalled();
  });

  it("takes a code typed by hand and keeps the input after the parent sets the value", async () => {
    const search = vi.spyOn(api, "searchAreas");
    let chosen: AreaFound | null = null;
    const onChange = vi.fn((a: AreaFound | null) => {
      chosen = a;
    });
    const { rerender } = render(<AreaPicker value={null} onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "Type a code instead" }));
    const input = screen.getByLabelText("HCM boundary code");

    await userEvent.type(input, "TST_A");
    expect(onChange).toHaveBeenLastCalledWith({
      code: "TST_A",
      name: "TST_A",
      boundary_type: "",
      path: [],
      has_places: true,
    });

    rerender(<AreaPicker value={chosen} onChange={onChange} />);
    expect(screen.getByLabelText("HCM boundary code")).toHaveValue("TST_A");
    await userEvent.type(screen.getByLabelText("HCM boundary code"), "_V1");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ code: "TST_A_V1" }));

    await userEvent.clear(screen.getByLabelText("HCM boundary code"));
    expect(onChange).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(search).not.toHaveBeenCalled());
  });
});
