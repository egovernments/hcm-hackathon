/**
 * "Add Campaign" (design prototype Connect.tsx): first, how. Tick one of the ways (connect another platform,
 * add details manually, upload a CSV or Excel file), then Continue. HCM campaigns reach the calendar from HCM
 * Console on their own, so they are not added here. Back from the first screen returns Home.
 */
import { useEffect, useState } from "react";
import { useNavigate, useOutletContext } from "react-router-dom";
import { Button } from "@egovernments/digit-ui-components";
import { ROUTES } from "../../config/routes";
import { REMOTES } from "./addCampaign";
import AddLayout, { ErrMsg, focusFirstError } from "./AddLayout";
import { AddIcon, PlatformMark } from "./addIcons";
import ConnectPlatform from "./ConnectPlatform";
import { clearDraft, loadDraft } from "./draftStore";
import FileImport from "./FileImport";
import ManualForm from "./ManualForm";
import { useConsoleText } from "./useConsole";

const WAYS = [
  ["connect", "SHCC_AC_WAY_CONNECT", "SHCC_AC_WAY_CONNECT_HINT"],
  ["manual", "SHCC_AC_WAY_MANUAL", "SHCC_AC_WAY_MANUAL_HINT"],
  ["file", "SHCC_AC_WAY_FILE", "SHCC_AC_WAY_FILE_HINT"],
];

const AddCampaignPage = () => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  const { me } = useOutletContext() || {};
  const [way, setWay] = useState("");
  // "" (choosing) | connect | manual | file. A campaign started before signing in opens again where it was.
  const [mode, setMode] = useState(() => (loadDraft() ? "manual" : ""));
  const [error, setError] = useState(null);

  useEffect(() => {
    document.title = `${t("SHCC_AC_CRUMB_ADD")} · ${t("SHCC_APP_TITLE")}`;
  }, [t]);

  const back = () => {
    clearDraft();
    setMode("");
  };

  if (mode === "manual")
    return <ManualForm organisation={me?.organisation || ""} onBack={back} />;
  if (mode === "connect") return <ConnectPlatform onBack={back} />;
  if (mode === "file") return <FileImport onBack={back} />;

  const onContinue = () => {
    if (!way) {
      const e = { way: ["SHCC_AC_ERR_WAY"] };
      setError(e.way);
      focusFirstError(e);
      return;
    }
    setMode(way);
  };

  return (
    <AddLayout
      screen="start"
      title={t("SHCC_AC_TITLE_START")}
      lead={t("SHCC_AC_LEAD_START")}
      onBack={() => navigate(ROUTES.MY_HOME)}
      primary={
        <Button
          variation="primary"
          size="medium"
          label={t("SHCC_AC_CONTINUE")}
          onClick={onContinue}
        />
      }
    >
      <fieldset
        className="ac-ways"
        id="ac-way-wrap"
        aria-describedby={error ? "ac-way-error" : undefined}
      >
        <legend className="ma-sr">{t("SHCC_AC_TITLE_START")}</legend>
        {error && <ErrMsg id="ac-way-error" error={error} />}
        {WAYS.map(([k, label, hint]) => (
          <label
            key={k}
            className={`ac-way is-${k}${way === k ? " is-on" : ""}`}
          >
            <input
              type="radio"
              name="ac-way"
              checked={way === k}
              onChange={() => {
                setWay(k);
                setError(null);
              }}
            />
            <span className="ac-way-check" aria-hidden="true">
              {way === k && <AddIcon name="check" size={14} />}
            </span>
            <span className="ac-way-art" aria-hidden="true">
              {k === "connect" ? (
                REMOTES.map((r) => (
                  <span key={r} className="ac-way-logo">
                    <PlatformMark k={r} size={32} />
                  </span>
                ))
              ) : (
                <span className="ac-way-ic">
                  <AddIcon
                    name={k === "manual" ? "edit" : "cloudUpload"}
                    size={26}
                  />
                </span>
              )}
            </span>
            <span className="ac-way-text">
              <strong>{t(label)}</strong>
              <span>{t(hint)}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </AddLayout>
  );
};

export default AddCampaignPage;
