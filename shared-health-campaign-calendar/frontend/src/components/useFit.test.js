import { useRef } from "react";
import { act, render, screen } from "@testing-library/react";
import useFit, { cutShort, wrapped } from "./useFit";

// Draws its step; `fits(step)` says whether that step fits.
const Box = ({ fits, k = "" }) => {
  const ref = useRef(null);
  const step = useFit(ref, 3, () => !fits(step), k);
  return (
    <p ref={ref} data-testid="box">
      step {step}
    </p>
  );
};

describe("useFit", () => {
  it("keeps the largest when it fits", () => {
    render(<Box fits={() => true} />);
    expect(screen.getByTestId("box")).toHaveTextContent("step 0");
  });

  it("steps down until one fits, and stops at the last", () => {
    const { unmount } = render(<Box fits={(s) => s >= 1} />);
    expect(screen.getByTestId("box")).toHaveTextContent("step 1");
    unmount();
    render(<Box fits={() => false} />);
    expect(screen.getByTestId("box")).toHaveTextContent("step 2");
  });

  it("starts again from the largest for a new key or a new window width", () => {
    let wide = false;
    const { rerender } = render(<Box fits={(s) => wide || s >= 2} k="en" />);
    expect(screen.getByTestId("box")).toHaveTextContent("step 2");
    wide = true;
    rerender(<Box fits={(s) => wide || s >= 2} k="fr" />);
    expect(screen.getByTestId("box")).toHaveTextContent("step 0");
    wide = false;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByTestId("box")).toHaveTextContent("step 2");
    wide = true;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByTestId("box")).toHaveTextContent("step 0");
  });
});

describe("cutShort and wrapped", () => {
  it("tell when content is wider than its box", () => {
    expect(cutShort(null)).toBe(false);
    expect(cutShort({ scrollWidth: 120, clientWidth: 100 })).toBe(true);
    expect(cutShort({ scrollWidth: 100, clientWidth: 100 })).toBe(false);
  });

  it("tell when a row's children sit on more than one line", () => {
    const at = (...tops) => ({ children: tops.map((top) => ({ getBoundingClientRect: () => ({ top }) })) });
    expect(wrapped(at(10, 11))).toBe(false);
    expect(wrapped(at(10, 50))).toBe(true);
    expect(wrapped(at())).toBe(false);
  });
});
