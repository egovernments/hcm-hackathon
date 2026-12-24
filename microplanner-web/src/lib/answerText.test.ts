import { describe, expect, it } from "vitest";
import { inBlocks } from "./answerText";

describe("the text of an answer", () => {
  it("is paragraphs and lists", () => {
    expect(inBlocks("Two areas:\n\n- HA Beta: +22.1%\n- HA Alpha: +12%\n\nSee Review.\nThen finish.")).toEqual([
      { list: false, lines: ["Two areas:"] },
      { list: true, lines: ["HA Beta: +22.1%", "HA Alpha: +12%"] },
      { list: false, lines: ["See Review.", "Then finish."] },
    ]);
  });

  it("starts a new paragraph after an empty line, and keeps a minus in a sentence", () => {
    expect(inBlocks("One.\n\n-5% is less.")).toEqual([
      { list: false, lines: ["One."] },
      { list: false, lines: ["-5% is less."] },
    ]);
  });
});
