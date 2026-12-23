/**
 * Partner sign-in (design prototype "#/login"): the DIGIT bar, a soft branded backdrop, Back above one card,
 * all DIGIT components (HeaderBar, Button, Card, CardText, AlertCard, Loader, ErrorMessage) except Google's "G".
 * "Continue with Google" is a DIGIT Button, as the prototype's "Continue as …"; Google's own button, invisible, lies
 * over it, because only Google's button hands back the ID token the service checks. Only Google: the calendar
 * keeps no passwords. When this calendar has no Google client id, or the service has sign-in switched off,
 * the card says so plainly.
 */
import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCard, Button, Card, CardText, ErrorMessage, HeaderBar, Loader } from "@egovernments/digit-ui-components";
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

  // Back to the page before, as in the prototype; home when the sign-in page was opened directly.
  const back = () => (location.key !== "default" ? navigate(-1) : navigate(ROUTES.HOME));

  return (
    <div className="su">
      <div className="su-bg" aria-hidden="true">
        <span className="su-glow is-orange" />
        <span className="su-glow is-teal" />
        <span className="su-dots" />
      </div>
      <header className="su-top">
        <HeaderBar start={<img className="su-logo" src={`${BASENAME}/digit-logo.png`} alt="DIGIT" />} />
      </header>
      <main className="su-main">
        <div className="su-stack">
          <Button className="su-back" variation="link" size="medium" icon="ArrowBack" label={t("SHCC_BACK")} onClick={back} />
          <Card className="su-card">
            <div className="su-inner">
              <div className="gsi-head">
                <span className="gsi-mark" aria-hidden="true">
                  <GoogleMark />
                </span>
                <h1>{t("SHCC_CS_SIGN_IN_TITLE")}</h1>
                <CardText className="gsi-sub">{t("SHCC_CS_SIGN_IN_LEAD")}</CardText>
              </div>
              {state === "off" ? (
                <AlertCard className="cs-alert-card" variant="default" label={t("SHCC_CS_SIGN_IN_OFF_TITLE")} text={t("SHCC_CS_SIGN_IN_OFF")} />
              ) : (
                <>
                  {/* Our DIGIT Button is what people see; Google's own button lies over it, invisible, and takes the click.
                      Google gives the ID token the service checks only through its own button, so it has to be Google's
                      button that is pressed. The DIGIT Button is inert: keyboards and screen readers reach Google's. */}
                  <div className="gsi-cta" aria-busy={state === "loading-button" || state === "signing-in"}>
                    <div className="gsi-face" inert aria-hidden="true">
                      <Button variation="primary" size="large" label={t("SHCC_CS_CONTINUE_WITH_GOOGLE")} isDisabled={state !== "ready"} onClick={() => {}} />
                    </div>
                    <div ref={button} className="gsi-hit" hidden={state === "button-failed" || state === "signing-in"} />
                  </div>
                  {state === "signing-in" && <Loader className="cs-loader" loaderText={t("SHCC_CS_SIGNING_IN")} />}
                  {state === "failed" && <ErrorMessage message={t("SHCC_CS_SIGN_IN_FAILED")} showIcon />}
                  {state === "button-failed" && <ErrorMessage message={t("SHCC_CS_SIGN_IN_NO_GOOGLE")} showIcon />}
                </>
              )}
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
};

/** Google's "G", in Google's colours: decorative, the heading carries the meaning. */
const GoogleMark = () => (
  <svg width="24" height="24" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.2z" />
    <path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.8-6.1z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z" />
  </svg>
);

export default SignInPage;
