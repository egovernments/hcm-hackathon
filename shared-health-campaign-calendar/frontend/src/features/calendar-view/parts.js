import { Ico } from "./icons";
import { STATUS_LABEL } from "./model";
import { useCalendarText } from "./text";

const BADGE_COLOURS = ["#0B4B66", "#8A3B12", "#0F7B5F", "#1F6FA8", "#5A4A9C", "#A3245F", "#4B5154", "#9A5200"];

const initials = (name) =>
  String(name || "?")
    .split(/[\s-]+/)
    .filter((w) => /^\p{L}/u.test(w) && !/^(of|and|the|for|de|du|des|la|le|et)$/i.test(w))
    .slice(0, 3)
    .map((w) => w[0].toUpperCase())
    .join("") || "?";

const colourFor = (name) => {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return BADGE_COLOURS[h % BADGE_COLOURS.length];
};

/** The organisation that runs a campaign, as initials on a colour of its own. */
export const OrgBadge = ({ name, size = "md", label = false }) => (
  <span className={`hcal-logo hcal-logo--${size}`} style={{ "--org": colourFor(name) }} title={name || undefined}>
    <span aria-hidden="true">{name ? initials(name) : "?"}</span>
    {label && <span className="hcal-sr">{name}</span>}
  </span>
);

export const SourceTag = ({ source, prefix = false }) => {
  const { t, source: label, sourceShort } = useCalendarText();
  return (
    <span className={`hcal-src hcal-src--${source}`}>{prefix ? t("SHCC_SOURCE_PREFIX", { source: sourceShort(source) }) : label(source)}</span>
  );
};

export const StatusTag = ({ status }) => {
  const { t } = useCalendarText();
  return <span className={`hcal-status hcal-status--${status}`}>{t(STATUS_LABEL[status])}</span>;
};

export const Check = ({ on, onChange, children, count }) => (
  <label className={`hcal-check${on ? " is-on" : ""}`}>
    <input type="checkbox" checked={on} onChange={onChange} />
    <span className="hcal-check-box" aria-hidden="true">
      {on && <Ico name="check" size={13} />}
    </span>
    <span className="hcal-check-label">{children}</span>
    {count !== undefined && <span className="hcal-check-n">{count}</span>}
  </label>
);
