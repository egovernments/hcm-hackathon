/**
 * The partner's profile (design prototype "My Profile"): their name and email from Google, and their
 * organisation, which the calendar shows on every campaign they add (POST /v1/auth/me).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Card, ErrorMessage, LabelFieldPair, SummaryCard, TextInput, Toast } from "@egovernments/digit-ui-components";
import { calendarApi } from "../../services/calendarApi";
import { initials } from "./ConsoleShell";
import { authed, signOut } from "./session";
import { ME_KEY, useConsoleText } from "./useConsole";

const ProfilePage = () => {
  const { t } = useConsoleText();
  const { me } = useOutletContext() || {};
  const queryClient = useQueryClient();
  const h1 = useRef(null);
  const [org, setOrg] = useState(me?.organisation || "");
  const [state, setState] = useState("idle"); // idle | saving | saved | failed
  const [error, setError] = useState("");

  useEffect(() => {
    document.title = `${t("SHCC_CS_NAV_PROFILE")} · ${t("SHCC_APP_TITLE")}`;
    h1.current?.focus();
  }, [t]);
  useEffect(() => {
    if (me) setOrg(me.organisation || "");
  }, [me]);

  // DIGIT's Toast restarts its timer when onClose changes, so it gets one stable function.
  const hideSaved = useCallback(() => setState((now) => (now === "saved" ? "idle" : now)), []);

  const save = async (e) => {
    e.preventDefault();
    const value = org.trim();
    if (!value) {
      setError(t("SHCC_CS_ORG_REQUIRED"));
      return;
    }
    setError("");
    setState("saving");
    try {
      const res = await authed((token) => calendarApi.setOrganisation(token, value));
      queryClient.setQueryData(ME_KEY, res?.User || { ...me, organisation: value });
      setState("saved");
    } catch {
      setState("failed");
    }
  };

  return (
    <div className="cs-profile-page">
      <div className="cs-page-head">
        <h1 ref={h1} tabIndex={-1}>
          {t("SHCC_CS_NAV_PROFILE")}
        </h1>
      </div>
      <Card className="cs-profile" role="region" aria-labelledby="cs-profile-h">
        <span className="cs-avatar" aria-hidden="true">
          {initials(org || me?.name)}
        </span>
        <div className="cs-profile-body">
          <h2 id="cs-profile-h">{me?.name || t("SHCC_CS_LOADING")}</h2>
          <SummaryCard
            className="cs-summary"
            type="secondary"
            layout={1}
            sections={[
              {
                fieldPairs: [
                  { label: t("SHCC_CS_FIELD_EMAIL"), value: me?.email || "—", inline: true },
                  { label: t("SHCC_CS_FIELD_SIGN_IN"), value: t("SHCC_CS_SIGNED_IN_WITH_GOOGLE"), inline: true },
                ],
              },
            ]}
          />

          <form className="cs-form" onSubmit={save} noValidate>
            <LabelFieldPair vertical removeMargin>
              <label htmlFor="cs-org-in">{t("SHCC_CS_FIELD_ORGANISATION")}</label>
              <p className="cs-hint" id="cs-org-hint">
                {t("SHCC_CS_ORG_HINT")}
              </p>
              <div className="cs-row">
                <TextInput
                  id="cs-org-in"
                  name="organisation"
                  label={t("SHCC_CS_FIELD_ORGANISATION")}
                  value={org}
                  maxlength={256}
                  error={error || undefined}
                  aria-describedby="cs-org-hint"
                  onChange={(e) => {
                    setOrg(e.target.value);
                    setState("idle");
                  }}
                />
                <Button submit variation="primary" label={t(state === "saving" ? "SHCC_CS_SAVING" : "SHCC_CS_SAVE")} isDisabled={state === "saving"} onClick={() => {}} />
              </div>
              {error && (
                <div id="cs-org-in-error">
                  <ErrorMessage message={error} showIcon />
                </div>
              )}
            </LabelFieldPair>
            {state === "failed" && <ErrorMessage message={t("SHCC_CS_ORG_FAILED")} showIcon />}
          </form>
        </div>
      </Card>
      <Button label={t("SHCC_CS_SIGN_OUT")} variation="secondary" icon="Logout" onClick={signOut} />
      {state === "saved" && <Toast type="success" label={t("SHCC_CS_ORG_SAVED")} onClose={hideSaved} />}
    </div>
  );
};

export default ProfilePage;
