import { expect, test, vi } from "vitest";
import en from "./en.json";
import fr from "./fr.json";
import pt from "./pt.json";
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
  expect(textsOf("sw_TZ")).toEqual(en);
  expect(textsOf(undefined)).toEqual(en);
});

test.each([["fr", fr], ["pt", pt]])("%s has only known keys, with the placeholders of the English text", (_, texts) => {
  Object.entries(texts).forEach(([key, text]) => {
    expect(en, key).toHaveProperty(key);
    expect(placeholders(text), key).toEqual(placeholders(en[key]));
  });
});
