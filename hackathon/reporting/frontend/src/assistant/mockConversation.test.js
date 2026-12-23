import { expect, test } from "vitest";
import { DEFAULT_REPORTS, reportById } from "./mockApi";
import { findChoice, interpret } from "./mockConversation";

const CHOICES = DEFAULT_REPORTS.map((report) => ({ report, name: report.name }));

test("finds the report and filters in one sentence", () => {
  const sentence = "stock issued last week in Province A";
  const { report } = findChoice(sentence, CHOICES);
  expect(report.id).toBe("stock_transactions");
  expect(interpret(sentence, report).answers).toEqual({ period: "Last 7 days", area: "Province A", movement: "Issued" });
});

test("reads column changes and does not confuse similar choices", () => {
  expect(interpret("remove product", reportById("stock_transactions")).hide).toEqual(["product"]);
  expect(interpret("children not treated", reportById("child_list")).answers.status).toBe("Not treated");
  expect(findChoice("what is the weather", CHOICES)).toBeNull();
});
