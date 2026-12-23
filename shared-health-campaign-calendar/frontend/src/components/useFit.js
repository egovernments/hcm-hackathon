import { useEffect, useLayoutEffect, useState } from "react";

/**
 * The largest of `count` ways to draw something that still fits (0 is the largest), for DIGIT components whose
 * sizes are not ours to change. Before the browser paints, it steps to the next way while `tooBig(element)` says
 * the element does not fit. A new `key` (a language, a label), a new window width or the web font arriving
 * starts again from the largest.
 */
const useFit = (ref, count, tooBig, key = "") => {
  const [state, setState] = useState({ key, step: 0, tick: 0 });
  const step = state.key === key ? state.step : 0;
  useEffect(() => {
    let on = true;
    const again = () => on && setState((s) => ({ ...s, step: 0, tick: s.tick + 1 }));
    window.addEventListener("resize", again);
    document.fonts?.ready?.then(again, () => {});
    return () => {
      on = false;
      window.removeEventListener("resize", again);
    };
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && step < count - 1 && tooBig(el)) setState((s) => ({ ...s, key, step: step + 1 }));
    // tooBig is read as it is now; a new function each render is no reason to measure again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, count, key, step, state.tick]);
  return step;
};

/** Whether an element's content is wider than its box (cut short, or spilling out). */
export const cutShort = (el) => Boolean(el) && el.scrollWidth > el.clientWidth;

/** Whether a row's children have wrapped onto more than one line. */
export const wrapped = (row) => {
  const tops = [...row.children].map((c) => c.getBoundingClientRect().top);
  return tops.some((top) => Math.abs(top - tops[0]) > 2);
};

export default useFit;
