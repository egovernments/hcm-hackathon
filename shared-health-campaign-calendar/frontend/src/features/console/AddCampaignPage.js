/**
 * "Add Campaign" (design prototype Connect.tsx): first, how. By hand, from a CSV or Excel file, from another
 * platform, or from HCM Console. The calendar has no live connection to DHIS2, CommCare or Reveal yet, so their
 * campaigns are added by hand and marked as coming from that platform. HCM campaigns reach the calendar from
 * HCM Console itself.
 */
import { useEffect, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { AlertCard, Button, Card, CardText, Footer } from "@egovernments/digit-ui-components";
import { getConfig } from "../../config/appConfig";
import { PLATFORMS } from "./addCampaign";
import FileImport from "./FileImport";
import { Icon } from "./icons";
import ManualForm from "./ManualForm";
import { useConsoleText } from "./useConsole";

const METHODS = [
  ["manual", "edit", "SHCC_CS_METHOD_MANUAL", "SHCC_CS_METHOD_MANUAL_HINT"],
  ["file", "upload", "SHCC_CS_METHOD_FILE", "SHCC_CS_METHOD_FILE_HINT"],
  ["platform", "link", "SHCC_CS_METHOD_PLATFORM", "SHCC_CS_METHOD_PLATFORM_HINT"],
  ["hcm", "calendar", "SHCC_CS_METHOD_HCM", "SHCC_CS_METHOD_HCM_HINT"],
];

const AddCampaignPage = () => {
  const { t } = useConsoleText();
  const { me } = useOutletContext() || {};
  const [method, setMethod] = useState(null); // null | manual | file | platform | hcm
  const [platform, setPlatform] = useState("MANUAL");
  const heading = useRef(null);
  const hcm = getConfig("HCM_CONSOLE_URL");

  useEffect(() => {
    document.title = `${t("SHCC_CS_ADD_CAMPAIGN")} · ${t("SHCC_APP_TITLE")}`;
  }, [t]);
  useEffect(() => {
    if (method === null || method === "platform" || method === "hcm") heading.current?.focus();
  }, [method]);

  const back = () => {
    setMethod(null);
    setPlatform("MANUAL");
  };

  if (method === "manual") return <ManualForm platform={platform} organisation={me?.organisation || ""} onBack={back} />;
  if (method === "file") return <FileImport onBack={back} />;

  if (method === "platform") {
    return (
      <div className="cs-add">
        <h1 ref={heading} tabIndex={-1}>
          {t("SHCC_CS_METHOD_PLATFORM")}
        </h1>
        <p className="cs-lead">{t("SHCC_CS_PLATFORM_LEAD")}</p>
        <AlertCard className="cs-alert-card" variant="warning" label={t("SHCC_CS_METHOD_PLATFORM")} text={t("SHCC_CS_PLATFORM_NOT_CONNECTED")} />
        <ul className="cs-methods">
          {PLATFORMS.filter((p) => p.key !== "MANUAL").map((p) => (
            <li key={p.key}>
              <Card
                className="cs-method"
                onClick={() => {
                  setPlatform(p.key);
                  setMethod("manual");
                }}
              >
                <span className="cs-method-mark" aria-hidden="true">
                  {t(p.name).slice(0, 2)}
                </span>
                <span>
                  <strong>{t(p.name)}</strong>
                  <small>{t("SHCC_CS_PLATFORM_ADD_BY_HAND", { platform: t(p.name) })}</small>
                </span>
                <Icon name="chevR" />
              </Card>
            </li>
          ))}
        </ul>
        <Footer
          className="cs-footer"
          actionFields={[<Button key="back" variation="secondary" icon="ArrowBack" label={t("SHCC_CS_BACK")} onClick={back} />]}
          setactionFieldsToLeft
        />
      </div>
    );
  }

  if (method === "hcm") {
    return (
      <div className="cs-add">
        <h1 ref={heading} tabIndex={-1}>
          {t("SHCC_CS_METHOD_HCM")}
        </h1>
        <p className="cs-lead">{t("SHCC_CS_HCM_LEAD")}</p>
        <Card className="cs-step">
          <ol className="cs-howto">
            <li>{t("SHCC_CS_HCM_STEP_1")}</li>
            <li>{t("SHCC_CS_HCM_STEP_2")}</li>
            <li>{t("SHCC_CS_HCM_STEP_3")}</li>
          </ol>
          {hcm ? (
            <a className="cs-btn-primary" href={hcm} target="_blank" rel="noopener noreferrer">
              {t("SHCC_CS_OPEN_HCM")}
              <span className="cs-sr"> {t("SHCC_CS_NEW_TAB")}</span>
            </a>
          ) : (
            <CardText className="cs-note">{t("SHCC_CS_HCM_NOT_SET")}</CardText>
          )}
        </Card>
        <Footer
          className="cs-footer"
          actionFields={[<Button key="back" variation="secondary" icon="ArrowBack" label={t("SHCC_CS_BACK")} onClick={back} />]}
          setactionFieldsToLeft
        />
      </div>
    );
  }

  return (
    <div className="cs-add">
      <h1 ref={heading} tabIndex={-1}>
        {t("SHCC_CS_ADD_TITLE")}
      </h1>
      <p className="cs-lead">{t("SHCC_CS_ADD_LEAD")}</p>
      <ul className="cs-methods">
        {METHODS.map(([key, icon, label, hint]) => (
          <li key={key}>
            <Card className="cs-method" onClick={() => setMethod(key)}>
              <span className="cs-method-ic" aria-hidden="true">
                <Icon name={icon} size={24} />
              </span>
              <span>
                <strong>{t(label)}</strong>
                <small>{t(hint)}</small>
              </span>
              <Icon name="chevR" />
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default AddCampaignPage;
