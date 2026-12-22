import { createBackendProvider } from "../../src/telemetry/providers/backend";
import { createConsoleProvider } from "../../src/telemetry/providers/console";

describe("backend provider", () => {
  let beacon;

  beforeEach(() => {
    jest.useFakeTimers();
    beacon = jest.fn(() => true);
    navigator.sendBeacon = beacon;
    global.fetch = jest.fn(() => Promise.resolve({}));
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    delete navigator.sendBeacon;
    delete global.fetch;
  });

  const sentBatches = () => beacon.mock.calls.map(([, blob]) => blob);

  it("needs no consent, since it sends no cookie or user id", () => {
    const provider = createBackendProvider({ url: "/telemetry" });
    expect(provider.requiresConsent).toBe(false);
    expect(() => provider.setConsent(true)).not.toThrow();
  });

  it("sends queued events every 5 seconds, and nothing when the queue is empty", () => {
    const provider = createBackendProvider({ url: "/telemetry" });
    jest.advanceTimersByTime(5000);
    expect(beacon).not.toHaveBeenCalled();

    provider.event("calendar_view_changed", { view: "week" });
    provider.page({ path: "/alerts", title: "Alerts" });
    jest.advanceTimersByTime(5000);

    expect(beacon).toHaveBeenCalledTimes(1);
    expect(beacon.mock.calls[0][0]).toBe("/telemetry");
    expect(sentBatches()[0].type).toBe("application/json");
  });

  it("sends at once when 20 events are queued", () => {
    const provider = createBackendProvider({ url: "/telemetry" });
    for (let i = 0; i < 20; i += 1) provider.event("calendar_view_changed", { view: "week" });
    expect(beacon).toHaveBeenCalledTimes(1);
  });

  it("sends when the page is hidden", () => {
    const provider = createBackendProvider({ url: "/telemetry" });
    provider.event("calendar_view_changed", {});
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    expect(beacon).toHaveBeenCalledTimes(1);
  });

  it("falls back to fetch when the beacon is refused", async () => {
    beacon.mockReturnValue(false);
    const provider = createBackendProvider({ url: "/telemetry" });
    provider.event("calendar_view_changed", { view: "week" });
    jest.advanceTimersByTime(5000);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe("/telemetry");
    expect(options).toMatchObject({ method: "POST", keepalive: true });
    expect(JSON.parse(options.body).events[0]).toMatchObject({ name: "calendar_view_changed", params: { view: "week" } });
  });

  it("ignores a failed fallback send", async () => {
    delete navigator.sendBeacon;
    global.fetch.mockImplementation(() => Promise.reject(new Error("offline")));
    const provider = createBackendProvider({ url: "/telemetry" });
    provider.event("calendar_view_changed", {});
    expect(() => jest.advanceTimersByTime(5000)).not.toThrow();
    await Promise.resolve();
  });
});

describe("console provider", () => {
  it("logs everything without asking for consent", () => {
    const info = jest.spyOn(console, "info").mockImplementation(() => {});
    const provider = createConsoleProvider();
    provider.setConsent(true);
    provider.setConsent(false);
    provider.page({ path: "/" });
    provider.event("calendar_view_changed", { view: "week" });

    expect(provider.requiresConsent).toBe(false);
    expect(info).toHaveBeenCalledWith("[telemetry]", "calendar_view_changed", { view: "week" });
    expect(info).toHaveBeenCalledTimes(4);
    info.mockRestore();
  });
});
