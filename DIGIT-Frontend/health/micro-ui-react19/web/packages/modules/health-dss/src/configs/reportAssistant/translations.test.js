import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { labelOf } from "../../services/reportAssistant/reportSpec";
import en from "./en.json";
import fr from "./fr.json";
import pt from "./pt.json";
import reportsEn from "./reports.en.json";
import { registerTranslations } from "./translations";

const textsOf = (language) => {
  const addResourceBundle = vi.fn();
  registerTranslations({ language, addResourceBundle });
  return addResourceBundle.mock.calls[0][2];
};
const placeholders = (text) => (text.match(/\{[^}]+}/g) || []).sort();

test("a locale gets the texts of its language, and any other one English", () => {
  expect(textsOf("pt_MZ").HCM_RA_SEND).toBe(pt.HCM_RA_SEND);
  expect(textsOf("fr_FR").HCM_RA_SEND).toBe(fr.HCM_RA_SEND);
  expect(textsOf("sw_TZ")).toEqual({ ...reportsEn, ...en });
  expect(textsOf(undefined)).toEqual({ ...reportsEn, ...en });
});

test.each([
  ["fr", fr],
  ["pt", pt],
])("%s has only known keys, with the placeholders of the English text", (_, texts) => {
  Object.entries(texts).forEach(([key, text]) => {
    expect(en, key).toHaveProperty(key);
    expect(placeholders(text), key).toEqual(placeholders(en[key]));
  });
});

// After a change of the service's wording, run vitest with -u to copy it here.
test.each(["en", "fr", "pt"])("the %s report wording is the service's own", async (language) => {
  const file = `${"../".repeat(10)}hackathon/reporting/report-service/src/main/resources/messages/${language}.json`;
  const messages = Object.entries(JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")));
  const reports = Object.fromEntries(messages.filter(([key]) => key.startsWith("HCM_REPORT_")));
  await expect(`${JSON.stringify(reports, null, 2)}\n`).toMatchFileSnapshot(`./reports.${language}.json`);
});

test("HCM's wording comes first, then ours, then the code in words", () => {
  const addResourceBundle = vi.fn();
  registerTranslations({ language: "fr_FR", addResourceBundle });
  const [, , ours, , overwrite] = addResourceBundle.mock.calls[0];
  expect(overwrite).toBe(false);
  const texts = { ...ours, HCM_REPORT_COLUMN_CYCLE: "From HCM" };
  const t = (code) => texts[code] ?? code;
  expect(labelOf(t, "HCM_REPORT_COLUMN_CYCLE")).toBe("From HCM");
  expect(labelOf(t, "HCM_REPORT_COLUMN_BOUNDARY")).toBe("Zone");
  expect(labelOf(t, "HCM_REPORT_COLUMN_DAY_N")).toBe("Jour");
  expect(labelOf(t, "HCM_REPORT_AZM_CHILDREN_TREATED_TITLE")).toBe("Enfants traités, azithromycine");
  expect(labelOf(t, "HCM_REPORT_COLUMN_NOT_KNOWN")).toBe("Not known");
});
