import { createGa4Provider } from "../../src/telemetry/providers/ga4";

const gtagScripts = () => document.head.querySelectorAll('script[src*="googletagmanager.com"]');
const dataLayerCalls = () => (window.dataLayer || []).map((args) => Array.from(args));

describe("GA4 provider", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    delete window.dataLayer;
    delete window.gtag;
  });

  it("loads nothing from Google before consent", () => {
    const ga4 = createGa4Provider({ measurementId: "G-TEST" });
    ga4.event("calendar_view_changed", { view: "week" });
    ga4.page({ path: "/", title: "Home" });
    ga4.setConsent(false);

    expect(ga4.requiresConsent).toBe(true);
    expect(gtagScripts()).toHaveLength(0);
    expect(window.dataLayer).toBeUndefined();
  });

  it("loads gtag.js once consent is granted, with ads and signals off", () => {
    const ga4 = createGa4Provider({ measurementId: "G-TEST" });
    ga4.setConsent(true);
    ga4.setConsent(true);

    expect(gtagScripts()).toHaveLength(1);
    expect(gtagScripts()[0].src).toContain("id=G-TEST");
    const config = dataLayerCalls().find(([command]) => command === "config");
    expect(config).toEqual(["config", "G-TEST", { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false }]);
    const consentDefault = dataLayerCalls().find(([command, type]) => command === "consent" && type === "default");
    expect(consentDefault[2]).toMatchObject({ ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
  });

  it("turns on DebugView only when asked", () => {
    createGa4Provider({ measurementId: "G-TEST", debug: true }).setConsent(true);
    const config = dataLayerCalls().find(([command]) => command === "config");
    expect(config[2].debug_mode).toBe(true);
  });

  it("sends events, page views and user properties after consent", () => {
    const ga4 = createGa4Provider({ measurementId: "G-TEST" });
    ga4.setConsent(true);
    ga4.event("calendar_view_changed", { view: "week" });
    ga4.page({ path: "/alerts", title: "Alerts" });

    const calls = dataLayerCalls();
    expect(calls).toContainEqual(["event", "calendar_view_changed", { view: "week" }]);
    expect(calls).toContainEqual([
      "event",
      "page_view",
      { page_path: "/alerts", page_location: `${window.location.origin}/alerts`, page_title: "Alerts" },
    ]);
  });

  it("stops and removes its cookies when consent is withdrawn", () => {
    const ga4 = createGa4Provider({ measurementId: "G-TEST" });
    ga4.setConsent(true);
    document.cookie = "_ga=GA1.1.123; path=/";
    document.cookie = "other=keep; path=/";

    ga4.setConsent(false);
    ga4.event("calendar_view_changed", { view: "week" });

    expect(dataLayerCalls()).toContainEqual(["consent", "update", { analytics_storage: "denied" }]);
    expect(dataLayerCalls()).not.toContainEqual(["event", "calendar_view_changed", { view: "week" }]);
    expect(document.cookie).not.toContain("_ga=");
    expect(document.cookie).toContain("other=keep");
  });
});
