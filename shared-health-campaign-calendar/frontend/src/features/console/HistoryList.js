/**
 * Updates on the partner's campaigns (design prototype CalHome "Updates" list): the changes the calendar service
 * records (GET /v1/campaign/{id}/history), what changed and the steps of overlap flags. Nothing here is made up:
 * no history, no rows. Each has a dot, filled when it is new to the partner, and a View link to that country's
 * calendar.
 */
import { CardText } from "@egovernments/digit-ui-components";
import { Link } from "react-router-dom";
import { countryPath } from "../../config/routes";
import { fmt, toDay } from "../calendar-view/dates";
import { titleOf } from "./CampaignCard";
import { useConsoleText } from "./useConsole";

const CAMPAIGN_ACTIONS = {
  CREATED: "SHCC_CS_HISTORY_CREATED",
  UPDATED: "SHCC_CS_HISTORY_UPDATED",
  STATUS_CHANGED: "SHCC_CS_HISTORY_STATUS_CHANGED",
  OWNER_EMAILS_STOPPED: "SHCC_CS_HISTORY_EMAILS_STOPPED",
};

/** What each recorded field is called; fields people never see (codes, ids) are left out. */
const FIELD_NAMES = {
  name: "SHCC_MY_FIELD_NAME",
  campaignType: "SHCC_MY_FIELD_TYPE",
  projectType: "SHCC_MY_FIELD_TYPE",
  startDate: "SHCC_MY_FIELD_START",
  endDate: "SHCC_MY_FIELD_END",
  countryKey: "SHCC_MY_FIELD_COUNTRY",
  areas: "SHCC_MY_FIELD_PLACES",
  organisationName: "SHCC_CS_FIELD_ORG_NAME",
};
const fieldKeys = (changes) => [...new Set(Object.keys(changes || {}).map((f) => FIELD_NAMES[f]).filter(Boolean))];

/** The message key of one history step. */
export const historyKey = (item) => {
  if (item.kind === "FLAG") return item.toStatus === "RESOLVED" || item.toStatus === "ENDED" ? "SHCC_CS_HISTORY_FLAG_CLOSED" : "SHCC_CS_HISTORY_FLAG";
  return CAMPAIGN_ACTIONS[item.action] || "SHCC_CS_HISTORY_OTHER";
};

/** The steps, newest first as the service sends them. isNew(item) marks the ones the partner has not read. */
const HistoryList = ({ items, withCampaign = false, empty, isNew = () => false }) => {
  const { t } = useConsoleText();
  if (!items.length) return <CardText className="cs-empty-text">{empty}</CardText>;
  return (
    <ul className="cs-list cs-updates">
      {items.map((item, i) => {
        const day = item.time ? toDay(item.time) : null;
        const fields = item.kind !== "FLAG" && item.action === "UPDATED" ? fieldKeys(item.changes) : [];
        const fresh = isNew(item);
        const c = withCampaign ? item.campaign : null;
        const text = [c ? titleOf(c) : "", fields.length ? t("SHCC_CS_HISTORY_FIELDS", { fields: fields.map((k) => t(k)).join(", ") }) : ""].filter(Boolean);
        const classes = [fresh ? "is-unread" : "", item.kind === "FLAG" ? "is-flag" : ""].filter(Boolean).join(" ");
        return (
          <li key={`${item.time}-${i}`} className={classes || undefined}>
            <div className="cs-list-text">
              <strong>
                {t(historyKey(item))}
                {day !== null && <em> {fmt(day)}</em>}
                {fresh && <span className="cs-sr">, {t("SHCC_CS_NEW_ITEM")}</span>}
              </strong>
              {text.map((x) => (
                <span key={x}>{x}</span>
              ))}
            </div>
            {c?.countryKey && (
              <Link className="cs-go" to={countryPath(c.countryKey)}>
                {t("SHCC_CS_VIEW")}
                <span className="cs-sr"> {titleOf(c)}</span>
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
};

export default HistoryList;
