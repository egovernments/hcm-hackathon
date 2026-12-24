import { afterEach, expect, test, vi } from "vitest";
import { campaignLink, pickContext } from "./campaign";

const contexts = [
  { contextId: "root-a", campaignNumber: "NUMBER-A" },
  { contextId: "root-b", campaignNumber: "NUMBER-B" },
];

afterEach(() => vi.unstubAllGlobals());

test("a link's number opens its campaign", () => {
  expect(pickContext(contexts, { number: "NUMBER-B" })).toBe(contexts[1]);
});

test("a number that fits no campaign opens none, also when the service sends no numbers", () => {
  expect(pickContext(contexts, { number: "NUMBER-X" })).toBeUndefined();
  expect(pickContext(contexts, { number: "" })).toBeUndefined();
  expect(pickContext([{ contextId: "root-a" }], { number: "NUMBER-A" })).toBeUndefined();
});

test("without a number the first campaign opens, and the user's own pick always wins", () => {
  expect(pickContext(contexts, { number: null })).toBe(contexts[0]);
  expect(pickContext(contexts, { picked: "root-a", number: "NUMBER-B" })).toBe(contexts[0]);
  expect(pickContext([], {})).toBeUndefined();
});

test("a link keeps any name readable and leaves out what is not known", () => {
  vi.stubGlobal("window", { contextPath: "ui" });
  expect(campaignLink("report-assistant", "NUMBER-A", "A & B")).toBe("/ui/employee/dss/report-assistant?campaignNumber=NUMBER-A&campaignName=A+%26+B");
  expect(campaignLink("report-assistant")).toBe("/ui/employee/dss/report-assistant?campaignNumber=&campaignName=");
});
