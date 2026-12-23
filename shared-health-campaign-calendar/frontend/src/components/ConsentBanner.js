import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { needsConsentDecision, setConsent } from "../telemetry";

/** Shown only when Google Analytics is configured and the person has not chosen yet. */
const ConsentBanner = () => {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(needsConsentDecision);

  if (!visible) return null;

  const decide = (granted) => {
    setConsent(granted);
    setVisible(false);
  };

  return (
    <div className="shcc-consent" role="region" aria-label={t("SHCC_CONSENT_LABEL")}>
      <p className="shcc-consent__text">{t("SHCC_CONSENT_TEXT")}</p>
      <div className="shcc-consent__actions">
        <Button variation="secondary" label={t("SHCC_CONSENT_DECLINE")} onClick={() => decide(false)} />
        <Button variation="primary" label={t("SHCC_CONSENT_ACCEPT")} onClick={() => decide(true)} />
      </div>
    </div>
  );
};

export default ConsentBanner;
