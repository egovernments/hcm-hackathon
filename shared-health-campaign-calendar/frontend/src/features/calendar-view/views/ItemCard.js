import { Card, Tag } from "@egovernments/digit-ui-components";
import { diseaseOf, TONE_LABEL } from "../model";
import { OrgBadge } from "../parts";
import { useCalendarText } from "../text";

/**
 * One campaign in the day and week views, as a clickable DIGIT Card: organisation and status on top,
 * then the campaign's kind, then one plain line. Enter or Space opens it, like a click.
 */
const ItemCard = ({ c, title, meta, tone, onOpen }) => {
  const { t, organisation } = useCalendarText();
  const d = diseaseOf(c.disease);
  return (
    <Card
      type="secondary"
      className={`hcal-ic is-${tone}`}
      style={{ "--c": d.colour, "--t": d.tint }}
      onClick={(e) => onOpen(c.id, e.currentTarget)}
      aria-label={[title, organisation(c), meta, t(TONE_LABEL[tone])].join(", ")}
    >
      <span className="hcal-ic-top">
        <OrgBadge name={c.organisation} size="sm" />
        <Tag className={`hcal-ic-tag is-${tone}`} type={tone === "live" ? "success" : "monochrome"} showIcon={tone === "live"} label={t(TONE_LABEL[tone])} />
      </span>
      <strong className="hcal-ic-title">{title}</strong>
      <span className="hcal-ic-meta">{meta}</span>
    </Card>
  );
};

export default ItemCard;
