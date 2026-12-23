import { expect, test } from "vitest";
import { formatNumber, isoDay, nameOf } from "./format";

test("numbers follow the user's language", () => {
  expect(formatNumber(48000, "en_IN")).toBe("48,000");
  expect(formatNumber(1200, "fr_FR").replace(/\s/g, " ")).toBe("1 200");
});

test("a saved name wins over a translation key", () => {
  const t = (key) => `translated ${key}`;
  expect(nameOf({ name: "Mine", nameKey: "KEY" }, t)).toBe("Mine");
  expect(nameOf({ nameKey: "KEY" }, t)).toBe("translated KEY");
});

test("dates are written for date inputs", () => {
  expect(isoDay(new Date(2026, 11, 23, 0, 30))).toBe("2026-12-23");
});
