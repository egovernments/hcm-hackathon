// Dragging one bar of the month onto another, with a mouse or pen. Touch keeps scrolling: phones use a button instead.
const START = 6; // pixels, so that a click stays a click
let active = false;
export const isDragging = () => active;

/**
 * grid: the month. canDrag(id): may this bar be picked up. check(from, to): {ok, kind, text} for a bar under the mouse.
 * drop(from, to): both bars are let go of. refuse(text): the drop is not possible. start(): the drag begins.
 */
export const enableDrag = (grid, { canDrag, check, drop, refuse, start }) => {
  grid.addEventListener("pointerdown", (e) => {
    const bar = e.target.closest?.(".bar");
    if (!bar || e.button !== 0 || e.pointerType === "touch" || !canDrag(bar.dataset.id)) return;
    const from = bar.dataset.id, x0 = e.clientX, y0 = e.clientY;
    let ghost = null, over = null, answer = null;
    const bars = () => [...grid.querySelectorAll(".bar")];
    const begin = () => {
      active = true; start();
      ghost = document.createElement("div"); ghost.id = "ghost"; ghost.className = bar.className;
      const name = document.createElement("strong"), hint = document.createElement("span");
      name.textContent = bar.dataset.name || ""; ghost.append(name, hint);
      document.body.append(ghost); grid.classList.add("dragging");
      bars().forEach((b) => { const r = b.dataset.id === from ? null : check(from, b.dataset.id); b.classList.add(!r ? "held" : r.ok ? `can-${r.kind}` : "cannot"); });
    };
    const move = (m) => {
      if (!active && Math.hypot(m.clientX - x0, m.clientY - y0) < START) return;
      if (!active) begin();
      m.preventDefault();
      ghost.style.left = `${Math.min(m.clientX + 12, innerWidth - ghost.offsetWidth - 8)}px`; ghost.style.top = `${Math.min(m.clientY + 14, innerHeight - ghost.offsetHeight - 8)}px`;
      const edge = m.clientY < 60 ? -14 : m.clientY > innerHeight - 40 ? 14 : 0;
      if (edge) scrollBy(0, edge);
      const at = document.elementFromPoint(m.clientX, m.clientY)?.closest(".bar"), to = at && grid.contains(at) && at.dataset.id !== from ? at.dataset.id : null;
      if (to === over && ghost.lastChild.textContent) return;
      over = to; answer = to ? check(from, to) : null;
      bars().forEach((b) => b.classList.toggle("target", b.dataset.id === to && Boolean(answer?.ok)));
      ghost.lastChild.textContent = answer?.text || "Drop on another campaign to merge"; ghost.dataset.state = answer ? (answer.ok ? "yes" : "no") : "";
    };
    const stop = () => {
      ["pointermove", "pointerup", "pointercancel"].forEach((type, i) => removeEventListener(type, [move, up, stop][i]));
      removeEventListener("keydown", key, true); removeEventListener("blur", stop);
      ghost?.remove(); grid.classList.remove("dragging");
      bars().forEach((b) => b.classList.remove("held", "cannot", "can-clash", "can-combine", "target"));
      active = false;
    };
    const up = () => {
      const was = active, to = over, said = answer;
      stop();
      if (!was) return;
      // Letting go of the bar is not a click on it
      const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
      addEventListener("click", swallow, { capture: true, once: true }); setTimeout(() => removeEventListener("click", swallow, true), 0);
      if (to) { if (said.ok) drop(from, to); else refuse(said.text); }
    };
    const key = (k) => { if (k.key === "Escape" && active) { k.stopPropagation(); k.preventDefault(); stop(); } };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", stop); addEventListener("keydown", key, true); addEventListener("blur", stop);
  });
};
