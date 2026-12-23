import { namesOnly } from "./enDigitLibrary";

describe("namesOnly", () => {
  it("translates the DIGIT Dropdown's own keys and leaves names as they are", () => {
    const t = namesOnly((key) => `T(${key})`);
    expect(t("NO_RESULTS_FOUND")).toBe("T(NO_RESULTS_FOUND)");
    expect(t("Nigeria")).toBe("Nigeria");
    expect(t("St. Kitts: Nevis")).toBe("St. Kitts: Nevis");
  });
});
