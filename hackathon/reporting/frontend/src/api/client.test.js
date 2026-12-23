import { afterEach, describe, expect, it, vi } from "vitest";
import { exportReport, getCampaign, previewReport } from "./client";

const reply = (body, { status = 200, headers } = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

afterEach(() => vi.unstubAllGlobals());

describe("the API client", () => {
  it("names the tenant and campaign in headers", async () => {
    const fetch = vi.fn(async () => reply({}));
    vi.stubGlobal("fetch", fetch);
    await getCampaign({ tenant: "xx", campaign: "C-1" });
    expect(fetch).toHaveBeenCalledWith("/campaign", { headers: { "X-Tenant-Id": "xx", "X-Campaign-Number": "C-1" } });
  });

  it("posts the report spec as JSON", async () => {
    const fetch = vi.fn(async () => reply({}));
    vi.stubGlobal("fetch", fetch);
    await previewReport({}, { title: "T" });
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: "POST", body: '{"title":"T"}' });
  });

  it("shows the server's message when a call fails", async () => {
    vi.stubGlobal("fetch", async () => reply({ detail: "Pick a campaign first." }, { status: 422 }));
    await expect(getCampaign({})).rejects.toThrow("Pick a campaign first.");
  });

  it("explains a server that cannot be reached", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("failed")));
    await expect(getCampaign({})).rejects.toThrow("Could not reach the server");
  });

  it("takes the file name from the server", async () => {
    vi.stubGlobal("fetch", async () => reply("a,b", { headers: { "Content-Disposition": 'attachment; filename="stock.csv"' } }));
    await expect(exportReport({}, {}, "csv")).resolves.toMatchObject({ filename: "stock.csv" });
  });
});
