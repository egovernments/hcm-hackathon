/**
 * Partner sign-in (design prototype: the "Sign in with Google" step). Only Google: the calendar keeps no passwords.
 * When this calendar has no Google client id, or the service has sign-in switched off, the page says so plainly.
 */
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCard, Card, CardText, ErrorMessage, Loader } from "@egovernments/digit-ui-components";
import { BASENAME, getConfig } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { renderGoogleButton } from "./googleSignIn";
import { getToken, setToken } from "./session";
import { ME_KEY, useConsoleText } from "./useConsole";
import "./console.css";

const SignInPage = () => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const button = useRef(null);
  const clientId = getConfig("GOOGLE_CLIENT_ID");
  // ready | loading-button | signing-in | off | failed | button-failed
  const [state, setState] = useState(clientId ? "loading-button" : "off");
  const goTo = location.state?.from || ROUTES.MY_HOME;

  useEffect(() => {
    document.title = `${t("SHCC_CS_SIGN_IN_TITLE")} · ${t("SHCC_APP_TITLE")}`;
  }, [t]);

  useEffect(() => {
    if (!clientId || !button.current) return undefined;
    let live = true;
    const onIdToken = async (idToken) => {
      setState("signing-in");
      try {
        const res = await calendarApi.signInWithGoogle(idToken);
        setToken(res.token);
        queryClient.setQueryData(ME_KEY, res.User || null);
        track(EVENTS.LOGIN, { method: "google" });
        navigate(goTo, { replace: true });
      } catch (error) {
        if (live) setState(error?.code === "GOOGLE_SIGN_IN_OFF" || error?.status === 503 ? "off" : "failed");
      }
    };
    renderGoogleButton(button.current, clientId, onIdToken)
      .then(() => live && setState("ready"))
      .catch(() => live && setState("button-failed"));
    return () => {
      live = false;
    };
  }, [clientId, goTo, navigate, queryClient]);

  if (getToken()) return <Navigate to={goTo} replace />;

  return (
    <div className="cs-signin">
      <main className="cs-signin-main" aria-labelledby="cs-signin-h">
        <Card className="cs-signin-card">
          <img className="cs-signin-logo" src={`${BASENAME}/digit-logo.png`} alt="DIGIT" />
          <h1 id="cs-signin-h">{t("SHCC_CS_SIGN_IN_TITLE")}</h1>
          <CardText>{t("SHCC_CS_SIGN_IN_LEAD")}</CardText>

          {state === "off" ? (
            <AlertCard className="cs-alert-card" variant="default" label={t("SHCC_CS_SIGN_IN_TITLE")} text={t("SHCC_CS_SIGN_IN_OFF")} />
          ) : (
            <>
              <div ref={button} className="cs-google" aria-busy={state === "loading-button" || state === "signing-in"} />
              {state === "signing-in" && <Loader className="cs-loader" loaderText={t("SHCC_CS_SIGNING_IN")} />}
              {state === "failed" && <ErrorMessage message={t("SHCC_CS_SIGN_IN_FAILED")} showIcon />}
              {state === "button-failed" && <ErrorMessage message={t("SHCC_CS_SIGN_IN_NO_GOOGLE")} showIcon />}
            </>
          )}

          <CardText className="cs-signin-small">{t("SHCC_CS_SIGN_IN_PRIVACY")}</CardText>
          <Link className="cs-link" to={ROUTES.HOME}>
            {t("SHCC_CS_BACK_TO_CALENDAR")}
          </Link>
        </Card>
      </main>
    </div>
  );
};

export default SignInPage;
