// The telemetry module keeps its providers in module state, so each test loads a fresh copy
// with recording providers in place of GA4, the backend and the console.

const fakeProvider = (name, requiresConsent) => ({
  name,
  requiresConsent,
  setConsent: jest.fn(),
  page: jest.fn(),
  event: jest.fn(),
});

const load = (config = {}) => {
  window.globalConfigs = { getConfig: (key) => config[key] };
  const providers = { ga4: fakeProvider("ga4", true), backend: fakeProvider("backend", false), console: fakeProvider("console", false) };
  let telemetry;
  jest.isolateModules(() => {
    jest.doMock("./providers/ga4", () => ({ createGa4Provider: jest.fn(() => providers.ga4) }));
    jest.doMock("./providers/backend", () => ({ createBackendProvider: jest.fn(() => providers.backend) }));
    jest.doMock("./providers/console", () => ({ createConsoleProvider: jest.fn(() => providers.console) }));
    telemetry = require(".");
  });
  telemetry.initTelemetry();
  return { telemetry, providers };
};

describe("telemetry", () => {
  const nodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = nodeEnv;
    jest.restoreAllMocks();
  });

  it("asks for consent before sending anything to Google Analytics", () => {
    const { telemetry, providers } = load({ GA_MEASUREMENT_ID: "G-TEST", TELEMETRY_REQUIRE_CONSENT: true });
    expect(telemetry.needsConsentDecision()).toBe(true);

    telemetry.track(telemetry.EVENTS.CALENDAR_VIEW_CHANGED, { view: "week" });
    expect(providers.ga4.event).not.toHaveBeenCalled();
    expect(providers.console.event).toHaveBeenCalledWith("calendar_view_changed", expect.objectContaining({ view: "week" }));
  });

  it("starts sending once consent is granted, and counts the current page", () => {
    const { telemetry, providers } = load({ GA_MEASUREMENT_ID: "G-TEST", TELEMETRY_REQUIRE_CONSENT: true });
    telemetry.setConsent(true);

    expect(telemetry.needsConsentDecision()).toBe(false);
    expect(providers.ga4.setConsent).toHaveBeenLastCalledWith(true);
    expect(providers.ga4.event).toHaveBeenCalledWith("telemetry_consent", expect.objectContaining({ outcome: "granted" }));
    expect(providers.ga4.page).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("shcc.telemetry.consent")).toBe("granted");
  });

  it("sends nothing to Google Analytics after consent is refused", () => {
    const { telemetry, providers } = load({ GA_MEASUREMENT_ID: "G-TEST", TELEMETRY_REQUIRE_CONSENT: true });
    telemetry.setConsent(false);
    telemetry.track(telemetry.EVENTS.CALENDAR_VIEW_CHANGED, { view: "week" });
    telemetry.trackPageView("/alerts");

    expect(providers.ga4.setConsent).toHaveBeenLastCalledWith(false);
    expect(providers.ga4.event).not.toHaveBeenCalled();
    expect(providers.ga4.page).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("shcc.telemetry.consent")).toBe("denied");
  });

  it("remembers an earlier choice", () => {
    window.localStorage.setItem("shcc.telemetry.consent", "granted");
    const { telemetry, providers } = load({ GA_MEASUREMENT_ID: "G-TEST", TELEMETRY_REQUIRE_CONSENT: true });
    expect(telemetry.needsConsentDecision()).toBe(false);
    expect(providers.ga4.setConsent).toHaveBeenCalledWith(true);
  });

  it("does not ask when consent is not required", () => {
    const { telemetry, providers } = load({ GA_MEASUREMENT_ID: "G-TEST", TELEMETRY_REQUIRE_CONSENT: "false" });
    expect(telemetry.needsConsentDecision()).toBe(false);
    telemetry.track(telemetry.EVENTS.CAMPAIGN_VIEWED, { campaign_id: "c1" });
    expect(providers.ga4.event).toHaveBeenCalled();
  });

  it("is always on by default, even if an earlier visit said no", () => {
    window.localStorage.setItem("shcc.telemetry.consent", "denied");
    const { telemetry, providers } = load({ GA_MEASUREMENT_ID: "G-TEST" });
    expect(telemetry.needsConsentDecision()).toBe(false);
    expect(providers.ga4.setConsent).toHaveBeenCalledWith(true);
    telemetry.track(telemetry.EVENTS.CAMPAIGN_VIEWED, { campaign_id: "c1" });
    expect(providers.ga4.event).toHaveBeenCalled();
    window.localStorage.clear();
  });

  it("does not ask when Google Analytics is not configured", () => {
    const { telemetry } = load({});
    expect(telemetry.needsConsentDecision()).toBe(false);
  });

  it("starts only the providers that are configured, once", () => {
    process.env.NODE_ENV = "production";
    const { telemetry, providers } = load({ TELEMETRY_BACKEND_URL: "/telemetry" });
    telemetry.initTelemetry();
    telemetry.track(telemetry.EVENTS.CALENDAR_VIEW_CHANGED, { view: "week" });
    expect(providers.backend.event).toHaveBeenCalledTimes(1);
    expect(providers.console.event).not.toHaveBeenCalled();
    expect(providers.ga4.event).not.toHaveBeenCalled();
  });

  it("adds the console provider in production when debug is on", () => {
    process.env.NODE_ENV = "production";
    const { telemetry, providers } = load({ TELEMETRY_DEBUG: true });
    telemetry.track(telemetry.EVENTS.CALENDAR_VIEW_CHANGED, { view: "week" });
    expect(providers.console.event).toHaveBeenCalled();
  });

  it("drops unknown events and warns in development", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { telemetry, providers } = load({});
    telemetry.track("not_in_catalog", {});
    expect(providers.console.event).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("not_in_catalog"));
  });

  it("drops unknown events quietly in production", () => {
    process.env.NODE_ENV = "production";
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const { telemetry } = load({});
    telemetry.track("not_in_catalog", {});
    expect(warn).not.toHaveBeenCalled();
  });

  it("adds the app version to every event", () => {
    const { telemetry, providers } = load({});
    telemetry.track(telemetry.EVENTS.CAMPAIGN_VIEWED, { campaign_id: "c1" });
    expect(providers.console.event).toHaveBeenCalledWith("campaign_viewed", {
      app_version: expect.any(String),
      campaign_id: "c1",
    });
  });

  it("sends page views without the query string", () => {
    const { telemetry, providers } = load({});
    telemetry.trackPageView("/campaigns/c1?q=x", "Campaign");
    expect(providers.console.page).toHaveBeenCalledWith({ path: "/campaigns/c1", title: "Campaign" });
  });

});
