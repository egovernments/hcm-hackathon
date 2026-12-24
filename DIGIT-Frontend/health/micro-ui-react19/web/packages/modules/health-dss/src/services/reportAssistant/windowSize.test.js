import { afterEach, expect, test, vi } from "vitest";
import { clampSize, draggedSize, LARGE, loadSize, saveSize, steppedSize } from "./windowSize";

const screen = { width: 1280, height: 800 };
afterEach(() => vi.unstubAllGlobals());

const stubStorage = (kept = {}) =>
  vi.stubGlobal("localStorage", {
    getItem: (key) => kept[key] ?? null,
    setItem: (key, value) => (kept[key] = value),
    removeItem: (key) => delete kept[key],
  });

test("the window stays readable and inside the screen", () => {
  expect(clampSize({ width: 10, height: 10 }, screen)).toEqual({ width: 320, height: 384 });
  expect(clampSize({ width: 5000, height: 5000 }, screen)).toEqual({ width: 1232, height: 752 });
  expect(clampSize(LARGE, screen)).toEqual({ width: 960, height: 752 });
  expect(clampSize(LARGE, { width: 300, height: 300 })).toEqual({ width: 252, height: 252 });
});

test("it grows to the left and upwards", () => {
  expect(draggedSize({ width: 400, height: 500, x: 100, y: 100 }, { x: 60, y: 90 })).toEqual({ width: 440, height: 510 });
  expect(steppedSize({ width: 400, height: 500 }, "ArrowUp").height).toBeGreaterThan(500);
  expect(steppedSize({ width: 400, height: 500 }, "ArrowRight").width).toBeLessThan(400);
  expect(steppedSize({ width: 400, height: 500 }, "Tab")).toBeUndefined();
});

test("the size is remembered until the normal one is asked for", () => {
  stubStorage();
  saveSize({ width: 400, height: 500 });
  expect(loadSize()).toEqual({ width: 400, height: 500 });
  saveSize(null);
  expect(loadSize()).toBeNull();
});

test("a broken or blocked store gives the normal size", () => {
  stubStorage({ "ra-chat-size": "{oops" });
  expect(loadSize()).toBeNull();
  stubStorage({ "ra-chat-size": '{"width":"wide","height":5}' });
  expect(loadSize()).toBeNull();
  vi.stubGlobal("localStorage", undefined);
  expect(loadSize()).toBeNull();
  expect(() => saveSize({ width: 1, height: 1 })).not.toThrow();
});
