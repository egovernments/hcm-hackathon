import { describe, expect, it } from "vitest";
import { mergeColumns, move } from "./columns";

describe("move", () => {
  it("moves a column without changing the original", () => {
    const columns = ["a", "b", "c"];
    expect(move(columns, 0, 2)).toEqual(["b", "c", "a"]);
    expect(columns).toEqual(["a", "b", "c"]);
  });

  it("ignores a position outside the list", () => {
    expect(move(["a"], 0, 3)).toEqual(["a"]);
  });
});

describe("mergeColumns", () => {
  it("keeps the order on screen and adds new columns at the end", () => {
    expect(mergeColumns(["c", "a"], ["a", "b", "c"])).toEqual(["c", "a", "b"]);
  });

  it("drops columns that were unticked", () => {
    expect(mergeColumns(["a", "b"], ["b"])).toEqual(["b"]);
  });
});
