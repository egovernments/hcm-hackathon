/** Small icons of My Campaigns (Material Design paths, as the design prototype draws them). Decorative only. */
const svg = (d, size = 18, viewBox = "0 0 24 24") => (
  <svg width={size} height={size} viewBox={viewBox} aria-hidden="true" focusable="false">
    <path fill="currentColor" d={d} />
  </svg>
);

export const PencilIcon = ({ size = 12 }) =>
  svg("M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z", size);
