/**
 * "Add Campaign to Calendar" for someone not signed in yet: when the campaign goes live, its disease and how long it
 * runs are asked first. Signing in with Google and the other details come last: the answers wait in this tab
 * (draftStore) and Add Campaign opens on them after sign-in. Someone already signed in goes straight there.
 */
import { useEffect } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { clearDraft } from "./draftStore";
import ManualForm from "./ManualForm";
import { getToken } from "./session";
import { useConsoleText } from "./useConsole";
import "./console.css";

const StartCampaignPage = () => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  useEffect(() => {
    document.title = `${t("SHCC_AC_CRUMB_ADD")} · ${t("SHCC_APP_TITLE")}`;
  }, [t]);
  // Leaving by Back gives the campaign up, so the next one starts with an empty form.
  const leave = () => {
    clearDraft();
    navigate(ROUTES.HOME);
  };
  if (getToken()) return <Navigate to={ROUTES.MY_ADD} replace />;
  return (
    <div className="cs is-guest">
      <a className="cs-skip" href="#cs-main">
        {t("SHCC_CS_SKIP")}
      </a>
      <header className="cs-top">
        <Link to={ROUTES.HOME} className="cs-brand" aria-label={t("SHCC_CS_LOGO_LINK")}>
          <img src={`${BASENAME}/digit-logo.png`} alt="" />
        </Link>
      </header>
      <main id="cs-main" className="cs-main" tabIndex={-1}>
        <ManualForm guest onBack={leave} />
      </main>
    </div>
  );
};

export default StartCampaignPage;
