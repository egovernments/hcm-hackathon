import { watchSize } from "./watchSize";

/** A ref that keeps the height of an element in a CSS variable, so that what is pinned below it knows where to start. */
export const measured = (name) => (element) => {
  if (!element) return undefined;
  // Rounded down: a hair of overlap is hidden, a hair of gap would show the rows behind.
  const update = () => document.documentElement.style.setProperty(name, `${Math.floor(element.getBoundingClientRect().height)}px`);
  return watchSize(element, update, { box: "border-box" });
};
