/**
 * Partner sign-in (design prototype "#/login", GoogleChooser): step 1 of the sign-up card, the same split card as the
 * steps after it (SetupFrame). "Sign up with Google", and "Continue with Google" pinned at the bottom, where the
 * prototype has "Continue as …". It is a DIGIT Button: it sends the person to Google's own sign-in page, and Google
 * sends them back here with an ID token, which the service checks (googleSignIn.js). Only Google: the calendar keeps
 * no passwords. A partner who has signed up before goes straight on to the console. When this calendar has no
 * Google client id, or the service has sign-in switched off, the card says so plainly.
 */
import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCard, Button, ErrorMessage, Loader } from "@egovernments/digit-ui-components";
import ButtonBar from "../../components/ButtonBar";
import { getConfig } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { calendarApi } from "../../services/calendarApi";
import { track, EVENTS } from "../../telemetry";
import { loadDraft } from "./draftStore";
import { readGoogleReturn, startGoogleSignIn } from "./googleSignIn";
import { needsSetup } from "./profileStore";
import { getToken, setToken } from "./session";
import { GoogleArt } from "./SetupArt";
import SetupFrame from "./SetupFrame";
import { ME_KEY, useConsoleText } from "./useConsole";

/** What the page shows first: Google's answer when Google has just sent the person back, else the button. */
const firstState = (clientId, answer) => {
  if (!clientId) return "off";
  if (!answer) return "ready";
  if (answer.idToken) return "signing-in";
  return answer.error === "access_denied" ? "cancelled" : "failed";
};

const SignInPage = () => {
  const { t } = useConsoleText();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const heading = useRef(null);
  const started = useRef(false);
  const clientId = getConfig("GOOGLE_CLIENT_ID");
  // Google's answer, read once from the address when Google sends the person back here.
  const [answer] = useState(() => readGoogleReturn(location.hash));
  // ready | going | signing-in | off | failed | cancelled
  const [state, setState] = useState(() => firstState(clientId, answer));
  // A campaign started before signing in: they come back to it, by signing in or by Back.
  const [hasDraft] = useState(() => Boolean(loadDraft()));
  const goTo = answer?.from || location.state?.from || (hasDraft ? ROUTES.MY_ADD : ROUTES.MY_HOME);

  useEffect(() => {
    document.title = `${t("SHCC_CS_SIGN_IN_TITLE")} · ${t("SHCC_APP_TITLE")}`;
  }, [t]);
  // The page announces itself by moving focus to its heading, as every sign-up step does.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  // Back from Google: take the token out of the address, then hand it to the service. Once, even when React
  // runs effects twice in development.
  useEffect(() => {
    if (!answer || started.current) return;
    started.current = true;
    navigate(ROUTES.SIGN_IN, { replace: true });
    if (!answer.idToken || !clientId) return;
    (async () => {
      try {
        const res = await calendarApi.signInWithGoogle(answer.idToken);
        setToken(res.token);
        queryClient.setQueryData(ME_KEY, res.User || null);
        track(EVENTS.LOGIN, { method: "google" });
        // First sign-in: steps 2 to 6, a few questions about them and their organisation, before the console.
        navigate(needsSetup(res.User) ? ROUTES.MY_SETUP : goTo, { replace: true });
      } catch (error) {
        setState(error?.code === "GOOGLE_SIGN_IN_OFF" || error?.status === 503 ? "off" : "failed");
      }
    })();
  }, [answer, clientId, goTo, navigate, queryClient]);

  if (getToken() && state !== "signing-in") return <Navigate to={goTo} replace />;

  // Back to the page before, as in the prototype; home when the sign-in page was opened directly.
  const back = () => (hasDraft ? navigate(ROUTES.ADD) : location.key !== "default" ? navigate(-1) : navigate(ROUTES.HOME));

  const continueWithGoogle = () => {
    setState("going");
    startGoogleSignIn({ clientId, from: goTo });
  };

  return (
    <SetupFrame
      n={1}
      art={<GoogleArt />}
      artKey="google"
      onBack={back}
      headingRef={heading}
      title={t("SHCC_CS_SIGN_IN_TITLE")}
      lead={t(hasDraft ? "SHCC_CS_SIGN_IN_LEAD_DRAFT" : "SHCC_CS_SIGN_IN_LEAD")}
    >
      <div className="sf-fields">
        {state === "off" ? (
          <AlertCard className="cs-alert-card" variant="default" label={t("SHCC_CS_SIGN_IN_OFF_TITLE")} text={t("SHCC_CS_SIGN_IN_OFF")} />
        ) : (
          <>
            {/* Where the prototype says it is a prototype: what Google's sign-in shares with the calendar. */}
            <p className="sf-help">{t("SHCC_CS_SIGN_IN_NOTE")}</p>
            {(state === "signing-in" || state === "failed" || state === "cancelled") && (
              <div className="su-status">
                {state === "signing-in" && <Loader loaderText={t("SHCC_CS_SIGNING_IN")} />}
                {state === "failed" && <ErrorMessage message={t("SHCC_CS_SIGN_IN_FAILED")} showIcon />}
                {state === "cancelled" && <ErrorMessage message={t("SHCC_CS_SIGN_IN_CANCELLED")} showIcon />}
              </div>
            )}
            {/* The main action, pinned to the bottom as on every step. */}
            <ButtonBar className="sf-actions">
              <Button
                variation="primary"
                label={t("SHCC_CS_CONTINUE_WITH_GOOGLE")}
                isDisabled={state === "going" || state === "signing-in"}
                style={{ width: "100%" }}
                onClick={continueWithGoogle}
              />
            </ButtonBar>
          </>
        )}
      </div>
    </SetupFrame>
  );
};

export default SignInPage;
