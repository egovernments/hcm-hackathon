import React from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { fill } from "../../../services/reportAssistant/insights";
import { invalidSpecText } from "../../../services/reportAssistant/reportSpec";

/** What each code of the service means to the user; other codes get the general message. */
const MESSAGES = {
  UNREACHABLE: RA.ERR_UNREACHABLE,
  SCOPE_DENIED: RA.ERR_NO_ACCESS,
  OUT_OF_SCOPE: RA.ERR_OUT_OF_AREA,
  FEATURE_NOT_ALLOWED: RA.ERR_NOT_ALLOWED,
  NOT_FOUND: RA.ERR_NOT_FOUND,
  REPORT_NOT_VISIBLE: RA.REPORT_NOT_VISIBLE,
  FORMAT_LIMIT_EXCEEDED: RA.ERR_FORMAT_LIMIT,
  HARD_LIMIT_EXCEEDED: RA.ERR_TOO_LARGE,
  LARGE_REPORT_NOT_ACKNOWLEDGED: RA.LARGE_WARNING,
  SESSION_CLOSED: RA.ERR_CHAT_CLOSED,
  CHAT_TURN_IN_PROGRESS: RA.ERR_TURN_IN_PROGRESS,
  FILE_EXPIRED: RA.ERR_FILE_EXPIRED,
  ANALYTICS_UNAVAILABLE: RA.ERR_TRY_AGAIN,
  WORKFLOW_UNAVAILABLE: RA.ERR_TRY_AGAIN,
  FILESTORE_UNAVAILABLE: RA.ERR_TRY_AGAIN,
  SCOPE_SOURCE_UNAVAILABLE: RA.ERR_TRY_AGAIN,
};

const AI_LIMITS = {
  USER_DAILY_TOKENS: RA.ERR_AI_DAILY,
  SESSION_TURNS: RA.ERR_AI_SESSION,
  TENANT_MONTHLY_COST: RA.ERR_AI_MONTH,
};

/** An error in words, with the team to turn to. Pointing at the team shows the id of the request, which finds it in the log. */
const ErrorNote = ({ error, onRetry }) => {
  const { t } = useTranslation();
  if (!error) return null;
  const latestEnd = error.params?.latestEndDate;
  const text =
    error.code === "INVALID_SPEC"
      ? invalidSpecText(error.params)
      : error.code === "AI_QUOTA_EXCEEDED"
      ? AI_LIMITS[error.params?.limit] || RA.ERR_AI_LIMIT
      : MESSAGES[error.code] || RA.ERR_GENERAL;
  return (
    <div className="ra-notice ra-error" role="alert">
      <p>{latestEnd ? fill(t(RA.SCHEDULE_ENDED_UNTIL), { date: latestEnd }) : t(text)}</p>
      {error.correlationId && (
        <p className="ra-note" title={error.correlationId}>
          {t(RA.SUPPORT_REFERENCE)}: {t(RA.SUPPORT_TEAM)}
        </p>
      )}
      {onRetry && <Button variation="secondary" size="medium" label={t(RA.RETRY)} onClick={onRetry} />}
    </div>
  );
};

ErrorNote.propTypes = {
  error: PropTypes.shape({ code: PropTypes.string, message: PropTypes.string, correlationId: PropTypes.string, params: PropTypes.object }),
  onRetry: PropTypes.func,
};

export default ErrorNote;
