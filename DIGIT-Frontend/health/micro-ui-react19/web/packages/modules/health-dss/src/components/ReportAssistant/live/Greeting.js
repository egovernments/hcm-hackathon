import React, { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { withNames } from "../../../services/reportAssistant/areas";
import { chooseGreeting, foldWhenIdle, mayGreet } from "../../../services/reportAssistant/greeting";
import { focusArea } from "../../../services/reportAssistant/insights";
import { session } from "../../../services/reportAssistant/reportService";
import { FINDINGS, historyKey, loadShown, noteShown } from "../../../services/reportAssistant/shown";

const LOOK_MS = 5000;

/**
 * Says one useful thing beside the closed chat button, once per visit, when the user is not busy.
 * It folds away into the button when left alone; the chat then still has it, `inChat`.
 */
const Greeting = ({
  client,
  context,
  locale,
  notifications,
  runs,
  schedules,
  names,
  greeting,
  folded,
  inChat,
  onGreet,
  onFold,
  onAnswer,
  onRun,
  onTemplate,
}) => {
  const { t } = useTranslation();
  const { tenantId, contextId, campaignName } = context;
  // Kept for the browser tab, so that another page or campaign does not greet again.
  const greetedKey = `HCM_RA_GREETED_${session().user?.uuid}`;
  const [due] = useState(() => !window.sessionStorage.getItem(greetedKey));
  const card = useRef(null);

  const finding = useLoad(
    useCallback(async () => {
      if (!due) return {};
      const focus = await focusArea(client, { tenantId, contextId, locale });
      const { insights } = await client.insights({ tenantId, contextId, ...(focus && { boundaryCode: focus.code }), includeStale: true });
      return { focus, behind: insights.find(({ rule }) => rule === "BOUNDARIES_BEHIND_TARGET") };
    }, [due, client, tenantId, contextId, locale]),
  );

  useEffect(() => {
    if (!due || greeting || finding.loading) return undefined;
    const timer = setInterval(() => {
      if (window.sessionStorage.getItem(greetedKey) || !mayGreet(document)) return;
      const { focus, behind } = finding.data || {};
      const area = withNames([focus].filter(Boolean), t)[0]?.label || campaignName;
      const canSchedule = context.features.includes("SCHEDULE");
      const facts = { notifications, runs, schedules, names, canSchedule, behind: behind && { ...behind, area }, since: performance.timeOrigin };
      const saidKey = historyKey(session().user?.uuid, contextId, FINDINGS);
      const chosen = chooseGreeting({ ...facts, history: loadShown(saidKey) }, t);
      if (!chosen) return;
      noteShown(saidKey, [chosen.code]);
      window.sessionStorage.setItem(greetedKey, "true");
      onGreet(chosen);
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [due, greeting, greetedKey, finding.loading, finding.data, notifications, runs, schedules, names, context, contextId, campaignName, onGreet, t]);

  const shown = Boolean(greeting) && !folded;
  useEffect(() => {
    if (!shown || inChat) return undefined;
    const fold = () => onFold(card.current.contains(document.activeElement));
    const onKey = (event) => event.key === "Escape" && fold();
    const stopWaiting = foldWhenIdle(() => card.current.matches(":hover, :focus-within"), fold);
    window.addEventListener("keydown", onKey);
    // The scroll of an inner part of the page is only seen on its way down.
    window.addEventListener("scroll", fold, true);
    return () => {
      stopWaiting();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", fold, true);
    };
  }, [shown, inChat, onFold]);

  const accept = () => {
    onAnswer(true);
    if (greeting.runId) onRun(greeting.runId, greeting.notificationId);
    else onTemplate(greeting.templateCode);
  };

  const choices = greeting && (
    <div className="ra-row">
      <Button variation="primary" size="medium" label={t(greeting.yes)} onClick={accept} />
      <Button variation="secondary" size="medium" label={t(RA.GREET_NO)} onClick={() => onAnswer(false)} />
    </div>
  );

  if (inChat) {
    return (
      <>
        <p className="ra-bubble">{greeting.text}</p>
        {choices}
      </>
    );
  }
  return (
    <div className={shown ? "ra-greeting" : undefined} ref={card}>
      <p role="status">{shown && greeting.text}</p>
      {shown && choices}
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
  greeting: PropTypes.shape({ text: PropTypes.string, yes: PropTypes.string }),
  folded: PropTypes.bool.isRequired,
  inChat: PropTypes.bool.isRequired,
  onGreet: PropTypes.func.isRequired,
  onFold: PropTypes.func.isRequired,
  onAnswer: PropTypes.func.isRequired,
  onRun: PropTypes.func.isRequired,
  onTemplate: PropTypes.func.isRequired,
};

export default Greeting;
