/** Line icons for the calendar view (from the design prototype). All are decorative: aria-hidden. */
const base = (size) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
  focusable: "false",
});

const DISEASE_PATHS = {
  all: (
    <>
      <rect x="3" y="4" width="18" height="17" rx="2.5" />
      <path d="M3 9h18M8 2.5v3M16 2.5v3" />
      <path d="M7.5 13h3M13.5 13h3M7.5 17h3" />
    </>
  ),
  polio: (
    <>
      <path d="M12 3.2c3.4 4.3 5.6 7.4 5.6 10.3a5.6 5.6 0 0 1-11.2 0C6.4 10.6 8.6 7.5 12 3.2Z" />
      <path d="M9.4 14.2a2.7 2.7 0 0 0 2.4 2.6" />
    </>
  ),
  measles: (
    <>
      <circle cx="12" cy="12" r="5" />
      <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" />
      <circle cx="10.6" cy="10.8" r=".9" fill="currentColor" />
      <circle cx="13.6" cy="13.2" r=".9" fill="currentColor" />
    </>
  ),
  malaria: (
    <>
      <ellipse cx="12" cy="13.5" rx="1.8" ry="5" />
      <circle cx="12" cy="7" r="1.6" />
      <path d="M11.3 5.6 9.4 2.8M12.7 5.6l1.9-2.8M10.4 11.5c-2.5-2.2-5.6-2.6-6.9-1.4 1.6 1.7 4.4 2.3 6.9 1.4ZM13.6 11.5c2.5-2.2 5.6-2.6 6.9-1.4-1.6 1.7-4.4 2.3-6.9 1.4ZM10.6 15.5 7 19.5M13.4 15.5l3.6 4" />
    </>
  ),
  ntd: (
    <>
      <path d="M4 16.5c2.2 0 2.2-4.2 4.4-4.2s2.2 4.2 4.4 4.2 2.2-4.2 4.4-4.2c1.5 0 2.3 1.6 2.8 3" />
      <circle cx="19.6" cy="15.3" r=".9" fill="currentColor" />
      <path d="M5 9.5c1.7-1.8 3.7-1.8 5.2 0" />
    </>
  ),
  vita: (
    <>
      <rect x="3.2" y="8.6" width="17.6" height="6.8" rx="3.4" transform="rotate(-40 12 12)" />
      <path d="m9.4 9.2 5.2 5.6" />
    </>
  ),
  other: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </>
  ),
};

export const DiseaseIcon = ({ k, size = 22, className }) => (
  <svg {...base(size)} className={className}>
    {DISEASE_PATHS[k] || DISEASE_PATHS.other}
  </svg>
);

const PATHS = {
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </>
  ),
  chevL: <path d="m14.5 6-6 6 6 6" />,
  chevR: <path d="m9.5 6 6 6-6 6" />,
  chevD: <path d="m6 9.5 6 6 6-6" />,
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5" />
    </>
  ),
  download: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  pin: (
    <>
      <path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 0 0-13 0c0 5.4 6.5 11 6.5 11Z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.6v.2" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  bell: (
    <>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15L6 16.5Z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </>
  ),
  external: (
    <>
      <path d="M13.5 4.5h6v6M19.5 4.5 11 13" />
      <path d="M17.5 14v4.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V8.5A1.5 1.5 0 0 1 6 7h4.5" />
    </>
  ),
  filter: <path d="M4.5 5.5h15l-5.8 7.2v5.6l-3.4 1.7v-7.3L4.5 5.5Z" />,
  // The prototype's solid funnel (filter panel heading).
  filterFilled: (
    <path
      fill="currentColor"
      stroke="none"
      d="M4.25 5.61C6.27 8.2 10 13 10 13v6c0 .55.45 1 1 1h2c.55 0 1-.45 1-1v-6s3.72-4.8 5.74-7.39A.998.998 0 0 0 18.95 4H5.04c-.83 0-1.3.95-.79 1.61z"
    />
  ),
  back: <path d="M19 12H5.5M11 6l-6 6 6 6" />,
  undo: <path d="M9 7.5 4.5 12 9 16.5M5 12h9.5a5 5 0 0 1 0 10H12" />,
  plus: <path d="M12 5v14M5 12h14" />,
  pause: <path d="M9 6v12M15 6v12" strokeWidth={2.4} />,
  play: <path d="M8 5.5v13l10.5-6.5L8 5.5Z" fill="currentColor" />,
};

export const Ico = ({ name, size = 18, className }) => (
  <svg {...base(size)} className={className}>
    {PATHS[name]}
  </svg>
);
