import React from "react";
import { useTranslation } from "react-i18next";
import { Card, HeaderComponent } from "@egovernments/digit-ui-components";

/**
 * Supervisor Next Best Action (team Six PM Sharp).
 *
 * The screen itself is served by the next-best-action service, which sits behind the same address as the
 * console (see six-pm-sharp/console/nginx.conf.template). It reads the token this console already holds,
 * so the supervisor does not sign in a second time. The service's address can be changed with the
 * NEXT_BEST_ACTION_URL key of the global config.
 */
export const nextBestActionUrl = () => {
  const base = window?.globalConfigs?.getConfig?.("NEXT_BEST_ACTION_URL") || "/six-pm-sharp/";
  return `${base.endsWith("/") ? base : `${base}/`}?embed=1`;
};

const NextBestAction = () => {
  const { t } = useTranslation();
  const label = (key, fallback) => (t(key) === key ? fallback : t(key));
  const title = label("HCM_SUPERVISOR_NEXT_BEST_ACTION", "Supervisor Next Best Action");

  return (
    <Card className="supervisor-next-best-action" style={{ padding: "1rem" }}>
      <HeaderComponent>{title}</HeaderComponent>
      <p style={{ margin: "0 0 0.75rem" }}>
        {label(
          "HCM_SUPERVISOR_NEXT_BEST_ACTION_HELP",
          "See where each team stands today, choose the next action for each risk, and set up tomorrow's plan."
        )}
      </p>
      <iframe
        title={title}
        src={nextBestActionUrl()}
        style={{ width: "100%", height: "calc(100vh - 14rem)", minHeight: "40rem", border: 0, borderRadius: "0.5rem" }}
      />
    </Card>
  );
};

export default NextBestAction;
