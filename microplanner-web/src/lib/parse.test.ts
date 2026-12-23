import { describe, expect, it } from "vitest";
import { parseCount, parseNumber, parsePosition } from "./parse";

describe("parseNumber", () => {
  it("reads numbers, with spaces around them", () => {
    expect(parseNumber("1040")).toBe(1040);
    expect(parseNumber(" 2.5 ")).toBe(2.5);
    expect(parseNumber("-3")).toBe(-3);
  });

  it("gives null for empty or non-numeric text", () => {
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("   ")).toBeNull();
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("Infinity")).toBeNull();
  });
});

describe("parseCount", () => {
  it("takes whole numbers above zero only", () => {
    expect(parseCount("480")).toBe(480);
    expect(parseCount("0")).toBeNull();
    expect(parseCount("-5")).toBeNull();
    expect(parseCount("4.5")).toBeNull();
    expect(parseCount("")).toBeNull();
  });
});

describe("parsePosition", () => {
  it("is null when neither field is filled", () => {
    expect(parsePosition("", "  ")).toBeNull();
  });

  it("reads a latitude and a longitude", () => {
    expect(parsePosition("10.06", "15.16")).toEqual({ latitude: 10.06, longitude: 15.16 });
  });

  it("is invalid with one field, text, or a value off the globe", () => {
    expect(parsePosition("10.06", "")).toBe("invalid");
    expect(parsePosition("north", "15")).toBe("invalid");
    expect(parsePosition("91", "15")).toBe("invalid");
    expect(parsePosition("10", "181")).toBe("invalid");
  });
});
