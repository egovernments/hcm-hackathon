import React, { useCallback, useEffect, useRef } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import useConversation from "../../../hooks/reportAssistant/useConversation";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { loadAreas, withNames } from "../../../services/reportAssistant/areas";
import { now } from "../../../services/reportAssistant/clock";
import { areaCodeOf, datesOf, toReport } from "../../../services/reportAssistant/liveData";
import { applyPatch, buildSpec, runnable } from "../../../services/reportAssistant/reportSpec";
import ConversationPane from "../ConversationPane";
import ErrorNote from "./ErrorNote";
import ReportPane from "./ReportPane";

/** The conversation and the live preview of one template, as in the sample assistant. */
const Workspace = ({ client, context, template, report, areas, choice, locale, onCreate, onSchedule, onAlert }) => {
  const { t } = useTranslation();
  const conversation = useConversation({ ...choice, report }, t);
  const { answers, columns, setColumns, needsDates, answerText } = conversation;
  const { from, to } = datesOf(answers, now());
  const areaCode = areaCodeOf(answers, areas);

  const specFor = useCallback(
    (format, extra) => {
      const base = runnable(template);
      const spec = buildSpec({ tenantId: context.tenantId, contextId: context.contextId, template: base, format, locale, areaCode, from, to });
      return extra ? applyPatch(spec, extra) : spec;
    },
    [context, template, locale, areaCode, from, to]
  );

  return (
    <div className="ra-split">
      <ConversationPane report={report} conversation={conversation} campaign={{ start: context.campaignStartDate, end: context.campaignEndDate }} />
      <ReportPane
        client={client}
        context={context}
        template={template}
        report={report}
        specFor={specFor}
        choice={choice}
        columns={columns}
        setColumns={setColumns}
        answerText={answerText}
        columnName={conversation.labelOf}
        waiting={needsDates}
        onCreate={onCreate}
        onSchedule={onSchedule}
        onAlert={onAlert}
      />
    </div>
  );
};

/** The assistant's window for a template of the service. */
const LivePopup = ({ client, context, choice, locale, onClose, onCreate, onSchedule, onAlert }) => {
  const { t } = useTranslation();
  const panel = useRef(null);

  /** The template, and the areas one level below the user's own, to ask about. */
  const loaded = useLoad(
    useCallback(async () => {
      const criteria = { tenantId: context.tenantId, contextId: context.contextId, locale };
      const [{ template }, areas] = await Promise.all([client.template(context.tenantId, choice.code), loadAreas(client, criteria)]);
      return { template, areas };
    }, [client, context, choice.code, locale])
  );

  useEffect(() => {
    panel.current.focus();
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="ra-overlay">
      <div className="ra-popup" role="dialog" aria-modal="true" ref={panel} tabIndex={-1} aria-label={choice.name}>
        <header>
          <div>
            <h2>{choice.name}</h2>
            <p className="ra-note">{context.campaignName}</p>
          </div>
          <button type="button" className="ra-close" aria-label={t(RA.CLOSE)} onClick={onClose}>
            ✕
          </button>
        </header>
        {loaded.loading && <p role="status">{t(RA.LOADING)}</p>}
        <ErrorNote error={loaded.error} onRetry={loaded.reload} />
        {loaded.data && (
          <Workspace
            client={client}
            context={context}
            template={loaded.data.template}
            report={toReport(t, loaded.data.template, withNames(loaded.data.areas, t))}
            areas={withNames(loaded.data.areas, t)}
            choice={choice}
            locale={locale}
            onCreate={onCreate}
            onSchedule={onSchedule}
            onAlert={onAlert}
          />
        )}
      </div>
    </div>
  );
};

const shared = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  choice: PropTypes.shape({ code: PropTypes.string, name: PropTypes.string }).isRequired,
  locale: PropTypes.string.isRequired,
  onCreate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  onAlert: PropTypes.func.isRequired,
};

Workspace.propTypes = { ...shared, template: PropTypes.object.isRequired, report: PropTypes.object.isRequired, areas: PropTypes.array.isRequired };
LivePopup.propTypes = { ...shared, onClose: PropTypes.func.isRequired };

export default LivePopup;
