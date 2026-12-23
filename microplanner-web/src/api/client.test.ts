import { afterEach, describe, expect, it, vi } from "vitest";
import { allPages, api, ApiError } from "./client";

function answer(status: number, body: unknown) {
  return vi.fn().mockResolvedValue(new Response(body === null ? null : JSON.stringify(body), { status }));
}

afterEach(() => vi.unstubAllGlobals());

describe("the API client", () => {
  it("sends the user id and reads the JSON answer", async () => {
    const fetch = answer(200, [{ id: "mp_1" }]);
    vi.stubGlobal("fetch", fetch);
    await expect(api.microplans()).resolves.toEqual([{ id: "mp_1" }]);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/microplans");
    expect((init.headers as Record<string, string>)["X-User-Id"]).toBe("u_demo");
  });

  it("sends JSON bodies with their content type", async () => {
    const fetch = answer(200, { id: "iss_1" });
    vi.stubGlobal("fetch", fetch);
    await api.decideIssue("mp_1", "iss_1", "edited", { note: "", edit: { value: 1000 } });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/microplans/mp_1/issues/iss_1/decision");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      decision: "edited",
      note: null,
      edit: { value: 1000 },
      ask_team: false,
    });
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("asks the field team, and takes an item off its list", async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await api.askTeam("mp_1", ["iss_1", "iss_2"]);
    await api.teamIsDone("mp_1", "iss_1");
    const calls = fetch.mock.calls as [string, RequestInit][];
    expect(calls.map(([url, init]) => [init.method, url])).toEqual([
      ["POST", "/api/microplans/mp_1/issues/ask-team"],
      ["DELETE", "/api/microplans/mp_1/issues/iss_1/ask-team"],
    ]);
    expect(JSON.parse(calls[0]?.[1].body as string)).toEqual({ issue_ids: ["iss_1", "iss_2"] });
  });

  it("tries figures, applies them with a reason, and previews changes by hand (L9)", async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const changes = [{ key: "net_cost", location_id: null, value: 1500 }];
    await api.tryRates("mp_1", changes);
    await api.applyRates("mp_1", changes, "New supplier price");
    await api.previewNumber("mp_1", "loc_s", "transport_mode", { value: "tricycle", reason: "preview" });
    await api.previewMove("mp_1", "loc_v", "loc_s2", "preview");
    await api.vehicleOptions("mp_1", "loc_s");
    await api.masterData("md_1");
    const calls = fetch.mock.calls as [string, RequestInit][];
    expect(calls.map(([url, init]) => [init.method, url])).toEqual([
      ["POST", "/api/microplans/mp_1/try"],
      ["POST", "/api/microplans/mp_1/rates/apply"],
      ["POST", "/api/microplans/mp_1/plan/locations/loc_s/values/transport_mode/preview"],
      ["POST", "/api/microplans/mp_1/plan/locations/loc_v/preview"],
      ["GET", "/api/microplans/mp_1/plan/locations/loc_s/vehicles"],
      ["GET", "/api/master-data/md_1"],
    ]);
    expect(JSON.parse(calls[0]?.[1].body as string)).toEqual({ changes });
    expect(JSON.parse(calls[1]?.[1].body as string)).toEqual({ changes, reason: "New supplier price" });
    expect(JSON.parse(calls[3]?.[1].body as string)).toEqual({ served_by_id: "loc_s2", reason: "preview" });
  });

  it("puts query values in the address, encoded", async () => {
    const fetch = answer(204, null);
    vi.stubGlobal("fetch", fetch);
    await api.removePlace("mp_1", "loc_9", "Counted twice & merged");
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/microplans/mp_1/plan/locations/loc_9?reason=Counted+twice+%26+merged");
  });

  it("turns the server's message into an ApiError", async () => {
    vi.stubGlobal("fetch", answer(409, { detail: "the plan is built; reopen it to build it again" }));
    const error = await api.buildPlan("mp_1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: "the plan is built; reopen it to build it again" });
  });

  it("lists validation errors by field", async () => {
    vi.stubGlobal("fetch", answer(422, { detail: [{ loc: ["body", "reason"], msg: "Field required" }] }));
    await expect(api.reopenReview("mp_1", "")).rejects.toThrow("reason: Field required");
  });

  it("says so when the API cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api.microplans()).rejects.toThrow("Cannot reach the microplanner API");
  });
});

describe("paging", () => {
  it("asks for page after page until one comes back short", async () => {
    const pages = [[1, 2], [3, 4], [5]];
    const page = vi.fn((offset: number) => Promise.resolve(pages[offset / 2] ?? []));
    await expect(allPages(page, 2)).resolves.toEqual([1, 2, 3, 4, 5]);
    expect(page.mock.calls.map((c) => c[0])).toEqual([0, 2, 4]);
  });

  it("asks once more when the last page is exactly full", async () => {
    const page = vi.fn((offset: number) => Promise.resolve(offset === 0 ? [1, 2] : []));
    await expect(allPages(page, 2)).resolves.toEqual([1, 2]);
    expect(page).toHaveBeenCalledTimes(2);
  });

  it("loads every place of a large plan, 500 at a time", async () => {
    const place = (n: number) => ({ id: `loc_${n}` });
    const fetch = vi.fn((url: string) => {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset"));
      const count = Math.max(0, Math.min(500, 588 - offset));
      return Promise.resolve(new Response(JSON.stringify(Array.from({ length: count }, (_, i) => place(offset + i)))));
    });
    vi.stubGlobal("fetch", fetch);
    const places = await api.allLocations("mp_1");
    expect(places).toHaveLength(588);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([
      "/api/microplans/mp_1/plan/locations?offset=0&limit=500",
      "/api/microplans/mp_1/plan/locations?offset=500&limit=500",
    ]);
  });

  it("loads every place of the files using the total the API gives", async () => {
    const fetch = vi.fn((url: string) => {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset"));
      const count = Math.min(500, 588 - offset);
      const places = Array.from({ length: count }, (_, i) => ({ id: `m_${offset + i}` }));
      return Promise.resolve(new Response(JSON.stringify({ total: 588, counts: {}, places })));
    });
    vi.stubGlobal("fetch", fetch);
    const all = await api.allPlaces("mp_1");
    expect(all.places).toHaveLength(588);
    expect(all.total).toBe(588);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("buildings around a place", () => {
  it("asks only for the buildings within some km of the place", async () => {
    const fetch = answer(200, { total: 0, statuses: [], points: [] });
    vi.stubGlobal("fetch", fetch);
    await api.buildingPoints("mp_1", { locationId: "loc_9", km: 3 });
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/microplans/mp_1/buildings/points?around=loc_9&km=3&limit=50000");
  });
});
