import { Link } from "react-router-dom";
import { Card, Tag } from "@egovernments/digit-ui-components";
import { fmtRange } from "../calendar-view/dates";
import { DiseaseIcon } from "../calendar-view/icons";
import { diseaseOf, span } from "../calendar-view/model";
import { Icon } from "./icons";
import { useConsoleText } from "./useConsole";

export const titleOf = (c) => c.intervention || c.name;

/** "Running now", "Starts in 3 days", "Starts in 5 weeks", "Starts in 4 months" or "Finished". */
export const useTiming = () => {
  const { t, n } = useConsoleText();
  return (s, e, today) => {
    if (e < today) return t("SHCC_CS_FINISHED");
    if (s <= today) return t("SHCC_CS_RUNNING_NOW");
    const days = s - today;
    if (days <= 14) return n(days, "SHCC_CS_STARTS_IN_DAYS");
    if (days <= 60) return n(Math.round(days / 7), "SHCC_CS_STARTS_IN_WEEKS");
    return n(Math.round(days / 30), "SHCC_CS_STARTS_IN_MONTHS");
  };
};

/**
 * A campaign as a card (design prototype "hw-camp"): a DIGIT Card inside the link, the disease band with a Tag
 * for its timing, then the name, place and dates.
 */
const CampaignCard = ({ c, to, where, sub, today }) => {
  const { t } = useConsoleText();
  const timing = useTiming();
  const d = diseaseOf(c.disease);
  const { s, e } = span(c);
  const live = s <= today && e >= today;
  return (
    <Link className="cs-camp-link" to={to}>
      <Card className="cs-camp" style={{ "--t": d.tint, "--c": d.colour }}>
        <span className="cs-camp-top">
          <span className="cs-camp-dz">
            <DiseaseIcon k={c.disease} size={16} />
            {t(d.short)}
          </span>
          <Tag className={`cs-camp-st${live ? " is-live" : ""}`} type={live ? "success" : "monochrome"} label={timing(s, e, today)} />
        </span>
        <span className="cs-camp-body">
          <strong>{titleOf(c)}</strong>
          <span>
            <Icon name="place" size={16} />
            {where}
          </span>
          <span>
            <Icon name="calendar" size={16} />
            {fmtRange(s, e)}
          </span>
          {sub && <span className="cs-camp-sub">{sub}</span>}
        </span>
      </Card>
    </Link>
  );
};

export default CampaignCard;
