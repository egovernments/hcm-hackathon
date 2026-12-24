import { fireEvent, render, screen, within } from "@testing-library/react";
import FilterPanel from "./FilterPanel";
import { campaign } from "../../../tests/features/calendar-view/fixtures";

// DIGIT's MultiSelectDropdown as the tests' stand-in draws it, watched so a test can read its config.
// The state and district filter reads the area list: it has its own tests.
jest.mock("./PlaceFilter", () => ({ __esModule: true, default: () => null, usePlaceIds: jest.fn(() => ({ ids: null, loading: false, failed: false })) }));
jest.mock("@egovernments/digit-ui-components", () => {
  const digit = jest.requireActual("@egovernments/digit-ui-components");
  return { ...digit, MultiSelectDropdown: jest.fn(digit.MultiSelectDropdown) };
});
const { MultiSelectDropdown } = require("@egovernments/digit-ui-components");

const campaigns = [
  campaign(),
  campaign({ id: "c2", disease: "malaria", organisation: "", source: "dhis2", countryKey: "chad" }),
  campaign({ id: "c3", disease: "malaria", organisation: "Org B" }),
];
const NONE = { diseases: [], types: [], organisations: [], sources: [], regions: [], districts: [] };

// A disease chip is a toggle button (prototype "hcal-chk"): its name is the disease, then the count.
const chip = (group, name) => within(group).getByRole("button", { name: new RegExp(`^${name}`) });

const show = (props = {}) => {
  const handlers = { setFilter: jest.fn(), onClearAll: jest.fn(), onCountries: jest.fn(), onClose: jest.fn() };
  render(<FilterPanel campaigns={campaigns} base={campaigns} filters={NONE} filtersOn={0} countries={null} sample={false} {...handlers} {...props} />);
  return handlers;
};

describe("FilterPanel", () => {
  it("offers only the diseases the page has, with how many campaigns each, keeping their names as written", () => {
    const { setFilter } = show();
    const group = screen.getByRole("group", { name: "SHCC_DISEASE" });
    const chips = within(group).getAllByRole("button");
    // "Polio - 1 campaign", "Malaria - 2 campaigns", as the prototype's chips.
    expect(chips.map((b) => b.textContent)).toEqual([
      "SHCC_ALL_DISEASES",
      "SHCC_DISEASE_POLIO_SHORT - SHCC_N_CAMPAIGNS_ONE",
      "SHCC_DISEASE_MALARIA_SHORT - SHCC_N_CAMPAIGNS_MANY",
    ]);
    expect(chip(group, "SHCC_ALL_DISEASES")).toHaveAttribute("aria-pressed", "true");
    // Every disease is shown, so every box is ticked; unticking one leaves the others.
    expect(chip(group, "SHCC_DISEASE_MALARIA_SHORT")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(chip(group, "SHCC_DISEASE_MALARIA_SHORT"));
    expect(setFilter).toHaveBeenCalledWith("diseases", ["polio"]);
  });

  it("empties the boxes when All diseases is unticked, to pick one", () => {
    const { setFilter } = show();
    const group = screen.getByRole("group", { name: "SHCC_DISEASE" });
    fireEvent.click(chip(group, "SHCC_ALL_DISEASES"));
    expect(setFilter).toHaveBeenLastCalledWith("diseases", []);
    within(group).getAllByRole("button").forEach((b) => expect(b).toHaveAttribute("aria-pressed", "false"));
    fireEvent.click(chip(group, "SHCC_DISEASE_MALARIA_SHORT"));
    expect(setFilter).toHaveBeenCalledWith("diseases", ["malaria"]);
  });

  it("is All diseases again once every disease is picked", () => {
    const { setFilter } = show({ filters: { ...NONE, diseases: ["malaria"] }, filtersOn: 1 });
    fireEvent.click(chip(screen.getByRole("group", { name: "SHCC_DISEASE" }), "SHCC_DISEASE_POLIO_SHORT"));
    expect(setFilter).toHaveBeenCalledWith("diseases", []);
  });

  it("clears the countries picked too with Clear all", () => {
    const countries = [{ key: "chad", name: "Chad" }, { key: "nigeria", name: "Nigeria" }];
    const { onClearAll, onCountries } = show({ countries, picked: ["nigeria"] });
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLEAR_ALL" }));
    expect(onClearAll).toHaveBeenCalled();
    expect(onCountries).toHaveBeenCalledWith([]);
  });

  it("turns a picked disease off, and All diseases ticks them all", () => {
    const { setFilter } = show({ filters: { ...NONE, diseases: ["malaria", "polio"] }, filtersOn: 2 });
    const group = screen.getByRole("group", { name: "SHCC_DISEASE" });
    expect(chip(group, "SHCC_DISEASE_MALARIA_SHORT")).toHaveAttribute("aria-pressed", "true");
    expect(chip(group, "SHCC_ALL_DISEASES")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(chip(group, "SHCC_DISEASE_MALARIA_SHORT"));
    expect(setFilter).toHaveBeenCalledWith("diseases", ["polio"]);
    fireEvent.click(chip(group, "SHCC_ALL_DISEASES"));
    expect(setFilter).toHaveBeenCalledWith("diseases", []);
  });

  it("lists HCM Console campaigns with no organisation as DIGIT HCM, apart from the unknown ones", () => {
    const { setFilter } = show({ campaigns: [...campaigns, campaign({ id: "c4", organisation: "", source: "hcm" })] });
    const orgs = screen.getByRole("group", { name: "SHCC_FILTER_ORGANISATIONS" });
    expect(within(orgs).getAllByRole("checkbox").map((b) => b.closest("label").textContent)).toEqual([
      "Org A",
      "Org B",
      "SHCC_ORG_DIGIT_HCM",
      "SHCC_ORG_UNKNOWN",
    ]);
    fireEvent.click(within(orgs).getByRole("checkbox", { name: "SHCC_ORG_DIGIT_HCM" }));
    expect(setFilter).toHaveBeenCalledWith("organisations", ["@digit-hcm"]);
  });

  it("lists organisations with the unknown one last, and the platforms in use", () => {
    const { setFilter } = show({ filters: { ...NONE, organisations: ["Org B"] } });
    const orgs = screen.getByRole("group", { name: "SHCC_FILTER_ORGANISATIONS" });
    expect(within(orgs).getAllByRole("checkbox").map((b) => b.closest("label").textContent)).toEqual(["Org A", "Org B", "SHCC_ORG_UNKNOWN"]);
    expect(within(orgs).getByRole("checkbox", { name: "Org B" })).toBeChecked();
    fireEvent.click(within(orgs).getByRole("checkbox", { name: "SHCC_ORG_UNKNOWN" }));
    expect(setFilter).toHaveBeenCalledWith("organisations", ["Org B", ""]);
    const sources = screen.getByRole("group", { name: "SHCC_FILTER_SOURCES" });
    expect(within(sources).getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(within(sources).getAllByRole("checkbox")[0]);
    expect(setFilter).toHaveBeenCalledWith("sources", ["hcm"]);
  });

  it("heads the panel with Filter, clears all filters, and closes on small screens", () => {
    const { onClearAll, onClose } = show({ filtersOn: 1 });
    expect(screen.getByRole("heading", { level: 2, name: /^SHCC_FILTER/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "SHCC_CLEAR_ALL" })).toHaveAttribute("data-variation", "link");
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLEAR_ALL" }));
    expect(onClearAll).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_CLOSE_FILTERS" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps a filter's chip row only while something is picked, so no empty row sits under the field", () => {
    const typeConfig = () => MultiSelectDropdown.mock.calls.filter(([p]) => p.name === "hcal-filter-type").at(-1)[0].config;
    show();
    expect(typeConfig()).toEqual(expect.objectContaining({ isDropdownWithChip: false }));
    show({ filters: { ...NONE, types: ["nOPV2"] }, filtersOn: 1 });
    expect(typeConfig()).toEqual(expect.objectContaining({ isDropdownWithChip: true, numberOfChips: 3 }));
  });

  it("hides Clear all when no filter is on, and notes sample data", () => {
    show({ sample: true });
    expect(screen.queryByRole("button", { name: "SHCC_CLEAR_ALL" })).not.toBeInTheDocument();
    expect(screen.getByText("SHCC_SAMPLE_NOTE")).toBeInTheDocument();
  });

  it("picks countries with the country filter, which shows the page's countries as picked", () => {
    const countries = [{ key: "chad", name: "Chad" }, { key: "nigeria", name: "Nigeria" }];
    const { onCountries } = show({ countries, picked: ["nigeria"] });
    const box = screen.getByRole("group", { name: "SHCC_FILTER_COUNTRY" });
    expect(within(box).getAllByRole("checkbox").map((b) => b.closest("label").textContent)).toEqual(["Chad", "Nigeria"]);
    expect(within(box).getByRole("checkbox", { name: "Nigeria" })).toBeChecked();
    fireEvent.click(within(box).getByRole("checkbox", { name: "Chad" }));
    expect(onCountries).toHaveBeenCalledWith(["nigeria", "chad"]);
  });

  it("leaves the country filter out until the countries are known", () => {
    show({ countries: [] });
    expect(screen.queryByRole("group", { name: "SHCC_FILTER_COUNTRY" })).not.toBeInTheDocument();
  });

  it("offers the campaign types of the diseases picked, and drops types that no longer belong", () => {
    const typed = [
      campaign({ id: "t1", disease: "polio", intervention: "nOPV2" }),
      campaign({ id: "t2", disease: "malaria", intervention: "SMC" }),
    ];
    const { setFilter } = show({ campaigns: typed, base: typed, filters: { ...NONE, types: ["SMC", "nOPV2"] }, filtersOn: 2 });
    const types = screen.getByRole("group", { name: "SHCC_FILTER_TYPES" });
    expect(within(types).getAllByRole("checkbox").map((b) => b.closest("label").textContent)).toEqual(["nOPV2", "SMC"]);
    fireEvent.click(within(types).getByRole("checkbox", { name: "SMC" }));
    expect(setFilter).toHaveBeenCalledWith("types", ["nOPV2"]);
    fireEvent.click(chip(screen.getByRole("group", { name: "SHCC_DISEASE" }), "SHCC_DISEASE_MALARIA_SHORT")); // leaves polio
    expect(setFilter).toHaveBeenCalledWith("diseases", ["polio"]);
    expect(setFilter).toHaveBeenCalledWith("types", ["nOPV2"]);
  });
});
