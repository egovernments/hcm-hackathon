const withConfig = (values) => {
  window.globalConfigs = { getConfig: (key) => values[key] };
};

describe("getConfig", () => {
  const { getConfig } = require("./appConfig");

  it("falls back to the defaults when globalConfigs is missing", () => {
    expect(getConfig("CALENDAR_API_URL")).toBe("/campaign-calendar");
    expect(getConfig("CALENDAR_DATA_SOURCE")).toBe("api");
    expect(getConfig("TELEMETRY_REQUIRE_CONSENT")).toBe(false);
    expect(getConfig("GOOGLE_CLIENT_ID")).toBe("");
  });

  it("uses the value from globalConfigs", () => {
    withConfig({ CALENDAR_API_URL: "https://calendar.example.org/api" });
    expect(getConfig("CALENDAR_API_URL")).toBe("https://calendar.example.org/api");
  });

  it("keeps falsy values that were set on purpose", () => {
    withConfig({ TELEMETRY_REQUIRE_CONSENT: false, HCM_CONSOLE_URL: "" });
    expect(getConfig("TELEMETRY_REQUIRE_CONSENT")).toBe(false);
    expect(getConfig("HCM_CONSOLE_URL")).toBe("");
  });

  it("treats null as not set", () => {
    withConfig({ CONTEXT_PATH: null });
    expect(getConfig("CONTEXT_PATH")).toBe("calendar");
  });

  it("returns undefined for an unknown key", () => {
    expect(getConfig("NOT_A_KEY")).toBeUndefined();
  });
});

describe("build-time values", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    jest.resetModules();
  });

  it("drops the trailing slash from the router basename", () => {
    process.env.PUBLIC_PATH = "/calendar/";
    jest.resetModules();
    expect(require("./appConfig").BASENAME).toBe("/calendar");
  });

  it("uses an empty basename and version 0.0.0 when nothing is set", () => {
    delete process.env.PUBLIC_PATH;
    delete process.env.APP_VERSION;
    jest.resetModules();
    const config = require("./appConfig");
    expect(config.BASENAME).toBe("");
    expect(config.APP_VERSION).toBe("0.0.0");
  });
});
