import { describe, expect, it } from "vitest";
import { NAV, hrefFor, pageFor, parse } from "./route";

describe("route", () => {
  it("reads pages and flag links from the address", () => {
    expect(parse("")).toEqual({ page: "home", flag: null });
    expect(parse("#/rules")).toEqual({ page: "rules", flag: null });
    expect(parse("#/flags/12")).toEqual({ page: "flags", flag: 12 });
    expect(parse("#flag-12")).toEqual({ page: "flags", flag: 12 }); // alerts already sent use this
  });
  it("treats anything unknown or odd as the home page or the list, never as a flag number", () => {
    expect(parse("#/nope")).toEqual({ page: "home", flag: null });
    expect(parse("#/flags/abc")).toEqual({ page: "flags", flag: null });
    expect(parse("#/flags/1; drop")).toEqual({ page: "flags", flag: null });
    expect(parse("#/campaigns/a%2Fb/x")).toEqual({ page: "campaigns", flag: null });
    expect(parse("#flag-abc")).toEqual({ page: "home", flag: null });
    expect(parse("#/flags/12345678901")).toEqual({ page: "flags", flag: null });
  });
  it("writes addresses that read back the same", () => {
    for (const r of [
      { page: "metrics", flag: null },
      { page: "flags", flag: 5 },
      { page: "home", flag: null },
      { page: "campaigns", flag: null, campaign: "ka-azt-2025-02" },
      { page: "campaigns", flag: null, campaign: "SMC-2026-C1", team: "T-NORTH" },
      { page: "campaigns", flag: null, campaign: "ka-azt-2025-02", problem: "ODD_HOURS" },
    ] as const) {
      expect(parse(hrefFor(r))).toEqual(r);
    }
  });
  it("gives a supervisor the flags as home and the manager the campaigns", () => {
    expect(pageFor("supervisor", "home")).toBe("flags");
    expect(pageFor("supervisor", "today")).toBe("flags");
    expect(pageFor("manager", "home")).toBe("campaigns");
    expect(NAV.supervisor.map((p) => p.page)).not.toContain("metrics");
  });
});
