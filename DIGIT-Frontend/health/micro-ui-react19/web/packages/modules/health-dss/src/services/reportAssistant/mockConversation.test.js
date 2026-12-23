import { expect, test } from "vitest";
import en from "../../configs/reportAssistant/en.json";
import fr from "../../configs/reportAssistant/fr.json";
import { RA } from "../../configs/reportAssistant/keys";
import { findChoice, interpret } from "./mockConversation";
import { DEFAULT_REPORTS, estimateRows, reportById } from "./mockData";

const inLanguage = (messages) => (key) => messages[key];
const choicesIn = (t) => DEFAULT_REPORTS.map((report) => ({ report, name: t(report.name) }));

test("finds the report and filters in one English sentence", () => {
  const t = inLanguage(en);
  const sentence = "stock issued last week in Province A";
  const { report } = findChoice(sentence, choicesIn(t));
  expect(report.id).toBe("stock_transactions");
  expect(interpret(sentence, report, t).answers).toEqual({ period: RA.OPT_WEEK, area: RA.OPT_PROVINCE_A, movement: RA.OPT_ISSUED });
});

test("understands French, with or without accents", () => {
  const t = inLanguage(fr);
  expect(findChoice("les menages", choicesIn(t)).report.id).toBe("households");
  expect(interpret("retirer produit", reportById("stock_transactions"), t).hide).toEqual(["product"]);
  expect(interpret("enfants non traités", reportById("child_list"), t).answers.status).toBe(RA.OPT_NOT_TREATED);
});

test("narrower filters give fewer rows", () => {
  const report = reportById("stock_transactions");
  expect(estimateRows(report, { period: RA.OPT_TODAY, area: RA.OPT_PROVINCE_A })).toBeLessThan(estimateRows(report, {}));
});

test("every key has English and French wording", () => {
  Object.values(RA).forEach((key) => {
    expect(en[key], key).toBeTruthy();
    expect(fr[key], key).toBeTruthy();
  });
});
