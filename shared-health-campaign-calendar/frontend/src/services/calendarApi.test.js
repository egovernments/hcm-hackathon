import { CalendarApiError, calendarApi } from "./calendarApi";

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

  it("keeps the service's error code", async () => {
    global.fetch.mockImplementationOnce(() => respond(409, { Errors: [{ code: "CAMPAIGN_ALREADY_IN_CALENDAR", message: "Already there" }] }));
    expect((await calendarApi.addToCalendar({}, "tok").catch((e) => e)).code).toBe("CAMPAIGN_ALREADY_IN_CALENDAR");
    global.fetch.mockImplementationOnce(() => respond(503, { code: "GOOGLE_SIGN_IN_OFF" }));
    expect((await calendarApi.signInWithGoogle("id").catch((e) => e)).code).toBe("GOOGLE_SIGN_IN_OFF");
    global.fetch.mockImplementationOnce(() => respond(500));
    expect((await calendarApi.getMe("tok").catch((e) => e)).code).toBeNull();
  });
});

describe("calendarApi for partners", () => {
  beforeEach(() => {
    global.fetch = jest.fn(() => respond(200, { ok: true }));
  });
  afterEach(() => {
    delete global.fetch;
  });
  const lastCall = () => {
    const [url, options] = global.fetch.mock.calls[global.fetch.mock.calls.length - 1];
    return { url, options, body: options.body && typeof options.body === "string" ? JSON.parse(options.body) : options.body };
  };

  it("signs in with Google's ID token", async () => {
    await calendarApi.signInWithGoogle("id-token");
    const { url, options, body } = lastCall();
    expect(url).toBe("/campaign-calendar/v1/auth/google");
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBeUndefined();
    expect(body).toEqual({ idToken: "id-token" });
  });

  it("reads and sets the signed-in partner with their token", async () => {
    await calendarApi.getMe("tok");
    expect(lastCall().url).toBe("/campaign-calendar/v1/auth/me");
    expect(lastCall().options.headers).toEqual({ Accept: "application/json", Authorization: "Bearer tok" });
    await calendarApi.setOrganisation("tok", "Partner Org");
    expect(lastCall().options.method).toBe("POST");
    expect(lastCall().options.headers.Authorization).toBe("Bearer tok");
    expect(lastCall().body).toEqual({ organisation: "Partner Org" });
  });

  it("searches the partner's own campaigns with their token", async () => {
    await calendarApi.searchCampaigns({ mine: true }, "tok");
    expect(lastCall().options.headers.Authorization).toBe("Bearer tok");
    expect(lastCall().body.SearchCriteria).toEqual({ mine: true });
  });

  it("reads a campaign's history", async () => {
    await calendarApi.getCampaignHistory("a/b");
    expect(lastCall().url).toBe("/campaign-calendar/v1/campaign/a%2Fb/history?limit=20");
    await calendarApi.getCampaignHistory("c1", 5);
    expect(lastCall().url).toBe("/campaign-calendar/v1/campaign/c1/history?limit=5");
  });

  it("reads campaign types and areas", async () => {
    await calendarApi.getCampaignTypes();
    expect(lastCall().url).toBe("/campaign-calendar/v1/campaign-types");
    await calendarApi.listAreas();
    expect(lastCall().url).toBe("/campaign-calendar/v1/areas");
    await calendarApi.listAreas("Nigeria / Plateau");
    expect(lastCall().url).toBe("/campaign-calendar/v1/areas?parent=Nigeria%20%2F%20Plateau");
    await calendarApi.searchAreas("Nigeria", "jos n");
    expect(lastCall().url).toBe("/campaign-calendar/v1/areas/_search?country=Nigeria&q=jos%20n");
  });

  it("checks and adds a campaign", async () => {
    const details = { campaignName: "Round" };
    await calendarApi.checkCampaign(details, "tok");
    expect(lastCall().url).toBe("/campaign-calendar/v1/clash/_check");
    expect(lastCall().body).toEqual({ RequestInfo: {}, CampaignDetails: details });
    await calendarApi.addToCalendar(details, "tok");
    expect(lastCall().url).toBe("/campaign-calendar/v1/campaign/addToCalendar");
    expect(lastCall().options.headers.Authorization).toBe("Bearer tok");
    expect(lastCall().body).toEqual({ RequestInfo: {}, CampaignDetails: details });
  });

  it("sends a file as multipart form data", async () => {
    const file = new File(["a,b"], "c.csv", { type: "text/csv" });
    await calendarApi.validateCampaignFile(file, "tok");
    let call = lastCall();
    expect(call.url).toBe("/campaign-calendar/v1/campaign/_validate");
    expect(call.options.body).toBeInstanceOf(FormData);
    expect(call.options.body.get("file")).toBeInstanceOf(File);
    expect(call.options.body.get("file").name).toBe("c.csv");
    expect(call.options.headers["Content-Type"]).toBeUndefined();
    await calendarApi.importCampaignFile(file, "tok");
    call = lastCall();
    expect(call.url).toBe("/campaign-calendar/v1/campaign/_import");
    expect(call.options.headers.Authorization).toBe("Bearer tok");
  });

  it("builds the import template's URL", () => {
    expect(calendarApi.importTemplateUrl()).toBe("/campaign-calendar/v1/campaign/import-template.csv");
  });
});
