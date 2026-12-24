import { useState } from "react";
import { BASENAME } from "../../config/appConfig";
import { DIGIT_HCM_ORG, STATUS_LABEL, orgKey } from "./model";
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

/**
 * The organisation that runs a campaign: the logo its partner set, else initials on a colour of its own. HCM Console
 * campaigns that name no organisation show the DIGIT logo (see orgKey). Decorative: the name is in the text next to it.
 */
export const OrgBadge = ({ campaign, size = "md" }) => {
  const { organisation } = useCalendarText();
  const name = campaign.organisation;
  const logo = campaign.organisationLogo;
  const [broken, setBroken] = useState(""); // a logo that did not load: the initials show instead
  if (logo && logo !== broken) {
    return (
      <span className={`hcal-logo hcal-logo--${size} hcal-logo--own`} title={organisation(campaign)}>
        <img src={logo} alt="" onError={() => setBroken(logo)} />
      </span>
    );
  }
  if (orgKey(campaign) === DIGIT_HCM_ORG) {
    return (
      <span className={`hcal-logo hcal-logo--${size} hcal-logo--digit`} title={organisation(campaign)}>
        <img src={`${BASENAME}/digit-logo.png`} alt="" />
      </span>
    );
  }
  return (
    <span className={`hcal-logo hcal-logo--${size}`} style={{ "--org": colourFor(name) }} title={organisation(campaign)}>
      <span aria-hidden="true">{name ? initials(name) : "?"}</span>
    </span>
  );
};

/** Where a campaign is planned, as the prototype's small pill, coloured by platform. */
export const SourceTag = ({ source, prefix = false }) => {
  const { t, source: label, sourceShort } = useCalendarText();
  return <span className={`hcal-src hcal-src--${source}`}>{prefix ? t("SHCC_SOURCE_PREFIX", { source: sourceShort(source) }) : label(source)}</span>;
};

/** A campaign's status as the prototype's small pill: green while running, then planned, confirmed, completed. */
export const StatusTag = ({ status }) => {
  const { t } = useCalendarText();
  return <span className={`hcal-status hcal-status--${status}`}>{t(STATUS_LABEL[status])}</span>;
};
