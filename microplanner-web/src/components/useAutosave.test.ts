import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { allSaved } from "../lib/saving";
import { useAutosave } from "./useAutosave";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function start(save = vi.fn((_: string) => Promise.resolve())) {
  const hook = renderHook(
    ({ value }) => useAutosave(value, { saved: "a", save, canSave: (v) => v !== "", afterMs: 500 }),
    { initialProps: { value: "a" } },
  );
  return { ...hook, save, type: (value: string) => hook.rerender({ value }) };
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it("saves once, a moment after the last change", async () => {
  const { save, type, result } = start();
  await wait(1000);
  expect(save).not.toHaveBeenCalled();
  type("ab");
  await wait(300);
  type("abc");
  expect(result.current.state).toBe("waiting");
  await wait(500);
  expect(save.mock.calls).toEqual([["abc"]]);
  expect(result.current.state).toBe("saved");
});

it("saves when the page is left, and the next page can wait for it", async () => {
  let finish = () => {};
  const { save, type, unmount } = start(vi.fn(() => new Promise<void>((done) => (finish = done))));
  type("ab");
  unmount();
  expect(save).toHaveBeenCalledExactlyOnceWith("ab");
  let loaded = false;
  const next = allSaved().then(() => (loaded = true));
  await wait(10);
  expect(loaded).toBe(false);
  finish();
  await next;
  expect(loaded).toBe(true);
});

it("does not save what makes no sense yet", async () => {
  const { save, type, result, unmount } = start();
  type("");
  await wait(1000);
  expect(await result.current.flush()).toBe(false);
  unmount();
  expect(save).not.toHaveBeenCalled();
});

it("tries again without a connection, but not when the server refuses it", async () => {
  const save = vi.fn((_: string) => Promise.resolve());
  const { type, result } = start(save);
  save.mockRejectedValueOnce(new ApiError(0, "no connection"));
  type("ab");
  await wait(500);
  expect(result.current.state).toBe("failed");
  await wait(10_000);
  expect(result.current.state).toBe("saved");
  save.mockRejectedValueOnce(new ApiError(422, "not allowed"));
  type("abc");
  await wait(60_000);
  expect(save).toHaveBeenCalledTimes(3);
  expect(result.current.error).toMatchObject({ message: "not allowed" });
});
