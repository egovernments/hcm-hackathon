/** The HCM logo, drawn here so the page fetches nothing from another site. */
export const HcmLogo = ({ height = 48 }) => (
  <svg className="fw-hcm-logo" height={height} viewBox="0 0 156 42" role="img" aria-label="HCM">
    <g fill="#f9a11b">
      <circle cx="6" cy="6" r="5.5" />
      <rect x="15" y="0.5" width="18" height="11" rx="5.5" />
    </g>
    <g fill="#0b75bc">
      <circle cx="14" cy="20" r="5.5" />
      <circle cx="27.5" cy="20" r="5.5" />
    </g>
    <circle cx="27.5" cy="34" r="5.5" fill="#12a150" />
    <text x="43" y="38" fill="#14526b" fontSize="52" fontWeight="700" textLength="112" lengthAdjust="spacingAndGlyphs">HCM</text>
  </svg>
);
