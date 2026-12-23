import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { calendarApi } from "../../services/calendarApi";
import PlaceFilter, { placesPicked, usePlaceIds } from "./PlaceFilter";

const area = (key) => ({ key, name: key.split("/").pop() });
const NONE = { regions: [], districts: [] };
const inClient = (node) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>;
/** The panel's dropdown, as one button per option. */
const Filter = ({ label, options, value, onChange }) => (
  <fieldset aria-label={label}>
    {options.map((o) => (
      <button key={o.code} type="button" onClick={() => onChange([...value, o.code])}>
        {o.name}
      </button>
    ))}
  </fieldset>
);

beforeEach(() => {
  jest.spyOn(calendarApi, "listAreas").mockImplementation(async (key) => ({ Areas: { nigeria: [area("nigeria/kano"), area("nigeria/lagos")], "nigeria/kano": [area("nigeria/kano/dala")] }[key] || [] }));
});
afterEach(() => jest.restoreAllMocks());

describe("PlaceFilter", () => {
  it("lists the country's states, and the districts of the states picked", async () => {
    const setFilter = jest.fn();
    const { rerender } = render(inClient(<PlaceFilter country="nigeria" filters={NONE} setFilter={setFilter} Filter={Filter} />));
    fireEvent.click(await screen.findByRole("button", { name: "kano" }));
    expect(setFilter).toHaveBeenCalledWith("regions", ["nigeria/kano"]);
    expect(screen.queryByRole("group", { name: "SHCC_FILTER_DISTRICT" })).not.toBeInTheDocument();
    rerender(inClient(<PlaceFilter country="nigeria" filters={{ regions: ["nigeria/kano"], districts: [] }} setFilter={setFilter} Filter={Filter} />));
    fireEvent.click(await screen.findByRole("button", { name: "dala" }));
    expect(setFilter).toHaveBeenCalledWith("districts", ["nigeria/kano/dala"]);
  });

  it("shows nothing for a country without an area list", async () => {
    const { container } = render(inClient(<PlaceFilter country="kenya" filters={NONE} setFilter={jest.fn()} Filter={Filter} />));
    await waitFor(() => expect(calendarApi.listAreas).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});

describe("the places picked", () => {
  it("counts a state only when none of its districts is picked", () => {
    expect(placesPicked({ regions: ["nigeria/kano", "nigeria/lagos"], districts: ["nigeria/kano/dala"] })).toEqual(["nigeria/kano/dala", "nigeria/lagos"]);
  });

  it("gives the campaigns of those places, state-wide ones included", async () => {
    const search = jest.spyOn(calendarApi, "searchCampaigns").mockResolvedValue({ Campaigns: [{ id: "c1", startDate: 1800576000000, endDate: 1800576000000 }], totalCount: 1 });
    const Shown = () => {
      const { ids, loading } = usePlaceIds({ regions: ["nigeria/kano"], districts: ["nigeria/kano/dala"] });
      return loading ? null : <p>{[...ids].join(",")}</p>;
    };
    render(inClient(<Shown />));
    expect(await screen.findByText("c1")).toBeInTheDocument();
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ area: "nigeria/kano/dala", areaAndAbove: true }));
  });
});
