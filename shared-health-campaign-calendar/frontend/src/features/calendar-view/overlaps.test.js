import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OverlapList from "./OverlapList";
import HoverCard from "./HoverCard";
import MonthView from "./views/MonthView";
import ItemCard from "./views/ItemCard";
import { mapOverlap, overlapsById, sharedDaysCount } from "./overlaps";
import { fetchAllOverlaps, useOverlaps } from "./useCalendarData";
import { calendarApi } from "../../services/calendarApi";
import { campaign, countryName, day } from "../../../tests/features/calendar-view/fixtures";

const side = (id, start, end, name = `Campaign ${id}`) => ({ id, campaignName: name, organisationName: "Org B", startDate: start, endDate: end });
const clash = (over = {}) => ({
  id: "k1",
  status: "OPEN",
  strength: "STRONG",
  matchScore: 88,
  campaigns: [side("c1", "2027-03-01", "2027-03-10"), side("c2", "2027-03-04", "2027-03-12")],
  ...over,
});

describe("overlaps", () => {
  it("counts the days two campaigns share, both ends included", () => {
    expect(mapOverlap(clash())).toMatchObject({ strong: true, days: 7, from: day("2027-03-04"), to: day("2027-03-10"), gap: 0 });
  });

  it("says how far apart they are when the dates do not meet, in either order", () => {
    const campaigns = [side("c1", "2027-03-18", "2027-03-22"), side("c2", "2027-03-01", "2027-03-10")];
    expect(mapOverlap(clash({ campaigns }))).toMatchObject({ days: 0, gap: 8, from: null });
    expect(mapOverlap(clash({ campaigns: [...campaigns].reverse() }))).toMatchObject({ days: 0, gap: 8 });
  });

  it("leaves out closed overlaps and incomplete ones", () => {
    expect(mapOverlap(clash({ status: "RESOLVED" }))).toBeNull();
    expect(mapOverlap(clash({ status: "ENDED" }))).toBeNull();
    expect(mapOverlap(clash({ campaigns: [side("c1", "2027-03-01", "2027-03-10")] }))).toBeNull();
    expect(mapOverlap(clash({ campaigns: [side("c1", null, null), side("c2", "2027-03-01", "2027-03-10")] }))).toBeNull();
    expect(mapOverlap(null)).toBeNull();
  });

  it("gives each campaign the other one, strongest first", () => {
    const byId = overlapsById([
      clash({ id: "weak", matchScore: 63, campaigns: [side("c1", "2027-03-01", "2027-03-10"), side("c3", "2027-03-12", "2027-03-13")] }),
      clash(),
    ]);
    expect(byId.get("c1").map((o) => o.other.id)).toEqual(["c2", "c3"]);
    expect(byId.get("c2").map((o) => o.other.id)).toEqual(["c1"]);
    expect(sharedDaysCount({ overlaps: byId.get("c1") })).toBe(1);
    expect(sharedDaysCount({})).toBe(0);
  });

  it("reads every page of the open overlaps", async () => {
    const search = jest
      .fn()
      .mockResolvedValueOnce({ Clashes: Array.from({ length: 200 }, () => clash()), totalCount: 201 })
      .mockResolvedValueOnce({ Clashes: [clash()], totalCount: 201 });
    expect((await fetchAllOverlaps(search)).get("c1")).toHaveLength(201);
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 200, statuses: expect.not.arrayContaining(["RESOLVED"]) }));
    expect((await fetchAllOverlaps(jest.fn().mockResolvedValue(undefined))).size).toBe(0);
  });

  it("has none when the service does not answer", async () => {
    const search = jest.spyOn(calendarApi, "searchOverlaps").mockRejectedValue(new Error("down"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useOverlaps(), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
    await waitFor(() => expect(client.getQueryState(["calendar-overlaps"]).status).toBe("error"));
    expect(result.current.size).toBe(0);
    search.mockRestore();
  });
});

describe("on the screen", () => {
  const byId = overlapsById([clash(), clash({ id: "k2", strength: "GOOD", matchScore: 65, status: "COMBINE_PROPOSED", campaigns: [side("c1", "2027-03-01", "2027-03-10"), side("c3", "2027-03-18", "2027-03-20")] })]);
  const c = campaign({ overlaps: byId.get("c1") });

  it("lists the other campaigns and opens one that is on the page", () => {
    const onOpen = jest.fn();
    render(<OverlapList overlaps={c.overlaps} canOpen={(id) => id === "c2"} onOpen={onOpen} />);
    const [first, second] = within(screen.getByRole("region", { name: "SHCC_OVERLAPS_TITLE" })).getAllByRole("listitem");
    expect(first).toHaveTextContent("Campaign c2");
    expect(first).toHaveTextContent("SHCC_OVERLAP_STRONG");
    expect(first).toHaveTextContent("SHCC_OVERLAP_DAYS_MANY");
    expect(second).toHaveTextContent("SHCC_OVERLAP_GAP_MANY");
    expect(second).toHaveTextContent("SHCC_OVERLAP_PROPOSED");
    expect(within(second).queryByRole("button")).not.toBeInTheDocument();
    fireEvent.click(within(first).getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith("c2");
  });

  it("shows nothing for a campaign without overlaps", () => {
    const { container } = render(<OverlapList overlaps={[]} canOpen={() => true} onOpen={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("marks the campaign in the month, on its card and in the hover card", () => {
    const today = day("2027-02-03");
    const { container, unmount } = render(
      <MonthView cursor={today} today={today} list={[c, campaign({ id: "plain" })]} countryName={countryName} onOpen={jest.fn()} onDay={jest.fn()} onWeek={jest.fn()} onTip={jest.fn()} offTip={jest.fn()} />
    );
    expect(container.querySelectorAll(".hcal-ov-mark")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /SHCC_OVERLAPS_WITH_ONE$/ })).toHaveLength(1);
    unmount();
    render(<ItemCard c={c} title="nOPV2" meta="" tone="confirmed" onOpen={jest.fn()} />);
    expect(screen.getByRole("button", { name: /SHCC_OVERLAPS_WITH_ONE$/ })).toBeInTheDocument();
    render(<HoverCard c={c} x={1} y={1} today={today} countryName={countryName} />);
    expect(screen.getByRole("tooltip")).toHaveTextContent("SHCC_OVERLAPS_WITH_ONE");
  });
});
