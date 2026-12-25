/** May this page be drawn inside a frame? Only directly in our own feedback page: same origin, path under /feedback/. In every other frame the window follows, as before. */
export function inFeedback(w: Window): boolean {
  try { return w.self !== w.top && w.parent === w.top && w.top!.location.origin === w.location.origin && w.top!.location.pathname.startsWith("/feedback/"); } catch { return false; } // another site's frame doesn't let anybody read its address
}
