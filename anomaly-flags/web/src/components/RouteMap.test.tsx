import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouteMap } from "./RouteMap";

vi.mock("./FlagMap", () => ({
  FlagMap: ({ at }: { at?: number | null }) => <div data-testid="map">{String(at)}</div>,
}));

const T = Date.UTC(2026, 11, 24, 2, 30) / 1000; // 08:00 in India
const route = [0, 1, 2, 3].map((i) => ({ lat: 12.9, lon: 77.6, ts: T + i * 300 }));
const map = () => screen.getByTestId("map").textContent;
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("RouteMap", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("shows the whole day first, then plays it once to the end and stops", () => {
    render(<RouteMap route={route} label="m" />);
    expect(map()).toBe("null");
    click("Play the day");
    expect(map()).toBe("0");
    wait(150);
    expect(map()).toBe("1");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", expect.stringMatching(/^0?8:05/));
    wait(3000);
    expect(map()).toBe("3");
    expect(screen.getByRole("button", { name: "Play the day" })).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    click("Whole day");
    expect(map()).toBe("null");
  });
  it("can be paused, moved by hand and continued", () => {
    render(<RouteMap route={route} label="m" />);
    click("Play the day");
    click("Pause");
    wait(1000);
    expect(map()).toBe("0");
    fireEvent.change(screen.getByRole("slider"), { target: { value: "2" } });
    expect(map()).toBe("2");
    click("Continue");
    wait(150);
    expect(map()).toBe("3");
  });
  it("has no player without a route, and no timer after leaving the page", () => {
    const { unmount } = render(<RouteMap route={[]} label="m" />);
    expect(screen.queryByRole("slider")).toBeNull();
    unmount();
    const played = render(<RouteMap route={route} label="m" />);
    click("Play the day");
    played.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
