/**
 * The sign-up card (design prototype SetupFlow, "qz" layout), the same for all six steps: the DIGIT bar over a
 * soft backdrop, then a split card with a picture on the left and the form on the right. Back, "Step N of 6" and a
 * segmented bar are pinned on top. Step 1 is Google's sign-in (SignInPage); steps 2 to 6 are the questions
 * (SetupPage). DIGIT components (HeaderBar, Button) are used as they come.
 */
import { Link } from "react-router-dom";
import { Button, HeaderBar } from "@egovernments/digit-ui-components";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { getToken } from "./session";
import { useConsoleText } from "./useConsole";
import "./console.css";
import "./setup.css";

/** Google's sign-in, then language, name, organisation, country and logo. */
export const SIGN_UP_STEPS = 6;

const SetupFrame = ({ n, optional = false, art, artKey, onBack, headingRef, title, lead, children }) => {
  const { t } = useConsoleText();
  return (
    <div className="su sf">
      <div className="su-bg" aria-hidden="true">
        <span className="su-glow is-orange" />
        <span className="su-glow is-teal" />
        <span className="su-dots" />
      </div>
      <header className="su-top">
        <HeaderBar
          start={
            // Signed in already (the questions): the calendar, not the landing page.
            <Link to={getToken() ? ROUTES.ALL : ROUTES.HOME} className="su-home" aria-label={t("SHCC_CS_LOGO_LINK")}>
              <img className="su-logo" src={`${BASENAME}/digit-logo.png`} alt="" />
            </Link>
          }
        />
      </header>
      <main className="sf-main">
        <div className="sf-card">
          {/* Keyed by the step, so each new picture rises in. */}
          <div className="sf-panel" key={artKey}>
            {art}
          </div>

          <div className="sf-form">
            {/* Back, step and progress stay pinned to the top while the form scrolls. */}
            <div className="sf-top">
              <div className="sf-head">
                <Button variation="link" size="medium" icon="ArrowBack" label={t("SHCC_BACK")} onClick={onBack} />
                <span className="sf-count">{t(optional ? "SHCC_SU_STEP_OF_OPTIONAL" : "SHCC_SU_STEP_OF", { n, total: SIGN_UP_STEPS })}</span>
              </div>
              <div className="sf-bar" aria-hidden="true">
                {Array.from({ length: SIGN_UP_STEPS }, (_, i) => (
                  <span key={i} className={i < n ? "is-on" : undefined} />
                ))}
              </div>
            </div>

            <h1 ref={headingRef} tabIndex={-1}>
              {title}
            </h1>
            <p className="sf-lead">{lead}</p>
            {children}
          </div>
        </div>
      </main>
    </div>
  );
};

export default SetupFrame;
