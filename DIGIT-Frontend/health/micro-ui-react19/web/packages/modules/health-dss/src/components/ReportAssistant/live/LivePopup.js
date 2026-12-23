import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useConversation from "../../../hooks/reportAssistant/useConversation";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { loadAreas, withNames } from "../../../services/reportAssistant/areas";
import { now } from "../../../services/reportAssistant/clock";
import { areaCodeOf, datesOf, previewRows, toReport } from "../../../services/reportAssistant/liveData";
import { applyPatch, buildSpec, labelOf, runnable } from "../../../services/reportAssistant/reportSpec";
import ConversationPane from "../ConversationPane";
import { isoDay } from "../format";
import DeliveryPanel from "../DeliveryPanel";
import HowCalculated from "../HowCalculated";
import PreviewEditor from "../PreviewEditor";
import ProgressSteps from "../ProgressSteps";
import AlertForm from "./AlertForm";
import ErrorNote from "./ErrorNote";

export const newKey = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The conversation and the live preview of one template, as in the sample assistant. */
const Workspace = ({ client, context, template, report, areas, choice, locale, onCreate, onSchedule, onAlert }) => {
  const { t } = useTranslation();
  const conversation = useConversation({ ...choice, report }, t);
  const { answers, columns, setColumns, needsDates, answerText } = conversation;
  const [title, setTitle] = useState(choice.name);
  const [patch, setPatch] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const { from, to } = datesOf(answers, now());
  const areaCode = areaCodeOf(answers, areas);
  const sheet = template.sheets[0].key;
  const formats = template.formats.filter((item) => context.formats.includes(item));

  const specFor = useCallback(
    (format, extra) => {
      const base = runnable(template);
      const spec = buildSpec({ tenantId: context.tenantId, contextId: context.contextId, template: base, format, locale, areaCode, from, to });
      return extra ? applyPatch(spec, extra) : spec;
    },
    [context, template, locale, areaCode, from, to],
  );
  /** The preview's columns, in the order and choice made here. */
  const withColumns = (spec) => ({
    ...spec,
    sheets: template.sheets.map((item) => ({ key: item.key, columns: item.key === sheet ? columns : item.columns })),
  });

  const preview = useLoad(
    useMemo(
      () => (needsDates ? null : () => client.preview(specFor(formats[0], patch))),
      // The first format only shapes the preview; formats is derived from the template and campaign.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [client, specFor, patch, needsDates],
    ),
  );
  // The service accepts no schedule for a campaign that is over.
  const canSchedule = context.features.includes("SCHEDULE") && context.campaignEndDate >= isoDay(now());
  const canAlert = context.features.includes("ALERT") && context.campaignEndDate >= isoDay(now());
  const shown = preview.data?.preview;
  const rows = shown?.estimate?.rows || 0;
  const advisory = shown?.advisory;
  // A threshold is offered on the first percentage the report shows.
  const measure = shown?.columns.find(({ type }) => type === "percent");
  const blocked = Boolean(advisory) && (!advisory.continueAllowed || !accepted);

  const act = async (action) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error);
    }
    setBusy(false);
  };

  return (
    <div className="ra-split">
      <ConversationPane report={report} conversation={conversation} campaign={{ start: context.campaignStartDate, end: context.campaignEndDate }} />
      <section className="ra-result" aria-label={t(RA.PREVIEW)}>
        {preview.loading && <ProgressSteps onDone={() => {}} />}
        <ErrorNote error={preview.error} onRetry={preview.reload} />
        {shown && (
          <div className="ra-stack">
            <PreviewEditor
              report={report}
              title={title}
              columns={columns}
              rows={previewRows(shown)}
              onTitle={setTitle}
              onColumns={setColumns}
              onSaveTemplate={() => act(() => client.saveTemplate(title.trim(), withColumns(specFor(formats[0], patch)), newKey()))}
            />
            <HowCalculated
              report={report}
              answerText={answerText}
              columnNames={columns.map(conversation.labelOf)}
              rows={rows}
              note={RA.SAMPLE_ROWS}
              query={shown.query}
            />
            {advisory && (
              <div className="ra-notice">
                <p>{t(RA.LARGE_WARNING)}</p>
                {(advisory.suggestions || []).map((suggestion) => (
                  <Button
                    key={suggestion.labelCode}
                    variation="secondary"
                    size="medium"
                    label={labelOf(t, suggestion.labelCode)}
                    onClick={() => setPatch(suggestion.specPatch)}
                  />
                ))}
                {advisory.continueAllowed && <CheckBox label={t(RA.LARGE_CONTINUE)} checked={accepted} onChange={() => setAccepted(!accepted)} />}
              </div>
            )}
            <ErrorNote error={failure} />
            <DeliveryPanel
              disabled={busy || blocked || !title.trim() || columns.length === 0}
              rows={rows}
              formats={formats.map((item) => item.toLowerCase())}
              downloadLabel={RA.CREATE_REPORT}
              canSchedule={canSchedule}
              onDownload={(format) => act(() => onCreate(withColumns(specFor(format.toUpperCase(), patch)), accepted))}
              onSchedule={(when, format, form) => act(() => onSchedule(withColumns(specFor(format.toUpperCase(), patch)), form))}
            />
            {canAlert && measure && (
              <AlertForm
                column={labelOf(t, measure.labelCode)}
                disabled={busy}
                onAlert={(value) => onAlert(specFor(formats[0], patch), measure.code, value)}
              />
            )}
          </div>
        )}
      </section>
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
    }, [client, context, choice.code, locale]),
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
