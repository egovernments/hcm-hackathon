/**
 * Changes to campaigns, as the calendar service records them (GET /v1/campaign/{id}/history): what changed,
 * and the steps of overlap flags. Nothing here is made up: no history, no rows.
 */
import { CardText, Timeline, TimelineMolecule } from "@egovernments/digit-ui-components";
import { fmt, toDay } from "../calendar-view/dates";
import { titleOf } from "./CampaignCard";
import { useConsoleText } from "./useConsole";

const CAMPAIGN_ACTIONS = {
  CREATED: "SHCC_CS_HISTORY_CREATED",
  UPDATED: "SHCC_CS_HISTORY_UPDATED",
  STATUS_CHANGED: "SHCC_CS_HISTORY_STATUS_CHANGED",
  OWNER_EMAILS_STOPPED: "SHCC_CS_HISTORY_EMAILS_STOPPED",
};

/** The message key of one history step. */
export const historyKey = (item) => {
  if (item.kind === "FLAG") return item.toStatus === "RESOLVED" || item.toStatus === "ENDED" ? "SHCC_CS_HISTORY_FLAG_CLOSED" : "SHCC_CS_HISTORY_FLAG";
  return CAMPAIGN_ACTIONS[item.action] || "SHCC_CS_HISTORY_OTHER";
};

/** The steps as a DIGIT timeline (TimelineMolecule + Timeline), newest first as the service sends them. */
const HistoryList = ({ items, withCampaign = false, empty }) => {
  const { t } = useConsoleText();
  if (!items.length) return <CardText className="cs-empty-text">{empty}</CardText>;
  return (
    <div className="cs-history">
      <TimelineMolecule>
        {items.map((item, i) => {
          const day = item.time ? toDay(item.time) : null;
          const fields = item.kind !== "FLAG" && item.action === "UPDATED" ? Object.keys(item.changes || {}) : [];
          const sub = [
            withCampaign && item.campaign ? <span key="c">{titleOf(item.campaign)}</span> : null,
            fields.length > 0 ? <span key="f">{t("SHCC_CS_HISTORY_FIELDS", { fields: fields.join(", ") })}</span> : null,
            day !== null ? <em key="d">{fmt(day)}</em> : null,
          ].filter(Boolean);
          return (
            <Timeline
              key={`${item.time}-${i}`}
              variant="completed"
              className={item.kind === "FLAG" ? "is-flag" : undefined}
              label={t(historyKey(item))}
              subElements={sub}
              showConnector={i < items.length - 1}
              isLastStep={i === items.length - 1}
            />
          );
        })}
      </TimelineMolecule>
    </div>
  );
};

export default HistoryList;
