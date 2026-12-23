import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, Card, CardText } from "@egovernments/digit-ui-components";
import { getConfig } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { setConsent } from "../../telemetry";
import { readConsent, CONSENT } from "../../telemetry/consent";

/**
 * Says how analytics is used. When consent is required (TELEMETRY_REQUIRE_CONSENT),
 * it also lets the person change their choice at any time.
 */
const PrivacyPage = () => {
  const { t } = useTranslation();
  const [consent, setConsentState] = useState(readConsent);
  const on = consent === CONSENT.GRANTED;

  useEffect(() => {
    document.title = `${t("SHCC_PRIVACY_TITLE")} · ${t("SHCC_APP_TITLE")}`;
  }, [t]);

  const consentRequired = [true, "true"].includes(getConfig("TELEMETRY_REQUIRE_CONSENT"));

  const toggle = () => {
    setConsent(!on);
    setConsentState(on ? CONSENT.DENIED : CONSENT.GRANTED);
  };

  return (
    <main className="shcc-page">
      <h1>{t("SHCC_PRIVACY_TITLE")}</h1>
      <Card>
        {consentRequired ? (
          <>
            <CardText>{t("SHCC_PRIVACY_BODY")}</CardText>
            <CardText>
              {t("SHCC_PRIVACY_CURRENT")} <strong>{t(on ? "SHCC_PRIVACY_ON" : "SHCC_PRIVACY_OFF")}</strong>
            </CardText>
            <Button variation="secondary" label={t(on ? "SHCC_CONSENT_DECLINE" : "SHCC_CONSENT_ACCEPT")} onClick={toggle} />
          </>
        ) : (
          <CardText>{t("SHCC_PRIVACY_BODY_ALWAYS")}</CardText>
        )}
      </Card>
      <Link to={ROUTES.HOME}>{t("SHCC_BACK_HOME")}</Link>
    </main>
  );
};

export default PrivacyPage;
