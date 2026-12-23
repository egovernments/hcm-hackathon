import { diseaseOf, TONE_LABEL } from "../model";
import { OrgBadge } from "../parts";
import { useCalendarText } from "../text";

/**
 * One campaign in the day and week views, as the prototype's card (a plain button): organisation and status
 * on top, then the campaign's kind, then one plain line. The disease colour runs down its left edge.
 */
const ItemCard = ({ c, title, meta, tone, onOpen }) => {
  const { t, organisation } = useCalendarText();
  const d = diseaseOf(c.disease);
  return (
    <button
      type="button"
      className={`hcal-ic is-${tone}`}
      style={{ "--c": d.colour, "--t": d.tint }}
      onClick={(e) => onOpen(c.id, e.currentTarget)}
      aria-label={[title, organisation(c), meta, t(TONE_LABEL[tone])].join(", ")}
    >
      <span className="hcal-ic-top">
        <OrgBadge campaign={c} size="sm" />
        <span className={`hcal-ic-tag is-${tone}`}>
          {tone === "live" && <i aria-hidden="true" />}
          {t(TONE_LABEL[tone])}
        </span>
      </span>
      <strong className="hcal-ic-title">{title}</strong>
      <span className="hcal-ic-meta">{meta}</span>
    </button>
  );
};

export default ItemCard;
