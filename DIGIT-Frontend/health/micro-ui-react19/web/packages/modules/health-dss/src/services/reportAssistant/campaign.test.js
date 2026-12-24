import { afterEach, expect, test, vi } from "vitest";
import { askedCampaign, campaignLink, findReport, pickContext, withOpened, withPicked } from "./campaign";
import { ReportError } from "./reportService";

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

test("a reload opens the picked campaign, also when another one has the same number", () => {
  const twins = [
    { contextId: "root-a", campaignNumber: "NUMBER-A" },
    { contextId: "root-b", campaignNumber: "NUMBER-A" },
  ];
  const address = withPicked("?campaignNumber=NUMBER-A&campaignName=A", "root-b");
  expect(pickContext(twins, askedCampaign(address))).toBe(twins[1]);
  expect(pickContext(twins, askedCampaign(withPicked(address, "root-a")))).toBe(twins[0]);
});

test("a picked campaign the user no longer has opens none, even with a number that fits", () => {
  expect(pickContext(contexts, askedCampaign("?campaignNumber=NUMBER-A&contextId=root-old"))).toBeUndefined();
});

test("a plain link from another page wins over an earlier pick, and no link opens the first campaign", () => {
  vi.stubGlobal("window", { contextPath: "ui" });
  const link = campaignLink("report-assistant", "NUMBER-B", "B");
  expect(pickContext(contexts, askedCampaign(link.slice(link.indexOf("?"))))).toBe(contexts[1]);
  expect(pickContext(contexts, askedCampaign(""))).toBe(contexts[0]);
});

test("a link keeps any name readable and leaves out what is not known", () => {
  vi.stubGlobal("window", { contextPath: "ui" });
  expect(campaignLink("report-assistant", "NUMBER-A", "A & B")).toBe("/ui/employee/dss/report-assistant?campaignNumber=NUMBER-A&campaignName=A+%26+B");
  expect(campaignLink("report-assistant")).toBe("/ui/employee/dss/report-assistant?campaignNumber=&campaignName=");
});

const answering = (answer) => ({ run: async () => answer() });

test("a shared report is found with its campaign, also when that is not the one on screen", async () => {
  const run = { id: "run-1", contextId: "root-b" };
  expect(await findReport(answering(() => ({ run })), "demo", contexts, "run-1")).toBe(run);
});

test("a report the user may not see, or of a campaign they do not have, is refused in plain words", async () => {
  const refused = answering(() => {
    throw new ReportError("NOT_FOUND", "", "ref-1");
  });
  await expect(findReport(refused, "demo", contexts, "run-1")).rejects.toMatchObject({ code: "REPORT_NOT_VISIBLE", correlationId: "ref-1" });
  const elsewhere = answering(() => ({ run: { id: "run-1", contextId: "root-x" } }));
  await expect(findReport(elsewhere, "demo", contexts, "run-1")).rejects.toMatchObject({ code: "REPORT_NOT_VISIBLE" });
});

test("another failure keeps its own meaning", async () => {
  const down = answering(() => {
    throw new ReportError("UNREACHABLE");
  });
  await expect(findReport(down, "demo", contexts, "run-1")).rejects.toMatchObject({ code: "UNREACHABLE" });
});

test("an opened report is listed once", () => {
  const own = [{ id: "run-1" }];
  expect(withOpened(own, { id: "run-2" }).map(({ id }) => id)).toEqual(["run-2", "run-1"]);
  expect(withOpened(own, { id: "run-1" })).toBe(own);
  expect(withOpened(own, null)).toBe(own);
});
