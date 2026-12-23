import { describe, expect, it } from "vitest";
import { campaignLabel, campaignNumber } from "./campaign";

describe("campaign labels", () => {
  it("reads back the number from a label, even when the name has brackets", () => {
    const label = campaignLabel({ campaign: "C-1", name: "Round (two)" });
    expect(label).toBe("Round (two) (C-1)");
    expect(campaignNumber(label)).toBe("C-1");
  });

  it("accepts a typed number", () => {
    expect(campaignNumber("  C-2 ")).toBe("C-2");
    expect(campaignLabel({ campaign: "C-2" })).toBe("C-2");
  });
});
