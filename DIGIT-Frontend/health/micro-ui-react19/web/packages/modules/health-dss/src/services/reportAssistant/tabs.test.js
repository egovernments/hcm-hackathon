import { expect, test } from "vitest";
import { tabForKey } from "./tabs";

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
