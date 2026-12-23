import { Button, Tag } from "@egovernments/digit-ui-components";
import { fmtRange } from "./dates";
import { sharedDaysCount } from "./overlaps";
import { useCalendarText } from "./text";

const STATUS_NOTE = {
  CONFIRMED_CLASH: "SHCC_OVERLAP_CONFIRMED",
  COMBINE_PROPOSED: "SHCC_OVERLAP_PROPOSED",
  COMBINED: "SHCC_OVERLAP_COMBINED",
};

/** Two overlapping calendars, drawn beside a campaign that shares its days with another one in the same area. */
export const OverlapMark = ({ c }) => {
  const { n } = useCalendarText();
  const count = sharedDaysCount(c);
  if (!count) return null;
  return (
    <span className="hcal-ov-mark" title={n(count, "SHCC_OVERLAPS_WITH")} aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" focusable="false">
        <circle cx="6" cy="8" r="4" />
        <circle cx="10" cy="8" r="4" />
      </svg>
    </span>
  );
};

/** In the details of a campaign: the other campaigns in the same area at the same time. onOpen(id) opens one. */
const OverlapList = ({ overlaps, canOpen, onOpen }) => {
  const { t, n, locale } = useCalendarText();
  if (!overlaps?.length) return null;
  return (
    <section className="hcal-dx-sec hcal-ov" aria-labelledby="hcal-ov-h">
      <h3 id="hcal-ov-h">{t("SHCC_OVERLAPS_TITLE")}</h3>
      <p className="hcal-ov-lead">{t("SHCC_OVERLAPS_LEAD")}</p>
      <ul>
        {overlaps.map((o) => (
          <li key={o.id}>
            <div className="hcal-ov-top">
              <strong>{o.other.name}</strong>
              <Tag type={o.strong ? "error" : "warning"} showIcon={false} label={t(o.strong ? "SHCC_OVERLAP_STRONG" : "SHCC_OVERLAP_GOOD")} />
            </div>
            <span className="hcal-ov-when">
              {o.days ? n(o.days, "SHCC_OVERLAP_DAYS", { dates: fmtRange(o.from, o.to, locale) }) : n(o.gap, "SHCC_OVERLAP_GAP")}
            </span>
            <span>{[o.other.organisation, fmtRange(o.other.s, o.other.e, locale)].filter(Boolean).join(" · ")}</span>
            {STATUS_NOTE[o.status] && <span>{t(STATUS_NOTE[o.status])}</span>}
            {canOpen(o.other.id) && (
              <Button
                variation="link"
                size="medium"
                label={t("SHCC_OVERLAP_OPEN")}
                ariaLabel={t("SHCC_OVERLAP_OPEN_NAMED", { name: o.other.name })}
                onClick={() => onOpen(o.other.id)}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

export default OverlapList;
