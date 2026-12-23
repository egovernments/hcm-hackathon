import { currentLanguage, LANGUAGE_KEY, setLanguage, siteLanguages, startLanguage } from "./language";

jest.mock("../config/masterData", () => ({
  masterData: {
    Languages: [
      { code: "en", name: "English", active: true },
      { code: "fr", name: "Français", active: true },
      { code: "pt", name: "Português", active: true },
      { code: "sw", name: "Kiswahili", active: false },
      { code: "xx", name: "No messages", active: true },
    ],
  },
}));
jest.mock("./fr.js", () => ({ __esModule: true, default: { SHCC_APP_TITLE: "Calendrier" } }));
jest.mock("./pt.js", () => ({ __esModule: true, default: { SHCC_APP_TITLE: "Calendário" } }));

/** A stand-in for DIGIT's i18next. */
const fakeI18n = () => {
  const bundles = new Set(["en_IN"]);
  const i18n = {
    language: "en_IN",
    hasResourceBundle: jest.fn((lng) => bundles.has(lng)),
    addResourceBundle: jest.fn((lng) => bundles.add(lng)),
    changeLanguage: jest.fn(async (lng) => {
      i18n.language = lng;
    }),
  };
  return i18n;
};

describe("site language", () => {
  beforeEach(() => {
    window.i18next = fakeI18n();
    window.Digit = { Utils: { getDefaultLanguage: () => "en_IN" } };
    localStorage.clear();
    delete window.globalConfigs;
  });
  afterEach(() => {
    delete window.i18next;
    delete window.Digit;
  });

  it("offers master-data's active languages that the site has messages for", () => {
    expect(siteLanguages().map((l) => l.code)).toEqual(["en", "fr", "pt"]);
  });

  it("starts in the language chosen before in this browser", () => {
    localStorage.setItem(LANGUAGE_KEY, "pt");
    expect(startLanguage({ languages: ["fr-FR"] })).toBe("pt");
  });

  it("else in the first of the browser's languages the site offers", () => {
    expect(startLanguage({ languages: ["de-DE", "pt-BR", "fr"] })).toBe("pt");
    expect(startLanguage({ language: "fr-CA" })).toBe("fr");
  });

  it("else in the site's default language, else English", () => {
    expect(startLanguage({ languages: ["de"] })).toBe("en");
    window.globalConfigs = { getConfig: (key) => (key === "LOCALE_DEFAULT" ? "fr" : undefined) };
    expect(startLanguage({ languages: ["de"] })).toBe("fr");
    localStorage.setItem(LANGUAGE_KEY, "sw"); // switched off since
    expect(startLanguage({ languages: [] })).toBe("fr");
  });

  it("downloads a language's messages once, switches to it and keeps the choice", async () => {
    await setLanguage("fr");
    expect(window.i18next.addResourceBundle).toHaveBeenCalledWith("fr", "translations", { SHCC_APP_TITLE: "Calendrier" }, true, true);
    expect(window.i18next.changeLanguage).toHaveBeenCalledWith("fr");
    expect(currentLanguage()).toBe("fr");
    expect(document.documentElement.lang).toBe("fr");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("fr");
    await setLanguage("en");
    await setLanguage("fr");
    expect(window.i18next.addResourceBundle).toHaveBeenCalledTimes(1);
  });

  it("writes Portuguese dates the Mozambican way, and English as DIGIT's default", async () => {
    await setLanguage("pt");
    expect(window.i18next.language).toBe("pt_MZ");
    expect(currentLanguage()).toBe("pt");
    await setLanguage("en");
    expect(window.i18next.language).toBe("en_IN");
    expect(currentLanguage()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("switches without keeping the choice when asked to", async () => {
    await setLanguage("fr", { remember: false });
    expect(currentLanguage()).toBe("fr");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBeNull();
  });

  it("ignores a language the site does not offer", async () => {
    await setLanguage("sw");
    await setLanguage("xx");
    expect(window.i18next.changeLanguage).not.toHaveBeenCalled();
  });
});
