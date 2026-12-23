import { useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@egovernments/digit-ui-components";
import useFit, { cutShort } from "../../components/useFit";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { useCalendarText } from "./text";

// The Add button as it fits beside the logo, largest first: the medium button with its whole label, the medium button
// with the short label (most phones), the small one, and the small one with one word (320px wide in a long language).
// Whatever it shows, it is named by its whole label.
export const FITS = [
  { size: "medium", label: "SHCC_ADD_CAMPAIGN" },
  { size: "medium", label: "SHCC_ADD_CAMPAIGN_SHORT" },
  { size: "small", label: "SHCC_ADD_CAMPAIGN_SHORT" },
  { size: "small", label: "SHCC_ADD_CAMPAIGN_WORD" },
];

// The header is too narrow while it spills over, or the button cuts its label short ("…").
const tooNarrow = (header) => cutShort(header) || cutShort(header.querySelector(".pl-login .digit-button-label"));

/**
 * The public pages' header (design prototype "#/view"): the calendar's name (home) and one button,
 * "Add Campaign to Calendar". Adding needs a partner, so the button goes to
 * sign-in; once signed in, the partner lands on the console's Add Campaign page.
 */
const SiteHeader = () => {
  const { t, locale } = useCalendarText();
  const navigate = useNavigate();
  const header = useRef(null);
  const fit = FITS[useFit(header, FITS.length, tooNarrow, locale)];
  return (
    <header className="pl-top" id="pl-top" ref={header}>
      <Link className="hcal-brand" to={ROUTES.HOME} aria-label={t("SHCC_HOME_LINK")}>
        <img src={`${BASENAME}/digit-logo.png`} alt="DIGIT" className="hcal-digit" />
        <span className="hcal-brand-rule" aria-hidden="true" />
        <span className="hcal-brand-name">{t("SHCC_APP_TITLE")}</span>
      </Link>
      <div className="pl-top-right">
        <Button
          className="pl-login"
          variation="primary"
          size={fit.size}
          icon="Add"
          label={t(fit.label)}
          ariaLabel={t("SHCC_ADD_CAMPAIGN")}
          onClick={() => navigate(ROUTES.SIGN_IN, { state: { from: ROUTES.MY_ADD } })}
        />
      </div>
    </header>
  );
};

export default SiteHeader;
