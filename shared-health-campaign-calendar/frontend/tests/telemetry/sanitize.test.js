import { EVENTS } from "../../src/telemetry/events";
import { sanitizeEvent, sanitizePath } from "../../src/telemetry/sanitize";

describe("sanitizeEvent", () => {
  it("drops events that are not in the catalog", () => {
    expect(sanitizeEvent("made_up_event", { source: "hcm" })).toBeNull();
  });

  it("keeps only the event's own and the common parameters", () => {
    expect(
      sanitizeEvent(EVENTS.CAMPAIGN_VIEWED, { source: "paper", campaign_id: "c1", app_version: "1.0.0", campaign_name: "Secret" })
    ).toEqual({ source: "paper", campaign_id: "c1", app_version: "1.0.0" });
  });

  it("never sends anything that looks like an email", () => {
    expect(sanitizeEvent(EVENTS.FILTER_APPLIED, { filter_type: "org", filter_value: "someone@example.org" })).toEqual({
      filter_type: "org",
    });
  });

  it("cuts values to GA4's 100 characters", () => {
    const clean = sanitizeEvent(EVENTS.FILTER_APPLIED, { filter_value: "x".repeat(150) });
    expect(clean.filter_value).toHaveLength(100);
  });

  it("sends booleans as text and drops objects, arrays, NaN and empty values", () => {
    expect(
      sanitizeEvent(EVENTS.CAMPAIGN_VIEWED, {
        source: true,
        campaign_id: Number.NaN,
        campaign_type: Infinity,
        country_code: { code: "MZ" },
        app_version: ["1"],
      })
    ).toEqual({ source: "true" });
    expect(sanitizeEvent(EVENTS.CALENDAR_VIEW_CHANGED, { view: null })).toEqual({});
    expect(sanitizeEvent(EVENTS.CALENDAR_VIEW_CHANGED)).toEqual({});
  });
});

describe("sanitizePath", () => {
  it("drops the query string and hash, which can hold search text", () => {
    expect(sanitizePath("/campaigns/c1?q=nampula#top")).toBe("/campaigns/c1");
    expect(sanitizePath("/privacy#x")).toBe("/privacy");
    expect(sanitizePath()).toBe("");
  });
});
