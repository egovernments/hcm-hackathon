const fs = require("fs");
const path = require("path");
const en = require("./en").default;
const enDigitLibrary = require("./enDigitLibrary").default;
const { registerBundledMessages } = require("./i18n");

const srcDir = path.resolve(__dirname, "..");
// master-data names the labels of disease groups and platforms (labelKey), so its lists count as using keys.
const masterDataDir = path.resolve(__dirname, "../../../master-data");
const masterDataFiles = fs.readdirSync(masterDataDir).filter((f) => f.endsWith(".json")).map((f) => path.join(masterDataDir, f));
const sourceFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    // The message files themselves (en.js, en.console.js, fr.js…) and the tests do not count as using a key.
    return entry.name.endsWith(".js") && !/^[a-z]{2}(\.\w+)?\.js$/.test(entry.name) && !entry.name.endsWith(".test.js") ? [full] : [];
  });

describe("bundled English messages", () => {
  const usedKeys = new Set([...sourceFiles(srcDir), ...masterDataFiles].flatMap((file) => fs.readFileSync(file, "utf8").match(/SHCC_[A-Z0-9_]+/g) || []));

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
    addResourceBundle.mock.calls.forEach((call) => expect(call.slice(1)).toEqual(["translations", { ...enDigitLibrary, ...en }, true, false]));
  });
});

describe("English for the DIGIT components' own keys", () => {
  it("gives every key real text and never overrides the site's messages", () => {
    Object.entries(enDigitLibrary).forEach(([key, message]) => {
      expect(key).not.toMatch(/^SHCC_/);
      expect(message.trim()).not.toBe("");
    });
  });
});

describe.each([
  ["French", require("./fr").default],
  ["Portuguese", require("./pt").default],
  ["Kiswahili", require("./sw").default],
])("%s messages", (language, messages) => {
  const english = { ...enDigitLibrary, ...en };
  const placeholders = (text) => (String(text).match(/{{\s*\w+\s*}}/g) || []).map((p) => p.replace(/\s/g, "")).sort();

  it("have exactly the English keys", () => {
    expect(Object.keys(messages).sort()).toEqual(Object.keys(english).sort());
  });

  it("have real text with the same placeholders as the English", () => {
    const wrong = Object.keys(english).filter(
      (key) => typeof messages[key] !== "string" || !messages[key].trim() || placeholders(messages[key]).join() !== placeholders(english[key]).join()
    );
    expect(wrong).toEqual([]);
  });
});
