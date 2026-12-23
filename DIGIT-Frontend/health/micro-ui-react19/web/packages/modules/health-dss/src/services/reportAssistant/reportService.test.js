import { expect, test } from "vitest";
import { reportServiceUrl, toCampaign } from "./reportService";

const config = (value) => ({ getConfig: () => value });

test("there is no service address unless one is configured", () => {
  expect(reportServiceUrl(undefined)).toBe("");
  expect(reportServiceUrl(config(undefined))).toBe("");
  expect(reportServiceUrl(config("http://reports.test/v1/"))).toBe("http://reports.test/v1");
});

test("a campaign takes its HCM name, or its number when there is none", () => {
  const context = { contextId: "CMP-1", campaignStartDate: "2026-11-01", campaignEndDate: "2027-01-31" };
  expect(toCampaign(context, { "CMP-1": "Bednets" })).toEqual({ number: "CMP-1", name: "Bednets", start: "2026-11-01", end: "2027-01-31" });
  expect(toCampaign(context).name).toBe("CMP-1");
});
