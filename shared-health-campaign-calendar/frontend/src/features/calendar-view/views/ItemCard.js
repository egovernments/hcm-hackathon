import { Card, Tag } from "@egovernments/digit-ui-components";
import { diseaseOf, TONE_LABEL } from "../model";
import { sharedDaysCount } from "../overlaps";
import { OrgBadge } from "../parts";
import { useCalendarText } from "../text";

/**
 * One campaign in the day and week views, as a clickable DIGIT Card: organisation and status on top,
 * then the campaign's kind, then one plain line. Enter or Space opens it, like a click.
 */
const ItemCard = ({ c, title, meta, tone, onOpen }) => {
  const { t, n, organisation } = useCalendarText();
  const d = diseaseOf(c.disease);
  const shared = sharedDaysCount(c);
  const overlap = shared > 0 ? n(shared, "SHCC_OVERLAPS_WITH") : "";
  return (
    <Card
      type="secondary"
      className={`hcal-ic is-${tone}`}
      style={{ "--c": d.colour, "--t": d.tint }}
      onClick={(e) => onOpen(c.id, e.currentTarget)}
      aria-label={[title, organisation(c), meta, t(TONE_LABEL[tone]), ...(overlap ? [overlap] : [])].join(", ")}
    >
      <span className="hcal-ic-top">
        <OrgBadge name={c.organisation} size="sm" />
        <Tag className={`hcal-ic-tag is-${tone}`} type={tone === "live" ? "success" : "monochrome"} showIcon={tone === "live"} label={t(TONE_LABEL[tone])} />
      </span>
      <strong className="hcal-ic-title">{title}</strong>
      <span className="hcal-ic-meta">{meta}</span>
      {overlap && <span className="hcal-ov-text">{overlap}</span>}
    </Card>
  );
};

export default ItemCard;
