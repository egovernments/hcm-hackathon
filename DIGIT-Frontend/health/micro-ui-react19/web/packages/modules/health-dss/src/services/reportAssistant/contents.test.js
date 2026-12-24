import { expect, test } from "vitest";
import { RA } from "../../configs/reportAssistant/keys";
import en from "../../configs/reportAssistant/en.json";
import { questionBefore } from "./chat";
import { contentsOf } from "./contents";

const t = (key) => en[key] || key;
const template = { filters: ["boundary", "date_range"] };

test("the contents are told in words", () => {
  const preview = {
    columns: [
      { code: "boundary", labelCode: "X_AREA", label: "Area", type: "string" },
      { code: "pct", labelCode: "X_PCT", label: "Coverage", type: "percent" },
    ],
    spec: { sheets: [{ sort: [{ key: "pct", dir: "asc" }, { key: "gone", dir: "asc" }], rowFilter: { column: "pct", op: "LT", value: 80 } }] },
  };
  const lines = (spec, missing) =>
    Object.fromEntries(contentsOf({ preview, spec, template, areas: [], missing, question: "Where is it low?", rows: 1200 }, t, "en_US"));
  expect(lines({}, [])).toEqual({
    [RA.YOU_ASKED]: "Where is it low?",
    [RA.A_AREA]: "All areas",
    [RA.A_PERIOD]: "Whole campaign",
    [RA.ONLY_ROWS]: "Coverage is below 80%",
    [RA.ORDER]: "Coverage: lowest first",
    [RA.COLUMNS]: "Area, Coverage",
    [RA.ABOUT_ROWS]: "1,200",
  });
  expect(lines({}, [{ label: RA.A_AREA }])[RA.A_AREA]).toBe("Not chosen yet");
  expect(lines({ boundaryCodes: ["CODE_1"] }, [])).not.toHaveProperty([RA.A_AREA]);
});

test("the question behind a reply is the last one asked in words", () => {
  const reply = { id: "4" };
  const lines = [{ id: "1", asked: "Which area is behind?" }, { id: "2" }, { id: "3", text: "North" }, reply, { id: "5", asked: "Later" }];
  expect(questionBefore(lines, { ...reply })).toBe("Which area is behind?");
});
