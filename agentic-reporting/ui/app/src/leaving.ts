/* A page with changes that aren't saved asks before anybody leaves it, by a link, Back or closing the tab. Imported first in main.tsx, so that it hears of a new address before the app does. */
let on = false, here = "", back = false;
export const unsaved = { get current() { return on; }, set current(v: boolean) { if (v) here = location.hash; on = v; } };
export const mayLeave = () => !on || confirm("Leave without saving your changes?");
if (typeof window !== "undefined") {
  addEventListener("beforeunload", (e) => { if (on) e.preventDefault(); });
  const heard = (e: Event) => {
    if (back) { e.stopImmediatePropagation(); if (location.hash === here && e.type === "hashchange") back = false; return; } // the way back to where they stayed
    if (!on || location.hash === here) return; if (mayLeave()) { on = false; return; }
    e.stopImmediatePropagation(); back = true; location.hash = here;
  };
  addEventListener("popstate", heard); addEventListener("hashchange", heard);
}
