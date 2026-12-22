import { CONSENT, readConsent, writeConsent } from "../../src/telemetry/consent";

describe("consent storage", () => {
  afterEach(() => jest.restoreAllMocks());

  it("is unknown until the person chooses", () => {
    expect(readConsent()).toBe(CONSENT.UNKNOWN);
  });

  it("remembers granted and denied", () => {
    writeConsent(CONSENT.GRANTED);
    expect(readConsent()).toBe(CONSENT.GRANTED);
    writeConsent(CONSENT.DENIED);
    expect(readConsent()).toBe(CONSENT.DENIED);
  });

  it("ignores any other stored value", () => {
    window.localStorage.setItem("shcc.telemetry.consent", "yes please");
    expect(readConsent()).toBe(CONSENT.UNKNOWN);
  });

  it("keeps working when storage is blocked", () => {
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => writeConsent(CONSENT.GRANTED)).not.toThrow();
    expect(readConsent()).toBe(CONSENT.UNKNOWN);
  });
});
