/**
 * The bar of a page's own buttons (Back, Continue), which Kalenda's button never covers.
 * The bar may stand anywhere: at the bottom of the screen, or higher up under a short form. So it is measured
 * each time it can have moved. When the two would meet, Kalenda moves to just above the bar; when there is
 * room, also below the bar, it stays in its corner.
 */
import { useEffect, useLayoutEffect, useRef } from "react";

const GAP = 20; // Kalenda's distance from the corner of the screen
const HEIGHT = 56; // its button
const WIDTH = 200; // its button at its widest
const AIR = 12; // kept free between it and the bar

/** How far Kalenda moves up, in pixels, for a bar at `bar` (its box on the screen) in a screen of this size. */
export const liftFor = (bar, width, height) => {
  const beside = bar.right <= width - GAP - WIDTH - AIR;
  const above = bar.bottom <= height - GAP - HEIGHT - AIR;
  const below = bar.top >= height - GAP + AIR;
  if (beside || above || below) return 0;
  // Never so far up that the button leaves the screen.
  return Math.max(0, Math.min(Math.round(height - bar.top - GAP + AIR), height - 2 * GAP - HEIGHT));
};

const ButtonBar = ({ className, children }) => {
  const ref = useRef(null);
  const place = () => {
    if (!ref.current) return;
    const { clientWidth, clientHeight } = document.documentElement;
    const lift = liftFor(ref.current.getBoundingClientRect(), clientWidth, clientHeight);
    document.documentElement.style.setProperty("--ca-lift", `${lift}px`);
  };

  useLayoutEffect(place); // the page drew something new
  // Before the next page's bar is measured, so its place is not cleared.
  useLayoutEffect(() => () => document.documentElement.style.removeProperty("--ca-lift"), []);

  useEffect(() => {
    window.addEventListener("scroll", place, { passive: true, capture: true });
    window.addEventListener("resize", place);
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    sizes?.observe(document.body);
    if (ref.current?.parentElement) sizes?.observe(ref.current.parentElement);
    return () => {
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
      sizes?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- place reads only the ref
  }, []);

  return (
    <div className={className} ref={ref}>
      {children}
    </div>
  );
};

export default ButtonBar;
