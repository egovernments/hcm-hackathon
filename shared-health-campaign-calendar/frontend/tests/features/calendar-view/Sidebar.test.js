import { fireEvent, render, screen, within } from "@testing-library/react";
import Sidebar, { MiniMonth } from "../../../src/features/calendar-view/Sidebar";
import { campaign, day } from "./fixtures";

const NO_FILTERS = { organisations: [], sources: [], countries: [] };
const campaigns = [
  campaign({ id: "a", organisation: "Org B", source: "hcm", countryKey: "nigeria" }),
  campaign({ id: "b", organisation: "Org A", source: "dhis2", countryKey: "nigeria" }),
  campaign({ id: "c", organisation: "", source: "paper", countryKey: "" }),
];
const countries = [
  { key: "nigeria", name: "Nigeria" },
  { key: "", name: "SHCC_COUNTRY_NOT_GIVEN" },
];

const renderSidebar = (props = {}) => {
  const setFilter = jest.fn();
  const onPickDay = jest.fn();
  render(
    <Sidebar
      campaigns={campaigns}
      filters={NO_FILTERS}
      setFilter={setFilter}
      countries={countries}
      cursor={day("2027-02-03")}
      today={day("2027-02-03")}
      list={campaigns}
      onPickDay={onPickDay}
      sample={false}
      {...props}
    />
  );
  return { setFilter, onPickDay };
};

describe("Sidebar filters", () => {
  it("lists organisations by name with the unnamed one last, with counts", () => {
    renderSidebar();
    const labels = screen.getAllByRole("checkbox").map((box) => box.closest("label").textContent);
    expect(labels.slice(0, 3)).toEqual(["OAOrg A1", "OBOrg B1", "?SHCC_ORG_UNKNOWN1"]);
  });

  it("only offers the sources the campaigns use", () => {
    renderSidebar();
    expect(screen.getByLabelText(/SHCC_SOURCE_NAME_DHIS2/)).toBeInTheDocument();
    expect(screen.getByLabelText(/SHCC_SOURCE_NAME_PAPER/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/SHCC_SOURCE_NAME_REVEAL/)).not.toBeInTheDocument();
  });

  it("adds an organisation", () => {
    const { setFilter } = renderSidebar();
    fireEvent.click(screen.getByLabelText(/Org A/));
    expect(setFilter).toHaveBeenLastCalledWith("organisations", ["Org A"]);
  });

  it("removes a source that is already chosen and keeps the others", () => {
    const { setFilter } = renderSidebar({ filters: { ...NO_FILTERS, sources: ["hcm", "paper"] } });
    expect(screen.getByLabelText(/SHCC_SOURCE_NAME_PAPER/)).toBeChecked();
    fireEvent.click(screen.getByLabelText(/SHCC_SOURCE_NAME_PAPER/));
    expect(setFilter).toHaveBeenLastCalledWith("sources", ["hcm"]);
  });

  it("clears a section that has a choice", () => {
    const { setFilter } = renderSidebar({ filters: { organisations: ["Org A"], sources: ["hcm"], countries: ["nigeria"] } });
    const clears = screen.getAllByText("SHCC_CLEAR");
    expect(clears).toHaveLength(3);
    clears.forEach((button) => fireEvent.click(button));
    expect(setFilter.mock.calls).toEqual([
      ["organisations", []],
      ["sources", []],
      ["countries", []],
    ]);
  });

  it("offers real countries only: no choice for campaigns without one", () => {
    const { setFilter } = renderSidebar();
    const select = screen.getByLabelText("SHCC_FILTER_COUNTRY");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["SHCC_ALL_COUNTRIES", "Nigeria (2)"]);
    fireEvent.change(select, { target: { value: "nigeria" } });
    expect(setFilter).toHaveBeenLastCalledWith("countries", ["nigeria"]);
    fireEvent.change(select, { target: { value: "" } });
    expect(setFilter).toHaveBeenLastCalledWith("countries", []);
  });

  it("says when the campaigns are samples", () => {
    renderSidebar({ sample: true });
    expect(screen.getByText("SHCC_SAMPLE_NOTE")).toBeInTheDocument();
  });
});

describe("MiniMonth", () => {
  const list = [campaign({ rounds: [{ s: day("2027-02-10"), e: day("2027-02-11") }] })];

  it("shows the cursor's month, marks days with campaigns, today and the chosen day", () => {
    render(<MiniMonth cursor={day("2027-02-03")} today={day("2027-02-01")} list={list} onPick={jest.fn()} />);
    expect(screen.getByText("February 2027")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "10 February 2027, SHCC_HAS_CAMPAIGNS" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "12 February 2027" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "3 February 2027" })).toHaveAttribute("aria-current", "date");
    expect(screen.getByRole("button", { name: "1 February 2027" })).toHaveClass("is-today");
  });

  it("moves between months without moving the calendar, and picks a day", () => {
    const onPick = jest.fn();
    render(<MiniMonth cursor={day("2027-02-03")} today={day("2027-02-01")} list={list} onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "SHCC_NEXT_MONTH" }));
    expect(screen.getByText("March 2027")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SHCC_PREVIOUS_MONTH" }));
    fireEvent.click(screen.getByRole("button", { name: "SHCC_PREVIOUS_MONTH" }));
    expect(screen.getByText("January 2027")).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "15 January 2027" }));
    expect(onPick).toHaveBeenCalledWith(day("2027-01-15"));
  });
});
