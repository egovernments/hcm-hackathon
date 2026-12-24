import { render, screen } from "@testing-library/react";
import ButtonBar, { liftFor } from "./ButtonBar";

// Kalenda's button: 56 high, 20 from the bottom.
const kalenda = (lift, height) => ({ top: height - 76 - lift, bottom: height - 20 - lift });

describe("liftFor", () => {
  it("moves above a bar in the middle of the screen (a short form)", () => {
    const bar = { top: 511, bottom: 572, right: 1141 };
    const lift = liftFor(bar, 1210, 653);
    expect(kalenda(lift, 653).bottom).toBe(bar.top - 12);
  });

  it("moves above a bar at the bottom of the screen", () => {
    const bar = { top: 720, bottom: 800, right: 1200 };
    expect(kalenda(liftFor(bar, 1280, 800), 800).bottom).toBe(708);
  });

  it("stays in its corner when there is room below, beside or above the bar", () => {
    expect(liftFor({ top: 500, bottom: 580, right: 1200 }, 1280, 900)).toBe(0);
    expect(liftFor({ top: 720, bottom: 800, right: 900 }, 1280, 800)).toBe(0);
    expect(liftFor({ top: 900, bottom: 980, right: 1200 }, 1280, 800)).toBe(0);
  });

  it("never leaves the screen", () => {
    expect(kalenda(liftFor({ top: 10, bottom: 290, right: 300 }, 320, 300), 300).top).toBeGreaterThanOrEqual(0);
  });
});

describe("ButtonBar", () => {
  const lift = () => document.documentElement.style.getPropertyValue("--ca-lift");

  it("tells Kalenda its place while it is shown, also when one bar follows another", () => {
    const { rerender, unmount } = render(<ButtonBar key="a" className="ac-bar"><button>Continue</button></ButtonBar>);
    expect(screen.getByText("Continue").parentElement).toHaveClass("ac-bar");
    expect(lift()).toMatch(/px$/);
    rerender(<ButtonBar key="b" className="sf-actions"><button>Next</button></ButtonBar>);
    expect(lift()).toMatch(/px$/);
    unmount();
    expect(lift()).toBe("");
  });
});
