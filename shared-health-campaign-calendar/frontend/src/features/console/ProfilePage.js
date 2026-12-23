/**
 * The partner's profile (design prototype ProfilePage): their organisation with its logo and type, then the
 * details they gave at first sign-in. Organisation and type come from the calendar service (/v1/auth/me);
 * the name they chose, their language, country and logo are kept in this browser (profileStore).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { Button, Toast } from "@egovernments/digit-ui-components";
import { masterData } from "../../config/masterData";
import { initials } from "./ConsoleShell";
import { displayName, saveProfile } from "./profileStore";
import { signOut } from "./session";
import { useConsoleText } from "./useConsole";

const LOGO_TYPES = /^image\/(png|svg\+xml|jpeg)$/;

const labelOf = (list, code, t) => {
  const item = list.find((x) => x.code === code);
  return item ? t(item.labelKey || item.name) : "";
};

const ProfilePage = () => {
  const { t } = useConsoleText();
  const { me, profile = {} } = useOutletContext() || {};
  const h1 = useRef(null);
  const logoIn = useRef(null);
  const [toast, setToast] = useState(null); // { type, label }

  useEffect(() => {
    document.title = `${t("SHCC_CS_NAV_PROFILE")} · ${t("SHCC_APP_TITLE")}`;
    h1.current?.focus();
  }, [t]);

  // DIGIT's Toast restarts its timer when onClose changes, so it gets one stable function.
  const hideToast = useCallback(() => setToast(null), []);

  const changeLogo = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!LOGO_TYPES.test(file.type)) {
      setToast({ type: "error", label: t("SHCC_CS_LOGO_BAD") });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const kept = saveProfile(me?.id, { logo: String(reader.result) });
      setToast(kept ? { type: "success", label: t("SHCC_CS_LOGO_SAVED") } : { type: "error", label: t("SHCC_CS_LOGO_TOO_BIG") });
    };
    reader.readAsDataURL(file);
  };

  const org = me?.organisation?.trim() || t("SHCC_CS_MY_ORGANISATION");
  const type = labelOf(masterData.OrganisationTypes, me?.organisationType, t);
  const language = masterData.Languages.find((l) => l.code === (profile.language || "en"))?.name || "";
  const country = masterData.Countries.find((c) => c.code === profile.country)?.name || "";
  const notGiven = t("SHCC_CS_NOT_GIVEN");
  const details = [
    ["SHCC_CS_FIELD_ORG_NAME", me?.organisation?.trim()],
    ["SHCC_CS_FIELD_ORG_TYPE", type],
    ["SHCC_CS_FIELD_YOUR_NAME", displayName(me, profile)],
    ["SHCC_CS_FIELD_EMAIL", me?.email],
    ["SHCC_CS_FIELD_LANGUAGE", language],
    ["SHCC_CS_FIELD_COUNTRY", country],
  ];

  return (
    <div className="cs-profile-page">
      <header className="cs-band">
        <div>
          <h1 ref={h1} tabIndex={-1}>
            {t("SHCC_CS_NAV_PROFILE")}
          </h1>
          <p>{t("SHCC_CS_PROFILE_LEAD")}</p>
        </div>
      </header>

      <section className="cs-profile" aria-labelledby="cs-profile-org">
        <div className="cs-avatar-wrap">
          <span className="cs-avatar" aria-hidden="true">
            {profile.logo ? <img src={profile.logo} alt="" /> : initials(org)}
          </span>
          <input
            ref={logoIn}
            type="file"
            accept="image/png,image/svg+xml,image/jpeg"
            hidden
            aria-label={t("SHCC_CS_LOGO_FILE")}
            onChange={changeLogo}
          />
          <Button
            variation="link"
            size="small"
            icon="Edit"
            label={t(profile.logo ? "SHCC_CS_CHANGE_LOGO" : "SHCC_CS_ADD_LOGO")}
            onClick={() => logoIn.current?.click()}
          />
        </div>
        <div className="cs-who">
          <h2 id="cs-profile-org">{org}</h2>
          {type && (
            <p className="cs-meta">
              <span className="cs-type">{type}</span>
            </p>
          )}
        </div>
      </section>

      <section className="cs-details" aria-labelledby="cs-details-h">
        <h2 id="cs-details-h">{t("SHCC_CS_YOUR_DETAILS")}</h2>
        <dl>
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{t(label)}</dt>
              <dd>{value || notGiven}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="cs-profile-out">
        <Button label={t("SHCC_CS_SIGN_OUT")} variation="secondary" size="medium" icon="Logout" onClick={signOut} />
      </div>
      {toast && <Toast type={toast.type} label={toast.label} transitionTime={4000} onClose={hideToast} />}
    </div>
  );
};

export default ProfilePage;
