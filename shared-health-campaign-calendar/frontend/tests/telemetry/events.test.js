import { COMMON_PARAMS, EVENTS, EVENT_PARAMS } from "../../src/telemetry/events";

describe("telemetry event catalog", () => {
  const names = Object.values(EVENTS);

  it("uses GA4-safe names: snake_case, at most 40 characters", () => {
    names.forEach((name) => {
      expect(name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(name.length).toBeLessThanOrEqual(40);
    });
  });

  it("has no duplicate event names", () => {
    expect(new Set(names).size).toBe(names.length);
  });

  it("lists the allowed parameters for every event and nothing else", () => {
    expect(Object.keys(EVENT_PARAMS).sort()).toEqual([...names].sort());
  });

  it("never allows a parameter that could identify a person", () => {
    const allParams = [...COMMON_PARAMS, ...Object.values(EVENT_PARAMS).flat()];
    const identifying = ["email", "name", "phone", "user", "latitude", "longitude", "lat", "lng", "address", "ip"];
    allParams.forEach((param) => {
      param.split("_").forEach((word) => expect(identifying).not.toContain(word));
    });
  });
});
