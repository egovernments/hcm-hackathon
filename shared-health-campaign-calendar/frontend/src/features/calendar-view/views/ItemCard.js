import { diseaseOf, TONE_LABEL } from "../model";
import { sharedDaysCount } from "../overlaps";
import { OrgBadge } from "../parts";
import { useCalendarText } from "../text";

/**
 * One campaign in the day and week views, as the prototype's card (a plain button): organisation and status
 * on top, then the campaign's kind, then one plain line. The disease colour runs down its left edge.
 */
const ItemCard = ({ c, title, meta, tone, onOpen }) => {
  const { t, n, organisation } = useCalendarText();
  const d = diseaseOf(c.disease);
  const shared = sharedDaysCount(c);
  const overlap = shared > 0 ? n(shared, "SHCC_OVERLAPS_WITH") : "";
  return (
    <button
      type="button"
      className={`hcal-ic is-${tone}`}
      style={{ "--c": d.colour, "--t": d.tint }}
      onClick={(e) => onOpen(c.id, e.currentTarget)}
      aria-label={[title, organisation(c), meta, t(TONE_LABEL[tone]), ...(overlap ? [overlap] : [])].join(", ")}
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
      {overlap && <span className="hcal-ov-text">{overlap}</span>}
    </button>
  );
};

export default ItemCard;
