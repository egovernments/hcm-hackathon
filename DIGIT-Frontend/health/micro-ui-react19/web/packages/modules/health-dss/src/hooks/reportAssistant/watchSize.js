/**
 * Calls `update` when an element changes size, one frame later: a change of layout made while the
 * browser is still reporting sizes raises "ResizeObserver loop completed with undelivered notifications".
 * Returns a function that stops watching.
 */
export const watchSize = (element, update, options) => {
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(update);
  });
  observer.observe(element, options);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
};
