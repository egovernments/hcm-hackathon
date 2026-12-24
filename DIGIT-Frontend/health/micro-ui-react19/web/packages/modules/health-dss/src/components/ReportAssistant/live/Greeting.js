import React, { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { withNames } from "../../../services/reportAssistant/areas";
import { chooseGreeting, mayGreet } from "../../../services/reportAssistant/greeting";
import { focusArea } from "../../../services/reportAssistant/insights";
import { session } from "../../../services/reportAssistant/reportService";

const LOOK_MS = 5000;

/** Says one useful thing at the top of the page while the chat is closed, once per visit, when the user is not busy. */
const Greeting = ({ client, context, locale, notifications, runs, schedules, names, onRun, onTemplate, onClose }) => {
  const { t } = useTranslation();
  const { tenantId, contextId, campaignName } = context;
  // Kept for the browser tab, so that another page or campaign does not greet again.
  const greetedKey = `HCM_RA_GREETED_${session().user?.uuid}`;
  const [due] = useState(() => !window.sessionStorage.getItem(greetedKey));
  const [greeting, setGreeting] = useState(null);

  const finding = useLoad(
    useCallback(async () => {
      if (!due) return {};
      const focus = await focusArea(client, { tenantId, contextId, locale });
      const { insights } = await client.insights({ tenantId, contextId, ...(focus && { boundaryCode: focus.code }), includeStale: true });
      return { focus, behind: insights.find(({ rule }) => rule === "BOUNDARIES_BEHIND_TARGET") };
    }, [due, client, tenantId, contextId, locale]),
  );

  const close = useCallback(() => {
    setGreeting(null);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!due || finding.loading) return undefined;
    const timer = setInterval(() => {
      if (window.sessionStorage.getItem(greetedKey) || !mayGreet(document)) return;
      const { focus, behind } = finding.data || {};
      const area = withNames([focus].filter(Boolean), t)[0]?.label || campaignName;
      const canSchedule = context.features.includes("SCHEDULE");
      const facts = { notifications, runs, schedules, names, canSchedule, behind: behind && { ...behind, area }, since: performance.timeOrigin };
      const chosen = chooseGreeting(facts, t);
      if (!chosen) return;
      window.sessionStorage.setItem(greetedKey, "true");
      setGreeting(chosen);
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [due, greetedKey, finding.loading, finding.data, notifications, runs, schedules, names, context, campaignName, t]);

  useEffect(() => {
    if (!greeting) return undefined;
    const onKey = (event) => event.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [greeting, close]);

  const accept = () => {
    close();
    if (greeting.runId) onRun(greeting.runId, greeting.notificationId);
    else onTemplate(greeting.templateCode);
  };

  return (
    <div className={greeting ? "ra-greeting" : undefined}>
      <p role="status">{greeting?.text}</p>
      {greeting && (
        <div className="ra-row">
          <Button variation="primary" size="medium" label={t(greeting.yes)} onClick={accept} />
          <Button variation="secondary" size="medium" label={t(RA.GREET_NO)} onClick={close} />
        </div>
      )}
    </div>
  );
};

Greeting.propTypes = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  locale: PropTypes.string.isRequired,
  notifications: PropTypes.array.isRequired,
  runs: PropTypes.array.isRequired,
  schedules: PropTypes.array.isRequired,
  names: PropTypes.object.isRequired,
  onRun: PropTypes.func.isRequired,
  onTemplate: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default Greeting;
