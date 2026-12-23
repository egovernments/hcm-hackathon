import { Link, useNavigate } from "react-router-dom";
import { Button, Dropdown } from "@egovernments/digit-ui-components";
import { BASENAME, getConfig } from "../../config/appConfig";
import { ROUTES } from "../../config/routes";
import { useCalendarText } from "./text";

/**
 * The public pages' header: the calendar's name (home), a country switch on calendar pages,
 * "Add Campaign to Calendar" (campaigns are added in HCM Console, in a new tab) and "Sign in" for partners.
 * countryPicker: { options: [{ key, name }], selected, onPick } or null.
 */
const SiteHeader = ({ countryPicker = null }) => {
  const { t } = useCalendarText();
  const navigate = useNavigate();
  const hcm = getConfig("HCM_CONSOLE_URL");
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
              t={(x) => x}
            />
          </div>
        )}
        {hcm && (
          <Button
            className="pl-add"
            variation="primary"
            size="medium"
            icon="Add"
            label={t("SHCC_ADD_CAMPAIGN")}
            ariaLabel={`${t("SHCC_ADD_CAMPAIGN")} ${t("SHCC_OPENS_HCM_CONSOLE")}`}
            onClick={() => window.open(hcm, "_blank", "noopener,noreferrer")}
          />
        )}
        <Button className="pl-signin-link" variation="secondary" size="medium" icon="Login" label={t("SHCC_SIGN_IN")} onClick={() => navigate(ROUTES.SIGN_IN)} />
      </div>
    </header>
  );
};

export default SiteHeader;
