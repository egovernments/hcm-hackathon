import { expect, it } from "vitest";
import { labelsThatFit } from "./mapLabels";

const box = (id: string, x: number, room: number) => ({ id, x, y: 50, width: 60, height: 18, room });

it("leaves out names that are too wide for their place", () => {
  expect([...labelsThatFit([box("wide", 100, 80), box("tiny", 300, 20)])]).toEqual(["wide"]);
});

it("the larger place keeps its name when two lie over each other", () => {
  expect([...labelsThatFit([box("small", 100, 70), box("large", 130, 200), box("far", 400, 70)])].sort()).toEqual([
    "far",
    "large",
  ]);
});
