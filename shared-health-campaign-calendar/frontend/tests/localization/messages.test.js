const fs = require("fs");
const path = require("path");
const en = require("../../src/localization/en").default;
const { registerBundledMessages } = require("../../src/localization/i18n");

const srcDir = path.resolve(__dirname, "../../src");
const sourceFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".js") && full !== path.join(srcDir, "localization", "en.js") ? [full] : [];
  });

describe("bundled English messages", () => {
  const usedKeys = new Set(sourceFiles(srcDir).flatMap((file) => fs.readFileSync(file, "utf8").match(/SHCC_[A-Z0-9_]+/g) || []));

  // Counted messages are KEY_ONE and KEY_MANY; the code names KEY.
  const has = (key) => key in en || (`${key}_ONE` in en && `${key}_MANY` in en);
  const baseKey = (key) => key.replace(/_(ONE|MANY)$/, "");

  it("has a message for every key the code uses", () => {
    const missing = [...usedKeys].filter((key) => !has(key));
    expect(missing).toEqual([]);
  });

  it("has no unused keys", () => {
    const unused = Object.keys(en).filter((key) => !usedKeys.has(key) && !usedKeys.has(baseKey(key)));
    expect(unused).toEqual([]);
  });

  it("has both forms of every counted message", () => {
    Object.keys(en)
      .filter((key) => /_(ONE|MANY)$/.test(key))
      .forEach((key) => {
        expect(en).toHaveProperty(`${baseKey(key)}_ONE`);
        expect(en).toHaveProperty(`${baseKey(key)}_MANY`);
        expect(en[key]).toContain("{{count}}");
      });
  });

  it("uses the SHCC_ prefix and real text for every message", () => {
    Object.entries(en).forEach(([key, message]) => {
      expect(key).toMatch(/^SHCC_[A-Z0-9_]+$/);
      expect(message.trim()).not.toBe("");
    });
  });
});

describe("registerBundledMessages", () => {
  afterEach(() => {
    delete window.i18next;
    delete window.Digit;
  });

  it("does nothing before i18next exists", () => {
    expect(() => registerBundledMessages()).not.toThrow();
  });

  it("adds the messages as fallbacks for the current, default and English languages", () => {
    const addResourceBundle = jest.fn();
    window.i18next = { language: "pt_MZ", addResourceBundle };
    window.Digit = { Utils: { getDefaultLanguage: () => "en_IN" } };

    registerBundledMessages();

    expect(addResourceBundle.mock.calls.map(([lng]) => lng)).toEqual(["pt_MZ", "en_IN", "en"]);
    // deep = true, overwrite = false: messages from DIGIT's localization service win.
    addResourceBundle.mock.calls.forEach((call) => expect(call.slice(1)).toEqual(["translations", en, true, false]));
  });
});
