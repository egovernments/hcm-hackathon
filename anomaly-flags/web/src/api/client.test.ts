import { describe, expect, it, vi } from "vitest";
import { fakeApi } from "../test/fakeApi";
import { ApiError, api, onUnauthorised, setToken } from "./client";

describe("api client", () => {
  it("sends the session token in X-Token and no token to the sign-in routes", async () => {
    const f = fakeApi({ "GET /state": { body: {} }, "POST /login": { body: { token: "t", user: {}, expires_in: 1 } } });
    setToken("secret-token");
    await api.state();
    await api.login("S-1", "pin");
    expect(f.calls[0]?.headers["X-Token"]).toBe("secret-token");
    expect(f.calls[1]?.headers["X-Token"]).toBeUndefined();
    expect(f.calls[1]?.body).toEqual({ user_id: "S-1", pin: "pin" });
  });

  it("tells the app once when a signed-in call is refused as not signed in, but not for a wrong PIN", async () => {
    fakeApi({
      "GET /state": { status: 401, body: { detail: "Not signed in" } },
      "POST /login": { status: 401, body: { detail: "Wrong user or PIN" } },
    });
    const ended = vi.fn();
    onUnauthorised(ended);
    setToken("t");
    await expect(api.state()).rejects.toMatchObject({ status: 401, message: "Not signed in" });
    expect(ended).toHaveBeenCalledTimes(1);
    await expect(api.login("S-1", "bad")).rejects.toMatchObject({ message: "Wrong user or PIN" });
    expect(ended).toHaveBeenCalledTimes(1);
    onUnauthorised(null);
  });

  it("explains a validation error, a rate limit and an unreachable engine in words", async () => {
    fakeApi({
      "PUT /rules/X": { status: 422, body: { detail: [{ loc: ["body", "params"], msg: "bad value" }] } },
      "POST /login": { status: 429, body: { detail: "Too many attempts" }, headers: { "Retry-After": "42" } },
    });
    await expect(api.updateRule("X", {})).rejects.toMatchObject({ message: "params: bad value" });
    const e = (await api.login("a", "b").catch((x) => x)) as ApiError;
    expect(e.status).toBe(429);
    expect(e.retryAfter).toBe(42);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api.health()).rejects.toMatchObject({
      status: 0,
      message: expect.stringContaining("Cannot reach the engine"),
    });
  });

  it("does not take an HTML page for a result", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>proxy error</html>", { status: 200 })));
    await expect(api.state()).rejects.toMatchObject({ message: expect.stringContaining("could not be read") });
  });
});
