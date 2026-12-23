import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./client";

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
    await api.decideIssue("mp_1", "iss_1", "edited", "", { value: 1000 });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/microplans/mp_1/issues/iss_1/decision");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ decision: "edited", note: null, edit: { value: 1000 } });
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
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
