import { Link, useNavigate } from "react-router-dom";
import { Button, Dropdown } from "@egovernments/digit-ui-components";
import { BASENAME } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { useCalendarText } from "./text";
import { namesOnly } from "../../localization/enDigitLibrary";

/**
 * The public pages' header (design prototype "#/view"): the calendar's name (home), a country switch on
 * calendar pages, and one button, "Add Campaign to Calendar". Adding needs a partner, so the button goes to
 * sign-in; once signed in, the partner lands on the console's Add Campaign page.
 * countryPicker: { options: [{ key, name }], selected, onPick } or null.
 */
const SiteHeader = ({ countryPicker = null }) => {
  const { t } = useCalendarText();
  const navigate = useNavigate();
  return (
    <header className="pl-top" id="pl-top">
      <Link className="hcal-brand" to={ROUTES.HOME} aria-label={t("SHCC_HOME_LINK")}>
        <img src={`${BASENAME}/digit-logo.png`} alt="DIGIT" className="hcal-digit" />
        <span className="hcal-brand-rule" aria-hidden="true" />
        <span className="hcal-brand-name">{t("SHCC_APP_TITLE")}</span>
      </Link>
      <div className="pl-top-right">
        {countryPicker && (
          <div className="pl-top-country">
            <Dropdown
              option={countryPicker.options}
              optionKey="name"
              selected={countryPicker.selected}
              select={(o) => countryPicker.onPick(o.key)}
              isSearchable
              ariaLabel={t("SHCC_CHANGE_COUNTRY")}
              t={namesOnly(t)}
            />
          </div>
        )}
        <Button
          className="pl-login"
          variation="primary"
          size="small"
          icon="Add"
          label={t("SHCC_ADD_CAMPAIGN")}
          onClick={() => navigate(ROUTES.SIGN_IN, { state: { from: ROUTES.MY_ADD } })}
        />
      </div>
    </header>
  );
};

export default SiteHeader;
