import { expect, test } from "vitest";
import { LIVE_TABS, tabForKey, tabOfTemplate } from "./tabs";

test("arrows move between the tabs and round the ends, Home and End go to the first and last", () => {
  expect(tabForKey("ArrowRight", "reports")).toBe("create");
  expect(tabForKey("ArrowRight", "create")).toBe("reports");
  expect(tabForKey("ArrowLeft", "reports")).toBe("create");
  expect(tabForKey("Home", "create")).toBe("reports");
  expect(tabForKey("End", "reports")).toBe("create");
});

test("other keys are left alone", () => {
  expect(tabForKey("Enter", "reports")).toBeUndefined();
  expect(tabForKey("Tab", "reports")).toBeUndefined();
});

test("on the report service the arrows go through all four tabs in their order", () => {
  expect(LIVE_TABS).toEqual(["reports", "create", "yours", "team"]);
  expect(tabForKey("ArrowRight", "create", LIVE_TABS)).toBe("yours");
  expect(tabForKey("ArrowRight", "team", LIVE_TABS)).toBe("reports");
  expect(tabForKey("ArrowLeft", "reports", LIVE_TABS)).toBe("team");
  expect(tabForKey("End", "reports", LIVE_TABS)).toBe("team");
});

test("a template is on the tab of its visibility, and one of an unknown visibility is not lost", () => {
  expect(tabOfTemplate({ visibility: "SYSTEM" })).toBe("create");
  expect(tabOfTemplate({ visibility: "USER" })).toBe("yours");
  expect(tabOfTemplate({ visibility: "TEAM" })).toBe("team");
  expect(tabOfTemplate({ visibility: "NEW_KIND" })).toBe("create");
  expect(tabOfTemplate({})).toBe("create");
});
