import { fmtRange } from "./dates";
import { diseaseOf, span, titleOf } from "./model";
import { sharedDaysCount } from "./overlaps";
import { OrgBadge, SourceTag } from "./parts";
import { useCalendarText } from "./text";

const WIDTH = 290;

/** Follows the pointer over a campaign in the month view. */
const HoverCard = ({ c, x, y, today, countryName }) => {
  const { t, n, locale, diseaseShort } = useCalendarText();
  const d = diseaseOf(c.disease);
  const sp = span(c);
  const left = Math.min(window.innerWidth - WIDTH - 12, Math.max(12, x - WIDTH / 2));
  const below = y + 220 < window.innerHeight;
  const when = sp.e < today ? t("SHCC_FINISHED") : sp.s <= today ? t("SHCC_STATUS_ONGOING") : n(sp.s - today, "SHCC_STARTS_IN_N_DAYS");
  const title = titleOf(c);
  const shared = sharedDaysCount(c);
  return (
    <div
      className="hcal-hover"
      role="tooltip"
      style={{ left, width: WIDTH, top: below ? y + 16 : undefined, bottom: below ? undefined : window.innerHeight - y + 16, "--c": d.colour }}
    >
      <div className="hcal-hover-top">
        <OrgBadge name={c.organisation} size="md" />
        <span className="hcal-hover-when">{when}</span>
      </div>
      <strong>{title}</strong>
      <span>
        {diseaseShort(c.disease)}
        {c.name && c.name !== title ? ` · ${c.name}` : ""}
      </span>
      <span>
        {fmtRange(sp.s, sp.e, locale)}
        {c.rounds.length > 1 ? ` · ${n(c.rounds.length, "SHCC_N_ROUNDS")}` : ""}
      </span>
      <span className="hcal-muted">{[c.areas?.join(", "), countryName(c.countryKey)].filter(Boolean).join(", ")}</span>
      {shared > 0 && <span className="hcal-ov-text">{n(shared, "SHCC_OVERLAPS_WITH")}</span>}
      <SourceTag source={c.source} />
    </div>
  );
};

export default HoverCard;
