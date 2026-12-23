import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@egovernments/digit-ui-components";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { useCalendarText } from "./text";

// Phone width: the medium button's whole label does not fit beside the logo there, so it is small.
const NARROW = "(max-width: 480px)";
const narrowNow = () => typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches;
const useNarrow = () => {
  const [narrow, setNarrow] = useState(narrowNow);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return narrow;
};

/**
 * The public pages' header (design prototype "#/view"): the calendar's name (home) and one button,
 * "Add Campaign to Calendar". Adding needs a partner, so the button goes to
 * sign-in; once signed in, the partner lands on the console's Add Campaign page.
 */
const SiteHeader = () => {
  const { t } = useCalendarText();
  const navigate = useNavigate();
  const narrow = useNarrow();
  return (
    <header className="pl-top" id="pl-top">
      <Link className="hcal-brand" to={ROUTES.HOME} aria-label={t("SHCC_HOME_LINK")}>
        <img src={`${BASENAME}/digit-logo.png`} alt="DIGIT" className="hcal-digit" />
        <span className="hcal-brand-rule" aria-hidden="true" />
        <span className="hcal-brand-name">{t("SHCC_APP_TITLE")}</span>
      </Link>
      <div className="pl-top-right">
        <Button
          className="pl-login"
          variation="primary"
          size={narrow ? "small" : "medium"}
          icon="Add"
          label={t("SHCC_ADD_CAMPAIGN")}
          onClick={() => navigate(ROUTES.SIGN_IN, { state: { from: ROUTES.MY_ADD } })}
        />
      </div>
    </header>
  );
};

export default SiteHeader;
