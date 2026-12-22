import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { isoOf, toDay, todayDay } from "../../../src/features/calendar-view/dates";
import { areasOf, mapCalendarCampaign, mapCalendarCampaigns } from "../../../src/features/calendar-view/mapCalendarCampaign";
import { SAMPLE_ORGANISATIONS, sampleCampaigns } from "../../../src/features/calendar-view/sampleData";
import { countryResolver, loadWorld, nameKey } from "../../../src/features/calendar-view/countries";
import { calendarApi } from "../../../src/services/calendarApi";

const apiCampaign = {
  id: "uuid-1",
  sourceSystem: "HCM",
  campaignNumber: "CMP-1",
  campaignName: "Bednet campaign",
  projectType: "LLIN_MZ",
  campaignType: "BEDNET",
  campaignTypeName: "Bednet (LLIN) distribution",
  organisationName: "Org A",
  stage: "PLANNED",
  country: "mozambique",
  status: "PLANNED",
  startDate: new Date(2027, 1, 1).getTime(),
  endDate: new Date(2027, 1, 14).getTime(),
  boundaryCount: 3,
  planUrl: "https://plan.example.org/1",
};

describe("mapCalendarCampaign", () => {
  it("maps a search result to the view's campaign", () => {
    const c = mapCalendarCampaign(apiCampaign);
    expect(c).toMatchObject({
      id: "uuid-1",
      code: "CMP-1",
      name: "Bednet campaign",
      countryKey: "mozambique",
      disease: "malaria",
      intervention: "Bednet (LLIN) distribution",
      organisation: "Org A",
      source: "hcm",
      stage: "planned",
      areas: [],
      areaCount: 3,
      campaignNumber: "CMP-1",
      planUrl: "https://plan.example.org/1",
    });
    expect(c.rounds.map((r) => [isoOf(r.s), isoOf(r.e)])).toEqual([["2027-02-01", "2027-02-14"]]);
  });

  it("fills gaps with sensible values", () => {
    const c = mapCalendarCampaign({ id: "x", startDate: "2027-01-01", endDate: "2027-01-02", stage: "ONGOING", sourceSystem: "DHIS2", externalId: "E1", projectType: "Polio" });
    expect(c).toMatchObject({ code: "E1", name: "x", countryKey: "", intervention: "Polio", organisation: "", source: "dhis2", stage: "confirmed", areaCount: null, campaignNumber: null, planUrl: null });
    expect(mapCalendarCampaign({ id: "y", campaignNumber: "N", startDate: "2027-01-01", endDate: "2027-01-01" }).name).toBe("N");
  });

  it.each([
    ["NTD_LF", "ntd"],
    ["VITAMIN_A", "vita"],
    ["MEASLES_RUBELLA", "measles"],
    ["SMC", "malaria"],
    ["IRS", "malaria"],
    ["POLIO", "polio"],
    ["DEWORMING", "ntd"],
    ["CHOLERA", "other"],
  ])("reads the disease from the service's campaign type code %s", (campaignType, disease) => {
    const c = mapCalendarCampaign({ ...apiCampaign, campaignType, campaignTypeName: null, projectType: null, campaignName: "Round 1" });
    expect(c.disease).toBe(disease);
  });

  it("drops cancelled campaigns and campaigns without valid dates", () => {
    expect(mapCalendarCampaign({ ...apiCampaign, status: "CANCELLED" })).toBeNull();
    expect(mapCalendarCampaign({ ...apiCampaign, startDate: null })).toBeNull();
    expect(mapCalendarCampaign({ ...apiCampaign, startDate: apiCampaign.endDate, endDate: apiCampaign.startDate })).toBeNull();
    expect(mapCalendarCampaign(null)).toBeNull();
    expect(mapCalendarCampaigns([apiCampaign, { ...apiCampaign, status: "CANCELLED" }])).toHaveLength(1);
    expect(mapCalendarCampaigns()).toEqual([]);
  });

  it("reads areas from the details, else boundary codes", () => {
    expect(areasOf({ areas: ["Nampula", ""], Boundaries: [{ code: "MZ_N" }] })).toEqual(["Nampula"]);
    expect(areasOf({ Boundaries: [{ code: "MZ_N" }, {}] })).toEqual(["MZ_N"]);
    expect(areasOf(undefined)).toEqual([]);
  });
});

describe("sample data", () => {
  it("uses made-up organisations only", () => {
    sampleCampaigns().forEach((c) => {
      expect(SAMPLE_ORGANISATIONS).toContain(c.organisation);
      expect(c.sample).toBe(true);
    });
  });

  it("moves its dates so they sit around today", () => {
    const today = toDay("2028-06-01");
    const campaigns = sampleCampaigns(today);
    const running = campaigns.filter((c) => c.rounds.some((r) => r.s <= today && today <= r.e));
    expect(running.length).toBeGreaterThan(0);
    expect(sampleCampaigns(todayDay()).length).toBe(campaigns.length);
  });

  it("keeps what non-digital teams reported, on the same dates", () => {
    const c = sampleCampaigns(toDay("2026-12-22")).find((x) => x.code === "TCD-2026-MR");
    expect(c.source).toBe("paper");
    expect(isoOf(c.reported[0].s)).toBe("2026-12-14");
  });
});

describe("countries", () => {
  const square = (iso, name, x, y) => ({
    type: "Feature",
    properties: { iso, name },
    // Clockwise, as d3-geo expects (an anticlockwise ring is the rest of the globe).
    geometry: { type: "Polygon", coordinates: [[[x, y], [x, y + 2], [x + 2, y + 2], [x + 2, y], [x, y]]] },
  });
  const resolve = countryResolver([square("NGA", "Nigeria", 6, 8), square("COD", "Dem. Rep. Congo", 22, -4), square("CIV", "Côte d'Ivoire", -6, 6)]);

  it("normalises names like the calendar service", () => {
    expect(nameKey("  Côte d'Ivoire ")).toBe("cote d ivoire");
    expect(nameKey(null)).toBe("");
  });

  it("finds a country by alpha-3 code, service key or other common name", () => {
    expect(resolve("NGA")).toMatchObject({ key: "NGA", code: "NGA", name: "Nigeria" });
    expect(resolve("nigeria")).toMatchObject({ code: "NGA" });
    expect(resolve("democratic republic of the congo")).toMatchObject({ code: "COD", name: "Dem. Rep. Congo" });
    expect(resolve("cote d ivoire").code).toBe("CIV");
    const nga = resolve("NGA");
    expect(nga.lng).toBeCloseTo(7);
    expect(nga.lat).toBeCloseTo(9);
  });

  it("keeps countries that are not on the map, with a readable name", () => {
    expect(resolve("south atlantis")).toEqual({ key: "south atlantis", code: null, name: "South Atlantis", lat: null, lng: null });
    expect(resolve("").name).toBe("");
    expect(countryResolver()("NGA").code).toBeNull();
  });

  it("loads the world outline once, and again after a failure", async () => {
    const fetchJson = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ features: [square("NGA", "Nigeria", 0, 0)] });
    await expect(loadWorld(fetchJson)).rejects.toThrow("offline");
    await expect(loadWorld(fetchJson)).resolves.toHaveLength(1);
    await loadWorld(fetchJson);
    expect(fetchJson).toHaveBeenCalledTimes(2);
    expect(fetchJson.mock.calls[0][0]).toBe("/world-110m.json");
  });
});

describe("loading campaigns", () => {
  const { fetchAllCampaigns, isSampleMode, useCampaigns, useCampaignAreas } = require("../../../src/features/calendar-view/useCalendarData");
  const wrapper = ({ children }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
  );
  afterEach(() => jest.restoreAllMocks());

  it("reads every page of the search", async () => {
    const page = (n) => Array.from({ length: n }, (_, i) => ({ ...apiCampaign, id: `c${i}` }));
    const search = jest
      .fn()
      .mockResolvedValueOnce({ Campaigns: page(200), totalCount: 450 })
      .mockResolvedValueOnce({ Campaigns: page(200), totalCount: 450 })
      .mockResolvedValueOnce({ Campaigns: page(50), totalCount: 450 });
    await expect(fetchAllCampaigns(search)).resolves.toHaveLength(450);
    // The service allows at most 200 a page.
    expect(search.mock.calls.map(([c]) => c)).toEqual([
      { limit: 200, offset: 0 },
      { limit: 200, offset: 200 },
      { limit: 200, offset: 400 },
    ]);
  });

  it("stops when the total is reached or the answer is empty", async () => {
    const full = Array.from({ length: 200 }, (_, i) => ({ ...apiCampaign, id: `c${i}` }));
    const search = jest.fn().mockResolvedValue({ Campaigns: full, totalCount: 200 });
    await fetchAllCampaigns(search);
    expect(search).toHaveBeenCalledTimes(1);
    await expect(fetchAllCampaigns(jest.fn().mockResolvedValue(undefined))).resolves.toEqual([]);
  });

  it("uses the service unless sample data is asked for", () => {
    expect(isSampleMode()).toBe(false);
    window.globalConfigs = { getConfig: (key) => (key === "CALENDAR_DATA_SOURCE" ? "Sample" : undefined) };
    expect(isSampleMode()).toBe(true);
  });

  it("loads campaigns from the service", async () => {
    jest.spyOn(calendarApi, "searchCampaigns").mockResolvedValue({ Campaigns: [apiCampaign], totalCount: 1 });
    const { result } = renderHook(() => useCampaigns(), { wrapper });
    await waitFor(() => expect(result.current.campaigns).toHaveLength(1));
    expect(result.current.sample).toBe(false);
  });

  it("loads the sample set in sample mode, without calling the service", async () => {
    window.globalConfigs = { getConfig: (key) => (key === "CALENDAR_DATA_SOURCE" ? "sample" : undefined) };
    const search = jest.spyOn(calendarApi, "searchCampaigns");
    const { result } = renderHook(() => useCampaigns(), { wrapper });
    await waitFor(() => expect(result.current.campaigns.length).toBeGreaterThan(10));
    expect(result.current.sample).toBe(true);
    expect(search).not.toHaveBeenCalled();
  });

  it("loads a campaign's areas from its details, but not for sample campaigns", async () => {
    const get = jest.spyOn(calendarApi, "getCampaign").mockResolvedValue({ areas: ["Nampula"] });
    const { result, rerender } = renderHook(({ c }) => useCampaignAreas(c), { wrapper, initialProps: { c: { id: "uuid-1" } } });
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.areas).toEqual(["Nampula"]));
    expect(get).toHaveBeenCalledWith("uuid-1");

    rerender({ c: { id: "s", sample: true, areas: ["Kano"] } });
    expect(result.current).toEqual({ areas: ["Kano"], isLoading: false, isError: false });
    rerender({ c: { id: "s2", sample: true } });
    expect(result.current.areas).toEqual([]);
    rerender({ c: null });
    expect(result.current).toEqual({ areas: [], isLoading: false, isError: false });
    await act(async () => {});
  });
});
