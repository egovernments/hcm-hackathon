/** Icons of Add Campaign's own markup (way cards, stage tiles, summary): Material Design paths, as DIGIT's icon set. Decorative. */
import { BASENAME } from "../../config/appConfig";
const PATHS = {
  check: "M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
  edit: "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z",
  cloudUpload:
    "M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM14 13v4h-4v-4H7l5-5 5 5h-3z",
  calendar:
    "M20 3h-1V1h-2v2H7V1H5v2H4c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 18H4V8h16v13z",
  place:
    "M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z",
  schedule:
    "M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z",
  checkCircle:
    "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z",
  playCircle:
    "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z",
  public:
    "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z",
  summary:
    "M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z",
};

export const AddIcon = ({ name, size = 20, className }) => (
  <svg
    className={`ux-icon ${className || ""}`.trim()}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    aria-hidden="true"
    focusable="false"
  >
    <path fill="currentColor" d={PATHS[name] || ""} />
  </svg>
);

/** The platforms' own logos, in public/ (design prototype Connect LOGOS). HCM campaigns carry DIGIT's. */
const LOGOS = {
  DHIS2: "integrations/dhis2.svg",
  COMMCARE: "integrations/commcare.png",
  REVEAL: "integrations/reveal.png",
  HCM: "digit-logo.png",
};
/** The address of a platform's logo ("dhis2" or "DHIS2"), or null when the calendar has none. */
export const logoOf = (k) => (LOGOS[String(k || "").toUpperCase()] ? `${BASENAME}/${LOGOS[String(k).toUpperCase()]}` : null);

/** A platform's mark when it has no logo: its initials on its colour. */
const MARKS = {
  DHIS2: { mark: "D2", colour: "#234F72", tint: "#E6EEF5" },
  COMMCARE: { mark: "CC", colour: "#175C39", tint: "#E4F2EA" },
  REVEAL: { mark: "R", colour: "#563889", tint: "#EFE9F7" },
};

/** A platform's mark (design prototype PlatformMark): its logo, three quarters of `size` tall, else its initials. */
export const PlatformMark = ({ k, size = 40 }) => {
  const logo = logoOf(k);
  if (logo)
    return (
      <span className="ac-mark is-logo" style={{ height: size * 0.75 }} aria-hidden="true">
        <img src={logo} alt="" />
      </span>
    );
  const m = MARKS[k] || {
    mark: String(k || "?").slice(0, 2),
    colour: "#505A5F",
    tint: "#EEF0F1",
  };
  return (
    <span
      className="ac-mark"
      style={{
        width: size,
        height: size,
        background: m.tint,
        color: m.colour,
        fontSize: size * 0.36,
      }}
      aria-hidden="true"
    >
      {m.mark}
    </span>
  );
};
