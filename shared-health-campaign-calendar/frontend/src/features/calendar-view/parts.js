import { Tag } from "@egovernments/digit-ui-components";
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

/** Where a campaign is planned, as a DIGIT Tag (no icon), coloured by platform. */
export const SourceTag = ({ source, prefix = false }) => {
  const { t, source: label, sourceShort } = useCalendarText();
  return (
    <Tag
      className={`hcal-src hcal-src--${source}`}
      type="monochrome"
      stroke
      label={prefix ? t("SHCC_SOURCE_PREFIX", { source: sourceShort(source) }) : label(source)}
    />
  );
};

/** A campaign's status as a DIGIT Tag: a running campaign is the success style, every other status the plain one. */
export const StatusTag = ({ status }) => {
  const { t } = useCalendarText();
  return (
    <Tag
      className={`hcal-status hcal-status--${status}`}
      type={status === "ongoing" ? "success" : "monochrome"}
      showIcon={status === "ongoing"}
      label={t(STATUS_LABEL[status])}
    />
  );
};
