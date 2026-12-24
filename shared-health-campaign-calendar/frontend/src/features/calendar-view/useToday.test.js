import { act, renderHook } from "@testing-library/react";
import { todayDay } from "./dates";
import { useToday } from "./useToday";

describe("useToday", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("moves on at midnight while the page stays open", () => {
    jest.setSystemTime(new Date(2026, 11, 24, 23, 59, 30));
    const { result } = renderHook(() => useToday());
    const first = result.current;
    expect(first).toBe(todayDay(new Date(2026, 11, 24)));
    act(() => jest.advanceTimersByTime(60_000));
    expect(result.current).toBe(first + 1);
  });

  it("is right at once when the page is looked at again", () => {
    jest.setSystemTime(new Date(2026, 11, 24, 12));
    const { result } = renderHook(() => useToday());
    const first = result.current;
    jest.setSystemTime(new Date(2026, 11, 26, 9));
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(result.current).toBe(first + 2);
  });
});
