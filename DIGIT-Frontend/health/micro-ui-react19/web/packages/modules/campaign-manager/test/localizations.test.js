import localizations from "../localizations.json";
import { I18N_KEYS } from "../src/utils/i18nKeyConstants";

const LOCALES = ["en_IN", "pt_IN", "fr_IN"];
const calendarKeys = Object.values(I18N_KEYS.CAMPAIGN_CREATE).filter((key) => key.startsWith("HCM_CALENDAR_SHARE_"));

describe("localizations.json", () => {
  it("has the calendar keys to check", () => {
    expect(calendarKeys).toHaveLength(10);
  });

  it.each(LOCALES)("translates every calendar key in %s", (locale) => {
    const codes = localizations.filter((entry) => entry.locale === locale).map((entry) => entry.code);
    expect(codes.sort()).toEqual([...calendarKeys].sort());
  });

  it("uses only the supported locales", () => {
    expect([...new Set(localizations.map((entry) => entry.locale))].sort()).toEqual([...LOCALES].sort());
  });

  it("has no duplicate code per locale", () => {
    const pairs = localizations.map((entry) => `${entry.locale}:${entry.code}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it("puts every entry in the campaign-manager module with a real message", () => {
    localizations.forEach((entry) => {
      expect(entry.module).toBe("hcm-campaignmanager");
      expect(typeof entry.message).toBe("string");
      expect(entry.message.trim()).not.toBe("");
      expect(entry.message).not.toBe(entry.code);
    });
  });

  it("translates instead of copying English", () => {
    const english = Object.fromEntries(localizations.filter((e) => e.locale === "en_IN").map((e) => [e.code, e.message]));
    ["pt_IN", "fr_IN"].forEach((locale) => {
      const copied = localizations.filter((e) => e.locale === locale && e.message === english[e.code]);
      expect(copied).toEqual([]);
    });
  });
});
