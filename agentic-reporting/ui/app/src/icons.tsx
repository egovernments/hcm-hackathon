const P: Record<string, string> = {
  kpi: "M4 6h16M4 18h9M4 14h6M14 14h6", bar: "M4 5h14M4 10h9M4 15h12M4 20h5", line: "M4 17l5-6 4 3 7-9", table: "M4 5h16v14H4zM4 10h16M10 10v9", map: "M12 21s6-6 6-11a6 6 0 1 0-12 0c0 5 6 11 6 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  text: "M4 6h16M4 11h16M4 16h10", issues: "M12 4l9 16H3zM12 10v4M12 17v.5", conclusion: "M5 12l4 4L19 6", borrow: "M8 8V4h12v12h-4M4 8h12v12H4z", undo: "M9 6L4 11l5 5M4 11h10a6 6 0 0 1 6 6v1", redo: "M15 6l5 5-5 5M20 11H10a6 6 0 0 0-6 6v1",
  note: "M5 4h14v11l-5 5H5zM14 20v-5h5M8 9h8M8 13h4", up: "M12 19V5M6 11l6-6 6 6", down: "M12 5v14M6 13l6 6 6-6", trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", copy: "M8 8h12v12H8zM4 16V4h12", plus: "M12 5v14M5 12h14", x: "M6 6l12 12M18 6L6 18", search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l5 5", back: "M15 5l-7 7 7 7", chevron: "M7 10l5 5 5-5", bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c1 1 1 2 1 3h6c0-1 0-2 1-3a6 6 0 0 0-4-10z", sliders: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4", check: "M5 12l4 4L19 6",
};
export const Icon = ({ n, s = 18 }: { n: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={P[n] ?? P.text} /></svg>
);
export const Grip = () => <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor" aria-hidden="true">{[3, 9, 15].flatMap((y) => [3, 9].map((x) => <circle key={x + "-" + y} cx={x} cy={y} r="1.6" />))}</svg>;
