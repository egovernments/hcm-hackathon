import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import { answerLine, defaultAnswers } from "./answers";
import { DEFAULT_REPORTS, reportById } from "./mockData";

test("every question of every report has a usual choice", () => {
  DEFAULT_REPORTS.forEach((report) => {
    const answers = defaultAnswers(report);
    expect(Object.keys(answers)).toEqual(report.prompts.map((prompt) => prompt.id));
    report.prompts.forEach((prompt) => expect(prompt.options).toContain(answers[prompt.id]));
  });
});

test("the usual choices are the widest ones", () => {
  expect(defaultAnswers(reportById("child_list"))).toEqual({ period: RA.OPT_CAMPAIGN, area: RA.OPT_CAMPAIGN, status: RA.OPT_ALL });
});

test("an answer names what was answered", () => {
  expect(answerLine("Area", "Province A")).toBe("Area: Province A");
});
