import { describe, expect, it } from "vitest";
import { inBlocks } from "./answerText";

describe("the text of an answer", () => {
  it("is paragraphs and lists", () => {
    expect(inBlocks("Two areas:\n\n- HA Beta: +22.1%\n- HA Alpha: +12%\n\nSee Review.\nThen finish.")).toEqual([
      { kind: "text", lines: ["Two areas:"] },
      { kind: "list", lines: ["HA Beta: +22.1%", "HA Alpha: +12%"] },
      { kind: "text", lines: ["See Review.", "Then finish."] },
    ]);
  });

  it("starts a new paragraph after an empty line, and keeps a minus in a sentence", () => {
    expect(inBlocks("One.\n\n-5% is less.")).toEqual([
      { kind: "text", lines: ["One."] },
      { kind: "text", lines: ["-5% is less."] },
    ]);
  });

  it("knows numbered lists, but not a sentence that starts with an amount", () => {
    expect(inBlocks("1. Open Review\n2. Answer\n\n2,141 nets.\n1.5 people")).toEqual([
      { kind: "numbered", lines: ["Open Review", "Answer"] },
      { kind: "text", lines: ["2,141 nets.", "1.5 people"] },
    ]);
  });

  it("shows no signs of formatted text", () => {
    expect(inBlocks("## Nets\n**2,141** nets in `HA Beta`\n* one").flatMap((b) => b.lines)).toEqual([
      "Nets",
      "2,141 nets in HA Beta",
      "one",
    ]);
  });
});
