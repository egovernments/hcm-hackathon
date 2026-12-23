/**
 * The partner's profile (design prototype ProfilePage): their organisation with its logo and type, then the
 * details they gave at first sign-in. Organisation, type and logo come from the calendar service (/v1/auth/me);
 * the name they chose, their language and country are kept in this browser (profileStore).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Toast } from "@egovernments/digit-ui-components";
import { masterData } from "../../config/masterData";
import { calendarApi } from "../../services/calendarApi";
import { logoProblem, logoSrc, readLogo } from "../../services/logo";
import { initials } from "./ConsoleShell";
import { displayName } from "./profileStore";
import { clearDraft } from "./draftStore";
import { authed, signOut } from "./session";
import { ME_KEY, useConsoleText } from "./useConsole";

const labelOf = (list, code, t) => {
  const item = list.find((x) => x.code === code);
  return item ? t(item.labelKey || item.name) : "";
};

const ProfilePage = () => {
  const { t } = useConsoleText();
  const { me, profile = {} } = useOutletContext() || {};
  const h1 = useRef(null);
  const logoIn = useRef(null);
  const queryClient = useQueryClient();
  const [toast, setToast] = useState(null); // { type, label }
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    document.title = `${t("SHCC_CS_NAV_PROFILE")} · ${t("SHCC_APP_TITLE")}`;
    h1.current?.focus();
  }, [t]);

  // DIGIT's Toast restarts its timer when onClose changes, so it gets one stable function.
  const hideToast = useCallback(() => setToast(null), []);

  const changeLogo = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const problem = logoProblem(file);
    if (problem) {
      setToast({ type: "error", label: t(problem === "size" ? "SHCC_CS_LOGO_TOO_BIG" : "SHCC_CS_LOGO_BAD") });
      return;
    }
    setSaving(true);
    try {
      const logo = await readLogo(file);
      const res = await authed((token) => calendarApi.setLogo(token, logo));
      if (res?.User) queryClient.setQueryData(ME_KEY, res.User); // the header shows it too
      setToast({ type: "success", label: t("SHCC_CS_LOGO_SAVED") });
    } catch (error) {
      // The service says what is wrong with the picture itself.
      setToast({ type: "error", label: error?.code === "INVALID_LOGO" ? error.message : t("SHCC_CS_LOGO_FAILED") });
    } finally {
      setSaving(false);
    }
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

  // A campaign started here is not left behind for the next person on this computer.
  const leave = () => {
    clearDraft();
    signOut();
  };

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
            {me?.logoUrl ? <img src={logoSrc(me.logoUrl)} alt="" /> : initials(org)}
          </span>
          <input
            ref={logoIn}
            type="file"
            accept="image/png,image/svg+xml,image/jpeg"
            hidden
            aria-label={t("SHCC_CS_LOGO_FILE")}
            aria-describedby="cs-logo-help"
            onChange={changeLogo}
          />
          <Button
            variation="link"
            size="small"
            icon="Edit"
            label={t(me?.logoUrl ? "SHCC_CS_CHANGE_LOGO" : "SHCC_CS_ADD_LOGO")}
            isDisabled={saving}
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
          <p className="cs-logo-help" id="cs-logo-help">
            {t("SHCC_SU_LOGO_TYPES")}
          </p>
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
        <Button label={t("SHCC_CS_SIGN_OUT")} variation="secondary" size="medium" icon="Logout" onClick={leave} />
      </div>
      {toast && <Toast type={toast.type} label={toast.label} transitionTime={4000} onClose={hideToast} />}
    </div>
  );
};

export default ProfilePage;
