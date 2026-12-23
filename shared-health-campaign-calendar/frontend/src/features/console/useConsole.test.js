import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { calendarApi } from "../../services/calendarApi";
import { setToken } from "./session";
import {
  fetchMine,
  useAreaCountries,
  useCampaignTypes,
  useConsoleText,
  useHistories,
  useMe,
  useMyCampaigns,
} from "./useConsole";
import { raw } from "../../../tests/features/console/helpers";

jest.mock("../../services/calendarApi", () => ({
  calendarApi: {
    getMe: jest.fn(),
    searchCampaigns: jest.fn(),
    getCampaignTypes: jest.fn(),
    listAreas: jest.fn(),
    getCampaignHistory: jest.fn(),
  },
}));

const wrapper = ({ children }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);

describe("console data", () => {
  beforeEach(() => jest.clearAllMocks());

  it("picks the one or many message", () => {
    const { result } = renderHook(() => useConsoleText());
    expect(result.current.n(1, "SHCC_CS_N_CAMPAIGNS")).toBe("SHCC_CS_N_CAMPAIGNS_ONE");
    expect(result.current.n(3, "SHCC_CS_N_CAMPAIGNS")).toBe("SHCC_CS_N_CAMPAIGNS_MANY");
  });

  it("asks who is signed in only with a token", async () => {
    const { result } = renderHook(() => useMe(), { wrapper });
    expect(result.current.fetchStatus).toBe("idle");
    expect(calendarApi.getMe).not.toHaveBeenCalled();
  });

  it("reads the signed-in partner", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({ User: { name: "Amina" } });
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ name: "Amina" }));
    expect(calendarApi.getMe).toHaveBeenCalledWith("tok");
  });

  it("gives null when the service sends no user", async () => {
    setToken("tok");
    calendarApi.getMe.mockResolvedValue({});
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it("reads every page of the partner's campaigns", async () => {
    const page = Array.from({ length: 200 }, (_, i) => raw({ id: `p${i}` }));
    calendarApi.searchCampaigns.mockResolvedValueOnce({ Campaigns: page, totalCount: 201 }).mockResolvedValueOnce({ Campaigns: [raw({ id: "last" })], totalCount: 201 });
    const out = await fetchMine("tok");
    expect(out).toHaveLength(201);
    expect(calendarApi.searchCampaigns).toHaveBeenNthCalledWith(1, { mine: true, limit: 200, offset: 0 }, "tok");
    expect(calendarApi.searchCampaigns).toHaveBeenNthCalledWith(2, { mine: true, limit: 200, offset: 200 }, "tok");
  });

  it("stops when the service gives nothing", async () => {
    calendarApi.searchCampaigns.mockResolvedValue({});
    await expect(fetchMine("tok")).resolves.toEqual([]);
    expect(calendarApi.searchCampaigns).toHaveBeenCalledTimes(1);
  });

  it("gives an empty list until the campaigns arrive", async () => {
    setToken("tok");
    calendarApi.searchCampaigns.mockResolvedValue({ Campaigns: [raw()], totalCount: 1 });
    const { result } = renderHook(() => useMyCampaigns(), { wrapper });
    expect(result.current.mine).toEqual([]);
    await waitFor(() => expect(result.current.mine).toHaveLength(1));
  });

  it("reads the campaign types and the countries of the area list", async () => {
    calendarApi.getCampaignTypes.mockResolvedValue({ CampaignTypes: [{ code: "POLIO" }] });
    calendarApi.listAreas.mockResolvedValue({});
    const types = renderHook(() => useCampaignTypes(), { wrapper });
    const areas = renderHook(() => useAreaCountries(), { wrapper });
    await waitFor(() => expect(types.result.current.data).toEqual([{ code: "POLIO" }]));
    await waitFor(() => expect(areas.result.current.data).toEqual([]));
  });

  it("gives an empty list when the service sends no types", async () => {
    calendarApi.getCampaignTypes.mockResolvedValue(null);
    const types = renderHook(() => useCampaignTypes(), { wrapper });
    await waitFor(() => expect(types.result.current.data).toEqual([]));
  });

  it("merges the campaigns' histories, newest first", async () => {
    calendarApi.getCampaignHistory.mockImplementation((id) =>
      Promise.resolve(id === "a" ? { History: [{ time: 1 }, { time: 5 }] } : id === "b" ? { History: [{ time: 3 }, {}] } : {})
    );
    const campaigns = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const { result } = renderHook(() => useHistories(campaigns, 3), { wrapper });
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.items.map((h) => [h.time, h.campaign.id])).toEqual([
      [5, "a"],
      [3, "b"],
      [1, "a"],
    ]);
    expect(calendarApi.getCampaignHistory).toHaveBeenCalledWith("a", 3);
  });
});
