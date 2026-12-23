import { expect, test } from "vitest";
import { reportTenant } from "./tenant";

const configs = (settings) => ({ getConfig: (key) => settings[key] });

test("uses the signed-in user's tenant by default", () => {
  expect(reportTenant(configs({}), "aa")).toBe("aa");
  expect(reportTenant(undefined, "aa")).toBe("aa");
});

test("a deployment can name another tenant", () => {
  expect(reportTenant(configs({ REPORT_TENANT_ID: "bb" }), "aa")).toBe("bb");
});
