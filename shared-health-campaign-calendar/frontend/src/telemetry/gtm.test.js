import { createGtmProvider } from "./providers/gtm";

const gtmScripts = () => document.head.querySelectorAll('script[src*="googletagmanager.com"]');
const entries = () => window.dataLayer || [];
const commands = () => entries().filter((e) => !("event" in e)).map((args) => Array.from(args));

describe("Tag Manager provider", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    delete window.dataLayer;
  });

  it("loads nothing from Google before consent", () => {
    const gtm = createGtmProvider({ containerId: "GTM-TEST" });
    gtm.event("calendar_view_changed", { view: "week" });
    gtm.setConsent(false);

    expect(gtm.requiresConsent).toBe(true);
    expect(gtmScripts()).toHaveLength(0);
    expect(window.dataLayer).toBeUndefined();
  });

  it("loads the container once consent is granted, with ad consent denied", () => {
    const gtm = createGtmProvider({ containerId: "GTM-TEST" });
    gtm.setConsent(true);
    gtm.setConsent(true);

    expect(gtmScripts()).toHaveLength(1);
    expect(gtmScripts()[0].src).toBe("https://www.googletagmanager.com/gtm.js?id=GTM-TEST");
    expect(entries().filter((e) => e.event === "gtm.js")).toHaveLength(1);
    const consentDefault = commands().find(([command, type]) => command === "consent" && type === "default");
    expect(consentDefault[2]).toMatchObject({ ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
  });

  it("pushes events after consent, and leaves page views to the container", () => {
    const gtm = createGtmProvider({ containerId: "GTM-TEST" });
    gtm.setConsent(true);
    gtm.event("calendar_view_changed", { view: "week" });
    gtm.page({ path: "/alerts", title: "Alerts" });

    expect(entries()).toContainEqual({ event: "calendar_view_changed", view: "week" });
    expect(entries().filter((e) => e.event === "page_view")).toHaveLength(0);
  });

  it("stops and removes analytics cookies when consent is withdrawn", () => {
    const gtm = createGtmProvider({ containerId: "GTM-TEST" });
    gtm.setConsent(true);
    document.cookie = "_ga=GA1.1.123; path=/";
    gtm.setConsent(false);
    gtm.event("calendar_view_changed", { view: "week" });

    expect(commands()).toContainEqual(["consent", "update", { analytics_storage: "denied" }]);
    expect(entries()).not.toContainEqual({ event: "calendar_view_changed", view: "week" });
    expect(document.cookie).not.toContain("_ga=");
  });
});
