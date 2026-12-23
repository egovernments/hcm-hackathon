/** Decorative (design prototype FindArt): a globe with campaign pins and a calendar page, over the country search. */
const FindArt = () => (
  <svg className="cs-find-art" viewBox="0 0 260 120" width="260" height="120" aria-hidden="true" focusable="false">
    <ellipse cx="130" cy="112" rx="92" ry="6" fill="#eef0f1" />
    <circle cx="118" cy="58" r="48" fill="#e6eef5" />
    <path d="M86 40c8-6 18-4 22 2s-2 12 4 16 14 0 16 8-8 12-14 12-10 8-18 6-8-10-12-16-6-22 2-28z" fill="#b9cfdf" />
    <path d="M128 22c10-2 20 2 26 10s2 14-6 14-10-6-16-4-10-2-10-8 2-10 6-12z" fill="#b9cfdf" />
    <path d="M140 66c6-2 14 0 16 6s-4 14-10 16-10-4-10-10 0-10 4-12z" fill="#b9cfdf" />
    <circle cx="118" cy="58" r="48" fill="none" stroke="#0b4b66" strokeWidth="2" opacity="0.35" />
    <path d="M100 34c-6 0-10 4-10 10 0 7 10 16 10 16s10-9 10-16c0-6-4-10-10-10z" fill="#c84c0e" />
    <circle cx="100" cy="44" r="3.5" fill="#fff" />
    <path d="M146 52c-5 0-8 3-8 8 0 6 8 13 8 13s8-7 8-13c0-5-3-8-8-8z" fill="#0b4b66" />
    <circle cx="146" cy="60" r="3" fill="#fff" />
    <g transform="translate(170 30)">
      <rect x="0" y="6" width="62" height="58" rx="8" fill="#fff" stroke="#d6d5d4" />
      <rect x="0" y="6" width="62" height="16" rx="8" fill="#c84c0e" />
      <rect x="0" y="16" width="62" height="6" fill="#c84c0e" />
      <rect x="14" y="0" width="5" height="12" rx="2.5" fill="#0b4b66" />
      <rect x="43" y="0" width="5" height="12" rx="2.5" fill="#0b4b66" />
      <g fill="#eef0f1">
        <rect x="8" y="30" width="10" height="8" rx="2" />
        <rect x="26" y="30" width="10" height="8" rx="2" />
        <rect x="44" y="30" width="10" height="8" rx="2" />
        <rect x="8" y="44" width="10" height="8" rx="2" />
        <rect x="44" y="44" width="10" height="8" rx="2" />
      </g>
      <rect x="26" y="44" width="10" height="8" rx="2" fill="#fbeee8" stroke="#c84c0e" />
    </g>
    <g transform="translate(26 38)">
      <rect x="0" y="0" width="54" height="30" rx="8" fill="#fff" stroke="#d6d5d4" />
      <rect x="8" y="8" width="8" height="14" rx="2" fill="#8ac5a1" />
      <rect x="20" y="9" width="26" height="5" rx="2.5" fill="#d6d5d4" />
      <rect x="20" y="17" width="18" height="5" rx="2.5" fill="#eef0f1" />
    </g>
  </svg>
);

export default FindArt;
