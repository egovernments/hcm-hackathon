import React, { useCallback, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { CheckBox } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { loadAreas, withNames } from "../../../services/reportAssistant/areas";
import { isOver } from "../../../services/reportAssistant/liveData";
import { missingChoices, requestOf, startingChoices, wrongChoice } from "../../../services/reportAssistant/required";
import { rerunSpec, rowLimitOf, templateName } from "../../../services/reportAssistant/reportSpec";
import DeliveryPanel from "../DeliveryPanel";
import ErrorNote from "./ErrorNote";
import PreviewPopup from "./PreviewPopup";
import ReportChoices from "./ReportChoices";
import ReportContents from "./ReportContents";

/** The choices of a report, to change before it runs. */
const Choices = ({ client, context, spec, template, areas, weekly, earlier, onCreate, onSchedule }) => {
  const { t } = useTranslation();
  const [value, setValue] = useState(() => startingChoices({ template, spec, context, asking: !earlier }));
  const [accepted, setAccepted] = useState(null);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const formats = template.formats.filter((item) => context.formats.includes(item));
  // The file type is chosen and asked for beside the buttons.
  const missing = missingChoices(template, value).filter(({ id }) => id !== "format");
  const wrong = Boolean(wrongChoice(value));

  const specFor = useCallback((format) => rerunSpec(spec, { format, ...requestOf(value) }), [spec, value]);
  const [first] = formats;
  const preview = useLoad(
    useMemo(() => (wrong ? null : () => client.preview(specFor(first))), [client, specFor, wrong, first])
  );
  const shown = preview.data?.preview;
  // While a changed choice is looked up, the last answer still names the columns.
  const [known, setKnown] = useState(null);
  if (shown && shown !== known) setKnown(shown);
  // Before every choice is made the figures are for more than the user will get.
  const rows = missing.length ? undefined : shown?.estimate?.rows;
  const advisory = shown?.advisory;
  const empty = rows === 0;
  // Agreeing to a large report counts only for the figures it was given for.
  const agreed = Boolean(shown) && accepted === shown;
  const blocked = !shown || (Boolean(advisory) && (!advisory.continueAllowed || !agreed));

  const ended = isOver(context.campaignEndDate);
  const { campaignEndDate: until } = context;
  const everyWeek = weekly && { repeat: "week", ...(until && !ended && { until }) };

  const act = async (action) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  };

  return (
    <>
      <ReportContents template={template} preview={known || undefined} spec={specFor(first)} areas={areas} missing={missing} rows={rows} />
      <p>{t(RA.RERUN_HINT)}</p>
      <ReportChoices template={template} context={context} spec={spec} areas={areas} value={value} onChange={setValue} />
      {preview.loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={preview.error} onRetry={preview.reload} />
      {empty && <p role="status">{t(RA.NO_ROWS)}</p>}
      {advisory && !missing.length && (
        <div className="ra-notice" role="status">
          <p>{t(RA.LARGE_WARNING)}</p>
          {advisory.continueAllowed && <CheckBox label={t(RA.LARGE_CONTINUE)} checked={agreed} onChange={() => setAccepted(agreed ? null : shown)} />}
        </div>
      )}
      <ErrorNote error={failure} />
      <DeliveryPanel
        disabled={busy || blocked}
        template={template}
        choices={value}
        empty={empty}
        rows={rows}
        formats={formats.map((item) => item.toLowerCase())}
        downloadLabel={RA.RUN_NOW}
        pdfLimit={rowLimitOf(context, "PDF")}
        canSchedule={context.features.includes("SCHEDULE")}
        ended={ended}
        initialFormat={earlier ? spec.format?.toLowerCase() : undefined}
        initialSchedule={everyWeek || undefined}
        latestEnd={failure?.params?.latestEndDate}
        onDownload={(format) => act(() => onCreate(specFor(format.toUpperCase()), agreed))}
        onSchedule={(when, format, form) => act(() => onSchedule(specFor(format.toUpperCase()), form))}
      />
    </>
  );
};

/**
 * The area, cycle and dates of a report to check or change, with its file type and when to run it, before anything runs.
 * The report is a run's `spec`, or one the service holds under its `specRef`. Its name is its template's unless given.
 * `weekly` opens the schedule form with every week chosen. `earlier` fills in the choices of the report as it was made
 * before; without it the user makes every choice the report does not carry.
 */
const RerunForm = ({ title, name, onClose, locale, spec, ...props }) => {
  const { client, context } = props;
  const { t } = useTranslation();
  const loaded = useLoad(
    useCallback(async () => {
      // A held report takes no changes, so its details are read once and sent in full from here on.
      const known = spec.specRef ? (await client.preview(spec)).preview.spec : spec;
      const criteria = { tenantId: context.tenantId, contextId: context.contextId, locale };
      const [{ template }, areas] = await Promise.all([client.template(context.tenantId, known.templateCode), loadAreas(client, criteria)]);
      return { spec: known, template, areas };
    }, [client, context, spec, locale])
  );
  const shownName = name || (loaded.data && templateName(t, loaded.data.template));

  return (
    <PreviewPopup title={shownName ? `${title}: ${shownName}` : title} subtitle={context.campaignName} onClose={onClose}>
      <section className="ra-result ra-rerun ra-stack">
        {loaded.loading && <p role="status">{t(RA.LOADING)}</p>}
        <ErrorNote error={loaded.error} onRetry={loaded.reload} />
        {loaded.data && <Choices {...props} spec={loaded.data.spec} template={loaded.data.template} areas={withNames(loaded.data.areas, t)} />}
      </section>
    </PreviewPopup>
  );
};

const shared = {
  client: PropTypes.object.isRequired,
  context: PropTypes.object.isRequired,
  spec: PropTypes.object.isRequired,
  weekly: PropTypes.bool,
  earlier: PropTypes.bool,
  onCreate: PropTypes.func.isRequired,
  onSchedule: PropTypes.func.isRequired,
};

Choices.propTypes = { ...shared, template: PropTypes.object.isRequired, areas: PropTypes.array.isRequired };
RerunForm.propTypes = {
  ...shared,
  title: PropTypes.string.isRequired,
  name: PropTypes.string,
  locale: PropTypes.string.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default RerunForm;
