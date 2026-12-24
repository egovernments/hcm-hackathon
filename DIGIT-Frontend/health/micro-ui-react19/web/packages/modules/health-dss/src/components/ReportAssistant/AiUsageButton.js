import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../configs/reportAssistant/keys";
import { canSeeUsage } from "../../services/reportAssistant/usage";
import PreviewPopup from "./live/PreviewPopup";
import UsagePanel from "./live/UsagePanel";

/** For audit roles: the AI usage button beside the notifications, and the window it opens over the page. */
const AiUsageButton = ({ client, context, me }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!canSeeUsage(context)) return null;

  return (
    <div className="ra-ai-usage">
      <button type="button" className="ra-bell-button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M4 20V10h4v10zm6 0V4h4v16zm6 0v-7h4v7z" />
        </svg>
        <span>{t(RA.TAB_AI_USAGE)}</span>
      </button>
      {open && (
        <PreviewPopup title={t(RA.TAB_AI_USAGE)} subtitle={context.campaignName} className="ra-popup-compact" onClose={() => setOpen(false)}>
          <div className="ra-ai-usage-body">
            <UsagePanel client={client} context={context} me={me} />
          </div>
        </PreviewPopup>
      )}
    </div>
  );
};

AiUsageButton.propTypes = {
  client: PropTypes.object.isRequired,
  me: PropTypes.string,
  context: PropTypes.shape({ campaignName: PropTypes.string, features: PropTypes.arrayOf(PropTypes.string) }).isRequired,
};

export default AiUsageButton;
