import React, { useMemo, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { keptRows, previewFacts } from "../../../services/reportAssistant/chat";
import { alertOff, isOver, previewRows } from "../../../services/reportAssistant/liveData";
import { missingChoices } from "../../../services/reportAssistant/required";
import { labelOf, rowLimitOf, withColumns } from "../../../services/reportAssistant/reportSpec";
import DeliveryPanel from "../DeliveryPanel";
import HowCalculated from "../HowCalculated";
import PreviewEditor from "../PreviewEditor";
import ProgressSteps from "../ProgressSteps";
import AlertForm from "./AlertForm";
import ErrorNote from "./ErrorNote";

export const newKey = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * The preview of one report and everything done with it. Both report windows show this, whether
 * the report was picked from the templates or asked for in the chat.
 */
const ReportPane = ({
  client,
  context,
  template,
  report,
  specFor,
  choice,
  columns,
  setColumns,
  answerText,
  columnName,
  waiting,
  choices,
  controls,
  initialFormat,
  narrow,
  onCreate,
  onSchedule,
  onAlert,
}) => {
  const { t } = useTranslation();
  const [title, setTitle] = useState(choice.name);
  const [patch, setPatch] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const formats = template.formats.filter((item) => context.formats.includes(item));
  /** The report as chosen here: its columns, in this order. */
  const chosen = (format) => withColumns(specFor(format, patch), template, columns);
  // Leaving out the filtered column lifts the row filter, which changes the figures.
  const filtered = Boolean(chosen(formats[0]).sheets[0].rowFilter);

  const preview = useLoad(
    useMemo(
      // Every column of the template is asked for, so that one left out can be ticked again.
      () => (waiting ? null : () => client.preview(withColumns(chosen(formats[0]), template, template.sheets[0].columns))),
      // The first format only shapes the preview; formats is derived from the template and campaign.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [client, template, specFor, patch, waiting, filtered]
    )
  );
  const shown = preview.data?.preview;
  const rows = shown?.estimate?.rows || 0;
  const advisory = shown?.advisory;
  const kept = shown && previewFacts(shown, [], t).kept;
  // A threshold is offered on the first percentage the report shows.
  const measure = shown?.columns.find(({ type }) => type === "percent");
  const noAlert = alertOff(context, Boolean(measure));
  const blocked = Boolean(advisory) && (!advisory.continueAllowed || !accepted);

  // The figures are for more than the user will get until every choice but the file type is made.
  const open = missingChoices(template, choices).some(({ id }) => id !== "format");

  const act = async (action) => {
    let done = true;
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error);
      done = false;
    }
    setBusy(false);
    return done;
  };

  return (
    <section className="ra-result ra-stack" aria-label={t(RA.PREVIEW)}>
      {controls}
      {preview.loading && <ProgressSteps onDone={() => {}} />}
      <ErrorNote error={preview.error} onRetry={preview.reload} />
      {shown && (
        <div className="ra-stack">
          <PreviewEditor
            report={report}
            title={title}
            columns={columns}
            rows={keptRows(shown, previewRows(shown))}
            onTitle={setTitle}
            onColumns={setColumns}
            onSaveTemplate={(visibility) => act(() => client.saveTemplate(title.trim(), chosen(formats[0]), newKey(), visibility))}
            canSaveForTeam={context.features.includes("SHARE")}
          />
          {kept && (
            <p>
              <strong>{t(RA.ONLY_ROWS)}:</strong> {`${labelOf(t, kept.column.labelCode, kept.column.label)} ${kept.sign} ${kept.value}`}
            </p>
          )}
          <HowCalculated
            report={report}
            answerText={answerText}
            columnNames={columns.map(columnName)}
            rows={rows}
            note={RA.SAMPLE_ROWS}
            query={shown.query}
          />
          {advisory && (
            <div className="ra-notice">
              <p>{t(RA.LARGE_WARNING)}</p>
              {narrow
                ? narrow(shown)
                : (advisory.suggestions || []).map((suggestion) => (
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
            template={template}
            choices={choices}
            rows={open ? undefined : rows}
            formats={formats.map((item) => item.toLowerCase())}
            downloadLabel={RA.CREATE_REPORT}
            initialFormat={initialFormat}
            pdfLimit={rowLimitOf(context, "PDF")}
            canSchedule={context.features.includes("SCHEDULE")}
            ended={isOver(context.campaignEndDate)}
            latestEnd={failure?.params?.latestEndDate}
            onDownload={(format) => act(() => onCreate(chosen(format.toUpperCase()), accepted))}
            onSchedule={(when, format, form) => act(() => onSchedule(chosen(format.toUpperCase()), form))}
          />
          {noAlert ? (
            <p className="ra-note">{t(noAlert)}</p>
          ) : (
            <AlertForm
              column={labelOf(t, measure.labelCode, measure.label)}
              disabled={busy}
              onAlert={(value) => act(() => onAlert(specFor(formats[0], patch), measure.code, value))}
            />
          )}
        </div>
      )}
    </section>
  );
};

ReportPane.propTypes = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  template: PropTypes.object.isRequired,
  report: PropTypes.object.isRequired,
  specFor: PropTypes.func.isRequired,
  choice: PropTypes.shape({ name: PropTypes.string }).isRequired,
  columns: PropTypes.arrayOf(PropTypes.string).isRequired,
  setColumns: PropTypes.func.isRequired,
  answerText: PropTypes.func.isRequired,
  columnName: PropTypes.func.isRequired,
  waiting: PropTypes.bool,
  /** What the user has chosen, as `requiredChoices` takes it. */
  choices: PropTypes.object.isRequired,
  /** The controls for the choices that nothing else in the window asks for. */
  controls: PropTypes.node,
  initialFormat: PropTypes.string,
  narrow: PropTypes.func,
  onCreate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
  onAlert: PropTypes.func.isRequired,
};

export default ReportPane;
