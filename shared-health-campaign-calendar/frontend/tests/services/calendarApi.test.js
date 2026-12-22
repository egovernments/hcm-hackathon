import { CalendarApiError, calendarApi } from "../../src/services/calendarApi";

const respond = (status, body, statusText = "") =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, statusText, text: () => Promise.resolve(body === undefined ? "" : JSON.stringify(body)) });

describe("calendarApi", () => {
  beforeEach(() => {
    global.fetch = jest.fn(() => respond(200, { ok: true }));
  });

  afterEach(() => {
    delete global.fetch;
  });

  const lastCall = () => {
    const [url, options] = global.fetch.mock.calls[global.fetch.mock.calls.length - 1];
    return { url, options };
  };

  it("searches campaigns with a POST to the service's search endpoint", async () => {
    await calendarApi.searchCampaigns({ country: "nigeria", limit: 10 });
    const { url, options } = lastCall();
    expect(url).toBe("/campaign-calendar/v1/campaign/_search");
    expect(options.method).toBe("POST");
    expect(JSON.parse(options.body)).toEqual({ RequestInfo: {}, SearchCriteria: { country: "nigeria", limit: 10 } });
  });

  it("searches with empty criteria by default", async () => {
    await calendarApi.searchCampaigns();
    expect(JSON.parse(lastCall().options.body).SearchCriteria).toEqual({});
  });

  it("reads one campaign with a GET and no body", async () => {
    await calendarApi.getCampaign("a/b");
    const { url, options } = lastCall();
    expect(url).toBe("/campaign-calendar/v1/campaign/a%2Fb");
    expect(options.method).toBe("GET");
    expect(options.body).toBeUndefined();
    expect(options.headers).toEqual({ Accept: "application/json" });
  });

  it("calls the base URL from globalConfigs", async () => {
    window.globalConfigs = { getConfig: (key) => (key === "CALENDAR_API_URL" ? "https://api.example.org" : undefined) };
    await calendarApi.getCampaign("c1");
    expect(lastCall().url).toBe("https://api.example.org/v1/campaign/c1");
  });

  it("builds the calendar file URL", () => {
    expect(calendarApi.campaignIcsUrl("x/y")).toBe("/campaign-calendar/v1/calendar/campaign/x%2Fy.ics");
  });

  it("signs an email up for news about an area", async () => {
    global.fetch.mockImplementationOnce(() => respond(202, { message: "Check your email" }));
    await expect(calendarApi.subscribeToArea("a@b.org", "Nigeria")).resolves.toEqual({ message: "Check your email" });
    const { url, options } = lastCall();
    expect(url).toBe("/campaign-calendar/v1/subscriptions/_subscribe");
    expect(options.method).toBe("POST");
    expect(options.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(options.body)).toEqual({ RequestInfo: {}, Subscription: { email: "a@b.org", area: "Nigeria" } });
  });

  it("returns null for an empty response", async () => {
    global.fetch.mockImplementationOnce(() => respond(204));
    await expect(calendarApi.getCampaign("c1")).resolves.toBeNull();
  });

  it("throws a CalendarApiError with the server's message and status", async () => {
    global.fetch.mockImplementationOnce(() => respond(409, { message: "Already in the calendar" }, "Conflict"));
    const error = await calendarApi.searchCampaigns().catch((e) => e);
    expect(error).toBeInstanceOf(CalendarApiError);
    expect(error.message).toBe("Already in the calendar");
    expect(error.status).toBe(409);
    expect(error.body).toEqual({ message: "Already in the calendar" });
  });

  it("reads DIGIT-style errors from the calendar service", async () => {
    global.fetch.mockImplementationOnce(() => respond(400, { Errors: [{ code: "MISSING_SEARCH_CRITERIA", message: "SearchCriteria is required" }] }));
    const error = await calendarApi.searchCampaigns().catch((e) => e);
    expect(error.message).toBe("SearchCriteria is required");
    expect(error.status).toBe(400);
  });

  it("falls back to the status text when the error has no body", async () => {
    global.fetch.mockImplementationOnce(() => respond(503, undefined, "Service Unavailable"));
    const error = await calendarApi.getCampaign("c1").catch((e) => e);
    expect(error.message).toBe("Service Unavailable");
    expect(error.body).toBeNull();
  });
});
