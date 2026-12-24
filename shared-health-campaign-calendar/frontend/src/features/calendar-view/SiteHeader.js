import { useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@egovernments/digit-ui-components";
import useFit, { cutShort } from "../../components/useFit";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { clearDraft } from "../console/draftStore";
import { getToken } from "../console/session";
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
 * The public pages' header (design prototype "#/view"): the calendar's name (home; a signed-in partner's own Home) and one button,
 * "Add Campaign to Calendar". It asks the first questions about the campaign at once; signing in comes after them.
 */
const SiteHeader = () => {
  const { t, locale } = useCalendarText();
  const navigate = useNavigate();
  const signedIn = Boolean(getToken());
  const header = useRef(null);
  const addCampaign = () => {
    clearDraft(); // always an empty form
    navigate(ROUTES.ADD);
  };
  const fit = FITS[useFit(header, FITS.length, tooNarrow, locale)];
  return (
    <header className="pl-top" id="pl-top" ref={header}>
      <Link
        className="hcal-brand"
        to={signedIn ? ROUTES.MY_HOME : ROUTES.HOME}
        aria-label={t(signedIn ? "SHCC_CS_LOGO_HOME" : "SHCC_HOME_LINK")}
      >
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
          onClick={addCampaign}
        />
      </div>
    </header>
  );
};

export default SiteHeader;
