import { fireEvent, render, screen, within } from "@testing-library/react";
import FilterPanel from "./FilterPanel";
import { campaign } from "../../../tests/features/calendar-view/fixtures";

const campaigns = [
  campaign(),
  campaign({ id: "c2", disease: "malaria", organisation: "", source: "dhis2", countryKey: "chad" }),
  campaign({ id: "c3", disease: "malaria", organisation: "Org B" }),
];
const NONE = { diseases: [], organisations: [], sources: [] };

const show = (props = {}) => {
  const handlers = { setFilter: jest.fn(), onClearAll: jest.fn(), onCountry: jest.fn(), onClose: jest.fn() };
  render(<FilterPanel campaigns={campaigns} base={campaigns} filters={NONE} filtersOn={0} countries={null} sample={false} {...handlers} {...props} />);
  return handlers;
};

describe("FilterPanel", () => {
  it("offers only the diseases the page has, with how many campaigns each, keeping their names as written", () => {
    const { setFilter } = show();
    const group = screen.getByRole("group", { name: "SHCC_DISEASE" });
    const boxes = within(group).getAllByRole("checkbox");
    expect(boxes.map((b) => b.closest("label").textContent)).toEqual(["SHCC_ALL_DISEASES", "SHCC_DISEASE_POLIO_SHORT1", "SHCC_DISEASE_MALARIA_SHORT2"]);
    expect(within(group).getByRole("checkbox", { name: "SHCC_ALL_DISEASES" })).toBeChecked();
    fireEvent.click(within(group).getByRole("checkbox", { name: "SHCC_DISEASE_MALARIA_SHORT" }));
    expect(setFilter).toHaveBeenCalledWith("diseases", ["malaria"]);
  });

  it("turns a picked disease off, and All diseases clears them", () => {
    const { setFilter } = show({ filters: { ...NONE, diseases: ["malaria", "polio"] }, filtersOn: 2 });
    const group = screen.getByRole("group", { name: "SHCC_DISEASE" });
    expect(within(group).getByRole("checkbox", { name: "SHCC_DISEASE_MALARIA_SHORT" })).toBeChecked();
    fireEvent.click(within(group).getByRole("checkbox", { name: "SHCC_DISEASE_MALARIA_SHORT" }));
    expect(setFilter).toHaveBeenCalledWith("diseases", ["polio"]);
    fireEvent.click(within(group).getByRole("checkbox", { name: "SHCC_ALL_DISEASES" }));
    expect(setFilter).toHaveBeenCalledWith("diseases", []);
  });

  it("lists organisations with the unknown one last, and the platforms in use, each with its count", () => {
    const { setFilter } = show({ filters: { ...NONE, organisations: ["Org B"] } });
    const orgs = screen.getByRole("group", { name: "SHCC_FILTER_ORGANISATIONS" });
    expect(within(orgs).getAllByRole("checkbox").map((b) => b.closest("label").textContent)).toEqual(["Org A (1)", "Org B (1)", "SHCC_ORG_UNKNOWN (1)"]);
    expect(within(orgs).getByRole("checkbox", { name: "Org B (1)" })).toBeChecked();
    fireEvent.click(within(orgs).getByRole("checkbox", { name: "SHCC_ORG_UNKNOWN (1)" }));
    expect(setFilter).toHaveBeenCalledWith("organisations", ["Org B", ""]);
    const sources = screen.getByRole("group", { name: "SHCC_FILTER_SOURCES" });
    expect(within(sources).getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(within(sources).getAllByRole("checkbox")[0]);
    expect(setFilter).toHaveBeenCalledWith("sources", ["hcm"]);
  });

  it("clears all filters and closes on small screens", () => {
    const { onClearAll, onClose } = show({ filtersOn: 1 });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLEAR_ALL" }));
    expect(onClearAll).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close filter panel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("hides Clear all when no filter is on, and notes sample data", () => {
    show({ sample: true });
    expect(screen.queryByRole("button", { name: "SHCC_CLEAR_ALL" })).not.toBeInTheDocument();
    expect(screen.getByText("SHCC_SAMPLE_NOTE")).toBeInTheDocument();
  });

  it("picks a country on the all-countries page, with each country's count", () => {
    const { onCountry } = show({ countries: [{ key: "chad", name: "Chad" }, { key: "nigeria", name: "Nigeria" }] });
    const box = screen.getByRole("combobox", { name: "SHCC_FILTER_COUNTRY" });
    expect(within(box).getAllByRole("option").map((o) => o.textContent)).toEqual(["", "SHCC_ALL_COUNTRIES", "Chad (1)", "Nigeria (2)"]);
    fireEvent.change(box, { target: { value: "0" } });
    expect(onCountry).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "2" } });
    expect(onCountry).toHaveBeenCalledWith("nigeria");
  });
});
