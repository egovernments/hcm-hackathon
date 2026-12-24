import { act, fireEvent, render, screen } from "@testing-library/react";
import Globe from "./Globe";

// jsdom has no PointerEvent, so pointer events would arrive without coordinates.
if (!window.PointerEvent) {
  window.PointerEvent = class PointerEvent extends MouseEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  };
}

// A 20° square around 0°N 0°E, drawn clockwise as d3 expects.
const SQUARE = {
  type: "Feature",
  properties: { iso: "AAA", name: "Square" },
  geometry: { type: "Polygon", coordinates: [[[-10, -10], [-10, 10], [10, 10], [10, -10], [-10, -10]]] },
};
const countries = [{ code: "AAA", name: "Square", lat: 0, lng: 0 }];
const info = new Map([["AAA", { colour: "#123456", live: true }]]);

// Every drawing call is accepted.
const fakeContext = () =>
  new Proxy(
    {},
    {
      get: (target, prop) => {
        if (!(prop in target)) target[prop] = prop === "createRadialGradient" ? () => ({ addColorStop: () => {} }) : jest.fn();
        return target[prop];
      },
      set: (target, prop, value) => {
        target[prop] = value;
        return true;
      },
    }
  );

let frames;
let clock;
const runFrames = (count) => {
  for (let i = 0; i < count; i += 1) {
    clock += 50;
    const queued = frames;
    frames = [];
    queued.forEach((fn) => fn(clock));
  }
};

const renderGlobe = (props = {}) => {
  const handlers = { onHover: jest.fn(), onPick: jest.fn() };
  const utils = render(
    <Globe world={[SQUARE]} countries={countries} info={info} picked={null} hover={null} tip={(code) => <span>tip {code}</span>} {...handlers} {...props} />
  );
  const canvas = document.querySelector(".hcal-globe-cv");
  return { ...utils, ...handlers, canvas };
};

beforeEach(() => {
  frames = [];
  clock = performance.now();
  global.requestAnimationFrame = jest.fn((fn) => frames.push(fn));
  global.cancelAnimationFrame = jest.fn();
  HTMLCanvasElement.prototype.getContext = jest.fn(() => fakeContext());
  Object.defineProperty(HTMLCanvasElement.prototype, "clientWidth", { configurable: true, get: () => 200 });
  HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 });
  window.matchMedia = jest.fn(() => ({ matches: false }));
});

afterEach(() => {
  delete HTMLCanvasElement.prototype.clientWidth;
});

describe("Globe", () => {
  it("turns towards the picked country, then picks and hovers it at the centre", () => {
    const { canvas, onPick, onHover } = renderGlobe({ picked: "AAA" });
    act(() => runFrames(80));
    expect(canvas.width).toBe(200);

    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 100 });
    expect(onHover).toHaveBeenLastCalledWith("AAA");
    expect(canvas.style.cursor).toBe("pointer");

    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 100 });
    expect(onPick).toHaveBeenCalledWith("AAA");

    fireEvent.pointerLeave(canvas);
    expect(onHover).toHaveBeenLastCalledWith(null);
  });

  it("draws only while it can be seen", () => {
    const real = window.IntersectionObserver;
    let see;
    window.IntersectionObserver = class {
      constructor(tell) {
        see = (isIntersecting) => tell([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {}
    };
    // Cancelled frames must not run, as in a browser.
    const cancel = window.cancelAnimationFrame;
    window.cancelAnimationFrame = () => {
      frames = [];
    };
    const { unmount } = renderGlobe();
    expect(frames).toHaveLength(0);
    act(() => see(true));
    act(() => runFrames(2));
    expect(frames).toHaveLength(1);
    act(() => see(false));
    expect(frames).toHaveLength(0);
    unmount();
    window.IntersectionObserver = real;
    window.cancelAnimationFrame = cancel;
  });

  it("shows the tip for the country in focus", () => {
    renderGlobe({ hover: "AAA" });
    expect(screen.getByText("tip AAA")).toBeInTheDocument();
  });

  it("turns to a clicked empty spot instead of picking, and spins after a drag", () => {
    const { canvas, onPick, onHover } = renderGlobe();
    act(() => runFrames(2));
    // The edge of the disc is sea.
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 8 });
    expect(canvas.style.cursor).toBe("grab");
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 8, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 8 });
    expect(onPick).not.toHaveBeenCalled();
    act(() => runFrames(40));

    fireEvent.pointerDown(canvas, { clientX: 50, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 90, clientY: 90 });
    fireEvent.pointerUp(canvas, { clientX: 90, clientY: 90 });
    expect(onPick).not.toHaveBeenCalled();
    expect(onHover).not.toHaveBeenCalledWith("AAA");
    act(() => runFrames(40));
  });

  it("lets go when the browser takes a swipe over to scroll the page", () => {
    const { canvas, onHover } = renderGlobe({ picked: "AAA" });
    act(() => runFrames(80));
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerCancel(canvas, { pointerId: 1 });
    // Not dragging any more: moving over a country names it again.
    fireEvent.pointerMove(canvas, { clientX: 100, clientY: 100 });
    expect(onHover).toHaveBeenLastCalledWith("AAA");
  });

  it("turns with a trackpad swipe, but leaves mouse wheels and pinch zoom to the page", () => {
    const { canvas } = renderGlobe();
    const swipe = new WheelEvent("wheel", { deltaX: 12, deltaY: 3, deltaMode: 0, cancelable: true });
    canvas.dispatchEvent(swipe);
    expect(swipe.defaultPrevented).toBe(true);

    const mouse = new WheelEvent("wheel", { deltaX: 0, deltaY: 100, deltaMode: 0, cancelable: true });
    canvas.dispatchEvent(mouse);
    expect(mouse.defaultPrevented).toBe(false);

    const pinch = new WheelEvent("wheel", { deltaX: 2, deltaY: 2, ctrlKey: true, cancelable: true });
    canvas.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(false);
    act(() => runFrames(5));
  });

  it("pauses and plays, and starts paused when the reader prefers less motion", () => {
    window.matchMedia = jest.fn(() => ({ matches: true }));
    renderGlobe();
    const button = screen.getByRole("button", { name: "SHCC_GLOBE_PLAY" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "SHCC_GLOBE_PAUSE" })).toHaveAttribute("aria-pressed", "false");
  });

  it("draws nothing and stays quiet where canvas is not available", () => {
    HTMLCanvasElement.prototype.getContext = jest.fn(() => null);
    const { unmount } = renderGlobe();
    expect(global.requestAnimationFrame).not.toHaveBeenCalled();
    unmount();
  });

  it("picks the hovered country when a click lands just off it", () => {
    const { canvas, onPick } = renderGlobe({ hover: "AAA" });
    act(() => runFrames(2));
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 8, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 8 });
    expect(onPick).toHaveBeenCalledWith("AAA");
  });

  it("can keep still while a country is hovered, still showing its tip", () => {
    const { canvas, onPick } = renderGlobe({ hover: "AAA", turnOnHover: false });
    act(() => runFrames(5));
    expect(screen.getByText("tip AAA")).toBeInTheDocument();
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 100 });
    expect(onPick).toHaveBeenCalledWith("AAA");
  });

  it("waits, without throwing, while the canvas has no width (as while a page lays out or leaves)", () => {
    Object.defineProperty(HTMLCanvasElement.prototype, "clientWidth", { configurable: true, get: () => 0 });
    const ctx = fakeContext();
    // Like a real canvas: a negative radius throws.
    ctx.createRadialGradient = jest.fn((x0, y0, r0) => {
      if (r0 < 0) throw new Error("IndexSizeError: The r0 provided is less than 0.");
      return { addColorStop: () => {} };
    });
    HTMLCanvasElement.prototype.getContext = jest.fn(() => ctx);
    renderGlobe();
    expect(() => act(() => runFrames(3))).not.toThrow();
    expect(ctx.createRadialGradient).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
  });

  it("stops drawing when it is removed", () => {
    const { unmount } = renderGlobe();
    unmount();
    expect(global.cancelAnimationFrame).toHaveBeenCalled();
  });
});
